import { Role } from '@prisma/client';
import { TenancyController } from './tenancy.controller';

describe('TenancyController campus directory', () => {
  const prisma = { campus: { findMany: jest.fn() } };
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
  });

  it.each([Role.SUPER_ADMIN, Role.HR_OFFICER])(
    'allows unpinned network role %s to resolve all campuses without returning internal codes',
    async (role) => {
      await controller.listCampuses({
        user: {
          sub: 'network-user',
          email: 'network@example.test',
          role,
          campusId: null,
          name: 'Network User',
        },
      });

      expect(prisma.campus.findMany).toHaveBeenCalledWith({
        select,
        orderBy: { name: 'asc' },
      });
    },
  );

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
