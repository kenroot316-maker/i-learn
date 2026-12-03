import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { UsersController } from './users.controller';

describe('UsersController conditional account writes', () => {
  const admin = {
    sub: 'network-admin',
    email: 'admin@example.test',
    name: 'Network Admin',
    role: Role.SUPER_ADMIN,
    campusId: null,
  };
  const campusAdmin = {
    sub: 'campus-admin',
    email: 'campus-admin@example.test',
    name: 'Campus Admin',
    role: Role.CAMPUS_ADMIN,
    campusId: 'campus-main',
  };
  const hr = {
    sub: 'hr-officer',
    email: 'hr@example.test',
    name: 'HR Officer',
    role: Role.HR_OFFICER,
    campusId: null,
  };
  const target = {
    id: 'staff-1',
    email: 'staff@example.test',
    name: 'Campus Faculty',
    role: Role.FACULTY,
    campusId: 'campus-main',
    active: true,
    sessionGeneration: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const prisma = {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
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

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: target.id },
      data: {
        campusId: 'campus-main',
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
    prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
      ...target,
      active: true,
      sessionGeneration: 2,
      campus: { name: 'Main Campus' },
    });

    await controller.update(target.id, { active: true }, { user: admin } as never);

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: target.id },
      data: {
        campusId: 'campus-main',
        active: true,
        sessionGeneration: { increment: 1 },
      },
    });
  });

  it('does not increment the session generation for unrelated profile changes', async () => {
    await controller.update(target.id, { name: 'Updated Staff Name' }, { user: admin } as never);

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.data).toEqual({ campusId: 'campus-main', name: 'Updated Staff Name' });
    expect(input.data).not.toHaveProperty('sessionGeneration');
  });

  it('does not increment the generation when the active state is unchanged', async () => {
    await controller.update(target.id, { active: true }, { user: admin } as never);

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.data).toEqual({ campusId: 'campus-main', active: true });
    expect(input.data).not.toHaveProperty('sessionGeneration');
  });

  it('rechecks the campus and network-role boundary in a campus admin update', async () => {
    await controller.update(target.id, { name: 'Updated in Main Campus' }, { user: campusAdmin } as never);

    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: target.id,
        campusId: 'campus-main',
        role: { notIn: [Role.SUPER_ADMIN, Role.HR_OFFICER] },
      },
      data: { campusId: 'campus-main', name: 'Updated in Main Campus' },
    });
  });

  it('refuses a campus admin update when the target left the campus before the write', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.update(target.id, { name: 'Must not be written' }, { user: campusAdmin } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechecks campus and network-role scope when a campus admin resets a password', async () => {
    await controller.resetPassword(
      target.id,
      { newPassword: 'StrongPassword!2026' },
      { user: campusAdmin } as never,
    );

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.where).toEqual({
      id: target.id,
      campusId: 'campus-main',
      role: { notIn: [Role.SUPER_ADMIN, Role.HR_OFFICER] },
    });
    expect(input.data.passwordHash).toEqual(expect.any(String));
    expect(input.data.passwordHash).not.toBe('StrongPassword!2026');
  });

  it('refuses a password reset if the target becomes a network role before the write', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.resetPassword(
        target.id,
        { newPassword: 'StrongPassword!2026' },
        { user: hr } as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const [input] = prisma.user.updateMany.mock.calls[0];
    expect(input.where).toEqual({
      id: target.id,
      role: { notIn: [Role.SUPER_ADMIN, Role.HR_OFFICER] },
    });
  });
});
