import { ConflictException } from '@nestjs/common';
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
    const audit = { write: jest.fn() };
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
    expect(audit.write).not.toHaveBeenCalled();
  });
});
