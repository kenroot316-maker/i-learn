import { AuditService, compareAuditRows } from './audit.service';

describe('audit feed ordering', () => {
  it('sorts newest entries first', () => {
    const older = { id: 'z-old', createdAt: new Date('2026-11-20T10:00:00.000Z') };
    const newer = { id: 'a-new', createdAt: new Date('2026-11-20T11:00:00.000Z') };

    expect([older, newer].sort(compareAuditRows)).toEqual([newer, older]);
  });

  it('uses descending id as a stable tie-breaker for equal timestamps', () => {
    const timestamp = new Date('2026-11-20T11:00:00.000Z');
    const first = { id: 'audit_a', createdAt: timestamp };
    const second = { id: 'audit_z', createdAt: timestamp };

    expect([first, second].sort(compareAuditRows)).toEqual([second, first]);
    expect([second, first].sort(compareAuditRows)).toEqual([second, first]);
  });
});


describe('audit organization snapshots', () => {
  it('stores the actor organization on network events at write time', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ organizationId: 'org-at-event-time' }) },
      campus: { findUnique: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new AuditService(prisma as never);

    await service.write({
      campusId: null,
      userId: 'actor-1',
      actorName: 'Network officer',
      action: 'user.updated',
      entity: 'User',
      entityId: 'target-1',
    });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'actor-1' },
      select: { organizationId: true },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: null,
        organizationId: 'org-at-event-time',
        userId: 'actor-1',
        action: 'user.updated',
      }),
    });
  });

  it('stores the campus organization rather than the actor organization on campus events', async () => {
    const prisma = {
      user: { findUnique: jest.fn() },
      campus: { findUnique: jest.fn().mockResolvedValue({ organizationId: 'campus-org-at-event-time' }) },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          $executeRaw: jest.fn().mockResolvedValue(1),
          auditLog: { create: prisma.auditLog.create },
        }),
      ),
    };
    const service = new AuditService(prisma as never);

    await service.write({
      campusId: 'campus-1',
      userId: 'actor-1',
      actorName: 'Campus officer',
      action: 'student.updated',
      entity: 'Student',
      entityId: 'student-1',
    });

    expect(prisma.campus.findUnique).toHaveBeenCalledWith({
      where: { id: 'campus-1' },
      select: { organizationId: true },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: 'campus-1',
        organizationId: 'campus-org-at-event-time',
      }),
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
