import { ConflictException } from '@nestjs/common';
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
    },
  };
  const audit = { write: jest.fn() };
  let controller: UsersController;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ ...target });
    prisma.user.update.mockResolvedValue({ ...target, active: false, sessionGeneration: 1 });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      ...target,
      active: false,
      sessionGeneration: 1,
      campus: { name: 'Main Campus' },
    });
    audit.write.mockResolvedValue(undefined);
    controller = new UsersController(prisma as never, audit as never);
  });

  it('increments the session generation when an administrator deactivates an account', async () => {
    await controller.update(target.id, { active: false }, { user: admin } as never);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: target.id },
      data: {
        active: false,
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
    prisma.user.update.mockResolvedValueOnce({
      ...target,
      active: true,
      sessionGeneration: 2,
    });
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      ...target,
      active: true,
      sessionGeneration: 2,
      campus: { name: 'Main Campus' },
    });

    await controller.update(target.id, { active: true }, { user: admin } as never);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: target.id },
      data: {
        active: true,
        sessionGeneration: { increment: 1 },
      },
    });
  });

  it('does not increment the session generation for unrelated profile changes', async () => {
    await controller.update(target.id, { name: 'Updated Staff Name' }, { user: admin } as never);

    const [input] = prisma.user.update.mock.calls[0];
    expect(input.data).toEqual({ name: 'Updated Staff Name' });
    expect(input.data).not.toHaveProperty('sessionGeneration');
  });

  it('does not increment the generation when the active state is unchanged', async () => {
    await controller.update(target.id, { active: true }, { user: admin } as never);

    const [input] = prisma.user.update.mock.calls[0];
    expect(input.data).toEqual({ active: true });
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

  it('rejects an administrator reset when the target changed after authorization checks', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.resetPassword(
        target.id,
        { newPassword: 'A-strong-new-password-42' },
        { user: admin } as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(audit.write).not.toHaveBeenCalled();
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
  });
});
