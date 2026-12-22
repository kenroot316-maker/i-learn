import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from './audit.service';

/**
 * The readVisible() organization fence (Re-audit #78), tested at the boundary
 * withTenant() actually uses — $transaction + the tx client — so the RLS
 * scoping decision is part of what the tests observe (network-overview spec
 * convention: constructed by hand, no @nestjs/testing, no database). The
 * plain client answers only the tenant-less reads (the caller's org lookup,
 * the Campus enumeration and the network rows); every campus leg rides its
 * own tenant transaction.
 */

const ORG_ID = 'org-main';
const CAMPUS_IN = 'campus-in';
const CAMPUS_OUT = 'campus-out';

interface AuditRow {
  id: string;
  campusId: string | null;
  actorName: string;
  action: string;
  entity: string;
  entityId: string | null;
  meta: null;
  createdAt: Date;
}

function auditRow(overrides: Partial<AuditRow> = {}): AuditRow {
  return {
    id: 'log-1',
    campusId: CAMPUS_IN,
    actorName: 'Admin Person',
    action: 'user.password_reset',
    entity: 'User',
    entityId: 'user-2',
    meta: null,
    createdAt: new Date('2026-10-15T02:00:00Z'),
    ...overrides,
  };
}

interface Tx {
  campusId: string | null;
  $executeRaw: jest.Mock;
  auditLog: { findMany: jest.Mock };
}

/** One RLS transaction mock — records which tenant it ran for. */
function makeTx(campusRows: AuditRow[]): Tx {
  const tx = { campusId: null as string | null } as Tx;
  tx.$executeRaw = jest.fn(async (_strings: TemplateStringsArray, tenant: string) => {
    tx.campusId = tenant; // set_config('app.tenant_id', …) ran for this campus
    return 1;
  });
  tx.auditLog = { findMany: jest.fn(async () => campusRows) };
  return tx;
}

function buildService(opts: {
  /** The caller's organizationId from the DB (null = un-org-bound caller). */
  organizationId: string | null;
  /** Campus ids the (possibly org-clamped) enumeration returns. */
  campuses: string[];
  /** Rows a tenant-scoped campus leg answers. */
  campusRows: AuditRow[];
  /** Rows the plain client answers (network rows, campusId null). */
  networkRows?: AuditRow[];
}) {
  const transactions: Tx[] = [];
  const campus: Record<string, jest.Mock> = {
    findMany: jest.fn(async () => opts.campuses.map((id) => ({ id }))),
  };
  const prisma = {
    user: { findUnique: jest.fn(async () => ({ organizationId: opts.organizationId })) },
    campus,
    auditLog: { findMany: jest.fn(async () => opts.networkRows ?? []) },
    $transaction: jest.fn(async (cb: (tx: Tx) => Promise<unknown>) => {
      const tx = makeTx(opts.campusRows);
      transactions.push(tx);
      return cb(tx);
    }),
  };
  const service = new AuditService(prisma as never);
  return { service, prisma, transactions };
}

const SA: AuthUser = {
  sub: 'sa-1',
  email: 'sa@aass.local',
  role: 'SUPER_ADMIN',
  campusId: null,
  name: 'Super Admin',
};

describe('AuditService.readVisible — the network-branch organization fence (Re-audit #78)', () => {
  it('an org-bound SUPER_ADMIN enumerates only its own org’s campuses', async () => {
    const { service, prisma } = buildService({
      organizationId: ORG_ID,
      campuses: [CAMPUS_IN],
      campusRows: [auditRow()],
    });

    await service.readVisible(SA);

    const args = prisma.campus.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ organizationId: ORG_ID });
    expect(args.select).toEqual({ id: true });
    // The org lookup rides the plain client (the caller, not a tenant row).
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'sa-1' },
      select: { organizationId: true },
    });
  });

  it('keeps the unfiltered enumeration for an un-org-bound caller (behavior unchanged)', async () => {
    const { service, prisma } = buildService({
      organizationId: null,
      campuses: [CAMPUS_IN, CAMPUS_OUT],
      campusRows: [auditRow()],
    });

    await service.readVisible(SA);

    const args = prisma.campus.findMany.mock.calls[0][0];
    expect(args.where).toBeUndefined();
  });

  it('a campusId inside the org returns that campus’s rows through a tenant session', async () => {
    const row = auditRow({ id: 'log-in', action: 'announcement.published' });
    const { service, prisma, transactions } = buildService({
      organizationId: ORG_ID,
      campuses: [CAMPUS_IN],
      campusRows: [row],
    });

    const rows = await service.readVisible(SA, { campusId: CAMPUS_IN });

    expect(rows).toEqual([row]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transactions[0].campusId).toBe(CAMPUS_IN);
    expect(transactions[0].auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ campusId: CAMPUS_IN }) }),
    );
  });

  it('a campusId outside the org fails closed to an empty result — no tenant session, no rows', async () => {
    const { service, prisma, transactions } = buildService({
      organizationId: ORG_ID,
      campuses: [CAMPUS_IN],
      campusRows: [],
    });

    const rows = await service.readVisible(SA, { campusId: CAMPUS_OUT });

    expect(rows).toEqual([]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(transactions).toHaveLength(0);
  });

  it('still unions network rows (campusId null) with the org’s campus rows, newest first', async () => {
    const campusRow = auditRow({ id: 'log-campus', createdAt: new Date('2026-10-15T02:00:00Z') });
    const networkRow = auditRow({
      id: 'log-network',
      campusId: null,
      createdAt: new Date('2026-10-16T02:00:00Z'),
    });
    const { service, prisma } = buildService({
      organizationId: ORG_ID,
      campuses: [CAMPUS_IN],
      campusRows: [campusRow],
      networkRows: [networkRow],
    });

    const rows = await service.readVisible(SA);

    expect(rows.map((r) => r.id)).toEqual(['log-network', 'log-campus']);
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ campusId: null }) }),
    );
  });
});

describe('AuditService.readVisible — CAMPUS_ADMIN / PRINCIPAL branch (unchanged by Re-audit #78)', () => {
  it('a CAMPUS_ADMIN sees strictly own-campus rows — no org lookup, no campus enumeration', async () => {
    const row = auditRow({ id: 'log-own' });
    const { service, prisma, transactions } = buildService({
      organizationId: null,
      campuses: [],
      campusRows: [row],
    });
    const admin: AuthUser = {
      sub: 'admin-1',
      email: 'ca@aass.local',
      role: 'CAMPUS_ADMIN',
      campusId: CAMPUS_IN,
    };

    const rows = await service.readVisible(admin);

    expect(rows).toEqual([row]);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
    expect(transactions[0].campusId).toBe(CAMPUS_IN);
    expect(transactions[0].auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ campusId: CAMPUS_IN }) }),
    );
  });

  it('a PRINCIPAL joins the same own-campus branch (C5)', async () => {
    const row = auditRow({ id: 'log-own', action: 'grade.updated' });
    const { service, prisma } = buildService({
      organizationId: null,
      campuses: [],
      campusRows: [row],
    });
    const principal: AuthUser = {
      sub: 'principal-1',
      email: 'p@aass.local',
      role: 'PRINCIPAL',
      campusId: CAMPUS_IN,
    };

    const rows = await service.readVisible(principal);

    expect(rows).toEqual([row]);
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
  });

  it('a campus role with no campus anywhere yields an empty feed', async () => {
    const { service, prisma } = buildService({
      organizationId: null,
      campuses: [],
      campusRows: [],
    });
    const admin: AuthUser = { sub: 'admin-1', email: 'ca@aass.local', role: 'CAMPUS_ADMIN' };

    expect(await service.readVisible(admin)).toEqual([]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
