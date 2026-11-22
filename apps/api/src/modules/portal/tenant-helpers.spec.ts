import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { audit } from './tenant-helpers';

describe('tenant helper audit organization snapshot', () => {
  it('captures the campus organization under a row lock in the caller transaction', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ organizationId: 'org-campus' }]);
    const create = jest.fn().mockResolvedValue({ id: 'audit-1' });
    const tx = {
      $queryRaw: queryRaw,
      auditLog: { create },
    } as unknown as Prisma.TransactionClient;

    await audit(
      tx,
      'campus-1',
      { sub: 'staff-1', name: 'Campus Staff' },
      'payment.recorded',
      'Payment',
      'payment-1',
      { amount: 1250 },
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(String(queryRaw.mock.calls[0][0].join(' '))).toContain('"Campus"');
    expect(String(queryRaw.mock.calls[0][0].join(' '))).toContain('FOR SHARE');
    expect(create).toHaveBeenCalledWith({
      data: {
        campusId: 'campus-1',
        organizationId: 'org-campus',
        userId: 'staff-1',
        actorName: 'Campus Staff',
        action: 'payment.recorded',
        entity: 'Payment',
        entityId: 'payment-1',
        meta: { amount: 1250 },
      },
    });
  });

  it('captures the actor organization for a network-scoped event', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ organizationId: 'org-network' }]);
    const create = jest.fn().mockResolvedValue({ id: 'audit-2' });
    const tx = {
      $queryRaw: queryRaw,
      auditLog: { create },
    } as unknown as Prisma.TransactionClient;

    await audit(
      tx,
      null,
      { sub: 'network-admin', name: 'Network Admin' },
      'network.setting.updated',
      'Campus',
      'campus-1',
    );

    expect(String(queryRaw.mock.calls[0][0].join(' '))).toContain('"User"');
    expect(String(queryRaw.mock.calls[0][0].join(' '))).toContain('FOR SHARE');
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: null,
        organizationId: 'org-network',
        userId: 'network-admin',
        action: 'network.setting.updated',
      }),
    });
  });

  it('fails closed when the campus row cannot be resolved', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const create = jest.fn();
    const tx = {
      $queryRaw: queryRaw,
      auditLog: { create },
    } as unknown as Prisma.TransactionClient;

    await expect(
      audit(tx, 'missing-campus', { sub: 'staff-1' }, 'test.action', 'Campus', 'missing-campus'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(create).not.toHaveBeenCalled();
  });
});
