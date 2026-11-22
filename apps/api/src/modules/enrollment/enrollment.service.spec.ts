import { ConflictException, NotFoundException } from '@nestjs/common';
import { EnrollmentStatus } from '@prisma/client';
import { EnrollmentService } from './enrollment.service';

describe('EnrollmentService capacity enforcement', () => {

  it('uses a transaction-scoped lock keyed by learner and academic year', async () => {
    const queryRawUnsafe = jest.fn().mockResolvedValue([]);
    const service = new EnrollmentService({} as never, {} as never);

    await (service as any).lockStudentEnrollment(
      { $queryRawUnsafe },
      'student-1',
      'year-1',
    );

    expect(queryRawUnsafe).toHaveBeenCalledWith(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      'enrollment:student-1:year-1',
    );
  });
  it('rejects reactivating an inactive enrollment when its section is already full', async () => {
    const enrollmentUpdate = jest.fn();
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'enrollment-1' }]),
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'section-1',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: 'JHS',
          program: null,
          capacity: 2,
          academicYearId: 'year-1',
        }),
      },
      enrollment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'enrollment-1',
          campusId: 'campus-1',
          studentId: 'student-1',
          sectionId: 'section-1',
          academicYearId: 'year-1',
          status: EnrollmentStatus.DROPPED,
          section: { id: 'section-1', name: 'Amethyst' },
          academicYear: { id: 'year-1', code: '2026-2027' },
        }),
        count: jest.fn().mockResolvedValue(2),
        update: enrollmentUpdate,
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    const audit = { writeInTransaction: jest.fn() };
    const service = new EnrollmentService(prisma as never, audit as never);

    await expect(
      service.update(
        'campus-1',
        'enrollment-1',
        { status: EnrollmentStatus.ENROLLED },
        { sub: 'registrar-1', role: 'REGISTRAR' } as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.$queryRawUnsafe).toHaveBeenCalled();
    expect(tx.section.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'section-1' } }),
    );
    expect(tx.enrollment.count).toHaveBeenCalledWith({
      where: { sectionId: 'section-1', status: EnrollmentStatus.ENROLLED },
    });
    expect(enrollmentUpdate).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('does not return a batch enrollment result when its audit append fails', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'section-1' }]),
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'section-1',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: 'JHS',
          program: null,
          capacity: 30,
          academicYearId: 'year-1',
        }),
      },
      student: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'student-1',
          person: { firstName: 'Mia', lastName: 'Santos' },
        }),
      },
      enrollment: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'enrollment-new' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new EnrollmentService(prisma as never, audit as never);

    await expect(
      service.batch(
        'campus-1',
        { sectionId: 'section-1', studentIds: ['student-1'] } as never,
        { sub: 'registrar-1', role: 'REGISTRAR', name: 'Registrar' } as never,
      ),
    ).rejects.toThrow('audit insert failed');

    expect(tx.enrollment.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'enrollment.created',
        entity: 'Enrollment',
        entityId: null,
        meta: expect.objectContaining({ batch: true, created: 1, studentIds: ['student-1'] }),
      }),
    );
  });

  it('does not return an updated enrollment when its audit append fails', async () => {
    const before = {
      id: 'enrollment-1',
      campusId: 'campus-1',
      studentId: 'student-1',
      sectionId: 'section-1',
      academicYearId: 'year-1',
      status: EnrollmentStatus.ENROLLED,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      section: { id: 'section-1', name: 'Amethyst' },
      academicYear: { id: 'year-1', code: '2026-2027' },
    };
    const after = {
      ...before,
      status: EnrollmentStatus.DROPPED,
      student: {
        id: 'student-1',
        lrn: '123456789012',
        person: { firstName: 'Mia', lastName: 'Santos', middleName: null },
      },
      section: {
        id: 'section-1',
        name: 'Amethyst',
        gradeLevel: 'G7',
        levelType: 'JHS',
        program: null,
      },
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'enrollment-1' }]),
      enrollment: {
        findUnique: jest.fn().mockResolvedValue(before),
        update: jest.fn().mockResolvedValue(after),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new EnrollmentService(prisma as never, audit as never);

    await expect(
      service.update(
        'campus-1',
        'enrollment-1',
        { status: EnrollmentStatus.DROPPED },
        { sub: 'registrar-1', role: 'REGISTRAR', name: 'Registrar' } as never,
      ),
    ).rejects.toThrow('audit insert failed');

    expect(tx.enrollment.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'enrollment-1' },
      data: { status: EnrollmentStatus.DROPPED },
    }));
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'enrollment.status_changed',
        entityId: 'enrollment-1',
        meta: expect.objectContaining({ statusFrom: EnrollmentStatus.ENROLLED, statusTo: EnrollmentStatus.DROPPED }),
      }),
    );
  });

});


describe('EnrollmentService candidate year ownership', () => {
  it('rejects a candidate search for an academic year outside the campus', async () => {
    const studentFindMany = jest.fn();
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      academicYear: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      student: {
        findMany: studentFindMany,
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    const service = new EnrollmentService(prisma as never, {} as never);

    await expect(
      service.candidates('campus-local', { academicYearId: 'year-from-another-campus' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(tx.academicYear.findFirst).toHaveBeenCalledWith({
      where: { id: 'year-from-another-campus', campusId: 'campus-local' },
      select: { id: true },
    });
    expect(studentFindMany).not.toHaveBeenCalled();
  });
});


describe('EnrollmentService atomic audit writes', () => {
  it('does not return a created enrollment when its audit append fails', async () => {
    const row = {
      id: 'enrollment-new',
      status: EnrollmentStatus.ENROLLED,
      createdAt: new Date('2026-11-22T00:00:00.000Z'),
      student: {
        id: 'student-1',
        lrn: '123456789012',
        person: { firstName: 'Mia', lastName: 'Santos', middleName: null },
      },
      section: {
        id: 'section-1',
        name: 'Amethyst',
        gradeLevel: 'G7',
        levelType: 'JHS',
        program: null,
      },
      academicYear: { id: 'year-1', code: '2026-2027' },
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'section-1' }]),
      section: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'section-1',
          name: 'Amethyst',
          gradeLevel: 'G7',
          levelType: 'JHS',
          program: null,
          capacity: 30,
          academicYearId: 'year-1',
        }),
      },
      student: { findUnique: jest.fn().mockResolvedValue({ id: 'student-1' }) },
      enrollment: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue(row),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new EnrollmentService(prisma as never, audit as never);

    await expect(
      service.create(
        'campus-1',
        { studentId: 'student-1', sectionId: 'section-1' } as never,
        { sub: 'registrar-1', role: 'REGISTRAR', name: 'Registrar' } as never,
      ),
    ).rejects.toThrow('audit insert failed');

    expect(tx.enrollment.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'enrollment.created',
        entity: 'Enrollment',
        entityId: row.id,
        meta: expect.objectContaining({
          studentId: row.student.id,
          sectionId: row.section.id,
          academicYearCode: row.academicYear.code,
        }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
