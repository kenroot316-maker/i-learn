import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';

/** Payload for one governance audit entry (one per mutating endpoint call). */
export interface AuditEntry {
  /** Null = network-wide event; set = campus-scoped event (RLS-checked write). */
  campusId?: string | null;
  /** Immutable organization scope captured when the event is written. */
  organizationId?: string | null;
  userId: string;
  actorName: string;
  action: string;
  entity: string;
  entityId?: string | null;
  meta?: Record<string, unknown>;
}

export interface AuditFilters {
  campusId?: string;
  entity?: string;
  action?: string;
  q?: string;
  limit?: number;
}

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
/** Ceiling on a single CSV export — a spreadsheet, not a data-warehouse dump. */
export const EXPORT_LIMIT = 5000;

/** Stable newest-first ordering, including rows with identical timestamps. */
export function compareAuditRows<T extends { createdAt: Date; id: string }>(a: T, b: T): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  return byTime || b.id.localeCompare(a.id);
}

/**
 * Governance audit trail (docs/04 M-governance). Writes are RLS-aware:
 * network rows (campusId null) are written outside tenant scope, campus rows
 * inside withTenant(). Reads union per-campus scopes for network-level roles —
 * AuditLog carries FORCE RLS with a "campusId IS NULL OR = tenant" policy, so
 * a plain (tenant-less) query only ever sees the network rows.
 *
 * META CONVENTION (before/after) — mutations are encouraged to record what
 * changed as `meta: { before: {...}, after: {...}, ...otherContext }`. The
 * admin audit drawer renders those two keys as a side-by-side diff instead of
 * raw JSON; anything else stays a JSON view. Not every action has a natural
 * pair (a create has no `before`), so both keys are optional — but when a
 * writer HAS both, it should send both.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Record a mutation. Never throws into the caller's response path on its own — call and await normally so failures surface. */
  async write(entry: AuditEntry): Promise<void> {
    const campusId = entry.campusId ?? null;
    const baseData = {
      campusId,
      userId: entry.userId,
      actorName: entry.actorName,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      meta: entry.meta ? (entry.meta as Prisma.InputJsonValue) : undefined,
    };

    if (campusId) {
      // Lock the campus row and insert the audit record in the same tenant
      // transaction. A concurrent campus transfer cannot change the snapshot
      // between the ownership read and the event write.
      await withTenant(this.prisma, campusId, async (tx) => {
        const rows = await tx.$queryRaw<Array<{ organizationId: string }>>`
          SELECT "organizationId"
            FROM "Campus"
           WHERE "id" = ${campusId}
           FOR SHARE
        `;
        if (!rows.length) throw new ForbiddenException('Audit campus no longer exists.');
        await tx.auditLog.create({
          data: { ...baseData, organizationId: entry.organizationId ?? rows[0].organizationId },
        });
      });
      return;
    }

    // Network events use the same lock-and-insert pattern for the actor.
    // This prevents a concurrent organization reassignment from reclassifying
    // the event while its organization snapshot is being captured.
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ organizationId: string | null }>>`
        SELECT "organizationId"
          FROM "User"
         WHERE "id" = ${entry.userId}
         FOR SHARE
      `;
      if (!rows.length) throw new ForbiddenException('Audit actor no longer exists.');
      await tx.auditLog.create({
        data: { ...baseData, organizationId: entry.organizationId ?? rows[0].organizationId },
      });
    });
  }

  /**
   * Audit rows visible to the caller:
   * - CAMPUS_ADMIN / PRINCIPAL: strictly own-campus rows (x-tenant-id header,
   *   falling back to the JWT campus claim). PRINCIPAL joins here (C5): the
   *   principal signs off on what the campus actually did, so the trail they
   *   audit is their own campus's — never the network's.
   * - SUPER_ADMIN / HR_OFFICER: campus and network rows belonging to the caller's
   *   organization at event time. The transaction-local organization GUC allows
   *   RLS to expose those historical rows without widening tenant-scoped reads.
   *   Legacy network rows fall back to the actor's current organization.
   */
  async readVisible(
    caller: AuthUser,
    filters: AuditFilters = {},
    /** The export raises the ceiling — the list feed keeps MAX_LIMIT. */
    ceiling: number = MAX_LIMIT,
  ): Promise<
    Array<{
      id: string;
      campusId: string | null;
      actorName: string;
      action: string;
      entity: string;
      entityId: string | null;
      meta: Prisma.JsonValue | null;
      createdAt: Date;
    }>
  > {
    // The caller's limit is a floor-guarded request, never above `ceiling`:
    // the list endpoint caps at 500 so an interactive feed cannot be walked,
    // while the CSV export raises the same clamp to EXPORT_LIMIT — the cap
    // named in the contract (C5), which a smaller MAX_LIMIT would silently
    // override and make unreachable.
    const take = Math.min(Math.max(filters.limit ?? DEFAULT_LIMIT, 1), ceiling);
    const where: Prisma.AuditLogWhereInput = {};
    if (filters.entity) where.entity = { contains: filters.entity, mode: 'insensitive' };
    if (filters.action) where.action = { contains: filters.action, mode: 'insensitive' };
    if (filters.q) {
      where.OR = [
        { actorName: { contains: filters.q, mode: 'insensitive' } },
        { action: { contains: filters.q, mode: 'insensitive' } },
        { entity: { contains: filters.q, mode: 'insensitive' } },
      ];
    }
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

    if (caller.role === 'CAMPUS_ADMIN' || caller.role === 'PRINCIPAL') {
      const own = tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;
      if (!own) return [];
      // AuditLog carries FORCE RLS: a tenant-less plain query sees only the
      // network rows (campusId null), so the campus-scoped read MUST run inside
      // withTenant or the principal/admin would see an empty feed — the scope
      // was right, the session var was missing.
      return withTenant(this.prisma, own, (tx) =>
        tx.auditLog.findMany({ where: { ...where, campusId: own }, orderBy, take }),
      );
    }

    // Network-level roles (SUPER_ADMIN, HR_OFFICER) are still bounded by
    // their organization. A missing organization assignment must fail closed;
    // it must never turn a network feed into a cross-organization data export.
    const callerAccount = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: { organizationId: true },
    });
    const organizationId = callerAccount?.organizationId;
    if (!organizationId) {
      throw new ForbiddenException('Your network account is not assigned to an organization.');
    }

    if (filters.campusId) {
      // A campus may have moved organizations. An explicit campus filter must
      // follow the same event-time ownership rule as the unfiltered network
      // feed, not current Campus.organizationId. This also prevents the new
      // organization from inheriting the former organization's audit history.
      return this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
        return tx.auditLog.findMany({
          where: {
            AND: [
              where,
              { campusId: filters.campusId },
              { organizationId },
            ],
          },
          orderBy,
          take,
        });
      });
    }
    // Scope campus AND network history by the organization captured when the
    // event was written. This intentionally preserves a former organization's
    // audit trail after a campus is transferred; current Campus ownership must
    // not reclassify historical events.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
      return tx.auditLog.findMany({
        where: {
          AND: [
            where,
            {
              OR: [
                { organizationId },
                // Compatibility for legacy network rows not yet backfilled.
                { organizationId: null, campusId: null, actor: { is: { organizationId } } },
              ],
            },
          ],
        },
        orderBy,
        take,
      });
    });
  }
}

/* -------------------------------------------------------------------------- */
/* CSV export — a pure builder so the escaping rules are unit-testable         */
/* -------------------------------------------------------------------------- */

/** One flattened audit row as the CSV sees it (dates already ISO strings). */
export interface AuditCsvRow {
  id: string;
  createdAt: string;
  campusId: string | null;
  actorName: string;
  action: string;
  entity: string;
  entityId: string | null;
  meta: Prisma.JsonValue | null;
}

/**
 * RFC 4180 field escaping: wrap a field in double quotes when it carries a
 * comma, quote, CR or LF, and double the quotes inside. Everything else goes
 * through verbatim — so a plain id or timestamp never gains bytes it didn't
 * have. Applied per-field by `auditToCsv`, never to a whole line.
 */
export function escapeCsvField(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // CSV quoting protects row structure; this prefix keeps user-controlled
  // formula-like values inert when the export is opened in spreadsheet software.
  if (/^[\\t\\r ]*[=+\\-@]/.test(text)) text = `'${text}`;
  return /[",\\n\\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The audit feed as CSV, newest first (the same order the JSON feed ships).
 * Meta is embedded as compact JSON in one quoted cell — a spreadsheet user can
 * still read it, and nothing is lost on the way out. The caller is responsible
 * for the row cap (EXPORT_LIMIT); the builder renders whatever it is handed.
 */
export function auditToCsv(rows: AuditCsvRow[]): string {
  const header = [
    'id',
    'timestamp',
    'campusId',
    'actor',
    'action',
    'entity',
    'entityId',
    'meta',
  ];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.createdAt,
        row.campusId ?? '',
        row.actorName,
        row.action,
        row.entity,
        row.entityId ?? '',
        row.meta === null || row.meta === undefined ? '' : JSON.stringify(row.meta),
      ]
        .map(escapeCsvField)
        .join(','),
    );
  }
  // Trailing CRLF per RFC 4180 — Excel's importer expects the final terminator.
  return lines.join('\r\n') + '\r\n';
}
