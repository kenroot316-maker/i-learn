import { Role } from '@prisma/client';
import { PortalController } from './portal.controller';

describe('PortalController parent identity authorization', () => {
  it('campus-scopes and locks guardian-child links for the full portal transaction', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ studentId: 'child-1' }, { studentId: 'child-2' }]);
    const guardianFindFirst = jest.fn().mockResolvedValue({ id: 'guardian-1', campusId: 'campus-1' });
    const tx = {
      guardian: { findFirst: guardianFindFirst },
      $queryRaw: queryRaw,
    };
    const controller = new PortalController({} as never);

    const identity = await (controller as any).resolveIdentity(
      tx,
      { sub: 'parent-user-1', role: Role.PARENT } as never,
      'campus-1',
    );

    expect(guardianFindFirst).toHaveBeenCalledWith({
      where: { userId: 'parent-user-1', campusId: 'campus-1' },
      select: { id: true, campusId: true },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('INNER JOIN "Student"');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF gs');
    expect(identity).toEqual({
      role: Role.PARENT,
      guardianId: 'guardian-1',
      childIds: ['child-1', 'child-2'],
    });
  });

  it('does not query guardian-child links for a student identity', async () => {
    const queryRaw = jest.fn();
    const tx = {
      guardian: { findFirst: jest.fn() },
      $queryRaw: queryRaw,
    };
    const controller = new PortalController({} as never);
    const student = { id: 'student-1', campusId: 'campus-1' };
    const resolveStudent = jest.fn().mockResolvedValue(student);

    // Inject the identity resolver's imported student lookup at its module
    // boundary through the transaction's student delegate.
    tx.student = { findFirst: resolveStudent };
    resolveStudent.mockResolvedValue(student);

    // The student branch uses the shared resolver; the test asserts it never
    // enters the parent relationship-lock path.
    const identity = await (controller as any).resolveIdentity(
      tx,
      { sub: 'student-user-1', role: Role.STUDENT } as never,
      'campus-1',
    );
    expect(identity).toEqual({ role: Role.STUDENT, studentId: 'student-1', childIds: ['student-1'] });
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
