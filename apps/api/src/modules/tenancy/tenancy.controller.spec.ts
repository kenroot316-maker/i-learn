import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { TenancyController } from './tenancy.controller';

describe('TenancyController campus directory', () => {
  const tx = {
    $queryRaw: jest.fn(),
    campus: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(),
    campus: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn(), count: jest.fn() },
  };
  const audit = { write: jest.fn(), writeInTransaction: jest.fn() };
  let controller: TenancyController;

  const select = {
    id: true,
    name: true,
    slug: true,
    levelTypes: true,
    faithFormationEnabled: true,
    featureFlags: true,
    createdAt: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.campus.findMany.mockResolvedValue([]);
    tx.$queryRaw.mockResolvedValue([{
      role: Role.HR_OFFICER, campusId: null, organizationId: 'org-a',
      active: true, sessionGeneration: 0,
    }]);
    tx.campus.findMany.mockResolvedValue([]);
    tx.campus.findUnique.mockResolvedValue({ id: 'campus-a', featureFlags: {} });
    tx.campus.update.mockResolvedValue({ id: 'campus-a', featureFlags: { attendance: { outWithoutIn: 'BLOCK' } } });
    prisma.$transaction.mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx));
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org-a' });
    controller = new TenancyController(prisma as never, audit as never);
  });

  it('locks and merges campus feature flags in one transaction for School Controls', async () => {
    const result = await controller.updateSchoolControls(
      'campus-a',
      { outWithoutIn: 'BLOCK' },
      {
        user: {
          sub: 'network-admin',
          email: 'admin@example.test',
          role: Role.SUPER_ADMIN,
          campusId: null,
          name: 'Network Admin',
        },
      } as never,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      id: 'campus-a',
      featureFlags: { attendance: { outWithoutIn: 'BLOCK' } },
    });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'campus.school_controls.updated',
        campusId: 'campus-a',
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('updates campus metadata and appends its audit row on the same locked transaction', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'campus-a' }]);
    const updated = { id: 'campus-a', name: 'Updated Campus' };
    tx.campus.update.mockResolvedValueOnce(updated);

    const result = await controller.updateCampus(
      'campus-a',
      { name: 'Updated Campus', faithFormationEnabled: false },
      {
        user: {
          sub: 'network-admin',
          email: 'admin@example.test',
          role: Role.SUPER_ADMIN,
          campusId: null,
          name: 'Network Admin',
        },
      } as never,
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(String(tx.$queryRaw.mock.calls[0][0].join(' '))).toContain('FOR UPDATE');
    expect(tx.campus.update).toHaveBeenCalledWith({
      where: { id: 'campus-a' },
      data: { name: 'Updated Campus', faithFormationEnabled: false },
    });
    expect(result).toEqual(updated);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'campus.updated',
        entity: 'Campus',
        entityId: 'campus-a',
        campusId: 'campus-a',
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('does not resolve School Controls when the in-transaction audit append fails', async () => {
    const auditFailure = new Error('audit append unavailable');
    audit.writeInTransaction.mockRejectedValueOnce(auditFailure);

    await expect(
      controller.updateSchoolControls(
        'campus-a',
        { outWithoutIn: 'BLOCK' },
        {
          user: {
            sub: 'network-admin',
            email: 'admin@example.test',
            role: Role.SUPER_ADMIN,
            campusId: null,
            name: 'Network Admin',
          },
        } as never,
      ),
    ).rejects.toBe(auditFailure);

    expect(tx.campus.update).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'campus.school_controls.updated' }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('limits a campus-bound account to its own campus and returns only session fields', async () => {
    await controller.listCampuses({
      user: {
        sub: 'student-1',
        email: 'student@example.test',
        role: Role.STUDENT,
        campusId: 'campus-a',
        name: 'Student',
      },
    });

    expect(prisma.campus.findMany).toHaveBeenCalledWith({
      where: { id: 'campus-a' },
      select,
      orderBy: { name: 'asc' },
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('allows an unpinned SUPER_ADMIN to resolve the global campus directory', async () => {
    await controller.listCampuses({
      user: {
        sub: 'superadmin-1',
        email: 'superadmin@example.test',
        role: Role.SUPER_ADMIN,
        campusId: null,
        name: 'Super Admin',
      },
    });

    expect(prisma.campus.findMany).toHaveBeenCalledWith({
      select,
      orderBy: { name: 'asc' },
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('limits an unpinned HR_OFFICER to campuses in the assigned organization', async () => {
    await controller.listCampuses({
      user: {
        sub: 'hr-1',
        email: 'hr@example.test',
        role: Role.HR_OFFICER,
        campusId: null,
        name: 'HR Officer',
      },
    });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(String(tx.$queryRaw.mock.calls[0][0].join(' '))).toContain('FOR SHARE');
    expect(tx.campus.findMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-a' },
      select,
      orderBy: { name: 'asc' },
    });
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
  });

  it('fails closed when an HR_OFFICER has no organization assignment', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{
      role: Role.HR_OFFICER, campusId: null, organizationId: null,
      active: true, sessionGeneration: 0,
    }]);

    await expect(
      controller.listCampuses({
        user: {
          sub: 'hr-unassigned',
          email: 'hr-unassigned@example.test',
          role: Role.HR_OFFICER,
          campusId: null,
          name: 'Unassigned HR Officer',
        },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(tx.campus.findMany).not.toHaveBeenCalled();
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
  });

  it('fails closed when a non-network account has no campus assignment', async () => {
    await expect(
      controller.listCampuses({
        user: {
          sub: 'unassigned-1',
          email: 'unassigned@example.test',
          role: Role.STUDENT,
          campusId: null,
          name: 'Unassigned Student',
        },
      }),
    ).resolves.toEqual([]);

    expect(prisma.campus.findMany).not.toHaveBeenCalled();
  });
  it('rejects a stale HR session before returning the campus directory', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{
      role: Role.HR_OFFICER, campusId: null, organizationId: 'org-a',
      active: true, sessionGeneration: 9,
    }]);
    await expect(controller.listCampuses({
      user: {
        sub: 'hr-1', email: 'hr@example.test', role: Role.HR_OFFICER,
        campusId: null, sessionGeneration: 8,
      },
    } as never)).rejects.toThrow('Your account permissions changed');
    expect(tx.campus.findMany).not.toHaveBeenCalled();
  });

  it('rejects HR campus detail when the campus no longer belongs to the locked organization', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{
        role: Role.HR_OFFICER, campusId: null, organizationId: 'org-a',
        active: true, sessionGeneration: 0,
      }])
      .mockResolvedValueOnce([]);
    await expect(controller.campusDetail('campus-moved', {
      user: {
        sub: 'hr-1', email: 'hr@example.test', role: Role.HR_OFFICER,
        campusId: null, sessionGeneration: 0,
      },
    } as never)).rejects.toThrow('You cannot view campuses outside your organization.');
    expect(tx.campus.findUnique).not.toHaveBeenCalled();
  });

});
