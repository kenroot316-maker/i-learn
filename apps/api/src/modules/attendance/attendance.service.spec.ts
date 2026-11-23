import { Role, AttendanceStatus } from '@prisma/client';
import { AttendanceService } from './attendance.service';

describe('AttendanceService atomic audit writes', () => {
  it('does not commit manual attendance marks when the audit append fails', async () => {
    const campusId = 'campus-1';
    const caller = {
      sub: 'registrar-1',
      email: 'registrar@example.test',
      name: 'Campus Registrar',
      role: Role.REGISTRAR,
      campusId,
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-1', studentId: 'student-1' }]),
      },
      attendanceRecord: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'attendance-1' }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new AttendanceService(prisma as never, audit as never);
    jest.spyOn(service, 'resolveScope').mockResolvedValue({
      kind: 'section',
      sectionId: 'section-1',
      sectionName: 'Grade 7 - St Luke',
      gradeLevel: 'Grade 7',
      levelType: 'JUNIOR_HIGH' as never,
      program: null,
      capacity: 40,
      loadId: null,
      subjectId: null,
      subjectCode: null,
      subjectName: null,
      term: null,
      schedule: [],
      facultyName: null,
      adviserName: null,
    });

    await expect(
      service.mark(
        campusId,
        {
          sectionId: 'section-1',
          date: '2026-11-21',
          records: [{ enrollmentId: 'enrollment-1', status: AttendanceStatus.PRESENT }],
        } as never,
        caller as never,
      ),
    ).rejects.toThrow('audit insert failed');

    expect(tx.attendanceRecord.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'attendance.marked',
        entity: 'AttendanceRecord',
        meta: expect.objectContaining({
          sectionId: 'section-1',
          created: 1,
          updated: 0,
        }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
