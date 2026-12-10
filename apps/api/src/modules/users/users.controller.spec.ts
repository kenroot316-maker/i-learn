import { Role } from '@prisma/client';
import { UsersController } from './users.controller';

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
    active: true,
    sessionGeneration: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const prisma = {
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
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
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.update.mockResolvedValue({ ...target, active: false, sessionGeneration: 1 });
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      ...target,
      active: false,
      sessionGeneration: 1,
      campus: { name: 'Main Campus' },
    });
    audit.write.mockResolvedValue(undefined);
    controller = new UsersController(prisma as never, audit as never);
  });


  it('keeps the default user directory page bounded at 300 rows', async () => {
    await controller.list({}, { user: admin } as never);

    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 300,
      skip: 0,
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    }));
  });

  it('uses the requested bounded page size and offset', async () => {
    await controller.list({ take: 75, skip: 225 }, { user: admin } as never);

    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 75,
      skip: 225,
    }));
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
});
