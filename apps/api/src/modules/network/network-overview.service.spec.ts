import { NetworkOverviewService } from './network-overview.service';

/**
 * The §5.5 network-overview aggregate, tested at the boundary withTenant()
 * actually uses — $transaction + the tx client — so the RLS scoping decision
 * is part of what the tests observe (announcements spec convention). The
 * plain client answers ONLY the tenant-less reads (the operator's org lookup
 * and the Campus list, which is the tenant unit); every campus leg must ride
 * its own $transaction with app.tenant_id set. Constructed by hand
 * (materials.spec.ts convention) — no @nestjs/testing, no database.
 */

const CAMPUS_OK = 'campus-ok';
const CAMPUS_BAD = 'campus-bad';

interface Leg {
  students: number;
  faculty: number;
  marks: number;
  presentish: number;
  assessed: number;
  collectedAy: number;
  collectedMonth: number;
  unread: number;
}

const OK_LEG: Leg = {
  students: 120,
  faculty: 14,
  marks: 300,
  presentish: 270,
  assessed: 500_000,
  collectedAy: 380_000,
  collectedMonth: 90_000,
  unread: 42,
};

/** Fails the leg for one campus — a per-campus DB fault, not a global one. */
const BROKEN_CAMPUS = CAMPUS_BAD;

interface Tx {
  campusId: string | null;
  $executeRaw: jest.Mock;
  academicYear: { findMany: jest.Mock };
  student: { count: jest.Mock };
  user: { count: jest.Mock };
  attendanceRecord: { count: jest.Mock };
  assessmentItem: { aggregate: jest.Mock };
  payment: { aggregate: jest.Mock };
  notification: { count: jest.Mock };
}

/** One RLS transaction mock — records which tenant it ran for. */
function makeTx(): Tx {
  const tx = { campusId: null as string | null } as Tx;
  tx.$executeRaw = jest.fn(async (_strings: TemplateStringsArray, campusId: string) => {
    tx.campusId = campusId; // set_config('app.tenant_id', …) ran for this campus
    return 1;
  });
  tx.academicYear = { findMany: jest.fn(async () => []) }; // no AY → honest zeros for fees
  tx.student = { count: jest.fn(async () => requireLeg(tx, () => OK_LEG.students)) };
  tx.user = { count: jest.fn(async () => requireLeg(tx, () => OK_LEG.faculty)) };
  tx.attendanceRecord = {
    count: jest.fn(async (args?: { where?: { status?: unknown } }) =>
      args?.where?.status ? requireLeg(tx, () => OK_LEG.presentish) : requireLeg(tx, () => OK_LEG.marks),
    ),
  };
  tx.assessmentItem = { aggregate: jest.fn(async () => ({ _sum: { amount: null } })) };
  tx.payment = {
    aggregate: jest.fn(async (args?: { where?: { paidAt?: { gte?: Date } } }) => {
      // Month leg (gte = month start) vs AY leg — distinguishable by the bound.
      const gte = args?.where?.paidAt?.gte;
      const isMonthLeg = gte instanceof Date && gte.getUTCDate() === 1;
      return { _sum: { amount: requireLeg(tx, () => (isMonthLeg ? OK_LEG.collectedMonth : OK_LEG.collectedAy)) } };
    }),
  };
  tx.notification = { count: jest.fn(async () => requireLeg(tx, () => OK_LEG.unread)) };
  return tx;
}

/** A campus leg whose tenant session is the broken one throws, others answer. */
function requireLeg(tx: Tx, value: () => number): number {
  if (tx.campusId === BROKEN_CAMPUS) throw new Error('canceling statement due to statement timeout');
  return value();
}

function buildService(campuses: Array<{ id: string; name: string; slug: string }>) {
  const transactions: Tx[] = [];
  const prisma = {
    user: { findUnique: jest.fn(async () => ({ organizationId: null })) },
    campus: {
      findMany: jest.fn(async () =>
        campuses.map((c) => ({ ...c, levelTypes: [] as string[] })),
      ),
    },
    $transaction: jest.fn(async (cb: (tx: Tx) => Promise<unknown>) => {
      const tx = makeTx();
      transactions.push(tx);
      return cb(tx);
    }),
  };
  const service = new NetworkOverviewService(prisma as never);
  return { service, prisma, transactions };
}

describe('NetworkOverviewService (§5.5 cross-campus aggregate)', () => {
  it('keeps RLS intact: one tenant transaction per campus, campus list read tenant-less, per-campus merge', async () => {
    const { service, prisma, transactions } = buildService([
      { id: CAMPUS_OK, name: 'North Campus', slug: 'north' },
      { id: CAMPUS_BAD, name: 'South Campus', slug: 'south' },
    ]);

    const res = await service.overview({ sub: 'boss-1' } as never);

    // Campus list came from the PLAIN client (Campus is the tenant unit)…
    expect(prisma.campus.findMany).toHaveBeenCalledTimes(1);
    // …and every campus figure rode its own tenant session with app.tenant_id.
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(transactions.map((t) => t.$executeRaw.mock.calls[0]?.[1]).sort()).toEqual(
      [CAMPUS_BAD, CAMPUS_OK].sort(),
    );

    const okRow = res.campuses.find((r) => r.id === CAMPUS_OK);
    expect(okRow).toMatchObject({
      ok: true,
      activeStudents: OK_LEG.students,
      facultyCount: OK_LEG.faculty,
      attendanceWeekRatePct: 90, // 270 present+late of 300 marks
      attendanceWeekMarks: OK_LEG.marks,
      outstandingFeesTotal: 0, // no academic year → honest zeros
      collectedThisMonthTotal: OK_LEG.collectedMonth,
      unreadNotifications: OK_LEG.unread,
    });
    // Totals sum the healthy rows only — the broken campus is never zeroed in.
    expect(res.totals.activeStudents).toBe(OK_LEG.students);
    expect(res.totals.facultyCount).toBe(OK_LEG.faculty);
  });

  it('isolates a failing campus: row reports ok:false + error, response still resolves', async () => {
    const { service } = buildService([
      { id: CAMPUS_BAD, name: 'South Campus', slug: 'south' },
      { id: CAMPUS_OK, name: 'North Campus', slug: 'north' },
    ]);

    const res = await service.overview({ sub: 'boss-1' } as never); // must NOT throw

    expect(res.campusesErrored).toBe(1);
    const badRow = res.campuses.find((r) => r.id === CAMPUS_BAD);
    expect(badRow?.ok).toBe(false);
    expect(badRow?.error).toMatch(/statement timeout/);
    // Healthy row unaffected; totals exclude the failed leg.
    expect(res.campuses.find((r) => r.id === CAMPUS_OK)?.ok).toBe(true);
    expect(res.totals.activeStudents).toBe(OK_LEG.students);
    expect(res.totals.attendanceWeekRatePct).toBe(90);
  });

  it('caches in memory for 60s and reports an honest cacheAge', async () => {
    const { service, prisma } = buildService([
      { id: CAMPUS_OK, name: 'North Campus', slug: 'north' },
    ]);

    const first = await service.overview({ sub: 'boss-1' } as never);
    expect(first.cached).toBe(false);
    expect(first.cacheAgeSeconds).toBe(0);

    const second = await service.overview({ sub: 'boss-1' } as never);
    expect(second.cached).toBe(true);
    expect(second.cacheAgeSeconds).toBeLessThan(60);
    expect(second.generatedAt).toBe(first.generatedAt); // the SAME payload…
    expect(prisma.campus.findMany).toHaveBeenCalledTimes(1); // …no second fan-out
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
