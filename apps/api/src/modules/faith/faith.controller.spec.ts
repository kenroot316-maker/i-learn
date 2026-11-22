import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { audit } from '../portal/tenant-helpers';
import { FaithController } from './faith.controller';

jest.mock('./faith-gate', () => ({
  assertFaithEnabled: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../portal/tenant-helpers', () => ({
  audit: jest.fn().mockResolvedValue(undefined),
  parseDate: jest.fn(),
  parseDay: jest.fn(),
}));

describe('FaithController concurrent mutation guards', () => {
  const campusId = 'campus-1';
  const req = { user: { sub: 'ffc-1', email: 'ffc@example.test', name: 'Faith Coordinator', role: 'FFC' } };

  beforeEach(() => jest.clearAllMocks());

  it('locks the event and rejects duplicate students in one attendance submission', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'event-1' }]),
      formationEvent: { findFirst: jest.fn().mockResolvedValue({ id: 'event-1' }) },
      student: { findMany: jest.fn() },
      retreatAttendance: { upsert: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const controller = new FaithController(prisma as never);

    await expect(
      controller.takeEventAttendance(
        'event-1',
        {
          entries: [
            { studentId: 'student-1', attended: true },
            { studentId: 'student-1', attended: false },
          ],
        } as never,
        req as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const lockSql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(lockSql).toContain('FROM "FormationEvent"');
    expect(lockSql).toContain('FOR UPDATE');
    expect(tx.student.findMany).not.toHaveBeenCalled();
    expect(tx.retreatAttendance.upsert).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('serializes whole-event attendance saves and audits the same transaction', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'event-1' }]),
      formationEvent: { findFirst: jest.fn().mockResolvedValue({ id: 'event-1' }) },
      student: { findMany: jest.fn().mockResolvedValue([{ id: 'student-1' }]) },
      retreatAttendance: { upsert: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const controller = new FaithController(prisma as never);

    await expect(
      controller.takeEventAttendance(
        'event-1',
        { entries: [{ studentId: 'student-1', attended: true }] } as never,
        req as never,
      ),
    ).resolves.toEqual({ ok: true, saved: 1 });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.retreatAttendance.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { eventId_studentId: { eventId: 'event-1', studentId: 'student-1' } },
    }));
    expect(audit).toHaveBeenCalledWith(
      tx,
      campusId,
      req.user,
      'retreatAttendance.taken',
      'FormationEvent',
      'event-1',
      { entries: 1, present: 1 },
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('locks a service-hour record before reviewing it', async () => {
    const log = {
      id: 'log-1',
      campusId,
      studentId: 'student-1',
      hours: 2,
      status: 'PENDING',
    };
    const reviewed = { ...log, status: 'APPROVED' };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: log.id }]),
      serviceHourLog: {
        findFirst: jest.fn().mockResolvedValue(log),
        update: jest.fn().mockResolvedValue(reviewed),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const controller = new FaithController(prisma as never);

    const result = await controller.reviewServiceLog(
      log.id,
      { status: 'APPROVED', reviewNote: 'Verified' } as never,
      req as never,
    );

    expect(result).toBe(reviewed);
    const lockSql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(lockSql).toContain('FROM "ServiceHourLog"');
    expect(lockSql).toContain('FOR UPDATE');
    expect(tx.serviceHourLog.findFirst).toHaveBeenCalledWith({
      where: { id: log.id, campusId, student: { campusId } },
    });
    expect(tx.serviceHourLog.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: log.id },
      data: expect.objectContaining({ status: 'APPROVED' }),
    }));
    expect(audit).toHaveBeenCalledWith(
      tx,
      campusId,
      req.user,
      'serviceHour.approved',
      'ServiceHourLog',
      log.id,
      { hours: log.hours, studentId: log.studentId },
    );
  });
});
