import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/jwt-auth.guard';
import { EnrollmentPeriodsService } from './enrollment.periods.service';

/**
 * The promote flow against a transaction-boundary mock — the way withTenant()
 * consumes PrismaService (reports.service.spec.ts pattern), so the RLS/tenant
 * plumbing stays out of these assertions.
 *
 * Fixtures: SY 2026-2027 hands SY 2027-2028 two G7 learners and one
 * already-re-enrolled one; the target year has one half-full G8 section and
 * one G8 section that does not exist (the NO_SECTION learner's grade).
 */

const CAMPUS = 'campus-hr-main';
const FROM_AY = { id: 'ay-2026', code: '2026-2027' };
const TO_AY = { id: 'ay-2027', code: '2027-2028' };

const CALLER: AuthUser = {
  sub: 'user-registrar',
  email: 'registrar@aass.test',
  name: 'Registrar Reyes',
  role: 'REGISTRAR',
  campusId: CAMPUS,
};

const enrollmentRow = (
  id: string,
  studentId: string,
  firstName: string,
  lastName: string,
  gradeLevel: string,
  status = 'ENROLLED',
  sectionId = `sec-from-${gradeLevel}`,
) => ({
  id,
  campusId: CAMPUS,
  studentId,
  sectionId,
  academicYearId: FROM_AY.id,
  status,
  source: 'REGISTRAR',
  student: { person: { firstName, lastName } },
  section: { id: sectionId, name: `${gradeLevel}-From`, gradeLevel },
});

const targetSections = [
  { id: 'sec-g8-a', name: 'Agoncillo', gradeLevel: 'G8', capacity: 40 },
  { id: 'sec-g8-b', name: 'Bonifacio', gradeLevel: 'G8', capacity: 40 },
];

const fromEnrollments = [
  enrollmentRow('enr-1', 'stu-maria', 'Maria', 'Santos', 'G7'),
  enrollmentRow('enr-2', 'stu-carlo', 'Carlo', 'Dela Cruz', '1st Year'),
  enrollmentRow('enr-3', 'stu-danica', 'Danica', 'Flores', 'G12'),
];

function buildTx(overrides: Record<string, unknown> = {}) {
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    academicYear: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce(FROM_AY)
        .mockResolvedValueOnce(TO_AY),
    },
    enrollment: {
      findMany: jest.fn().mockResolvedValue(fromEnrollments),
      findFirst: jest.fn().mockResolvedValue(null),
      groupBy: jest.fn().mockResolvedValue([{ sectionId: 'sec-g8-a', _count: { _all: 10 } }]),
      create: jest.fn().mockResolvedValue({ id: 'enr-new' }),
      count: jest.fn().mockResolvedValue(0),
    },
    section: { findMany: jest.fn().mockResolvedValue(targetSections) },
    enrollmentEvent: { create: jest.fn().mockResolvedValue({ id: 'evt-1' }) },
    ...overrides,
  } as unknown as Prisma.TransactionClient;
}

async function buildService(tx: Prisma.TransactionClient) {
  const prismaMock = {
    $transaction: (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  const auditMock = { write: jest.fn().mockResolvedValue(undefined) };
  const moduleRef = await Test.createTestingModule({
    providers: [EnrollmentPeriodsService],
  })
    .useMocker((token) => (token === PrismaService ? prismaMock : token === AuditService ? auditMock : jest.fn()))
    .compile();
  return { service: moduleRef.get(EnrollmentPeriodsService), auditMock };
}

describe('EnrollmentPeriodsService.promote — dry run', () => {
  it('plans each learner into the least-filled target-grade section', async () => {
    const tx = buildTx();
    const { service } = await buildService(tx);

    const report = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: true },
      CALLER,
    );

    expect(report.dryRun).toBe(true);
    expect(report.wouldPromote).toEqual([
      {
        studentId: 'stu-maria',
        name: 'Santos, Maria',
        fromGrade: 'G7',
        toGrade: 'G8',
        // sec-g8-a has 10 ENROLLED, sec-g8-b has 0 — balance picks Bonifacio.
        sectionId: 'sec-g8-b',
      },
    ]);
    expect(report.skipped).toEqual([
      { studentId: 'stu-carlo', name: 'Dela Cruz, Carlo', reason: 'UNSUPPORTED_GRADE' },
      { studentId: 'stu-danica', name: 'Flores, Danica', reason: 'GRADUATED' },
    ]);
    // Dry runs write nothing.
    expect(tx.enrollment.create).not.toHaveBeenCalled();
    expect(tx.enrollmentEvent.create).not.toHaveBeenCalled();
  });

  it('skips learners already enrolled in the target year', async () => {
    const tx = buildTx({
      enrollment: {
        findMany: jest.fn().mockResolvedValue([enrollmentRow('enr-1', 'stu-maria', 'Maria', 'Santos', 'G7')]),
        findFirst: jest.fn().mockResolvedValue({ id: 'enr-existing' }),
        groupBy: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        count: jest.fn(),
      },
    });
    const { service } = await buildService(tx);

    const report = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: true },
      CALLER,
    );

    expect(report.wouldPromote).toEqual([]);
    expect(report.skipped).toEqual([{ studentId: 'stu-maria', name: 'Santos, Maria', reason: 'ALREADY_ENROLLED' }]);
  });

  it('skips with NO_SECTION when the target grade has no sections', async () => {
    const tx = buildTx({
      section: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'sec-g8-a', name: 'Agoncillo', gradeLevel: 'G9', capacity: 40 }]),
      },
    });
    const { service } = await buildService(tx);

    const report = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: true },
      CALLER,
    );

    expect(report.skipped).toEqual(
      expect.arrayContaining([{ studentId: 'stu-maria', name: 'Santos, Maria', reason: 'NO_SECTION' }]),
    );
  });

  it('skips with SECTION_FULL when the only target section is at capacity', async () => {
    const tx = buildTx({
      section: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'sec-g8-a', name: 'Agoncillo', gradeLevel: 'G8', capacity: 40 }]),
      },
      enrollment: {
        findMany: jest.fn().mockResolvedValue(fromEnrollments),
        findFirst: jest.fn().mockResolvedValue(null),
        groupBy: jest.fn().mockResolvedValue([{ sectionId: 'sec-g8-a', _count: { _all: 40 } }]),
        create: jest.fn(),
        count: jest.fn(),
      },
    });
    const { service } = await buildService(tx);

    const report = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: true },
      CALLER,
    );

    expect(report.skipped).toEqual(
      expect.arrayContaining([{ studentId: 'stu-maria', name: 'Santos, Maria', reason: 'SECTION_FULL' }]),
    );
  });

  it('a sectionIds rule pins the cohort and a gradeMap overrides the ladder', async () => {
    const tx = buildTx();
    const { service } = await buildService(tx);

    const report = await service.promote(
      CAMPUS,
      {
        fromAcademicYearId: FROM_AY.id,
        toAcademicYearId: TO_AY.id,
        dryRun: true,
        rules: { gradeMap: { G7: 'G9' }, sectionIds: { 'sec-from-G7': 'sec-g8-a' } },
      },
      CALLER,
    );

    // gradeMap sends G7 → G9; the pinned section is G8, so the mismatch skip
    // fires instead of silently seating a G7 learner into a G8 section.
    expect(report.skipped).toEqual(
      expect.arrayContaining([{ studentId: 'stu-maria', name: 'Santos, Maria', reason: 'SECTION_GRADE_MISMATCH' }]),
    );
  });

  it('refuses to promote a year onto itself', async () => {
    const tx = buildTx();
    const { service } = await buildService(tx);

    await expect(
      service.promote(
        CAMPUS,
        { fromAcademicYearId: FROM_AY.id, toAcademicYearId: FROM_AY.id, dryRun: true },
        CALLER,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('EnrollmentPeriodsService.promote — commit', () => {
  it('creates PROMOTION enrollments chained to the prior year, with events', async () => {
    const tx = buildTx();
    const { service, auditMock } = await buildService(tx);

    const result = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: false },
      CALLER,
    );

    expect(result.dryRun).toBe(false);
    expect(result.promoted).toEqual([
      {
        studentId: 'stu-maria',
        name: 'Santos, Maria',
        fromGrade: 'G7',
        toGrade: 'G8',
        sectionId: 'sec-g8-b',
        enrollmentId: 'enr-new',
      },
    ]);
    expect(tx.enrollment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: CAMPUS,
        studentId: 'stu-maria',
        sectionId: 'sec-g8-b',
        academicYearId: TO_AY.id,
        status: 'ENROLLED',
        source: 'PROMOTION',
        previousEnrollmentId: 'enr-1',
      }),
      select: { id: true },
    });
    expect(tx.enrollmentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: CAMPUS,
        studentId: 'stu-maria',
        kind: 'PROMOTED',
        actorId: CALLER.sub,
        actorName: 'Registrar Reyes',
      }),
    });
    expect(auditMock.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'enrollment.promoted', campusId: CAMPUS }),
    );
  });

  it('does not create anything when nobody is promotable', async () => {
    const tx = buildTx({
      enrollment: {
        findMany: jest.fn().mockResolvedValue([enrollmentRow('enr-2', 'stu-carlo', 'Carlo', 'Dela Cruz', '1st Year')]),
        findFirst: jest.fn().mockResolvedValue(null),
        groupBy: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        count: jest.fn(),
      },
    });
    const { service } = await buildService(tx);

    const result = await service.promote(
      CAMPUS,
      { fromAcademicYearId: FROM_AY.id, toAcademicYearId: TO_AY.id, dryRun: false },
      CALLER,
    );

    expect(result.promoted).toEqual([]);
    expect(tx.enrollment.create).not.toHaveBeenCalled();
  });
});
