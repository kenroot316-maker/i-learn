import { CampusPulseService, assembleAttendanceSeries, gradeBucketKey, monthlyCollections } from './campus-pulse';
import { isoDay } from './academic.util';

/**
 * Campus Pulse unit tests — ported from the legacy AASS spec onto this repo's
 * service spec style (materials.spec.ts convention): the service is
 * constructed by hand against a prisma double where withTenant() runs its fn
 * on the same mock tx. No database, no @nestjs/testing. The contract pins:
 *  - the wire shape the dashboard cards read (enrollment rollup, attendance
 *    series with the overview's present÷marked rate, Manila-month collection
 *    buckets, DepEd grade-bucket distribution),
 *  - the boundary cases (75/80/85/90 bucket edges, month spillover at the
 *    Manila day boundary, rate null when nothing is marked),
 *  - the accreditor-pack CSV's sectioned body.
 */

const CAMPUS_ID = 'cmp-hr-main';

const YEAR = {
  id: 'yr-2627',
  code: '2026-2027',
  startsAt: new Date('2026-06-01T00:00:00.000Z'),
  endsAt: new Date('2027-03-31T00:00:00.000Z'),
};

/** A prisma double where withTenant() runs its fn against the same mock tx. */
function mockPrisma(overrides: Record<string, unknown>) {
  const tx = {
    $executeRaw: async () => 0,
    academicYear: { findMany: async () => [] },
    term: { findMany: async () => [] },
    section: { findMany: async () => [] },
    enrollment: { findMany: async () => [] },
    attendanceRecord: { groupBy: async () => [] },
    payment: {
      findMany: async () => [],
      aggregate: async () => ({ _sum: { amount: null } }),
    },
    assessment: { findMany: async () => [] },
    grade: { findMany: async () => [] },
    campus: { findUnique: async () => ({ name: 'HR Main Campus' }) },
    ...overrides,
  };
  return {
    $transaction: (fn: (t: unknown) => unknown) => Promise.resolve(fn(tx)),
  } as never;
}

function serviceWith(overrides: Record<string, unknown>) {
  return new CampusPulseService(mockPrisma(overrides));
}

/* ------------------------------ grade buckets ------------------------------ */

describe('gradeBucketKey — the DO 8 s. 2015 edges', () => {
  it.each([
    [90, 'outstanding'],
    [100, 'outstanding'],
    [89.99, 'vs'],
    [85, 'vs'],
    [84.9, 'satisfactory'],
    [80, 'satisfactory'],
    [79.5, 'fairly'],
    [75, 'fairly'],
    [74.99, 'dnme'],
    [60, 'dnme'],
  ])('transmuted %s → %s', (grade, expected) => {
    expect(gradeBucketKey(grade)).toBe(expected);
  });
});

/* --------------------------- attendance series ----------------------------- */

describe('assembleAttendanceSeries', () => {
  it('rolls date/status counts into ascending days with the overview rate', () => {
    const series = assembleAttendanceSeries([
      { date: new Date('2026-10-20T00:00:00.000Z'), status: 'PRESENT', count: 18 },
      { date: new Date('2026-10-20T00:00:00.000Z'), status: 'ABSENT', count: 2 },
      { date: new Date('2026-10-19T00:00:00.000Z'), status: 'LATE', count: 4 },
    ]);
    expect(series).toHaveLength(2);
    expect(series[0].date).toBe('2026-10-19');
    expect(series[0].marked).toBe(4);
    expect(series[0].rate).toBe(0); // Late does not count toward presence
    expect(series[1].date).toBe('2026-10-20');
    expect(series[1].present).toBe(18);
    expect(series[1].marked).toBe(20);
    expect(series[1].rate).toBe(90); // 18/20 → the one-decimal overview formula
  });

  it('returns an empty series when nothing was marked', () => {
    expect(assembleAttendanceSeries([])).toEqual([]);
  });
});

/* --------------------------- monthly collections ---------------------------- */

describe('monthlyCollections — Manila month buckets', () => {
  it('places a payment in the Manila month its paidAt falls in', () => {
    // 2026-10-01T00:30Z is already Oct 1 in Manila (UTC+8) → October bucket.
    const earlyUtc = new Date('2026-10-01T00:30:00.000Z');
    // 2026-09-30T16:00Z is Manila Oct 1 00:00 → October, NOT September.
    const manilaNextDay = new Date('2026-09-30T16:00:00.000Z');
    const months = monthlyCollections(
      [
        { amount: 100, paidAt: earlyUtc },
        { amount: 250.5, paidAt: manilaNextDay },
      ],
      2,
      new Date('2026-10-15T04:00:00.000Z'),
    );
    expect(months.map((m) => m.label)).toEqual(['2026-09', '2026-10']);
    expect(months[0]).toMatchObject({ collected: 0, count: 0 });
    expect(months[1].collected).toBe(350.5);
    expect(months[1].count).toBe(2);
  });

  it('ignores payments older than the requested window', () => {
    const months = monthlyCollections([{ amount: 999, paidAt: new Date('2026-01-01T00:00:00.000Z') }], 2, new Date('2026-10-15T04:00:00.000Z'));
    expect(months.every((m) => m.collected === 0)).toBe(true);
  });
});

/* --------------------------------- pulse() --------------------------------- */

describe('CampusPulseService.pulse — the wire contract', () => {
  it('rolls sections+enrollments into per-level health rows', async () => {
    const svc = serviceWith({
      academicYear: { findMany: async () => [YEAR] },
      term: { findMany: async () => [{ id: 't1' }] },
      section: {
        findMany: async () => [
          { id: 's1', gradeLevel: 'G7', levelType: 'JHS', capacity: 40 },
          { id: 's2', gradeLevel: 'G7', levelType: 'JHS', capacity: 40 },
          { id: 's3', gradeLevel: 'G8', levelType: 'JHS', capacity: 45 },
        ],
      },
      enrollment: {
        findMany: async () => [
          { sectionId: 's1', status: 'ENROLLED' },
          { sectionId: 's1', status: 'ENROLLED' },
          { sectionId: 's2', status: 'ENROLLED' },
          { sectionId: 's2', status: 'DROPPED' },
          { sectionId: 's3', status: 'ENROLLED' },
          { sectionId: 'ghost', status: 'ENROLLED' },
        ],
      },
    });
    const pulse = await svc.pulse(CAMPUS_ID);
    expect(pulse.enrollment.totalEnrolled).toBe(4); // dropped + ghost excluded
    expect(pulse.enrollment.totalCapacity).toBe(125);
    expect(pulse.enrollment.fillRate).toBe(3.2);
    expect(pulse.enrollment.levels).toEqual([
      { levelType: 'JHS', gradeLevel: 'G7', sections: 2, capacity: 80, enrolled: 3 },
      { levelType: 'JHS', gradeLevel: 'G8', sections: 1, capacity: 45, enrolled: 1 },
    ]);
  });

  it('builds the attendance series, month buckets, receivables and grade distribution', async () => {
    const svc = serviceWith({
      academicYear: { findMany: async () => [YEAR] },
      term: { findMany: async () => [{ id: 't1' }, { id: 't2' }] },
      attendanceRecord: {
        groupBy: async () => [
          { date: new Date('2026-10-19T00:00:00.000Z'), status: 'PRESENT', _count: { _all: 30 } },
          { date: new Date('2026-10-19T00:00:00.000Z'), status: 'ABSENT', _count: { _all: 5 } },
        ],
      },
      payment: {
        findMany: async () => [{ amount: 1200, paidAt: new Date('2026-10-05T02:00:00.000Z') }],
        aggregate: async () => ({ _sum: { amount: 8000 } }),
      },
      assessment: { findMany: async () => [{ total: 10000 }, { total: 4000 }] },
      grade: {
        findMany: async () => [{ transmuted: 92 }, { transmuted: 88 }, { transmuted: 74 }, { transmuted: 75 }],
      },
    });
    const pulse = await svc.pulse(CAMPUS_ID, undefined, undefined, new Date('2026-10-15T04:00:00.000Z'));
    expect(pulse.attendance.series).toHaveLength(1);
    expect(pulse.attendance.series[0]).toMatchObject({ date: '2026-10-19', present: 30, marked: 35, rate: 85.7 });
    expect(pulse.finance.months.at(-1)?.collected).toBe(1200);
    expect(pulse.finance.receivables).toBe(6000); // 14000 − 8000
    expect(pulse.grades.finalCount).toBe(4);
    expect(pulse.grades.failingPct).toBe(25);
    expect(pulse.grades.distribution).toEqual([
      { key: 'outstanding', label: '90–100 · Outstanding', count: 1 },
      { key: 'vs', label: '85–89 · Very Satisfactory', count: 1 },
      { key: 'satisfactory', label: '80–84 · Satisfactory', count: 0 },
      { key: 'fairly', label: '75–79 · Fairly Satisfactory', count: 1 },
      { key: 'dnme', label: 'Below 75 · Did Not Meet Expectations', count: 1 },
    ]);
  });

  it('is honest on an empty campus — null rates, zero buckets, no NaN', async () => {
    const svc = serviceWith({});
    const pulse = await svc.pulse(CAMPUS_ID);
    expect(pulse.enrollment.totalEnrolled).toBe(0);
    expect(pulse.enrollment.fillRate).toBeNull();
    expect(pulse.attendance.series).toEqual([]);
    expect(pulse.grades.finalCount).toBe(0);
    expect(pulse.grades.failingPct).toBeNull();
    expect(pulse.finance.months).toHaveLength(6);
    expect(JSON.stringify(pulse)).not.toContain('NaN');
  });
});

/* ---------------------------------- csv ----------------------------------- */

describe('CampusPulseService.csv — the accreditor pack', () => {
  it('emits the four sectioned blocks with a dated header', async () => {
    const svc = serviceWith({
      academicYear: { findMany: async () => [YEAR] },
      term: { findMany: async () => [{ id: 't1' }] },
      section: { findMany: async () => [{ id: 's1', gradeLevel: 'G7', levelType: 'JHS', capacity: 40 }] },
      enrollment: { findMany: async () => [{ sectionId: 's1', status: 'ENROLLED' }] },
      attendanceRecord: {
        groupBy: async () => [
          { date: new Date('2026-10-19T00:00:00.000Z'), status: 'PRESENT', _count: { _all: 10 } },
        ],
      },
      payment: {
        findMany: async () => [{ amount: 500, paidAt: new Date('2026-10-05T02:00:00.000Z') }],
        aggregate: async () => ({ _sum: { amount: 0 } }),
      },
      assessment: { findMany: async () => [{ total: 5000 }] },
      grade: { findMany: async () => [{ transmuted: 95 }] },
    });
    const context = await svc.csv(CAMPUS_ID);
    expect(context.filename).toMatch(/^CampusPulse_HR-Main-Campus_\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = context.body.split('\n');
    expect(lines[0]).toContain('# Campus Pulse — HR Main Campus — generated ');
    expect(lines.filter((l) => l.startsWith('# ENROLLMENT HEALTH'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('# ATTENDANCE TREND'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('# COLLECTIONS'))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('# FINAL GRADE DISTRIBUTION'))).toHaveLength(1);
    expect(context.body).toContain('JHS,G7,1,40,1');
    expect(context.body).toContain('2026-10-19,10,0,0,0,10,100');
    expect(context.body).toContain('Outstanding,1');
    expect(context.body).toContain('RECEIVABLES_PHP,5000');
  });
});

/* sanity: the date-only convention stays intact through isoDay */
describe('isoDay guard', () => {
  it('renders date-only values as YYYY-MM-DD', () => {
    expect(isoDay(new Date('2026-10-20T00:00:00.000Z'))).toBe('2026-10-20');
  });
});
