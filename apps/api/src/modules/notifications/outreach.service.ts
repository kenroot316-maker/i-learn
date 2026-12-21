import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EnrollmentStatus, NotificationCategory, OutboundChannel, OutboundStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from './notifications.service';
import { CreateBatchDto, CreateTemplateDto, UpdateConsentDto, UpdateTemplateDto } from './notifications.dto';
import { EmailProvider, getEmailProvider } from './providers/email.provider';
import { SmsProvider, getSmsProvider } from './providers/sms.provider';
import {
  AUDIENCE_CAP,
  AudienceFilter,
  AudienceStudent,
  SEND_CHUNK,
  assertCanSend,
  batchStatus,
  chunk,
  consentMeta,
  inAppTitle,
  maskRecipient,
  planMessages,
  render,
  smsSegments,
  type OutreachBatchContent,
} from './outreach.rules';

/**
 * Outbound parent outreach (Track A, item #11 H2) — SMS/Email beside the
 * in-app inbox. Authored batches (compose → audience → send → delivery log)
 * with per-guardian consent filtering on each outbound channel (DPA RA 10173).
 * The inbox is the system of record: every outbound message also lands in the
 * guardian's Notification rows, so a provider outage never loses the message.
 *
 * A separate service, not an extension of NotificationsService — the inbox
 * half stays byte-untouched and its spec keeps describing only the inbox
 * (the same split MaterialsService made from TasksService, item #1). The two
 * halves share the module, the emit() fan-out and the audit path.
 *
 * PROVIDERS (item #11 decision point, named): the adapter ports are
 * Semaphore + console (SMS) and Brevo + console (email). Console is the
 * honest default — "messages logged, not delivered" — and the compose screen
 * renders that banner from GET /notifications/providers. A live provider
 * becomes active the moment its env key exists; no code changes.
 */

/* ------------------------------ wire payloads ------------------------------ */

/** One NotificationTemplate row (`key + channel` identifies a template). */
export interface TemplateView {
  id: string;
  key: string;
  name: string;
  category: string;
  channel: string;
  subject: string | null;
  body: string;
  active: boolean;
  /** GSM-7 segments for SMS rows; null for EMAIL (no segmentation). */
  segments: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface BatchView {
  id: string;
  campusId: string;
  category: string;
  templateKey: string | null;
  subject: string | null;
  body: string;
  channels: unknown;
  audience: unknown;
  total: number;
  sent: number;
  failed: number;
  status: string;
  createdByName: string;
  createdAt: string;
  completedAt: string | null;
}

/** GET /notifications/batches/:id — the flat batch head + its (masked) messages. */
export interface BatchDetail extends BatchView {
  messages: BatchMessageView[];
}

export interface BatchMessageView {
  id: string;
  batchId: string;
  studentId: string | null;
  studentName: string | null;
  guardianId: string | null;
  channel: string;
  /** Masked — the delivery log is accountability data, not a contact list. */
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  provider: string | null;
  providerMessageId: string | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface ConsentView {
  guardianId: string;
  guardianName: string;
  smsConsent: boolean;
  emailConsent: boolean;
  consentUpdatedAt: string | null;
}

export interface BatchSendSummary {
  batchId: string;
  total: number;
  sent: number;
  failed: number;
  /** Rows still QUEUED after this run — always 0 while console/semaphore is
   *  the adapter (both settle immediately); the field keeps the wire contract
   *  ready for the own-gateway mode the H4 decision may bring. */
  queued: number;
  status: string;
  smsProvider: string;
  emailProvider: string;
}

export interface OutreachListPayload {
  items: BatchView[];
  page: number;
  total: number;
}

/** GET /notifications/providers — which adapter is live per channel. The
 *  compose screen renders the honest "console mode — messages logged, not
 *  delivered" banner from this. The own-gateway heartbeat block (legacy's
 *  `gateway`) is deliberately absent until the H4 decision lands its device
 *  loop — a heartbeat nobody can refresh would be decoration. */
export interface ProvidersView {
  sms: string;
  email: string;
}

interface QueuedRow {
  id: string;
  channel: OutboundChannel;
  recipient: string;
  subject: string | null;
  body: string;
}

interface SendOutcome {
  ok: boolean;
  provider: string;
  providerMessageId?: string;
  error?: string;
}

interface BatchSettlement {
  total: number;
  sent: number;
  failed: number;
  queued: number;
  status: string;
}

/** The in-app deep link for outreach rows — every role renders the universal
 *  inbox at /notifications (the tap-safe gates admit it for every role). */
const IN_APP_LINK = '/notifications';

@Injectable()
export class OutreachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /* ------------------------------- audience -------------------------------- */

  /**
   * Resolve an audience filter into students + guardians, scoped to the campus
   * via Student→(Enrollment)→GuardianStudent→Guardian→Person. Section/grade
   * filters go through ACTIVE enrollments; explicit studentIds may be combined
   * with them. Guardians are deduped per student, and the whole result is
   * capped at 300 students — a 422, not a silent truncation: the compose
   * screen should narrow the filter.
   */
  async resolveAudience(campusId: string, audience: AudienceFilter): Promise<AudienceStudent[]> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.StudentWhereInput = { campusId };
      const explicitIds = audience.studentIds?.filter((id) => id && id.trim() !== '') ?? [];
      if (explicitIds.length > 0) where.id = { in: explicitIds };
      if (audience.sectionId || audience.gradeLevel) {
        where.enrollments = {
          some: {
            campusId,
            status: EnrollmentStatus.ENROLLED,
            ...(audience.sectionId ? { sectionId: audience.sectionId } : {}),
            ...(audience.gradeLevel ? { section: { gradeLevel: audience.gradeLevel } } : {}),
          },
        };
      }

      const students = await tx.student.findMany({
        where,
        select: { id: true, person: { select: { firstName: true, lastName: true } } },
        orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
      });
      if (students.length > AUDIENCE_CAP) {
        throw new UnprocessableEntityException(
          `That audience resolves to ${students.length} students — the per-batch cap is ${AUDIENCE_CAP}. Narrow the filter (grade/section) or split the send.`,
        );
      }

      const ids = students.map((student) => student.id);
      const links = ids.length
        ? await tx.guardianStudent.findMany({
            where: { studentId: { in: ids } },
            select: {
              studentId: true,
              guardian: {
                select: {
                  id: true,
                  userId: true,
                  smsConsent: true,
                  emailConsent: true,
                  person: { select: { phone: true, email: true } },
                },
              },
            },
          })
        : [];

      const byStudent = new Map<string, AudienceStudent['guardians']>();
      for (const link of links) {
        const list = byStudent.get(link.studentId) ?? [];
        if (!list.some((guardian) => guardian.guardianId === link.guardian.id)) {
          list.push({
            guardianId: link.guardian.id,
            userId: link.guardian.userId,
            phone: link.guardian.person.phone,
            email: link.guardian.person.email,
            smsConsent: link.guardian.smsConsent,
            emailConsent: link.guardian.emailConsent,
          });
        }
        byStudent.set(link.studentId, list);
      }

      return students.map((student) => ({
        studentId: student.id,
        studentName: `${student.person.firstName} ${student.person.lastName}`.trim(),
        guardians: byStudent.get(student.id) ?? [],
      }));
    });
  }

  /**
   * GET /notifications/audience-preview — the compose screen's reach
   * estimate: how many students + unique guardians the filter resolves to
   * and how many guardians are genuinely reachable per channel (contact
   * present AND consent still granted). Writes nothing.
   */
  async audiencePreview(campusId: string, audience: AudienceFilter) {
    const students = await this.resolveAudience(campusId, audience);
    const guardians = new Map<string, { sms: boolean; email: boolean }>();
    for (const student of students) {
      for (const guardian of student.guardians) {
        const current = guardians.get(guardian.guardianId) ?? { sms: false, email: false };
        current.sms = current.sms || (Boolean(guardian.phone) && guardian.smsConsent);
        current.email = current.email || (Boolean(guardian.email) && guardian.emailConsent);
        guardians.set(guardian.guardianId, current);
      }
    }
    let smsCapable = 0;
    let emailCapable = 0;
    for (const capable of guardians.values()) {
      if (capable.sms) smsCapable += 1;
      if (capable.email) emailCapable += 1;
    }
    return { students: students.length, guardians: guardians.size, smsCapable, emailCapable };
  }

  /* -------------------------------- batches -------------------------------- */

  /**
   * POST /notifications/batches — resolve template + audience, queue one
   * OutboundMessage per student × channel × reachable guardian, emit the
   * in-app copies, then send in chunks of 25 (Promise.allSettled — one
   * provider hiccup never aborts the class) and settle the batch counts.
   */
  async createBatch(campusId: string, dto: CreateBatchDto, caller: AuthUser): Promise<BatchSendSummary> {
    assertCanSend(caller.role, dto.category as NotificationCategory);

    const channels = (dto.channels ?? []).filter(
      (channel): channel is OutboundChannel => channel === 'SMS' || channel === 'EMAIL',
    );
    const content = await this.resolveBatchContent(campusId, dto, channels);
    const audienceStudents = await this.resolveAudience(campusId, dto.audience);
    const plans = planMessages(audienceStudents, channels, content);

    // 1) Queue: the batch head + every message row, in one tenant transaction.
    const queued = await withTenant(this.prisma, campusId, async (tx) => {
      const audienceSnapshot = {
        gradeLevel: dto.audience.gradeLevel ?? null,
        sectionId: dto.audience.sectionId ?? null,
        studentIds: dto.audience.studentIds ?? null,
      };
      const batch = await tx.outboundBatch.create({
        data: {
          campusId,
          category: dto.category,
          templateKey: dto.templateKey ?? null,
          subject: content.subject,
          body: content.body,
          channels,
          audience: audienceSnapshot,
          total: plans.length,
          sent: 0,
          failed: 0,
          status: 'PENDING',
          createdById: caller.sub,
          createdByName: caller.name ?? caller.email,
        },
        select: { id: true },
      });
      if (plans.length > 0) {
        await tx.outboundMessage.createMany({
          data: plans.map((plan) => ({
            campusId,
            batchId: batch.id,
            studentId: plan.studentId,
            studentName: plan.studentName,
            guardianId: plan.guardianId,
            channel: plan.channel,
            recipient: plan.recipient,
            subject: plan.subject,
            body: plan.body,
            status: OutboundStatus.QUEUED,
          })),
        });
      }
      const rows: QueuedRow[] = plans.length
        ? await tx.outboundMessage.findMany({
            where: { batchId: batch.id },
            select: { id: true, channel: true, recipient: true, subject: true, body: true },
            orderBy: { createdAt: 'asc' },
          })
        : [];
      // In-app recipients: every guardian with a portal login in the audience
      // — independent of the SMS/EMAIL plans, because an in-app-only send has
      // no plans at all (and a family with a login but no phone must still be
      // reached). EMERGENCY also reaches every campus account, whatever their
      // role.
      const inAppUserIds = [
        ...new Set(
          audienceStudents.flatMap((student) =>
            student.guardians
              .map((guardian) => guardian.userId)
              .filter((id): id is string => !!id),
          ),
        ),
      ];
      const campusUserIds =
        dto.category === NotificationCategory.EMERGENCY
          ? (await tx.user.findMany({ where: { campusId }, select: { id: true } })).map((u) => u.id)
          : [];
      // EMERGENCY's campus-wide fan-out is a superset of the guardian logins —
      // emitting to both lists would hand those families a duplicate row.
      const guardianOnlyUserIds = dto.category === NotificationCategory.EMERGENCY ? [] : inAppUserIds;
      return { batchId: batch.id, rows, inAppUserIds: guardianOnlyUserIds, campusUserIds };
    });

    // 2) In-app copies — the inbox is the record even when a provider fails.
    const payload = {
      type: `OUTREACH_${dto.category}`,
      title: inAppTitle(content.subject, content.body),
      body: content.body,
      link: IN_APP_LINK,
    };
    try {
      await this.notifications.emit(campusId, queued.inAppUserIds, payload);
    } catch (error) {
      console.warn('[outreach] in-app fan-out failed:', error instanceof Error ? error.message : error);
    }
    if (queued.campusUserIds.length > 0) {
      try {
        await this.notifications.emit(campusId, queued.campusUserIds, payload);
      } catch (error) {
        console.warn('[outreach] emergency fan-out failed:', error instanceof Error ? error.message : error);
      }
    }

    // 3) Send — chunks of 25, allSettled, providers resolved once per batch.
    const sms = getSmsProvider();
    const email = getEmailProvider();
    const outcomes = await this.sendRows(queued.rows, sms, email);

    // 4) Settle: row statuses + denormalized batch counts, one transaction.
    const summary = await this.applyOutcomes(campusId, queued.batchId, outcomes);

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'OUTREACH_SEND',
      entity: 'OutboundBatch',
      entityId: queued.batchId,
      meta: {
        category: dto.category,
        channels,
        templateKey: dto.templateKey ?? null,
        students: audienceStudents.length,
        total: summary.total,
        sent: summary.sent,
        failed: summary.failed,
        queued: summary.queued,
        status: summary.status,
        smsProvider: sms.name,
        emailProvider: email.name,
      },
    });

    return {
      batchId: queued.batchId,
      total: summary.total,
      sent: summary.sent,
      failed: summary.failed,
      queued: summary.queued,
      status: summary.status,
      smsProvider: sms.name,
      emailProvider: email.name,
    };
  }

  /** GET /notifications/batches — the Log: latest 50 per page, newest first. */
  async listBatches(
    campusId: string,
    query: { category?: string; page?: number },
  ): Promise<OutreachListPayload> {
    const page = Math.max(query.page ?? 1, 1);
    const take = 50;
    return withTenant(this.prisma, campusId, async (tx) => {
      const where: Prisma.OutboundBatchWhereInput = { campusId };
      if (query.category) where.category = query.category as NotificationCategory;
      const [total, rows] = await Promise.all([
        tx.outboundBatch.count({ where }),
        tx.outboundBatch.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take,
          skip: (page - 1) * take,
        }),
      ]);
      return { items: rows.map(toBatchView), page, total };
    });
  }

  /**
   * GET /notifications/batches/:id — the batch head plus its first 200 message
   * rows, recipients masked (phones keep their last 4, emails their domain).
   */
  async getBatch(campusId: string, id: string): Promise<BatchDetail> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const batch = await tx.outboundBatch.findFirst({ where: { id, campusId } });
      if (!batch) throw new NotFoundException('Outreach batch not found');
      const messages = await tx.outboundMessage.findMany({
        where: { batchId: batch.id },
        orderBy: { createdAt: 'asc' },
        take: 200,
      });
      // Flat payload (batch fields + messages) — mirrors the list row shape
      // the compose console reads.
      return { ...toBatchView(batch), messages: messages.map(toMessageView) };
    });
  }

  /**
   * POST /notifications/batches/:id/flush — resend whatever is still QUEUED on
   * a batch (a send interrupted by a deploy, or a PARTIAL run the school wants
   * to finish). Same sender roles as composing; counters re-derive from the
   * rows so repeated flushes stay honest.
   */
  async flushBatch(campusId: string, id: string, caller: AuthUser): Promise<BatchSendSummary> {
    if (!['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'ACCOUNTING'].includes(caller.role)) {
      throw new ForbiddenException('Your role cannot resend parent outreach.');
    }

    const { rows, batchId } = await withTenant(this.prisma, campusId, async (tx) => {
      const batch = await tx.outboundBatch.findFirst({ where: { id, campusId }, select: { id: true } });
      if (!batch) throw new NotFoundException('Outreach batch not found');
      const rows = await tx.outboundMessage.findMany({
        where: { batchId: batch.id, status: OutboundStatus.QUEUED },
        select: { id: true, channel: true, recipient: true, subject: true, body: true },
        orderBy: { createdAt: 'asc' },
      });
      return { rows, batchId: batch.id };
    });

    const sms = getSmsProvider();
    const email = getEmailProvider();
    const outcomes = await this.sendRows(rows, sms, email);
    const summary = await this.applyOutcomes(campusId, batchId, outcomes);

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'OUTREACH_FLUSH',
      entity: 'OutboundBatch',
      entityId: batchId,
      meta: {
        flushed: rows.length,
        total: summary.total,
        sent: summary.sent,
        failed: summary.failed,
        queued: summary.queued,
      },
    });

    return {
      batchId,
      total: summary.total,
      sent: summary.sent,
      failed: summary.failed,
      queued: summary.queued,
      status: summary.status,
      smsProvider: sms.name,
      emailProvider: email.name,
    };
  }

  /* ------------------------------- templates ------------------------------- */

  async listTemplates(campusId: string): Promise<TemplateView[]> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const templates = await tx.notificationTemplate.findMany({
        orderBy: [{ key: 'asc' }, { channel: 'asc' }],
      });
      return templates.map((template) => ({
        id: template.id,
        key: template.key,
        name: template.name,
        category: template.category,
        channel: template.channel,
        subject: template.subject,
        body: template.body,
        active: template.active,
        segments: template.channel === 'SMS' ? smsSegments(template.body) : null,
        createdAt: template.createdAt.toISOString(),
        updatedAt: template.updatedAt.toISOString(),
      }));
    });
  }

  async createTemplate(campusId: string, dto: CreateTemplateDto, caller: AuthUser): Promise<TemplateView> {
    try {
      const created = await withTenant(this.prisma, campusId, async (tx) => {
        const existing = await tx.notificationTemplate.findUnique({
          where: {
            campusId_key_channel: { campusId, key: dto.key, channel: dto.channel },
          },
          select: { id: true },
        });
        if (existing) throw new ConflictException('A template with that key and channel already exists.');
        return tx.notificationTemplate.create({
          data: {
            campusId,
            key: dto.key,
            name: dto.name,
            category: dto.category,
            channel: dto.channel,
            subject: dto.subject ?? null,
            body: dto.body,
          },
        });
      });

      await this.audit.write({
        campusId,
        userId: caller.sub,
        actorName: caller.name ?? caller.email,
        action: 'TEMPLATE_UPDATE',
        entity: 'NotificationTemplate',
        entityId: created.id,
        meta: { created: true, key: dto.key, channel: dto.channel },
      });
      return toTemplateView(created);
    } catch (error) {
      // The @@unique beat us in a race — same 409 a sequential save would get.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A template with that key and channel already exists.');
      }
      throw error;
    }
  }

  async updateTemplate(campusId: string, id: string, dto: UpdateTemplateDto, caller: AuthUser): Promise<TemplateView> {
    const updated = await withTenant(this.prisma, campusId, async (tx) => {
      const template = await tx.notificationTemplate.findFirst({ where: { id, campusId } });
      if (!template) throw new NotFoundException('Template not found');
      const data: Prisma.NotificationTemplateUpdateInput = {};
      if (dto.subject !== undefined) data.subject = dto.subject;
      if (dto.body !== undefined) data.body = dto.body;
      if (dto.active !== undefined) data.active = dto.active;
      if (Object.keys(data).length === 0) return template;
      return tx.notificationTemplate.update({ where: { id: template.id }, data });
    });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'TEMPLATE_UPDATE',
      entity: 'NotificationTemplate',
      entityId: updated.id,
      meta: {
        key: updated.key,
        channel: updated.channel,
        subject: dto.subject !== undefined ? { after: dto.subject } : undefined,
        bodyChanged: dto.body !== undefined,
        active: dto.active !== undefined ? { after: dto.active } : undefined,
      },
    });
    return toTemplateView(updated);
  }

  /* -------------------------------- consent -------------------------------- */

  /**
   * PATCH /notifications/consent/:guardianId — staff-side per-channel opt-out
   * (DPA RA 10173: opt-outs are honored and recorded, who/when is kept).
   * Accepts either the Guardian id or its Person id — the family-access card
   * only has the person id on the wire.
   */
  async updateConsent(
    campusId: string,
    guardianId: string,
    dto: UpdateConsentDto,
    caller: AuthUser,
  ): Promise<ConsentView> {
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const guardian = await tx.guardian.findFirst({
        where: { campusId, OR: [{ id: guardianId }, { personId: guardianId }] },
        select: {
          id: true,
          smsConsent: true,
          emailConsent: true,
          person: { select: { firstName: true, lastName: true } },
        },
      });
      if (!guardian) throw new NotFoundException('Guardian not found');

      const data: Prisma.GuardianUpdateInput = {};
      if (dto.smsConsent !== undefined) data.smsConsent = dto.smsConsent;
      if (dto.emailConsent !== undefined) data.emailConsent = dto.emailConsent;
      const changed = Object.keys(data).length > 0;
      const before = { smsConsent: guardian.smsConsent, emailConsent: guardian.emailConsent };
      if (!changed) {
        return {
          view: {
            guardianId: guardian.id,
            guardianName: `${guardian.person.firstName} ${guardian.person.lastName}`.trim(),
            smsConsent: guardian.smsConsent,
            emailConsent: guardian.emailConsent,
            consentUpdatedAt: null,
          },
          before,
          changed,
        };
      }
      const fresh = await tx.guardian.update({
        where: { id: guardian.id },
        data: { ...data, consentUpdatedAt: new Date(), consentUpdatedById: caller.sub },
        select: { id: true, smsConsent: true, emailConsent: true, consentUpdatedAt: true },
      });
      return {
        view: {
          guardianId: fresh.id,
          guardianName: `${guardian.person.firstName} ${guardian.person.lastName}`.trim(),
          smsConsent: fresh.smsConsent,
          emailConsent: fresh.emailConsent,
          consentUpdatedAt: fresh.consentUpdatedAt ? fresh.consentUpdatedAt.toISOString() : null,
        },
        before,
        changed,
      };
    });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'CONSENT_UPDATE',
      entity: 'Guardian',
      entityId: guardianId,
      meta: consentMeta(result.changed, dto, result.before),
    });
    return result.view;
  }

  /* ------------------------------- providers ------------------------------- */

  /**
   * GET /notifications/providers — which adapter is live per channel
   * ("semaphore"|"console" / "brevo"|"console"). The compose screen renders
   * the honest "console mode — messages logged, not delivered" banner from
   * this (the same banner the legacy research doc specifies).
   */
  async providers(): Promise<ProvidersView> {
    return {
      sms: getSmsProvider().name,
      email: getEmailProvider().name,
    };
  }

  /* --------------------------- outreach internals --------------------------- */

  /**
   * Template + body resolution for one authored batch. Per the contract: an
   * explicit body overrides the template; a templateKey without an active
   * template for a requested channel is a 400 (an empty send would be a lie).
   */
  private async resolveBatchContent(
    campusId: string,
    dto: CreateBatchDto,
    channels: OutboundChannel[],
  ): Promise<OutreachBatchContent> {
    const wantsSms = channels.includes(OutboundChannel.SMS);
    const wantsEmail = channels.includes(OutboundChannel.EMAIL);
    const vars = dto.vars ?? {};

    let templateSms: string | null = null;
    let templateEmail: string | null = null;
    let templateEmailSubject: string | null = null;
    if (dto.templateKey) {
      const templates = await withTenant(this.prisma, campusId, (tx) =>
        tx.notificationTemplate.findMany({
          where: { campusId, key: dto.templateKey!, active: true },
        }),
      );
      const byChannel = new Map(templates.map((template) => [template.channel, template]));
      if (wantsSms) {
        const template = byChannel.get(OutboundChannel.SMS);
        if (!template) {
          throw new BadRequestException(`No active SMS template for key ${dto.templateKey}.`);
        }
        templateSms = template.body;
      }
      if (wantsEmail) {
        const template = byChannel.get(OutboundChannel.EMAIL);
        if (!template) {
          throw new BadRequestException(`No active EMAIL template for key ${dto.templateKey}.`);
        }
        templateEmail = template.body;
        templateEmailSubject = template.subject;
      }
    }

    if (channels.length === 0) {
      // In-app only: any one body will do — explicit, then SMS, then EMAIL.
      if (!dto.body && dto.templateKey) {
        const templates = await withTenant(this.prisma, campusId, (tx) =>
          tx.notificationTemplate.findMany({
            where: { campusId, key: dto.templateKey!, active: true },
          }),
        );
        const fallback =
          templates.find((t) => t.channel === OutboundChannel.SMS) ??
          templates.find((t) => t.channel === OutboundChannel.EMAIL);
        if (!fallback) {
          throw new BadRequestException(`No active template for key ${dto.templateKey}.`);
        }
        return {
          subject: fallback.subject,
          body: render(fallback.body, vars),
          smsBody: null,
          emailBody: null,
        };
      }
      if (!dto.body) {
        throw new BadRequestException('Provide a body or a templateKey with an active template.');
      }
    }

    const smsBody = wantsSms ? dto.body ?? templateSms ?? null : null;
    const emailBody = wantsEmail ? dto.body ?? templateEmail ?? null : null;
    if ((wantsSms && !smsBody) || (wantsEmail && !emailBody)) {
      throw new BadRequestException('Provide a body or a templateKey with an active template.');
    }

    const subject = dto.subject ?? templateEmailSubject ?? null;
    return {
      subject: subject ? render(subject, vars) : null,
      // In-app-only batches carry neither smsBody nor emailBody — the explicit
      // body (or the template fallback above) is the in-app text.
      body: render(dto.body ?? smsBody ?? emailBody ?? '', vars),
      smsBody: smsBody ? render(smsBody, vars) : null,
      emailBody: emailBody ? render(emailBody, vars) : null,
    };
  }

  /**
   * Send rows in chunks of 25 with Promise.allSettled. Adapters REPORT
   * failures instead of throwing, so the rejected branch here means an
   * unexpected crash — recorded as a FAILED row with the provider's name.
   */
  private async sendRows(
    rows: QueuedRow[],
    sms: SmsProvider,
    email: EmailProvider,
  ): Promise<Map<string, SendOutcome>> {
    const outcomes = new Map<string, SendOutcome>();
    for (const group of chunk(rows, SEND_CHUNK)) {
      const settled = await Promise.allSettled(
        group.map(async (row) => {
          const result =
            row.channel === OutboundChannel.SMS
              ? await sms.send(row.recipient, row.body)
              : await email.send(row.recipient, row.subject ?? '(No subject)', row.body);
          return {
            row,
            result,
            provider: row.channel === OutboundChannel.SMS ? sms.name : email.name,
          };
        }),
      );
      for (let i = 0; i < settled.length; i += 1) {
        const entry = settled[i];
        if (entry.status === 'fulfilled') {
          outcomes.set(group[i].id, {
            ok: entry.value.result.ok,
            provider: entry.value.provider,
            providerMessageId: entry.value.result.providerMessageId,
            error: entry.value.result.error,
          });
        } else {
          outcomes.set(group[i].id, {
            ok: false,
            provider: group[i].channel === OutboundChannel.SMS ? sms.name : email.name,
            error: 'Send attempt failed unexpectedly',
          });
        }
      }
    }
    return outcomes;
  }

  /**
   * Settle one batch: write per-row outcomes (updateMany — a foreign id under
   * RLS is a quiet no-op, never a P2025 that aborts the transaction), then
   * re-derive the counters from the rows and close the batch out.
   */
  private async applyOutcomes(
    campusId: string,
    batchId: string,
    outcomes: Map<string, SendOutcome>,
  ): Promise<BatchSettlement> {
    return withTenant(this.prisma, campusId, async (tx) => {
      for (const [id, outcome] of outcomes) {
        await tx.outboundMessage.updateMany({
          where: { id, batchId, campusId },
          data: outcome.ok
            ? {
                status: OutboundStatus.SENT,
                provider: outcome.provider,
                providerMessageId: outcome.providerMessageId ?? null,
                sentAt: new Date(),
                error: null,
              }
            : {
                status: OutboundStatus.FAILED,
                provider: outcome.provider,
                error: outcome.error ?? 'Send failed',
              },
        });
      }
      return this.settleBatchCounters(tx, batchId);
    });
  }

  /**
   * Re-derive one batch's denormalized counters from its rows and stamp the
   * status. Shared by the batch send path (applyOutcomes) and the flush path.
   */
  private async settleBatchCounters(
    tx: Prisma.TransactionClient,
    batchId: string,
  ): Promise<BatchSettlement> {
    const [sent, failed, total, stillQueued] = await Promise.all([
      tx.outboundMessage.count({ where: { batchId, status: OutboundStatus.SENT } }),
      tx.outboundMessage.count({ where: { batchId, status: OutboundStatus.FAILED } }),
      tx.outboundMessage.count({ where: { batchId } }),
      tx.outboundMessage.count({ where: { batchId, status: OutboundStatus.QUEUED } }),
    ]);
    const status = batchStatus(total, sent, failed, stillQueued);
    await tx.outboundBatch.update({
      where: { id: batchId },
      data: { sent, failed, status, ...(stillQueued === 0 ? { completedAt: new Date() } : {}) },
    });
    return { total, sent, failed, queued: stillQueued, status };
  }
}

/* ------------------------------- helpers ---------------------------------- */

/** The full OutboundBatch row, structurally — findFirst returns exactly this. */
interface OutboundBatchRow {
  id: string;
  campusId: string;
  category: string;
  templateKey: string | null;
  subject: string | null;
  body: string;
  channels: Prisma.JsonValue;
  audience: Prisma.JsonValue;
  total: number;
  sent: number;
  failed: number;
  status: string;
  createdByName: string;
  createdAt: Date;
  completedAt: Date | null;
}

function toTemplateView(template: {
  id: string;
  key: string;
  name: string;
  category: string;
  channel: string;
  subject: string | null;
  body: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}): TemplateView {
  return {
    id: template.id,
    key: template.key,
    name: template.name,
    category: template.category,
    channel: template.channel,
    subject: template.subject,
    body: template.body,
    active: template.active,
    segments: template.channel === 'SMS' ? smsSegments(template.body) : null,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  };
}

function toBatchView(batch: OutboundBatchRow): BatchView {
  return {
    id: batch.id,
    campusId: batch.campusId,
    category: batch.category,
    templateKey: batch.templateKey,
    subject: batch.subject,
    body: batch.body,
    channels: batch.channels,
    audience: batch.audience,
    total: batch.total,
    sent: batch.sent,
    failed: batch.failed,
    status: batch.status,
    createdByName: batch.createdByName,
    createdAt: batch.createdAt.toISOString(),
    completedAt: batch.completedAt ? batch.completedAt.toISOString() : null,
  };
}

function toMessageView(row: {
  id: string;
  batchId: string;
  studentId: string | null;
  studentName: string | null;
  guardianId: string | null;
  channel: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  provider: string | null;
  providerMessageId: string | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}): BatchMessageView {
  return {
    id: row.id,
    batchId: row.batchId,
    studentId: row.studentId,
    studentName: row.studentName,
    guardianId: row.guardianId,
    channel: row.channel,
    recipient: maskRecipient(row.recipient),
    subject: row.subject,
    body: row.body,
    status: row.status,
    provider: row.provider,
    providerMessageId: row.providerMessageId,
    error: row.error,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
