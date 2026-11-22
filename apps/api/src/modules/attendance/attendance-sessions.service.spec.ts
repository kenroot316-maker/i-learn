import { SessionStatus, Role } from '@prisma/client';
import { AttendanceSessionsService } from './attendance-sessions.service';

jest.mock('../../common/feature-flags', () => ({
  assertFeatureEnabled: jest.fn().mockResolvedValue(undefined),
}));

describe('AttendanceSessionsService atomic audit writes', () => {
  const campusId = 'campus-1';
  const caller = {
    sub: 'registrar-1',
    email: 'registrar@example.test',
    name: 'Campus Registrar',
    role: Role.REGISTRAR,
    campusId,
  };

  it('does not commit an opened session when its audit append fails', async () => {
    const created = {
      id: 'session-1',
      campusId,
      sectionId: 'section-1',
      loadId: null,
      date: new Date('2026-11-21T00:00:00.000Z'),
      status: SessionStatus.OPEN,
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      attendanceSession: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(created),
      },
    };
    const prisma = {
      campus: { findUnique: jest.fn().mockResolvedValue({ featureFlags: {} }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const attendance = {
      resolveScope: jest.fn().mockResolvedValue({
        kind: 'section',
        sectionId: 'section-1',
        sectionName: 'Grade 7 - St Luke',
        loadId: null,
        schedule: [],
      }),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new AttendanceSessionsService(prisma as never, attendance as never, audit as never);

    await expect(
      service.open(campusId, { sectionId: 'section-1', date: '2026-11-21' } as never, caller as never),
    ).rejects.toThrow('audit insert failed');

    expect(tx.attendanceSession.create).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'attendance.session.open',
        entity: 'AttendanceSession',
        entityId: created.id,
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not commit a closed session when its audit append fails', async () => {
    const session = {
      id: 'session-2',
      campusId,
      sectionId: 'section-1',
      loadId: null,
      date: new Date('2026-11-21T00:00:00.000Z'),
      status: SessionStatus.OPEN,
      load: null,
      section: { adviserId: null },
    };
    const closed = { ...session, status: SessionStatus.CLOSED };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: session.id }]),
      attendanceSession: {
        findUnique: jest.fn().mockResolvedValue(session),
        update: jest.fn().mockResolvedValue(closed),
      },
    };
    const prisma = {
      campus: { findUnique: jest.fn().mockResolvedValue({ featureFlags: {} }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const attendance = { resolveScope: jest.fn() };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit insert failed')),
    };
    const service = new AttendanceSessionsService(prisma as never, attendance as never, audit as never);

    await expect(
      service.close(campusId, session.id, caller as never),
    ).rejects.toThrow('audit insert failed');

    expect(tx.attendanceSession.update).toHaveBeenCalledWith({
      where: { id: session.id },
      data: expect.objectContaining({ status: SessionStatus.CLOSED }),
    });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'attendance.session.close',
        entity: 'AttendanceSession',
        entityId: session.id,
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
