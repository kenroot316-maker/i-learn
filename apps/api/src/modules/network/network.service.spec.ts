import { ForbiddenException } from '@nestjs/common';
import { NetworkService } from './network.service';

describe('network dashboard authorization', () => {
  const caller = {
    sub: 'hr-reader',
    role: 'HR_OFFICER',
    campusId: null,
    sessionGeneration: 4,
  };

  it('locks and validates the caller before resolving organization campuses', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'HR_OFFICER',
        campusId: null,
        organizationId: 'org-current',
        active: true,
        sessionGeneration: 4,
      }]),
      campus: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn(),
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new NetworkService(prisma as never);

    const result = await service.summary(caller as never);

    expect(String(tx.$queryRaw.mock.calls[0][0])).toContain('FOR SHARE');
    expect(tx.campus.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-current' },
    }));
    expect(result.campuses).toEqual([]);
    expect(result.totals.name).toBe('Network total');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale HR session before reading campus metrics', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'HR_OFFICER',
        campusId: null,
        organizationId: 'org-new',
        active: true,
        sessionGeneration: 5,
      }]),
      campus: { findMany: jest.fn() },
      $executeRaw: jest.fn(),
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new NetworkService(prisma as never);

    await expect(service.summary(caller as never)).rejects.toBeInstanceOf(ForbiddenException);

    expect(tx.campus.findMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('fails closed when the network account has no organization', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{
        role: 'HR_OFFICER',
        campusId: null,
        organizationId: null,
        active: true,
        sessionGeneration: 4,
      }]),
      campus: { findMany: jest.fn() },
      $executeRaw: jest.fn(),
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const service = new NetworkService(prisma as never);

    await expect(service.summary(caller as never)).rejects.toThrow(
      'Your network account is not assigned to an organization.',
    );
    expect(tx.campus.findMany).not.toHaveBeenCalled();
  });
});
