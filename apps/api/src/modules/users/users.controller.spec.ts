import { BadRequestException, ConflictException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { UsersController } from './users.controller';
import { KNOWN_DEFAULT_PASSWORD } from './passwords';

describe('UsersController session generation', () => {
  const admin = {
    sub: 'network-admin',
    email: 'admin@example.test',
    name: 'Network Admin',
    role: Role.SUPER_ADMIN,
    campusId: null,
  };
  const target = {
    id: 'staff-1',
    email: 'staff@example.test',
    name: 'Campus Faculty',
    role: Role.FACULTY,
    campusId: 'campus-main',
    organizationId: null,
    active: true,
    sessionGeneration: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const prisma = {
    $transaction: jest.fn(),
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
    },
    campus: {
      findUnique: jest.fn(),
    },
    organization: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ id: 'org-main' }]),
      findUnique: jest.fn().mockResolvedValue({ id: 'org-new' }),
    },
  };
  const transactionClient = {
    $queryRaw: jest.fn().mockResolvedValue([{
      role: Role.SUPER_ADMIN,
      campusId: null,
      organizationId: 'org-main',
      active: true,
      sessionGeneration: 0,
    }]),
    user: { updateMany: jest.fn() },
  };
  const audit = { write: jest.fn(), writeInTransaction: jest.fn().mockResolvedValue(undefined) };
  let controller: UsersController;

  beforeEach(() => {
    jest.clearAllMocks();
    transactionClient.user.updateMany = prisma.user.updateMany;
    prisma.$transaction = jest.fn(async (operation: (tx: typeof transactionClient) => unknown) =>
      operation(transactionClient),
    ) as never;
    prisma.user.findUnique.mockResolvedValue({ ...target });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      ...target,
      active: false,
      sessionGeneration: 1,
      campus: { name: 'Main Campus' },
    });
    audit.write.mockResolvedValue(undefined);
    audit.writeInTransaction.mockResolvedValue(undefined);
    controller = new UsersController(prisma as never, audit as never);
  });

  it('increments the session generation when an administrator deactivates an account', async () => {
    await controller.update(target.id, { active: false }, { user: admin } as never);

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: target.id,
        role: target.role,
        campusId: target.campusId,
        organizationId: target.organizationId,
        active: target.active,
        sessionGeneration: target.sessionGeneration,
      },
      data: {
        active: false,
        campusId: target.campusId,
        organizationId: target.organizationId,
        sessionGeneration: { increment: 1 },
      },
    });
  });

  it('increments the session generation again when an administrator reactivates an account', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({
      ...target,
      active: false,
      sessionGeneration: 1,
    });
    
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      ...target,
      active: true,
      sessionGeneration: 2,
      campus: { name: 'Main Campus' },
    });

    await controller.update(target.id, { active: true }, { user: admin } as never);

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: target.id,
        role: target.role,
        campusId: target.campusId,
        organizationId: target.organizationId,
        active: false,
        sessionGeneration: 1,
      },
      data: {
        active: true,
        campusId: target.campusId,
        organizationId: target.organizationId,
        sessionGeneration: { increment: 1 },
      },
    });
  });

  it('does not increment the session generation for unrelated profile changes', async () => {
    await controller.update(target.id, { name: 'Updated Staff Name' }, { user: admin } as never);

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.data).toEqual({
      name: 'Updated Staff Name',
      campusId: target.campusId,
      organizationId: target.organizationId,
    });
    expect(input.data).not.toHaveProperty('sessionGeneration');
  });

  it('does not increment the generation when the active state is unchanged', async () => {
    await controller.update(target.id, { active: true }, { user: admin } as never);

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.data).toEqual({
      active: true,
      campusId: target.campusId,
      organizationId: target.organizationId,
    });
    expect(input.data).not.toHaveProperty('sessionGeneration');
  });

  it('rejects the well-known demo password during account creation', async () => {
    await expect(
      controller.create(
        {
          email: 'new.user@example.test',
          name: 'New User',
          role: Role.FACULTY,
          campusId: 'campus-main',
          password: KNOWN_DEFAULT_PASSWORD,
        },
        { user: admin } as never,
      ),
    ).rejects.toThrow('well-known default');

    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects an account update when its tenant or role changes after authorization', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.update(target.id, { name: 'Changed by stale request' }, { user: admin } as never),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('rejects an account mutation when the acting administrator was revoked after JWT validation', async () => {
    transactionClient.$queryRaw.mockResolvedValueOnce([{
      role: Role.SUPER_ADMIN,
      campusId: null,
      organizationId: 'org-main',
      active: false,
    }]);

    await expect(
      controller.update(target.id, { name: 'Must not run after revocation' }, { user: admin } as never),
    ).rejects.toThrow('Your account permissions changed');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('rejects a request whose session was revoked after JWT validation', async () => {
    const staleAdmin = { ...admin, sessionGeneration: 3 };
    transactionClient.$queryRaw.mockResolvedValueOnce([{
      role: Role.SUPER_ADMIN,
      campusId: null,
      organizationId: 'org-main',
      active: true,
      sessionGeneration: 4,
    }]);

    await expect(
      controller.update(target.id, { name: 'Stale session request' }, { user: staleAdmin } as never),
    ).rejects.toThrow('Your account permissions changed');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('rolls an account update back when its in-transaction audit append fails', async () => {
    audit.writeInTransaction.mockRejectedValueOnce(new Error('audit store unavailable'));

    await expect(
      controller.update(target.id, { name: 'Must not commit without audit' }, { user: admin } as never),
    ).rejects.toThrow('audit store unavailable');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactionClient,
      expect.objectContaining({
        action: 'user.updated',
        entityId: target.id,
      }),
    );
  });

  it('blocks a campus admin update if the target is moved after the campus check', async () => {
    const campusAdmin = {
      sub: 'campus-admin',
      email: 'campus-admin@example.test',
      name: 'Campus Admin',
      role: Role.CAMPUS_ADMIN,
      campusId: 'campus-main',
    };
    transactionClient.$queryRaw.mockResolvedValueOnce([{
      role: Role.CAMPUS_ADMIN,
      campusId: 'campus-main',
      organizationId: null,
      active: true,
    }]);
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.update(target.id, { name: 'Stale campus edit' }, { user: campusAdmin } as never),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: target.id,
        campusId: 'campus-main',
        role: Role.FACULTY,
        sessionGeneration: target.sessionGeneration,
      }),
    }));
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('increments session generation when organization scope changes', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({
      ...target,
      campusId: null,
      organizationId: 'org-old',
      role: Role.HR_OFFICER,
    });
    await controller.update(
      target.id,
      { organizationId: 'org-new' },
      { user: admin } as never,
    );
    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.data.organizationId).toBe('org-new');
    expect(input.data.sessionGeneration).toEqual({ increment: 1 });
  });

  it('rejects an administrator reset when the target changed after authorization checks', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.resetPassword(
        target.id,
        { newPassword: 'A-strong-new-password-42' },
        { user: admin } as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('increments the session generation when an administrator resets a password', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({
      ...target,
      campus: { organizationId: 'org-main' },
    });

    await controller.resetPassword(
      target.id,
      { newPassword: 'A-strong-new-password-42' },
      { user: admin } as never,
    );

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.where).toEqual({
      id: target.id,
      passwordHash: target.passwordHash,
      sessionGeneration: target.sessionGeneration,
      role: target.role,
      campusId: target.campusId,
      organizationId: target.organizationId,
    });
    expect(input.data.passwordHash).toEqual(expect.any(String));
    expect(input.data.passwordHash).not.toBe('A-strong-new-password-42');
    expect(input.data.sessionGeneration).toEqual({ increment: 1 });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactionClient,
      expect.objectContaining({
        action: 'user.password_reset',
        entityId: target.id,
      }),
    );
  });

  it('locks the HR account and target campus while revalidating organization authorization', async () => {
    const hr = {
      sub: 'hr-user',
      email: 'hr@example.test',
      name: 'HR Officer',
      role: Role.HR_OFFICER,
      campusId: null,
    };
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...target,
        campus: { organizationId: 'org-main' },
      })
      .mockResolvedValueOnce({ organizationId: 'org-main' });
    transactionClient.$queryRaw
      .mockResolvedValueOnce([{
        role: Role.HR_OFFICER,
        campusId: null,
        organizationId: 'org-main',
        active: true,
      }])
      .mockResolvedValueOnce([{ id: 'campus-main' }]);

    await controller.resetPassword(
      target.id,
      { newPassword: 'A-strong-new-password-42' },
      { user: hr } as never,
    );

    expect(transactionClient.$queryRaw).toHaveBeenCalledTimes(2);
    expect(String(transactionClient.$queryRaw.mock.calls[0][0].join(' '))).toContain('FOR SHARE');
    expect(String(transactionClient.$queryRaw.mock.calls[1][0].join(' '))).toContain('FOR SHARE');
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: target.id,
        campusId: target.campusId,
        sessionGeneration: target.sessionGeneration,
      }),
    }));
  });

  it('rejects an HR reset if the target campus no longer belongs to the authorized organization', async () => {
    const hr = {
      sub: 'hr-user',
      email: 'hr@example.test',
      name: 'HR Officer',
      role: Role.HR_OFFICER,
      campusId: null,
    };
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...target,
        campus: { organizationId: 'org-main' },
      })
      .mockResolvedValueOnce({ organizationId: 'org-main' });
    transactionClient.$queryRaw
      .mockResolvedValueOnce([{
        role: Role.HR_OFFICER,
        organizationId: 'org-main',
        active: true,
      }])
      .mockResolvedValueOnce([]);

    await expect(
      controller.resetPassword(
        target.id,
        { newPassword: 'A-strong-new-password-42' },
        { user: hr } as never,
      ),
    ).rejects.toThrow('You can only reset passwords for users in your organization.');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('prevents a campus admin from creating another campus administrator', async () => {
    const campusAdmin = {
      sub: 'campus-admin',
      email: 'campus-admin@example.test',
      name: 'Campus Admin',
      role: Role.CAMPUS_ADMIN,
      campusId: 'campus-main',
    };

    await expect(
      controller.create(
        {
          email: 'new.campus.admin@example.test',
          name: 'New Campus Admin',
          role: Role.CAMPUS_ADMIN,
          campusId: 'campus-main',
          password: 'A-strong-new-password-42',
        },
        { user: campusAdmin } as never,
      ),
    ).rejects.toThrow('assigned by a SUPER_ADMIN');

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('prevents a campus admin from promoting a staff account to campus administrator', async () => {
    const campusAdmin = {
      sub: 'campus-admin',
      email: 'campus-admin@example.test',
      name: 'Campus Admin',
      role: Role.CAMPUS_ADMIN,
      campusId: 'campus-main',
    };

    await expect(
      controller.update(
        target.id,
        { role: Role.CAMPUS_ADMIN },
        { user: campusAdmin } as never,
      ),
    ).rejects.toThrow('assigned by a SUPER_ADMIN');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('blocks generic creation of student and parent accounts without verified record linking', async () => {
    await expect(
      controller.create(
        {
          email: 'new.parent@example.test',
          name: 'New Parent',
          role: Role.PARENT,
          campusId: 'campus-main',
          password: 'A-strong-new-password-42',
        },
        { user: admin } as never,
      ),
    ).rejects.toThrow('verified school-record linking workflow');

    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('blocks changing an existing linked student account to a staff role', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({
      ...target,
      role: Role.STUDENT,
    });

    await expect(
      controller.update(target.id, { role: Role.FACULTY }, { user: admin } as never),
    ).rejects.toThrow('verified school-record linking workflow');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('blocks assigning the student role through generic account management', async () => {
    await expect(
      controller.update(target.id, { role: Role.STUDENT }, { user: admin } as never),
    ).rejects.toThrow('verified school-record linking workflow');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });


  it('requires an explicit organization when creating a network account in a multi-org network', async () => {
    prisma.organization.findMany.mockResolvedValueOnce([
      { id: 'org-main' },
      { id: 'org-secondary' },
    ]);

    await expect(
      controller.create(
        {
          email: 'new.hr@example.test',
          name: 'New HR Officer',
          role: Role.HR_OFFICER,
          password: 'A-strong-new-password-42',
        },
        { user: admin } as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });


  it('rejects account creation when the requested campus does not exist at commit time', async () => {
    transactionClient.$queryRaw
      .mockResolvedValueOnce([{
        role: Role.SUPER_ADMIN,
        campusId: null,
        organizationId: 'org-main',
        active: true,
        sessionGeneration: 0,
      }])
      .mockResolvedValueOnce([]);

    await expect(
      controller.create(
        {
          email: 'new.staff@example.test',
          name: 'New Staff',
          role: Role.FACULTY,
          campusId: 'campus-removed',
          password: 'A-strong-new-password-42',
        },
        { user: admin } as never,
      ),
    ).rejects.toThrow('Campus not found');

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('rejects a campus transfer when the destination campus is missing inside the transaction', async () => {
    transactionClient.$queryRaw
      .mockResolvedValueOnce([{
        role: Role.SUPER_ADMIN,
        campusId: null,
        organizationId: 'org-main',
        active: true,
        sessionGeneration: 0,
      }])
      .mockResolvedValueOnce([]);

    await expect(
      controller.update(
        target.id,
        { campusId: 'campus-removed' },
        { user: admin } as never,
      ),
    ).rejects.toThrow('Campus not found');

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });


  it('rejects an HR password reset when the HR session was revoked after JWT validation', async () => {
    const hr = {
      sub: 'hr-user',
      email: 'hr@example.test',
      name: 'HR Officer',
      role: Role.HR_OFFICER,
      campusId: null,
      sessionGeneration: 11,
    };
    prisma.user.findUnique
      .mockResolvedValueOnce({
        ...target,
        campus: { organizationId: 'org-main' },
      })
      .mockResolvedValueOnce({ organizationId: 'org-main' });
    transactionClient.$queryRaw.mockResolvedValueOnce([{
      role: Role.HR_OFFICER,
      campusId: null,
      organizationId: 'org-main',
      active: true,
      sessionGeneration: 12,
    }]);

    await expect(
      controller.resetPassword(
        target.id,
        { newPassword: 'A-strong-new-password-42' },
        { user: hr } as never,
      ),
    ).rejects.toThrow('Your account permissions changed');

    expect(transactionClient.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

});
