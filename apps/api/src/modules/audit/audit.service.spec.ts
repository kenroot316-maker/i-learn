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
  it('locks the actor and inserts a network event in one transaction', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ organizationId: 'org-at-event-time' }]),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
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

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$queryRaw.mock.calls[0][0])).toContain('FOR SHARE');
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: null,
        organizationId: 'org-at-event-time',
        userId: 'actor-1',
        action: 'user.updated',
      }),
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('locks the campus and inserts a campus event in the tenant transaction', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ organizationId: 'campus-org-at-event-time' }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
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

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$queryRaw.mock.calls[0][0])).toContain('FOR SHARE');
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: 'campus-1',
        organizationId: 'campus-org-at-event-time',
      }),
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('fails closed if the actor row disappeared before a network event', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new AuditService(prisma as never);

    await expect(service.write({
      campusId: null,
      userId: 'missing-actor',
      actorName: 'Missing',
      action: 'user.updated',
      entity: 'User',
    })).rejects.toThrow('Audit actor no longer exists.');
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
  it('scopes campus and network history by event-time organization under RLS', async () => {
    const auditLog = { findMany: jest.fn().mockResolvedValue([]) };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'SUPER_ADMIN',
        campusId: null,
        organizationId: 'org-current',
        active: true,
        sessionGeneration: 0,
      }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      auditLog,
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new AuditService(prisma as never);

    await service.readVisible({
      sub: 'network-admin',
      role: 'SUPER_ADMIN',
      campusId: null,
    } as never);

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain('app.organization_id');
    expect(auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: [
          {},
          {
            OR: [
              { organizationId: 'org-current' },
              {
                organizationId: null,
                campusId: null,
                actor: { is: { organizationId: 'org-current' } },
              },
            ],
          },
        ],
      },
    }));

  });
  it('keeps an explicit campus filter on event-time organization after a campus transfer', async () => {
    const auditLog = { findMany: jest.fn().mockResolvedValue([]) };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'SUPER_ADMIN',
        campusId: null,
        organizationId: 'former-org',
        active: true,
        sessionGeneration: 0,
      }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      auditLog,
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new AuditService(prisma as never);

    await service.readVisible({
      sub: 'network-admin',
      role: 'SUPER_ADMIN',
      campusId: null,
    } as never, { campusId: 'transferred-campus' });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$executeRaw.mock.calls[0][0])).toContain('app.organization_id');
    expect(auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: [
          {},
          { campusId: 'transferred-campus' },
          { organizationId: 'former-org' },
        ],
      },
    }));
    expect(prisma.campus.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a network audit read when the caller session generation is stale', async () => {
    const auditLog = { findMany: jest.fn() };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'HR_OFFICER',
        campusId: null,
        organizationId: 'org-new',
        active: true,
        sessionGeneration: 9,
      }]),
      $executeRaw: jest.fn(),
      auditLog,
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new AuditService(prisma as never);

    await expect(service.readVisible({
      sub: 'hr-reader',
      role: 'HR_OFFICER',
      campusId: null,
      sessionGeneration: 8,
    } as never)).rejects.toThrow('Your account permissions changed. Refresh and try again.');

    expect(auditLog.findMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('fails closed when a network reader has no organization assignment', async () => {
    const auditLog = { findMany: jest.fn() };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn(),
      auditLog,
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new AuditService(prisma as never);

    await expect(service.readVisible({
      sub: 'unassigned-admin',
      role: 'SUPER_ADMIN',
      campusId: null,
    } as never)).rejects.toThrow('Your network account is not assigned to an organization.');
    expect(auditLog.findMany).not.toHaveBeenCalled();

  });

});
