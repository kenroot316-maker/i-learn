import { Role } from '@prisma/client';
import { PortalController } from './portal.controller';

describe('PortalController parent identity authorization', () => {
  it('locks the guardian account identity and campus-scoped child links for the portal transaction', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ id: 'guardian-1' }])
      .mockResolvedValueOnce([{ studentId: 'child-1' }, { studentId: 'child-2' }]);
    const tx = { $queryRaw: queryRaw };
    const controller = new PortalController({} as never);

    const identity = await (controller as any).resolveIdentity(
      tx,
      { sub: 'parent-user-1', role: Role.PARENT } as never,
      'campus-1',
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    const guardianSql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(guardianSql).toContain('FROM "Guardian" g');
    expect(guardianSql).toContain('g."userId"');
    expect(guardianSql).toContain('g."campusId"');
    expect(guardianSql).toContain('FOR KEY SHARE OF g');
    const linksSql = (queryRaw.mock.calls[1][0] as TemplateStringsArray).join('?');
    expect(linksSql).toContain('INNER JOIN "Guardian"');
    expect(linksSql).toContain('INNER JOIN "Student"');
    expect(linksSql).toContain('g."userId"');
    expect(linksSql).toContain('g."campusId"');
    expect(linksSql).toContain('s."campusId"');
    expect(linksSql).toContain('FOR KEY SHARE OF gs, g, s');
    expect(identity).toEqual({
      role: Role.PARENT,
      guardianId: 'guardian-1',
      childIds: ['child-1', 'child-2'],
    });
  });

  it('locks the campus-scoped student account identity before resolving portal details', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'student-1' }]);
    const student = { id: 'student-1', campusId: 'campus-1' };
    const resolveStudent = jest.fn().mockResolvedValue(student);
    const tx = {
      student: { findFirst: resolveStudent },
      $queryRaw: queryRaw,
    };
    const controller = new PortalController({} as never);
    const identity = await (controller as any).resolveIdentity(
      tx,
      { sub: 'student-user-1', role: Role.STUDENT } as never,
      'campus-1',
    );
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('FROM "Student" s');
    expect(sql).toContain('s."userId"');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF s');
    expect(resolveStudent).toHaveBeenCalledWith(tx, 'student-user-1', 'campus-1');
    expect(identity).toEqual({ role: Role.STUDENT, studentId: 'student-1', childIds: ['student-1'] });
  });
});
