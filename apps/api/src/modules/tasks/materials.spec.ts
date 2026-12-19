import { Role } from '@prisma/client';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TasksService } from './tasks.service';

/**
 * Unit tests for the S22 course-materials mechanics — mirrors the
 * notifications.service.spec.ts mocking style: a prisma double where
 * withTenant() runs its fn against the same mock tx, and the service is
 * constructed by hand. No database. The feature-flag gate reads the campus
 * off the root double; everything tenant-scoped flows through the tx.
 */

const CAMPUS = 'campus-1';
const TEACHER = { sub: 'faculty-1', email: 'teacher@aass.local', role: Role.FACULTY, name: 'T. Reyes' };
const ADMIN = { sub: 'admin-1', email: 'admin@aass.local', role: Role.CAMPUS_ADMIN, name: 'A. Cruz' };

const LOAD_ROW = {
  id: 'load-1',
  campusId: CAMPUS,
  facultyId: TEACHER.sub,
  subjectId: 'subj-1',
  termId: 'term-1',
  sectionId: 'sec-1',
  subject: { code: 'MATH7', name: 'Mathematics 7' },
  term: { code: 'Q1' },
  section: { id: 'sec-1', name: '7 - Sampaguita', gradeLevel: 'G7', levelType: 'JHS', program: null },
};

const TOMORROW = () => new Date(Date.now() + 86_400_000);
const YESTERDAY = () => new Date(Date.now() - 86_400_000);

/** A prisma double where withTenant() runs its fn against the same mock tx. */
function mockPrisma(tx: Record<string, unknown>, campus = { featureFlags: { tasks: { enabled: true } } }) {
  return {
    campus: { findUnique: jest.fn().mockResolvedValue(campus) },
    $transaction: (fn: (mock: unknown) => unknown) => Promise.resolve(fn({ $executeRaw: async () => 0, ...tx })),
  };
}

function service(tx: Record<string, unknown>, campus?: { featureFlags: { tasks: { enabled: boolean } } }) {
  return new TasksService(mockPrisma(tx, campus) as never, { write: jest.fn().mockResolvedValue(undefined) } as never, {} as never);
}

const loadTx = (over: Record<string, unknown> = {}) => ({
  sectionSubject: { findUnique: jest.fn().mockResolvedValue({ ...LOAD_ROW, ...over }) },
  ...over,
});

/* ------------------------------- authoring -------------------------------- */

describe('TasksService.createMaterial — the author gate', () => {
  it('creates on the teacher’s own load and audits', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'mat-1' });
    const write = jest.fn().mockResolvedValue(undefined);
    const svc = new TasksService(
      mockPrisma({ ...loadTx(), learningMaterial: { create } }) as never,
      { write } as never,
      {} as never,
    );

    const result = await svc.createMaterial(CAMPUS, TEACHER, 'load-1', {
      title: 'Q1 reading list',
      body: 'Bring the workbook every MTH.',
    });

    expect(result).toEqual({ id: 'mat-1' });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        campusId: CAMPUS,
        sectionSubjectId: 'load-1',
        createdById: TEACHER.sub,
        title: 'Q1 reading list',
      }),
    });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ action: 'task.material.created' }));
  });

  it('refuses a material with neither a note nor a link', async () => {
    const svc = service(loadTx());
    await expect(
      svc.createMaterial(CAMPUS, TEACHER, 'load-1', { title: 'Empty', body: '   ' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a link that is not http(s)', async () => {
    const svc = service(loadTx());
    await expect(
      svc.createMaterial(CAMPUS, TEACHER, 'load-1', { title: 'Bad', linkUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses another teacher’s load (the ownership fact)', async () => {
    const svc = service(loadTx({ facultyId: 'someone-else' }));
    await expect(
      svc.createMaterial(CAMPUS, TEACHER, 'load-1', { title: 'X', body: 'Y' }),
    ).rejects.toThrow(ForbiddenException);
  });
});

/* ------------------------------ faculty read ------------------------------ */

describe('TasksService.loadMaterials — the author’s course page', () => {
  it('admits oversight as read-only (canAuthor false, no Forbidden)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const svc = service({ ...loadTx({ facultyId: 'someone-else' }), learningMaterial: { findMany } });

    const result = await svc.loadMaterials(CAMPUS, ADMIN, 'load-1');

    expect(result.canAuthor).toBe(false);
    expect(result.materials).toEqual([]);
  });

  it('states visibility the way a learner experiences it', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'a', title: 'Live', body: 'b', linkUrl: null, availableFrom: null, archivedAt: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 'b', title: 'Archived', body: 'b', linkUrl: null, availableFrom: null, archivedAt: YESTERDAY(), createdAt: new Date(), updatedAt: new Date() },
      { id: 'c', title: 'Scheduled', body: 'b', linkUrl: null, availableFrom: TOMORROW(), archivedAt: null, createdAt: new Date(), updatedAt: new Date() },
    ]);
    const svc = service({ ...loadTx(), learningMaterial: { findMany } });

    const result = await svc.loadMaterials(CAMPUS, TEACHER, 'load-1');

    const byId = Object.fromEntries(result.materials.map((m: { id: string; visible: boolean }) => [m.id, m.visible]));
    expect(byId).toEqual({ a: true, b: false, c: false });
    expect(result.canAuthor).toBe(true);
  });
});

/* ------------------------------- learner read ----------------------------- */

describe('TasksService.studentMaterials — the learner’s course pages', () => {
  const studentTx = (materials: unknown[], enrollments = [{ sectionId: 'sec-1' }]) => ({
    student: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'stu-1',
        person: { lastName: 'Santos', firstName: 'Maria' },
        enrollments: enrollments.map((sectionId) => ({ sectionId, section: { name: '7 - Sampaguita' } })),
      }),
    },
    enrollment: {
      findMany: jest.fn().mockResolvedValue(enrollments.map((row) => ({ sectionId: row.sectionId }))),
    },
    learningMaterial: { findMany: jest.fn().mockResolvedValue(materials) },
  });

  const loadOf = (id: string) => ({
    id,
    subject: { code: 'MATH7', name: 'Mathematics 7' },
    section: { name: '7 - Sampaguita' },
    term: { code: 'Q1' },
  });

  it('returns only live materials, grouped per load', async () => {
    const materials = [
      { id: 'a', title: 'Live', body: 'b', linkUrl: null, availableFrom: null, archivedAt: null, createdAt: new Date(), load: loadOf('load-1') },
      { id: 'c', title: 'Scheduled', body: 'b', linkUrl: null, availableFrom: TOMORROW(), archivedAt: null, createdAt: new Date(), load: loadOf('load-1') },
      { id: 'd', title: 'Other class', body: 'b', linkUrl: null, availableFrom: null, archivedAt: null, createdAt: new Date(), load: loadOf('load-2') },
    ];
    const tx = studentTx(materials);
    const svc = service(tx);

    const result = await svc.studentMaterials(CAMPUS, { ...TEACHER, sub: 'maria-user', role: Role.STUDENT });

    // 'a' reached the query but the where-clause is what keeps the learner
    // honest — this mock returns it unfiltered, so assert the projection
    // groups what it is given and the WHERE was asked correctly.
    expect(tx.learningMaterial.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ archivedAt: null, load: { sectionId: { in: ['sec-1'] } } }),
      }),
    );
    expect(result.loads).toHaveLength(2);
    expect(result.loads[0].subjectCode).toBe('MATH7');
    expect(result.student.name).toBe('Santos, Maria');
  });

  it('an unenrolled learner gets an honest empty page', async () => {
    const tx = studentTx([], []);
    const svc = service(tx);

    const result = await svc.studentMaterials(CAMPUS, { ...TEACHER, sub: 'maria-user', role: Role.STUDENT });

    expect(result.loads).toEqual([]);
    expect(tx.learningMaterial.findMany).not.toHaveBeenCalled();
  });
});

/* ------------------------------ archive rules ----------------------------- */

describe('TasksService archive/unarchive — the soft delete', () => {
  it('archives and unarchives with the right audit actions', async () => {
    const update = jest.fn().mockResolvedValue({});
    const write = jest.fn().mockResolvedValue(undefined);
    const material = { id: 'mat-1', title: 'T', body: 'b', linkUrl: null, sectionSubjectId: 'load-1' };
    const svc = new TasksService(
      mockPrisma({
        ...loadTx(),
        learningMaterial: { findUnique: jest.fn().mockResolvedValue(material), update },
      }) as never,
      { write } as never,
      {} as never,
    );

    await svc.archiveMaterial(CAMPUS, TEACHER, 'mat-1');
    expect(update).toHaveBeenLastCalledWith({ where: { id: 'mat-1' }, data: { archivedAt: expect.any(Date) } });
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'task.material.archived' }));

    await svc.unarchiveMaterial(CAMPUS, TEACHER, 'mat-1');
    expect(update).toHaveBeenLastCalledWith({ where: { id: 'mat-1' }, data: { archivedAt: null } });
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'task.material.unarchived' }));
  });

  it('an edit that leaves neither note nor link is refused; clearing one field is fine', async () => {
    const update = jest.fn().mockResolvedValue({});
    const material = { id: 'mat-1', title: 'T', body: 'keep me', linkUrl: 'https://x.test', sectionSubjectId: 'load-1' };
    const svc = new TasksService(
      mockPrisma({
        ...loadTx(),
        learningMaterial: { findUnique: jest.fn().mockResolvedValue(material), update },
      }) as never,
      { write: jest.fn() } as never,
      {} as never,
    );

    // Clearing just the link keeps the body — legal.
    await svc.updateMaterial(CAMPUS, TEACHER, 'mat-1', { linkUrl: null });
    expect(update).toHaveBeenCalled();

    // Clearing both (body cleared while link already cleared by the same edit) — refused.
    await expect(
      svc.updateMaterial(CAMPUS, TEACHER, 'mat-1', { body: null, linkUrl: null }),
    ).rejects.toThrow(BadRequestException);
  });
});
