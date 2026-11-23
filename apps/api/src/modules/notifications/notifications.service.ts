import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { AnnounceDto } from './notifications.dto';
import { FirebasePushService } from './firebase-push.service';

/**
 * What one notification says. `type` is a stable machine key (see the
 * Notification model comment: EXCUSE_DECISION, GRADE_FINALIZED, UNLOCK_REQUEST,
 * PAYMENT_RECORDED, ANNOUNCEMENT …) that the web bell maps to an icon; new
 * emitters may add keys freely.
 */
export interface NotificationPayload {
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

/** One row of the inbox, as the wire sees it (dates already ISO strings). */
export interface NotificationView {
  id: string;
  campusId: string;
  userId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListPayload {
  items: NotificationView[];
  /** Total matching rows regardless of the window — the "load more" anchor. */
  total: number;
  /** Unread across the whole inbox, not just this page — the bell badge. */
  unreadCount: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/**
 * The in-app notification inbox (schema Notification — plain-String table, no
 * Prisma relations, campusId + RLS is the tenant boundary like ExcuseLetter).
 *
 * Two kinds of callers live here:
 *  - Emitters (excuse decisions, grade events, payments, announcements — wired
 *    by the orchestrator post-merge) call `emit()`, a tolerant bulk fan-out:
 *    one event becomes several rows, one per recipient.
 *  - The bell and the /notifications page call the read/mark endpoints, which
 *    are strictly per-caller: every query pins `userId` to the JWT subject, so
 *    a guessed id can only ever no-op.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly firebasePush: FirebasePushService,
  ) {}

  /* --------------------------------- emit ---------------------------------- */

  /**
   * Fan one event out to N recipients — one Notification row per user.
   * Tolerant by contract: an empty (or blank/duplicate-laden) list is a no-op,
   * never an error, because emitters call this from paths that may legitimately
   * have nobody to tell (e.g. an excuse decision where the parent has no login).
   * Returns the number of rows actually written.
   */
  async emit(
    campusId: string,
    userIds: string[],
    payload: NotificationPayload,
  ): Promise<number> {
    const recipients = [...new Set(userIds.filter((id) => !!id && id.trim() !== ''))];
    if (recipients.length === 0) return 0;

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Defense in depth for every internal emitter: never create an inbox row
      // for an inactive account or an account outside this campus, even if a
      // caller accidentally supplies a stale or malformed recipient id.
      const activeUsers = await tx.user.findMany({
        where: { id: { in: recipients }, campusId, active: true },
        select: { id: true },
      });
      if (activeUsers.length === 0) return { count: 0, recipientIds: [] as string[] };
      const validRecipients = activeUsers.map((user) => user.id);
      const written = await tx.notification.createMany({
        data: validRecipients.map((userId) => this.row(campusId, userId, payload)),
      });
      return { count: written.count, recipientIds: validRecipients };
    });
    await this.deliverPush(campusId, result.recipientIds, payload.link ?? null);
    return result.count;
  }

  /** Register the caller's Firebase Installation ID under the verified campus. */
  async registerPushInstallation(
    campusId: string,
    userId: string,
    fid: string,
  ): Promise<{ registered: true; pushReady: boolean }> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const actor = await tx.user.findFirst({
        where: { id: userId, campusId, active: true },
        select: { id: true, name: true, email: true },
      });
      if (!actor) throw new ForbiddenException('An active campus account is required for push notifications.');

      // FCM can upload the same FID during routine startup syncs. Read the
      // current same-campus owner first so audit events represent new links or
      // an account reassignment, not every token refresh.
      const existing = await tx.$queryRaw<Array<{ userId: string }>>`
        SELECT "userId"
        FROM "NotificationInstallation"
        WHERE "fid" = ${fid}
        FOR UPDATE`;

      let rows: Array<{ fid: string }>;
      try {
        rows = await tx.$queryRaw<Array<{ fid: string }>>`
          INSERT INTO "NotificationInstallation" ("campusId", "userId", "fid")
          VALUES (${campusId}, ${userId}, ${fid})
          ON CONFLICT ("fid") DO UPDATE
            SET "userId" = EXCLUDED."userId",
                "updatedAt" = now()
            WHERE "NotificationInstallation"."campusId" = EXCLUDED."campusId"
          RETURNING "fid"`;
      } catch (error) {
        const metaCode = (error as { meta?: { code?: unknown } })?.meta?.code;
        if (metaCode === '42501' || metaCode === '23505') {
          throw new ConflictException(
            'This browser is already linked to a different campus account. Turn off push on that account before enabling it here.',
          );
        }
        throw error;
      }

      if (rows.length === 0) {
        throw new ConflictException(
          'This browser is already linked to a different campus account. Turn off push on that account before enabling it here.',
        );
      }

      if (existing.length === 0 || existing[0].userId !== userId) {
        await this.audit.writeInTransaction(tx, {
          campusId,
          userId,
          actorName: actor.name ?? actor.email,
          action: 'notification.push-enabled',
          entity: 'NotificationInstallation',
          entityId: null,
          meta: { provider: 'FCM' },
        });
      }

      return { registered: true, pushReady: this.firebasePush.isConfigured() };
    });
  }

  /** Remove only the calling account's browser registration. */
  async removePushInstallation(
    campusId: string,
    userId: string,
    fid: string,
  ): Promise<{ removed: number }> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const removed = await tx.$executeRaw`
        DELETE FROM "NotificationInstallation"
        WHERE "campusId" = ${campusId}
          AND "userId" = ${userId}
          AND "fid" = ${fid}`;

      if (removed > 0) {
        const actor = await tx.user.findFirst({
          where: { id: userId, campusId },
          select: { name: true, email: true },
        });
        await this.audit.writeInTransaction(tx, {
          campusId,
          userId,
          actorName: actor?.name ?? actor?.email ?? userId,
          action: 'notification.push-disabled',
          entity: 'NotificationInstallation',
          entityId: null,
          meta: { provider: 'FCM' },
        });
      }

      return { removed };
    });
  }

  /* -------------------------------- inbox ---------------------------------- */

  /** GET /notifications — the caller's own rows, newest first. */
  async listMine(
    campusId: string,
    userId: string,
    query: { limit?: number; offset?: number; unreadOnly?: boolean },
  ): Promise<NotificationListPayload> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const skip = Math.max(query.offset ?? 0, 0);

    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.NotificationWhereInput = { campusId, userId };
      if (query.unreadOnly) where.readAt = null;

      // unreadCount is deliberately independent of the unread-only filter and
      // the page window: the badge must survive "showing only unread".
      const [total, unreadCount, rows] = await Promise.all([
        tx.notification.count({ where }),
        tx.notification.count({ where: { campusId, userId, readAt: null } }),
        tx.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip }),
      ]);

      return { items: rows.map(toView), total, unreadCount };
    });
  }

  /** GET /notifications/unread-count — the cheap poll the bell badge runs. */
  async unreadCount(campusId: string, userId: string): Promise<number> {
    return withTenant(this.prisma, campusId, (tx) =>
      tx.notification.count({ where: { campusId, userId, readAt: null } }),
    );
  }

  /**
   * The user ids that care about one student's news: the student's own login
   * (Student.userId) and every guardian login (Guardian.userId via
   * GuardianStudent). Runs INSIDE withTenant — Student/GuardianStudent are
   * RLS-scoped, so a bare query would silently return nothing. Nulls are
   * filtered — emit() tolerates sparse input. Shared by the payment emitter
   * (finance) and the excuse emitter (excuses).
   */
  async familyUserIds(campusId: string, studentId: string): Promise<string[]> {
    return withTenant(this.prisma, campusId, async (tx) => {
      // Stabilize the student's own login as well as the guardian links. A
      // concurrent account relink must not redirect this event to a stale
      // student user while guardian recipients are being resolved.
      const students = await tx.$queryRaw<Array<{ userId: string | null }>>`
        SELECT s."userId"
        FROM "Student" s
        WHERE s."id" = ${studentId}
          AND s."campusId" = ${campusId}
        FOR SHARE OF s`;
      const links = await tx.$queryRaw<Array<{ userId: string | null }>>`
        SELECT g."userId"
        FROM "GuardianStudent" gs
        INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
        INNER JOIN "Student" s ON s."id" = gs."studentId"
        WHERE gs."studentId" = ${studentId}
          AND g."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR SHARE OF gs, g, s`;
      return [students[0]?.userId ?? null, ...links.map((link) => link.userId)].filter(
        (id): id is string => !!id,
      );
    });
  }

  /**
   * Resolve the student's current family recipients and insert their inbox rows
   * under the SAME tenant transaction. Keeping the relationship row locks until
   * after createMany prevents a guardian unlink/relink from slipping between
   * recipient discovery and delivery.
   */
  async emitForFamily(
    campusId: string,
    studentId: string,
    payload: NotificationPayload,
  ): Promise<number> {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const students = await tx.$queryRaw<Array<{ userId: string | null }>>`
        SELECT s."userId"
        FROM "Student" s
        WHERE s."id" = ${studentId}
          AND s."campusId" = ${campusId}
        FOR SHARE OF s`;
      const links = await tx.$queryRaw<Array<{ userId: string | null }>>`
        SELECT g."userId"
        FROM "GuardianStudent" gs
        INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
        INNER JOIN "Student" s ON s."id" = gs."studentId"
        WHERE gs."studentId" = ${studentId}
          AND g."campusId" = ${campusId}
          AND s."campusId" = ${campusId}
        FOR SHARE OF gs, g, s`;
      const recipients = [...new Set(
        [students[0]?.userId ?? null, ...links.map((link) => link.userId)]
          .filter((id): id is string => !!id && id.trim() !== ''),
      )];
      if (recipients.length === 0) return { count: 0, recipientIds: [] as string[] };
      const activeUsers = await tx.user.findMany({
        where: { id: { in: recipients }, campusId, active: true },
        select: { id: true },
      });
      if (activeUsers.length === 0) return { count: 0, recipientIds: [] as string[] };
      const validRecipients = activeUsers.map((user) => user.id);
      const written = await tx.notification.createMany({
        data: validRecipients.map((userId) => this.row(campusId, userId, payload)),
      });
      return { count: written.count, recipientIds: validRecipients };
    });
    await this.deliverPush(campusId, result.recipientIds, payload.link ?? null);
    return result.count;
  }
  /**
   * Fan an announcement into inboxes, honouring the Announcement.audience
   * contract: 'ALL' reaches every active campus user; otherwise only users
   * whose Role is listed (same `audience has caller.role` rule the list
   * endpoint uses, so the bell never shows what the portal would hide).
   */
  async announceToAudience(
    campusId: string,
    audience: string[],
    payload: NotificationPayload,
  ): Promise<number> {
    // User carries FORCE RLS. Recipient discovery must establish this
    // campus transaction just like the notification write; a direct Prisma
    // query outside withTenant() sees no campus rows and silently delivers
    // nothing to announcement audiences.
    const users = await withTenant(this.prisma, campusId, (tx) =>
      tx.user.findMany({
        where: {
          campusId,
          active: true,
          ...(audience.includes('ALL')
            ? {}
            : { role: { in: audience.filter((key) => key !== 'ALL') as Role[] } }),
        },
        select: { id: true },
      }),
    );
    return this.emit(campusId, users.map((user) => user.id), payload);
  }

  /**
   * POST /notifications/:id/read — marks ONE row read, only if it belongs to
   * the caller. updateMany (not update) so a foreign or unknown id is a quiet
   * { marked: 0 } instead of a Prisma P2025 500; already-read rows no-op too.
   */
  async markRead(campusId: string, userId: string, id: string): Promise<{ marked: number }> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const result = await tx.notification.updateMany({
        where: { id, campusId, userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { marked: result.count };
    });
  }

  /** POST /notifications/read-all — sweep the caller's whole inbox. */
  async markAllRead(campusId: string, userId: string): Promise<{ marked: number }> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const result = await tx.notification.updateMany({
        where: { campusId, userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { marked: result.count };
    });
  }

  /* ------------------------------- announce -------------------------------- */

  /**
   * POST /notifications/announce — broadcast a campus announcement into every
   * inbox on the campus. This gives announcements a notification path without
   * touching the announcements module. Recipients are ALL Users whose campus
   * link points here: organization-level accounts (SUPER_ADMIN, HR_OFFICER)
   * have no campusId, so they are skipped by construction rather than by a
   * special case.
   */
  async announce(campusId: string, dto: AnnounceDto, caller: AuthUser): Promise<{ delivered: number }> {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      // Match audience fan-out semantics: inactive accounts must not
      // accumulate newly broadcast content while disabled, then surface it
      // unexpectedly if an account is later reactivated.
      const users = await tx.user.findMany({
        where: { campusId, active: true },
        select: { id: true },
      });
      const recipients = users.map((u) => u.id);
      const written = recipients.length
        ? await tx.notification.createMany({
            data: recipients.map((userId) => this.row(campusId, userId, payloadOf(dto))),
          })
        : { count: 0 };

      await this.audit.writeInTransaction(tx, {
        campusId,
        userId: caller.sub,
        actorName: caller.name ?? caller.email,
        action: 'notification.announced',
        entity: 'Notification',
        entityId: null,
        meta: { delivered: written.count, title: dto.title },
      });

      return { delivered: written.count, recipientIds: recipients };
    });
    await this.deliverPush(campusId, result.recipientIds, dto.link ?? null);
    return { delivered: result.delivered };
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * Send a generic lock-screen alert only after the inbox transaction commits.
   * Push is best-effort: an FCM outage must never roll back or break the inbox.
   */
  private async deliverPush(campusId: string, userIds: string[], link: string | null): Promise<void> {
    if (!this.firebasePush.isConfigured() || userIds.length === 0) return;

    try {
      const devices = await withTenant(this.prisma, campusId, (tx) =>
        tx.$queryRaw<Array<{ fid: string }>>`
          SELECT "fid"
          FROM "NotificationInstallation"
          WHERE "campusId" = ${campusId}
            AND "userId" IN (${Prisma.join(userIds)})`
      );

      // Limit concurrent sends so a campus-wide announcement does not burst
      // unbounded outbound requests from one serverless invocation.
      for (let index = 0; index < devices.length; index += 20) {
        const batch = devices.slice(index, index + 20);
        const results = await Promise.all(
          batch.map(async (device) => ({
            fid: device.fid,
            result: await this.firebasePush.sendToFid(device.fid, link),
          })),
        );
        const stale = results
          .filter((item) => item.result === 'unregistered')
          .map((item) => item.fid);
        if (stale.length > 0) {
          await withTenant(this.prisma, campusId, (tx) =>
            tx.$executeRaw`
              DELETE FROM "NotificationInstallation"
              WHERE "campusId" = ${campusId}
                AND "fid" IN (${Prisma.join(stale)})`
          );
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown push delivery error';
      this.logger.warn('Push delivery skipped; the in-app inbox remains saved. ' + message);
    }
  }

  /** The create shape every fan-out row shares — body/link default to null. */
  private row(campusId: string, userId: string, payload: NotificationPayload) {
    return {
      campusId,
      userId,
      type: payload.type,
      title: payload.title,
      body: payload.body ?? null,
      link: payload.link ?? null,
    };
  }
}

function payloadOf(dto: AnnounceDto): NotificationPayload {
  return { type: 'ANNOUNCEMENT', title: dto.title, body: dto.body ?? null, link: dto.link ?? null };
}

function toView(row: {
  id: string;
  campusId: string;
  userId: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationView {
  return {
    id: row.id,
    campusId: row.campusId,
    userId: row.userId,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
