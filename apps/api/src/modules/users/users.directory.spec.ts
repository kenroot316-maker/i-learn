import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { UsersController } from './users.controller';

describe('UsersController directory tenant scoping', () => {
  const prisma = {
    user: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    campus: {
      findMany: jest.fn(),
    },
  };
  const audit = { write: jest.fn() };
  const controller = new UsersController(prisma as never, audit as never);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org-own' });
    prisma.campus.findMany.mockResolvedValue([
      { id: 'campus-own' },
      { id: 'campus-second' },
    ]);
  });

  it('forces campus admins to their authenticated campus even when they request another campus', async () => {
    const caller = {
      sub: 'campus-admin',
      email: 'admin@example.test',
      role: Role.CAMPUS_ADMIN,
      campusId: 'campus-own',
    };

    await controller.list({ campusId: 'campus-other' }, { user: caller } as never);

    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { campusId: 'campus-own' },
    }));
  });

  it('scopes HR directory results to organization accounts and campuses', async () => {
    const caller = {
      sub: 'hr-user',
      email: 'hr@example.test',
      role: Role.HR_OFFICER,
      campusId: null,
    };

    await controller.list({}, { user: caller } as never);

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: caller.sub },
      select: { organizationId: true },
    });
    expect(prisma.campus.findMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-own' },
      select: { id: true },
    });
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: [{
          OR: [
            { organizationId: 'org-own' },
            { campusId: { in: ['campus-own', 'campus-second'] } },
          ],
        }],
      },
    }));
  });

  it('rejects an HR request for a campus outside its organization before listing users', async () => {
    const caller = {
      sub: 'hr-user',
      email: 'hr@example.test',
      role: Role.HR_OFFICER,
      campusId: null,
    };

    await expect(
      controller.list({ campusId: 'campus-foreign' }, { user: caller } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('fails closed for HR when the current account has no organization', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: null });
    const caller = {
      sub: 'hr-user',
      email: 'hr@example.test',
      role: Role.HR_OFFICER,
      campusId: null,
    };

    await expect(controller.list({}, { user: caller } as never))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('allows SUPER_ADMIN to use the network-wide directory without a campus filter', async () => {
    const caller = {
      sub: 'network-admin',
      email: 'admin@example.test',
      role: Role.SUPER_ADMIN,
      campusId: null,
    };

    await controller.list({}, { user: caller } as never);

    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {},
    }));
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.campus.findMany).not.toHaveBeenCalled();
  });
});
