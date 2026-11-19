import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { TenancyController } from './tenancy.controller';

describe('TenancyController campus directory', () => {
  const prisma = {
    campus: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
  };
  const audit = { write: jest.fn() };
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
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org-a' });
    controller = new TenancyController(prisma as never, audit as never);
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

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'hr-1' },
      select: { organizationId: true },
    });
    expect(prisma.campus.findMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-a' },
      select,
      orderBy: { name: 'asc' },
    });
  });

  it('fails closed when an HR_OFFICER has no organization assignment', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: null });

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
});
