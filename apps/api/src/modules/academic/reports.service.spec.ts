import { Test } from '@nestjs/testing';
import { AcademicLevelType, GradeComponent, TermType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';

/**
 * ReportsService against seeded-shape fixtures — the demo tenant's Q1 2026-2027
 * data: Maria Santos (Amethyst, G7) with stored transmuted FINALs (Mathematics
 * 7 → 92, Science 7 → 95), Bianca Torres enrolled with no grades yet.
 * PrismaService is mocked at the transaction boundary, the way withTenant()
 * consumes it, so the RLS/tenant plumbing stays out of these assertions.
 */

const CAMPUS = 'campus-hr-main';
const TERM_ID = 'term-q1';

const term = {
  id: TERM_ID,
  code: 'Q1',
  type: TermType.QUARTER,
  startsAt: new Date('2026-06-01T00:00:00.000Z'),
  endsAt: new Date('2026-08-14T00:00:00.000Z'),
  academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
  campus: { name: 'HR Main Campus', slug: 'hr-main' },
};

const gradeRow = (
  enrollmentId: string,
  subjectId: string,
  component: GradeComponent,
  rawScore: number | null,
  baseScore: number | null,
  transmuted: number | null = null,
  remarks: string | null = null,
) => ({
  enrollmentId,
  sectionSubjectId: subjectId === 'sub-mat' ? 'load-mat' : subjectId === 'sub-sci' ? 'load-sci' : 'load-eng',
  subjectId,
  component,
  rawScore,
  baseScore,
  transmuted,
  remarks,
});

const mariaGrades = [
  gradeRow('enr-maria', 'sub-mat', GradeComponent.WW, 85, 100),
  gradeRow('enr-maria', 'sub-mat', GradeComponent.PT, 90, 100),
  gradeRow('enr-maria', 'sub-mat', GradeComponent.QA, 88, 100),
  gradeRow('enr-maria', 'sub-mat', GradeComponent.FINAL, 87.7, 100, 92, 'Passed'),
  gradeRow('enr-maria', 'sub-sci', GradeComponent.WW, 92, 100),
  gradeRow('enr-maria', 'sub-sci', GradeComponent.PT, 94, 100),
  gradeRow('enr-maria', 'sub-sci', GradeComponent.QA, 89, 100),
  gradeRow('enr-maria', 'sub-sci', GradeComponent.FINAL, 92, 100, 95, 'Passed'),
  // A learner who already failed three learning areas exercises Retained.
  gradeRow('enr-retained', 'sub-mat', GradeComponent.FINAL, 40, 100, 74, 'Failed'),
  gradeRow('enr-retained', 'sub-sci', GradeComponent.FINAL, 45, 100, 74, 'Failed'),
  gradeRow('enr-retained', 'sub-eng', GradeComponent.FINAL, 30, 100, 74, 'Failed'),
];

/** The section's Q1 loads: Mathematics 7, Science 7, English 7. */
const amethystLoads = [
  { id: 'load-eng', subject: { id: 'sub-eng', code: 'ENG-G7', name: 'English 7' }, faculty: { name: 'Rafael Lim' } },
  { id: 'load-mat', subject: { id: 'sub-mat', code: 'MAT-G7', name: 'Mathematics 7' }, faculty: { name: 'Liwayway Cruz' } },
  { id: 'load-sci', subject: { id: 'sub-sci', code: 'SCI-G7', name: 'Science 7' }, faculty: { name: 'Liwayway Cruz' } },
];

function buildTx(overrides: Record<string, unknown> = {}) {
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    term: { findUnique: jest.fn().mockResolvedValue(term) },
    enrollment: { findUnique: jest.fn() },
    section: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    sectionSubject: { findMany: jest.fn().mockResolvedValue(amethystLoads) },
    classRecordReview: { findMany: jest.fn().mockResolvedValue([
      { sectionSubjectId: 'load-eng' },
      { sectionSubjectId: 'load-mat' },
      { sectionSubjectId: 'load-sci' },
    ]) },
    grade: { findMany: jest.fn().mockResolvedValue(mariaGrades) },
    attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides,
  } as unknown as Prisma.TransactionClient;
}

async function buildService(tx: Prisma.TransactionClient) {
  const prismaMock = {
    $transaction: (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  const moduleRef = await Test.createTestingModule({
    providers: [ReportsService],
  })
    .useMocker((token) => (token === PrismaService ? prismaMock : jest.fn()))
    .compile();
  return moduleRef.get(ReportsService);
}

describe('ReportsService — Report card (SF9)', () => {
  it('does not build a report card from a term outside the enrollment academic year', async () => {
    const tx = buildTx({
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-maria',
          status: 'ENROLLED',
          student: {
            id: 'stu-maria',
            lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F', birthDate: null },
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            academicYearId: 'ay-2025-2026',
            adviser: null,
          },
        }),
      },
    });
    const service = await buildService(tx);

    await expect(service.sf9(CAMPUS, 'enr-maria', TERM_ID)).rejects.toThrow(
      new NotFoundException('Learner enrollment not found for this academic year'),
    );
    expect(tx.sectionSubject.findMany).not.toHaveBeenCalled();
  });

  it('prints one reviewed MAPEH parent learning area using its aggregated FINAL', async () => {
    const components = [
      { id: 'sub-music', code: 'MUSIC', name: 'Music' },
      { id: 'sub-arts', code: 'ARTS', name: 'Arts' },
      { id: 'sub-pe', code: 'PE', name: 'Physical Education' },
      { id: 'sub-health', code: 'HEALTH', name: 'Health' },
    ];
    const parent = { id: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH', units: 1, components };
    const loads = components.map((component) => ({
      id: `load-${component.id}`,
      termId: TERM_ID,
      subject: { ...component, units: 0.25, parentSubject: parent, components: [] },
      faculty: { name: 'Teacher' },
    }));
    const tx = buildTx({
      sectionSubject: { findMany: jest.fn().mockResolvedValue(loads) },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue(loads.map((load) => ({
          sectionSubjectId: load.id,
          termId: TERM_ID,
        }))),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([{
          sectionSubjectId: loads[0].id,
          subjectId: parent.id,
          component: GradeComponent.FINAL,
          rawScore: 88,
          baseScore: 100,
          transmuted: 88,
          remarks: 'Passed',
        }]),
      },
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-maria',
          status: 'ENROLLED',
          student: {
            id: 'stu-maria',
            lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F', birthDate: null },
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: null,
          },
        }),
      },
    });
    const service = await buildService(tx);
    const report = await service.sf9(CAMPUS, 'enr-maria', TERM_ID);
    expect(report.subjects).toEqual([expect.objectContaining({
      subjectId: 'sub-mapeh',
      code: 'MAPEH',
      name: 'MAPEH',
      units: 1,
      quarterly: 88,
      source: 'FINAL',
    })]);
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ termId: true }),
    }));
  });

  it('weights the college SF9 GWA by units to match the student portal', async () => {
    const loads = [
      { id: 'load-major', termId: TERM_ID, subject: { id: 'sub-major', code: 'MAJOR', name: 'Major', units: 3, parentSubject: null, components: [] }, faculty: null },
      { id: 'load-minor', termId: TERM_ID, subject: { id: 'sub-minor', code: 'MINOR', name: 'Minor', units: 1, parentSubject: null, components: [] }, faculty: null },
      { id: 'load-pending', termId: TERM_ID, subject: { id: 'sub-pending', code: 'PENDING', name: 'Pending course', units: 2, parentSubject: null, components: [] }, faculty: null },
    ];
    const tx = buildTx({
      sectionSubject: { findMany: jest.fn().mockResolvedValue(loads) },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue(loads.map((load) => ({
          sectionSubjectId: load.id, termId: TERM_ID,
        }))),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          { sectionSubjectId: 'load-major', subjectId: 'sub-major', component: GradeComponent.FINAL, rawScore: 90, baseScore: 100, transmuted: 90, remarks: 'A' },
          { sectionSubjectId: 'load-minor', subjectId: 'sub-minor', component: GradeComponent.FINAL, rawScore: 70, baseScore: 100, transmuted: 70, remarks: 'B' },
        ]),
      },
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-college', status: 'ENROLLED',
          student: {
            id: 'stu-maria', lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: null, birthDate: null },
          },
          section: {
            id: 'sec-college', name: 'BSIT 1A', gradeLevel: '1', levelType: AcademicLevelType.COLLEGE,
            program: 'BSIT', academicYearId: 'ay-2026-2027', adviser: null,
          },
        }),
      },
    });
    const service = await buildService(tx);
    const report = await service.sf9(CAMPUS, 'enr-college', TERM_ID);
    // The ungraded 2-unit course is excluded, matching portal behavior:
    // (90 × 3 units + 70 × 1 unit) / 4 graded units = 85.
    expect(report.gwa).toBe(85);
  });

  it('renders the stored transmuted quarterly grades, GWA, attendance and adviser', async () => {
    const tx = buildTx({
      grade: { findMany: jest.fn().mockResolvedValue(mariaGrades.slice(0, 8)) },
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-maria',
          status: 'ENROLLED',
          student: {
            id: 'stu-maria',
            lrn: '136501234567',
            person: {
              firstName: 'Maria',
              lastName: 'Santos',
              middleName: null,
              sex: 'F',
              birthDate: new Date('2013-03-14T00:00:00.000Z'),
            },
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: { name: 'Liwayway Cruz' },
          },
        }),
      },
      attendanceRecord: {
        findMany: jest.fn().mockResolvedValue([
          { status: 'PRESENT' },
          { status: 'PRESENT' },
          { status: 'LATE' },
          { status: 'ABSENT' },
          { status: 'EXCUSED' },
        ]),
      },
    });
    const service = await buildService(tx);

    const report = await service.sf9(CAMPUS, 'enr-maria', TERM_ID);

    expect(report.school).toEqual({ name: 'HR Main Campus', code: 'hr-main' });
    expect(report.learner.name).toBe('Santos, Maria');
    expect(report.learner.lrn).toBe('136501234567');
    expect(report.academicYear.code).toBe('2026-2027');
    // Subject columns are the section's Q1 loads, alphabetical by name.
    expect(report.subjects.map((subject) => subject.name)).toEqual([
      'English 7',
      'Mathematics 7',
      'Science 7',
    ]);
    // Mathematics 7 → the stored transmuted 92, never recomputed.
    const math = report.subjects.find((subject) => subject.code === 'MAT-G7');
    expect(math).toMatchObject({ quarterly: 92, remarks: 'Passed', source: 'FINAL' });
    // English 7 has a load but no grades yet — an honest blank cell.
    const english = report.subjects.find((subject) => subject.code === 'ENG-G7');
    expect(english).toMatchObject({ quarterly: null, remarks: null, source: null });
    // (92 + 95) / 2 — the seeded GWA.
    expect(report.gwa).toBe(93.5);
    expect(report.attendance).toEqual({ present: 2, late: 1, absent: 1, excused: 1, marked: 5 });
    expect(tx.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ enrollmentId: 'enr-maria', loadId: null }),
    }));
    expect(report.adviser).toBe('Liwayway Cruz');
  });

  it('keeps saved grades out of the official report card until the class record is reviewed', async () => {
    const tx = buildTx({
      grade: { findMany: jest.fn().mockResolvedValue(mariaGrades.slice(0, 8)) },
      classRecordReview: { findMany: jest.fn().mockResolvedValue([]) },
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-maria',
          status: 'ENROLLED',
          student: {
            id: 'stu-maria',
            lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F', birthDate: null },
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: null,
          },
        }),
      },
    });
    const service = await buildService(tx);
    const report = await service.sf9(CAMPUS, 'enr-maria', TERM_ID);
    expect(report.subjects).toEqual([]);
    expect(report.gwa).toBeNull();
  });

  it('falls back to a subject teacher when the section has no adviser', async () => {
    const tx = buildTx({
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enr-maria',
          status: 'ENROLLED',
          student: {
            id: 'stu-maria',
            lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: null, birthDate: null },
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: null,
          },
        }),
      },
    });
    const service = await buildService(tx);

    const report = await service.sf9(CAMPUS, 'enr-maria', TERM_ID);
    expect(report.adviser).toBe('Rafael Lim');
  });

  it('404s for an enrollment outside the tenant (RLS hides the row)', async () => {
    const tx = buildTx({ enrollment: { findUnique: jest.fn().mockResolvedValue(null) } });
    const service = await buildService(tx);
    await expect(service.sf9(CAMPUS, 'enr-other-campus', TERM_ID)).rejects.toThrow(
      new NotFoundException('Learner enrollment not found'),
    );
  });

  it('404s for an unknown term', async () => {
    const tx = buildTx({ term: { findUnique: jest.fn().mockResolvedValue(null) } });
    const service = await buildService(tx);
    await expect(service.sf9(CAMPUS, 'enr-maria', 'term-nope')).rejects.toThrow(
      new NotFoundException('Term not found'),
    );
  });
});

describe('ReportsService — Permanent record (SF10)', () => {
  it('excludes unreviewed grades from the permanent record', async () => {
    const tx = buildTx({
      student: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'stu-maria',
          lrn: null,
          person: {
            firstName: 'Maria',
            lastName: 'Santos',
            middleName: null,
            sex: 'F',
            birthDate: null,
          },
        }),
      },
      campus: { findUnique: jest.fn().mockResolvedValue({ name: 'HR Main Campus', slug: 'hr-main' }) },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'enr-maria',
          status: 'ENROLLED',
          academicYear: {
            id: 'ay-2026-2027',
            code: '2026-2027',
            startsAt: new Date('2026-06-01T00:00:00.000Z'),
            endsAt: new Date('2027-03-31T00:00:00.000Z'),
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: null,
          },
        }]),
      },
      term: {
        findUnique: jest.fn().mockResolvedValue(term),
        findMany: jest.fn().mockResolvedValue([{
          id: TERM_ID,
          code: 'Q1',
          type: TermType.QUARTER,
          startsAt: new Date('2026-06-01T00:00:00.000Z'),
        }]),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue(amethystLoads.map((load) => ({ ...load, termId: TERM_ID }))),
      },
      classRecordReview: { findMany: jest.fn().mockResolvedValue([]) },
      grade: {
        findMany: jest.fn().mockResolvedValue(mariaGrades.slice(0, 8).map((grade) => ({ ...grade, termId: TERM_ID }))),
      },
      attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const service = await buildService(tx);
    const report = await service.sf10(CAMPUS, 'stu-maria');
    expect(tx.attendanceRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        enrollmentId: 'enr-maria',
        loadId: null,
        date: {
          gte: new Date('2026-06-01T00:00:00.000Z'),
          lte: new Date('2027-03-31T00:00:00.000Z'),
        },
      },
    }));
    expect(report.years).toHaveLength(1);
    expect(report.years[0].terms).toEqual([]);
    expect(report.years[0].subjects).toEqual([]);
    expect(report.years[0].generalAverage).toBeNull();
    expect(report.years[0].eligibility).toBe('Incomplete');
  });

  it('collapses fully reviewed MAPEH components into one SF10 subject and term cell', async () => {
    const components = [
      { id: 'sub-music', code: 'MUSIC', name: 'Music' },
      { id: 'sub-arts', code: 'ARTS', name: 'Arts' },
      { id: 'sub-pe', code: 'PE', name: 'Physical Education' },
      { id: 'sub-health', code: 'HEALTH', name: 'Health' },
    ];
    const parent = { id: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH', components };
    const loads = components.map((subject) => ({
      id: `load-${subject.id}`,
      termId: TERM_ID,
      subject: { ...subject, parentSubject: parent, components: [] },
      faculty: null,
    }));
    const tx = buildTx({
      student: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'stu-maria', lrn: null,
          person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F', birthDate: null },
        }),
      },
      campus: { findUnique: jest.fn().mockResolvedValue({ name: 'HR Main Campus', slug: 'hr-main' }) },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'enr-maria', status: 'ENROLLED',
          academicYear: {
            id: 'ay-2026-2027', code: '2026-2027',
            startsAt: new Date('2026-06-01T00:00:00.000Z'),
            endsAt: new Date('2027-03-31T00:00:00.000Z'),
          },
          section: {
            id: 'sec-amethyst', name: 'Amethyst', gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS, program: null, adviser: null,
          },
        }]),
      },
      term: {
        findUnique: jest.fn().mockResolvedValue(term),
        findMany: jest.fn().mockResolvedValue([term]),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(loads) },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue(loads.map((load) => ({
          sectionSubjectId: load.id, termId: TERM_ID,
        }))),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          // The aggregate is stored against the parent subject. Component
          // FINAL rows are also present and must not win the SF10 bucket.
          {
            enrollmentId: 'enr-maria', sectionSubjectId: loads[0].id,
            subjectId: parent.id, termId: TERM_ID,
            component: GradeComponent.FINAL, rawScore: 88, baseScore: 100,
            transmuted: 88, remarks: 'Passed',
          },
          ...loads.map((load, index) => ({
            enrollmentId: 'enr-maria', sectionSubjectId: load.id,
            subjectId: components[index].id, termId: TERM_ID,
            component: GradeComponent.FINAL, rawScore: 60 + index, baseScore: 100,
            transmuted: 60 + index, remarks: 'Failed',
          })),
        ]),
      },
    });
    const service = await buildService(tx);
    const report = await service.sf10(CAMPUS, 'stu-maria');
    expect(report.years[0].subjects).toEqual([
      expect.objectContaining({ subjectId: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH' }),
    ]);
    expect(report.years[0].terms[0].subjects).toEqual([
      { subjectId: 'sub-mapeh', quarterly: 88 },
    ]);
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ termId: true }),
    }));

    // If a legacy record has component FINALs but no parent aggregate, SF10
    // must leave the collapsed MAPEH cell blank rather than choosing one
    // component's score as the learning-area grade.
    (tx.grade.findMany as jest.Mock).mockResolvedValue(
      loads.map((load, index) => ({
        enrollmentId: 'enr-maria', sectionSubjectId: load.id,
        subjectId: components[index].id, termId: TERM_ID,
        component: GradeComponent.FINAL, rawScore: 60 + index, baseScore: 100,
        transmuted: 60 + index, remarks: 'Failed',
      })),
    );
    const missingAggregate = await service.sf10(CAMPUS, 'stu-maria');
    expect(missingAggregate.years[0].terms[0].subjects).toEqual([
      { subjectId: 'sub-mapeh', quarterly: null },
    ]);
    expect(missingAggregate.years[0].eligibility).toBe('Incomplete');
  });

  it('does not count an unreviewed subject in a term as an incomplete SF10 cell', async () => {
    const tx = buildTx({
      student: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'stu-maria',
          lrn: null,
          person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F', birthDate: null },
        }),
      },
      campus: { findUnique: jest.fn().mockResolvedValue({ name: 'HR Main Campus', slug: 'hr-main' }) },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'enr-maria',
          status: 'ENROLLED',
          academicYear: {
            id: 'ay-2026-2027',
            code: '2026-2027',
            startsAt: new Date('2026-06-01T00:00:00.000Z'),
            endsAt: new Date('2027-03-31T00:00:00.000Z'),
          },
          section: {
            id: 'sec-amethyst',
            name: 'Amethyst',
            gradeLevel: 'G7',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: null,
          },
        }]),
      },
      term: {
        findUnique: jest.fn().mockResolvedValue(term),
        findMany: jest.fn().mockResolvedValue([{
          id: TERM_ID,
          code: 'Q1',
          type: TermType.QUARTER,
          startsAt: new Date('2026-06-01T00:00:00.000Z'),
        }]),
      },
      sectionSubject: {
        findMany: jest.fn().mockResolvedValue(
          amethystLoads
            .filter((load) => load.id !== 'load-eng')
            .map((load) => ({ ...load, termId: TERM_ID })),
        ),
      },
      classRecordReview: {
        findMany: jest.fn().mockResolvedValue([{ sectionSubjectId: 'load-mat', termId: TERM_ID }]),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([
          { ...gradeRow('enr-maria', 'sub-mat', GradeComponent.FINAL, 92, 100, 92, 'Passed'), termId: TERM_ID },
          { ...gradeRow('enr-maria', 'sub-sci', GradeComponent.FINAL, 95, 100, 95, 'Passed'), termId: TERM_ID },
        ]),
      },
      attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
    });
    const service = await buildService(tx);
    const report = await service.sf10(CAMPUS, 'stu-maria');
    expect(report.years[0].subjects.map((subject) => subject.code)).toEqual(['MAT-G7']);
    expect(report.years[0].terms[0].subjects).toEqual([{ subjectId: 'sub-mat', quarterly: 92 }]);
    expect(report.years[0].eligibility).toBe('Promoted');
  });
});

describe('ReportsService — Promotion report (SF5)', () => {
  it('rejects a section from a different academic year than the selected term', async () => {
    const tx = buildTx({
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: AcademicLevelType.JHS,
          program: null,
          adviser: null,
          academicYear: { id: 'ay-2025-2026', code: '2025-2026' },
        }),
      },
    });
    const service = await buildService(tx);

    await expect(service.sf5(CAMPUS, 'sec-amethyst', TERM_ID)).rejects.toThrow(
      new NotFoundException('Section not found for this academic year'),
    );
    expect(tx.sectionSubject.findMany).not.toHaveBeenCalled();
  });

  it('decides Promoted / Incomplete / Retained per learner and sums the section', async () => {
    const enrollments = [
      {
        id: 'enr-bianca',
        studentId: 'stu-bianca',
        student: {
          id: 'stu-bianca',
          lrn: '136501234570',
          person: { firstName: 'Bianca', lastName: 'Torres', middleName: null, sex: 'F' },
        },
      },
      {
        id: 'enr-maria',
        studentId: 'stu-maria',
        student: {
          id: 'stu-maria',
          lrn: '136501234567',
          person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F' },
        },
      },
      {
        id: 'enr-retained',
        studentId: 'stu-retained',
        student: {
          id: 'stu-retained',
          lrn: null,
          person: { firstName: 'Pedro', lastName: 'Dizon', middleName: null, sex: 'M' },
        },
      },
    ];
    const tx = buildTx({
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: AcademicLevelType.JHS,
          program: null,
          adviser: { name: 'Liwayway Cruz' },
          academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
        }),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(amethystLoads) },
      enrollment: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue(enrollments) },
      grade: { findMany: jest.fn().mockResolvedValue(mariaGrades) },
    });
    const service = await buildService(tx);

    const report = await service.sf5(CAMPUS, 'sec-amethyst', TERM_ID);

    expect(report.section).toMatchObject({ name: 'Amethyst', gradeLevel: 'G7', adviserName: 'Liwayway Cruz' });
    expect(report.subjects.map((subject) => subject.name)).toEqual([
      'English 7',
      'Mathematics 7',
      'Science 7',
    ]);
    // Rows are in roster order: Dizon, Santos, Torres.
    expect(report.rows.map((row) => row.name)).toEqual([
      'Dizon, Pedro',
      'Santos, Maria',
      'Torres, Bianca',
    ]);

    const maria = report.rows[1];
    expect(maria.grades.map((cell) => cell.quarterly)).toEqual([null, 92, 95]);
    expect(maria.gwa).toBe(93.5);
    // English 7 has no grade for Maria yet — DO 8 cannot judge a partial record.
    expect(maria.decision).toBe('Incomplete');

    const dizon = report.rows[0];
    expect(dizon.failedCount).toBe(3);
    expect(dizon.decision).toBe('Retained');

    const bianca = report.rows[2];
    expect(bianca.decision).toBe('Incomplete');

    expect(report.summary).toEqual({ enrolled: 3, promoted: 0, retained: 1, incomplete: 2 });
  });

  it('uses one approved MAPEH learning area in the SF5 promotion matrix', async () => {
    const components = [
      { id: 'sub-music', code: 'MUSIC', name: 'Music' },
      { id: 'sub-arts', code: 'ARTS', name: 'Arts' },
      { id: 'sub-pe', code: 'PE', name: 'Physical Education' },
      { id: 'sub-health', code: 'HEALTH', name: 'Health' },
    ];
    const parent = { id: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH', components };
    const loads = components.map((subject) => ({
      id: `load-${subject.id}`,
      termId: TERM_ID,
      subject: { ...subject, parentSubject: parent, components: [] },
    }));
    const reviewQuery = jest.fn().mockResolvedValue(loads.map((load) => ({
      sectionSubjectId: load.id, termId: TERM_ID,
    })));
    const tx = buildTx({
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst', name: 'Amethyst', gradeLevel: 'G7',
          levelType: AcademicLevelType.JHS, program: null, adviser: null,
          academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
        }),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(loads) },
      classRecordReview: { findMany: reviewQuery },
      enrollment: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{
          id: 'enr-maria', studentId: 'stu-maria',
          student: {
            id: 'stu-maria', lrn: null,
            person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F' },
          },
        }]),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([{
          enrollmentId: 'enr-maria', sectionSubjectId: loads[0].id,
          subjectId: parent.id, termId: TERM_ID,
          component: GradeComponent.FINAL, rawScore: 88, baseScore: 100,
          transmuted: 88, remarks: 'Passed',
        }]),
      },
    });
    const service = await buildService(tx);
    const report = await service.sf5(CAMPUS, 'sec-amethyst', TERM_ID);
    expect(report.subjects).toEqual([
      { subjectId: 'sub-mapeh', code: 'MAPEH', name: 'MAPEH' },
    ]);
    expect(report.rows[0].grades).toEqual([
      expect.objectContaining({ subjectId: 'sub-mapeh', quarterly: 88 }),
    ]);
    expect(report.rows[0].decision).toBe('Promoted');
    // The review-key builder pairs load IDs with term IDs; ensure the Prisma
    // projection includes that term identity rather than silently publishing
    // an empty SF5 matrix in production.
    expect(tx.sectionSubject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ termId: true }),
      }),
    );

    // A review for the same load in a different term must never publish this
    // term's MAPEH family, even if a legacy/unscoped load-ID key is available.
    reviewQuery.mockResolvedValue(loads.map((load) => ({
      sectionSubjectId: load.id, termId: 'term-q2',
    })));
    const staleApprovalReport = await service.sf5(CAMPUS, 'sec-amethyst', TERM_ID);
    expect(staleApprovalReport.subjects).toEqual([]);
    expect(staleApprovalReport.rows[0].decision).toBe('Incomplete');
  });

  it('does not calculate promotion decisions from unreviewed class records', async () => {
    const enrollments = [{
      id: 'enr-maria',
      studentId: 'stu-maria',
      student: {
        id: 'stu-maria',
        lrn: null,
        person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F' },
      },
    }];
    const tx = buildTx({
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: AcademicLevelType.JHS,
          program: null,
          adviser: null,
          academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
        }),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(amethystLoads) },
      classRecordReview: { findMany: jest.fn().mockResolvedValue([]) },
      enrollment: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue(enrollments) },
      grade: { findMany: jest.fn().mockResolvedValue(mariaGrades) },
    });
    const service = await buildService(tx);
    const report = await service.sf5(CAMPUS, 'sec-amethyst', TERM_ID);
    expect(report.subjects).toEqual([]);
    expect(report.rows[0].grades).toEqual([]);
    expect(report.rows[0].decision).toBe('Incomplete');
    expect(report.summary.incomplete).toBe(1);
  });

  it('promotes a learner whose every learning area is graded with ≤2 failures', async () => {
    const enrollments = [
      {
        id: 'enr-complete',
        studentId: 'stu-complete',
        student: {
          id: 'stu-complete',
          lrn: null,
          person: { firstName: 'Ana', lastName: 'Bautista', middleName: null, sex: 'F' },
        },
      },
    ];
    const completeGrades = [
      gradeRow('enr-complete', 'sub-mat', GradeComponent.FINAL, 87.7, 100, 92, 'Passed'),
      gradeRow('enr-complete', 'sub-sci', GradeComponent.FINAL, 92, 100, 95, 'Passed'),
      gradeRow('enr-complete', 'sub-eng', GradeComponent.FINAL, 60, 100, 74, 'Failed'),
    ];
    const tx = buildTx({
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: AcademicLevelType.JHS,
          program: null,
          adviser: null,
          academicYear: { id: 'ay-2026-2027', code: '2026-2027' },
        }),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(amethystLoads) },
      enrollment: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue(enrollments) },
      grade: { findMany: jest.fn().mockResolvedValue(completeGrades) },
    });
    const service = await buildService(tx);

    const report = await service.sf5(CAMPUS, 'sec-amethyst', TERM_ID);
    expect(report.rows[0].decision).toBe('Promoted');
    expect(report.summary).toEqual({ enrolled: 1, promoted: 1, retained: 0, incomplete: 0 });
  });

  it('404s for a section outside the tenant', async () => {
    const tx = buildTx({ section: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn() } });
    const service = await buildService(tx);
    await expect(service.sf5(CAMPUS, 'sec-other-campus', TERM_ID)).rejects.toThrow(
      new NotFoundException('Section not found'),
    );
  });
});

describe('ReportsService — Promotion summary (SF6)', () => {
  it('limits the section rollup to sections belonging to the selected term academic year', async () => {
    const sectionQuery = jest.fn().mockResolvedValue([]);
    const tx = buildTx({
      section: { findUnique: jest.fn(), findMany: sectionQuery },
    });
    const service = await buildService(tx);

    const report = await service.sf6(CAMPUS, 'G7', TERM_ID);

    expect(report.sections).toEqual([]);
    expect(sectionQuery).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        academicYearId: 'ay-2026-2027',
        gradeLevel: 'G7',
      }),
    }));
  });

  it('rolls sections of a grade level up with repetition rates and totals', async () => {
    const enrollments = [
      {
        id: 'enr-maria',
        studentId: 'stu-maria',
        student: {
          id: 'stu-maria',
          lrn: '136501234567',
          person: { firstName: 'Maria', lastName: 'Santos', middleName: null, sex: 'F' },
        },
      },
    ];
    const tx = buildTx({
      section: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'sec-amethyst',
            name: 'Amethyst',
            levelType: AcademicLevelType.JHS,
            program: null,
            adviser: { name: 'Liwayway Cruz' },
          },
        ]),
      },
      sectionSubject: { findMany: jest.fn().mockResolvedValue(amethystLoads) },
      enrollment: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue(enrollments) },
      grade: { findMany: jest.fn().mockResolvedValue(mariaGrades) },
    });
    const service = await buildService(tx);

    const report = await service.sf6(CAMPUS, 'G7', TERM_ID);

    expect(report.gradeLevel).toBe('G7');
    expect(report.sections).toHaveLength(1);
    expect(report.sections[0]).toMatchObject({
      name: 'Amethyst',
      enrolled: 1,
      promoted: 0,
      retained: 0,
      incomplete: 1,
      repetitionRate: 0,
    });
    expect(report.totals).toEqual({
      enrolled: 1,
      promoted: 0,
      retained: 0,
      incomplete: 1,
      repetitionRate: 0,
    });
  });
});

describe('ReportsService — SF9 batch academic-year scope', () => {
  it('rejects a section and term from different academic years before loading its roster', async () => {
    const rosterQuery = jest.fn().mockResolvedValue([]);
    const tx = buildTx({
      term: {
        findUnique: jest.fn().mockResolvedValue({
          id: TERM_ID,
          academicYearId: 'ay-2026-2027',
        }),
      },
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sec-amethyst',
          academicYearId: 'ay-2025-2026',
        }),
        findMany: jest.fn(),
      },
      enrollment: {
        findUnique: jest.fn(),
        findMany: rosterQuery,
      },
    });
    const service = await buildService(tx);

    await expect(service.sf9Batch(CAMPUS, 'sec-amethyst', TERM_ID)).rejects.toThrow(
      new NotFoundException('Section not found for this academic year'),
    );
    expect(rosterQuery).not.toHaveBeenCalled();
  });
});
