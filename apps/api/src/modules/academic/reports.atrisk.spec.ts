import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { today } from './academic.util';
import {
  AT_RISK_ATTENDANCE_THRESHOLD,
  AT_RISK_GRADE_MARK,
  AtRiskService,
  compareAtRiskRows,
  type AtRiskRow,
} from './reports.atrisk';

/**
 * The Track C C-b at-risk watchlist (item #13) against a
 * transaction-boundary mock — the way withTenant() consumes PrismaService
 * (enrollment.periods.service spec pattern), so the RLS/tenant plumbing
 * stays out of these assertions.
 *
 * Fixtures: section Amethyst (G7, hr-main) with Carlo (failing Math + thin
 * attendance), Bea (passing) and Maria (passing but absent-heavy). The
 * contract pins the wire shape, the locked-vs-current basis, the 75/85
 * boundaries (grades are DepEd transmuted; attendance is the shared native
 * percent figure) and the most-severe-first sort.
 */

const SECTION = {
  id: 'sec-amethyst',
  name: 'Amethyst',
  gradeLevel: 'G7',
  campus: { name: 'HR Main Campus', slug: 'hr-main' },
};

const termQ1 = {
  id: 'term-q1',
  code: 'Q1',
  startsAt: new Date('2026-06-01T00:00:00.000Z'),
  endsAt: new Date('2026-08-14T00:00:00.000Z'),
};
const termQ2 = {
  id: 'term-q2',
  code: 'Q2',
  startsAt: new Date('2026-08-15T00:00:00.000Z'),
  endsAt: new Date('2026-10-30T00:00:00.000Z'),
};

const enr = (
  id: string,
  studentId: string,
  firstName: string,
  lastName: string,
  lrn: string | null,
) => ({
  id,
  student: { id: studentId, lrn, person: { firstName, lastName, middleName: null } },
});

const enrCarlo = enr('enr-carlo', 'stu-carlo', 'Carlo', 'Dela Cruz', '136500000001');
const enrBea = enr('enr-bea', 'stu-bea', 'Bea', 'Santos', '136500000002');
const enrMaria = enr('enr-maria', 'stu-maria', 'Maria', 'Reyes', '136500000003');

const mark = (status: string, count: number) =>
  Array.from({ length: count }, () => ({ enrollmentId: 'enr-maria', status, date: today() }));

interface AtRiskTxOverrides {
  enrollments?: unknown[];
  lockedProbe?: unknown;
  lockedTermRows?: unknown[];
  gradedTermRows?: unknown[];
  finals?: unknown[];
  records?: unknown[];
  loadTerm?: unknown;
}

/**
 * The service's grade reads are told apart by their where clause: the FINAL
 * flag query filters on component, the locked-term listing on lockedAt, and
 * the graded-term listing is the plain fallback.
 */
function buildTx(over: AtRiskTxOverrides = {}) {
  const gradeFindMany = jest.fn((args: { where: { component?: string; lockedAt?: unknown } }) => {
    if (args.where.component === 'FINAL') return Promise.resolve(over.finals ?? []);
    if (args.where.lockedAt) return Promise.resolve(over.lockedTermRows ?? []);
    return Promise.resolve(over.gradedTermRows ?? []);
  });
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    section: { findUnique: jest.fn().mockResolvedValue(SECTION) },
    enrollment: { findMany: jest.fn().mockResolvedValue(over.enrollments ?? []) },
    grade: {
      findFirst: jest.fn().mockResolvedValue(over.lockedProbe ?? null),
      findMany: gradeFindMany,
    },
    attendanceRecord: { findMany: jest.fn().mockResolvedValue(over.records ?? []) },
    sectionSubject: {
      findFirst: jest.fn().mockResolvedValue(over.loadTerm ? { term: over.loadTerm } : null),
    },
    term: { findUnique: jest.fn() },
  } as unknown as Prisma.TransactionClient;
}

async function buildService(tx: Prisma.TransactionClient) {
  const prismaMock = {
    $transaction: (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  const moduleRef = await Test.createTestingModule({
    providers: [AtRiskService],
  })
    .useMocker((token) => (token === PrismaService ? prismaMock : jest.fn()))
    .compile();
  return moduleRef.get(AtRiskService);
}

describe('AtRiskService — the Track C C-b watchlist', () => {
  it('flags grade-only risk: FINAL transmuted below 75, with the frozen wire shape', async () => {
    const tx = buildTx({
      enrollments: [enrCarlo, enrBea],
      gradedTermRows: [{ term: termQ2 }],
      finals: [
        {
          enrollmentId: 'enr-carlo',
          transmuted: 72,
          subject: { code: 'MAT-G7', name: 'Mathematics 7' },
        },
        {
          // Bea passes everything — she must not appear.
          enrollmentId: 'enr-bea',
          transmuted: 88,
          subject: { code: 'MAT-G7', name: 'Mathematics 7' },
        },
      ],
      records: [],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    // The FROZEN C-b response shape — exactly these top-level keys.
    expect(Object.keys(report)).toEqual(['sectionId', 'termId', 'basis', 'rows']);
    expect(report.sectionId).toBe('sec-amethyst');
    expect(report.termId).toBe('term-q2');
    expect(report.basis).toBe('current');
    expect(report.rows).toHaveLength(1);
    const row = report.rows[0];
    expect(Object.keys(row)).toEqual([
      'studentId',
      'name',
      'lrn',
      'gradeLevel',
      'gradeFlags',
      'attendance',
      'reasons',
    ]);
    expect(row.studentId).toBe('stu-carlo');
    expect(row.name).toBe('Dela Cruz, Carlo');
    expect(row.lrn).toBe('136500000001');
    expect(row.gradeLevel).toBe('G7');
    expect(row.gradeFlags).toEqual([
      { subjectCode: 'MAT-G7', subjectName: 'Mathematics 7', final: 72 },
    ]);
    expect(row.attendance).toBeNull();
    expect(row.reasons).toEqual(['GRADES']);
  });

  it('flags attendance-only risk with the SHARED month-window formula (EXCUSED neutral)', async () => {
    const tx = buildTx({
      enrollments: [enrMaria],
      gradedTermRows: [{ term: termQ2 }],
      finals: [
        {
          enrollmentId: 'enr-maria',
          transmuted: 88,
          subject: { code: 'MAT-G7', name: 'Mathematics 7' },
        },
      ],
      // 10 PRESENT / 10 ABSENT / 5 EXCUSED → PRESENT ÷ (25 − 5) = 0.5 → the
      // shared native PERCENT figure 50, not 10 ÷ 25 = 40 — EXCUSED rows
      // must not drag the rate down, and the absences count reports the
      // ABSENT rows only.
      records: [
        ...mark('PRESENT', 10),
        ...mark('ABSENT', 10),
        ...mark('EXCUSED', 5),
        ...mark('PRESENT', 3).map((r) => ({ ...r, enrollmentId: 'enr-carlo' })),
      ],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.rows).toHaveLength(1);
    const row = report.rows[0];
    expect(row.studentId).toBe('stu-maria');
    expect(row.gradeFlags).toEqual([]);
    expect(row.attendance).toEqual({ rate: 50, absences: 10 });
    expect(row.reasons).toEqual(['ATTENDANCE']);
  });

  it('unions both signals — reasons list GRADES before ATTENDANCE', async () => {
    const tx = buildTx({
      enrollments: [enrCarlo],
      gradedTermRows: [{ term: termQ2 }],
      finals: [
        {
          enrollmentId: 'enr-carlo',
          transmuted: 70,
          subject: { code: 'SCI-G7', name: 'Science 7' },
        },
      ],
      records: [
        { enrollmentId: 'enr-carlo', status: 'ABSENT', date: today() },
        { enrollmentId: 'enr-carlo', status: 'PRESENT', date: today() },
      ],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].reasons).toEqual(['GRADES', 'ATTENDANCE']);
    expect(report.rows[0].attendance).toEqual({ rate: 50, absences: 1 });
  });

  it('bases on the latest LOCKED term when one exists — basis "locked"', async () => {
    const tx = buildTx({
      enrollments: [enrCarlo],
      lockedTermRows: [{ term: termQ1 }, { term: termQ2 }],
      finals: [],
      records: [],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.basis).toBe('locked');
    expect(report.termId).toBe('term-q2'); // latest locked term, not merely the only one
  });

  it('bases on the latest term WITH GRADES when none is locked — basis "current"', async () => {
    const tx = buildTx({
      enrollments: [enrCarlo],
      gradedTermRows: [{ term: termQ1 }, { term: termQ2 }],
      finals: [],
      records: [],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.basis).toBe('current');
    expect(report.termId).toBe('term-q2');
  });

  it("falls back to the section's latest teaching term when there are no grades at all", async () => {
    const tx = buildTx({
      enrollments: [enrCarlo],
      gradedTermRows: [],
      loadTerm: termQ1,
      records: [],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.basis).toBe('current');
    expect(report.termId).toBe('term-q1');
    expect(report.rows).toEqual([]);
    // Three grade reads ran (locked probe, graded probe, FINAL flags) and the
    // two term probes came back empty — the load table is the last honest
    // signal left.
    expect(tx.grade.findMany).toHaveBeenCalledTimes(3);
    expect(tx.sectionSubject.findFirst).toHaveBeenCalled();
  });

  it('reports an empty section honestly: no rows, termId null, no fabricated data', async () => {
    const tx = buildTx({ enrollments: [] });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report).toEqual({ sectionId: 'sec-amethyst', termId: null, basis: 'current', rows: [] });
    // Nothing to probe with zero enrollments — the term queries never run.
    expect(tx.grade.findFirst).not.toHaveBeenCalled();
    expect(tx.grade.findMany).not.toHaveBeenCalled();
  });

  it('honors the termId override and keeps the basis flag honest', async () => {
    const unlocked = buildTx({ enrollments: [enrCarlo], records: [] });
    const serviceA = await buildService(unlocked);
    (unlocked.term.findUnique as jest.Mock).mockResolvedValue(termQ1);
    const current = await serviceA.report('campus-hr-main', 'sec-amethyst', 'term-q1');
    expect(current.termId).toBe('term-q1');
    expect(current.basis).toBe('current'); // override cannot upgrade ungraded data

    const locked = buildTx({ enrollments: [enrCarlo], records: [] });
    (locked.term.findUnique as jest.Mock).mockResolvedValue(termQ1);
    (locked.grade.findFirst as jest.Mock).mockResolvedValue({ id: 'grade-1' });
    const serviceB = await buildService(locked);
    const flagged = await serviceB.report('campus-hr-main', 'sec-amethyst', 'term-q1');
    expect(flagged.termId).toBe('term-q1');
    expect(flagged.basis).toBe('locked');
  });

  it('is boundary-exact: FINAL 75 passes, rate exactly 85 percent is not attendance risk', async () => {
    const tx = buildTx({
      enrollments: [enrCarlo],
      gradedTermRows: [{ term: termQ2 }],
      finals: [
        {
          enrollmentId: 'enr-carlo',
          transmuted: AT_RISK_GRADE_MARK, // 75 — passing, no flag
          subject: { code: 'MAT-G7', name: 'Mathematics 7' },
        },
      ],
      // 17 PRESENT / 20 counted = exactly the shared percent 85 — NOT below
      // the line (the boundary rides the SAME scale the rate ships in).
      records: [...mark('PRESENT', 17), ...mark('ABSENT', 3)],
    });
    const service = await buildService(tx);

    const report = await service.report('campus-hr-main', 'sec-amethyst');

    expect(report.rows).toEqual([]);
    expect(AT_RISK_ATTENDANCE_THRESHOLD).toBe(85);
    expect(AT_RISK_GRADE_MARK).toBe(75);
  });

  it('sorts most-severe first: more failing subjects, then lower rate, then name', async () => {
    const rows: AtRiskRow[] = [
      {
        studentId: 's-c',
        name: 'Cruz, Carla',
        lrn: null,
        gradeLevel: 'G7',
        gradeFlags: [],
        attendance: { rate: 30, absences: 9 },
        reasons: ['ATTENDANCE'],
      },
      {
        studentId: 's-b',
        name: 'Bautista, Ben',
        lrn: null,
        gradeLevel: 'G7',
        gradeFlags: [{ subjectCode: 'SCI-G7', subjectName: 'Science 7', final: 70 }],
        attendance: { rate: 60, absences: 4 },
        reasons: ['GRADES'],
      },
      {
        studentId: 's-a',
        name: 'Aquino, Ana',
        lrn: null,
        gradeLevel: 'G7',
        gradeFlags: [
          { subjectCode: 'MAT-G7', subjectName: 'Mathematics 7', final: 72 },
          { subjectCode: 'SCI-G7', subjectName: 'Science 7', final: 70 },
        ],
        attendance: null,
        reasons: ['GRADES'],
      },
      {
        studentId: 's-d',
        name: 'Dizon, Dara',
        lrn: null,
        gradeLevel: 'G7',
        gradeFlags: [{ subjectCode: 'MAT-G7', subjectName: 'Mathematics 7', final: 74 }],
        attendance: { rate: 20, absences: 12 },
        reasons: ['GRADES', 'ATTENDANCE'],
      },
    ];

    const sorted = [...rows].sort(compareAtRiskRows);

    // A (2 flags) → D (1 flag, rate 20) → B (1 flag, rate 60) → C (0 flags).
    expect(sorted.map((row) => row.studentId)).toEqual(['s-a', 's-d', 's-b', 's-c']);
  });
});
