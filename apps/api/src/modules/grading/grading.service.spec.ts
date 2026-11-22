import { GradeComponent, Role } from '@prisma/client';
import { GradingService } from './grading.service';

describe('GradingService atomic audit writes', () => {
  const campusId = 'campus-1';
  const caller = {
    sub: 'faculty-1',
    email: 'faculty@example.test',
    name: 'Class Adviser',
    role: Role.FACULTY,
    campusId,
  };

  const scope = {
    loadId: 'load-1',
    campusId,
    sectionId: 'section-1',
    sectionName: 'Grade 7 - Amethyst',
    gradeLevel: 'Grade 7',
    levelType: 'JHS',
    program: null,
    subjectId: 'subject-1',
    subjectCode: 'MATH',
    subjectName: 'Mathematics',
    termId: 'term-1',
    termCode: 'Q1',
    termType: 'QUARTER',
    termStartsAt: new Date('2026-06-01T00:00:00.000Z'),
    termEndsAt: new Date('2026-10-01T00:00:00.000Z'),
    isBasicEd: true,
    weightGroup: null,
    mapehFamily: null,
    schedule: [],
    facultyName: 'Class Adviser',
    adviserName: 'Class Adviser',
  };

  it('does not commit saved scores when the audit append fails', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-1', studentId: 'student-1' }]),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({ id: 'grade-1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit store unavailable')),
    };
    const service = new GradingService(prisma as never, audit as never, {} as never);
    jest.spyOn(service as any, 'resolveScope').mockResolvedValue(scope as never);
    jest.spyOn(service as any, 'lockGradebookScope').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'assertUnlocked').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'invalidateReviewFamily').mockResolvedValue(undefined);

    await expect(
      service.saveScores(
        campusId,
        {
          loadId: 'load-1',
          entries: [
            {
              enrollmentId: 'enrollment-1',
              component: GradeComponent.WW,
              rawScore: 80,
              baseScore: 100,
            },
          ],
        } as never,
        caller as never,
      ),
    ).rejects.toThrow('audit store unavailable');

    expect(tx.grade.upsert).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId,
        userId: caller.sub,
        action: 'grade.scores_saved',
        entity: 'Grade',
        entityId: 'load-1',
        meta: expect.objectContaining({
          after: expect.objectContaining({ saved: 1, cleared: 0 }),
          changes: [
            expect.objectContaining({
              gradeId: 'grade-1',
              enrollmentId: 'enrollment-1',
              component: GradeComponent.WW,
            }),
          ],
        }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not commit a task aggregate push when its gradebook audit append fails', async () => {
    const tx = {
      enrollment: {
        findMany: jest.fn().mockResolvedValue([{ id: 'enrollment-1', studentId: 'student-1' }]),
      },
      grade: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({ id: 'grade-2' }),
      },
    };
    const audit = {
      writeInTransaction: jest.fn().mockRejectedValue(new Error('audit store unavailable')),
    };
    const service = new GradingService({} as never, audit as never, {} as never);
    jest.spyOn(service as any, 'resolveScope').mockResolvedValue(scope as never);
    jest.spyOn(service as any, 'lockGradebookScope').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'assertUnlocked').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'invalidateReviewFamily').mockResolvedValue(undefined);

    await expect(
      service.pushComponentAggregateInTransaction(
        tx as never,
        campusId,
        {
          loadId: 'load-1',
          component: GradeComponent.WW,
          sourceTaskId: 'task-1',
          entries: [{ enrollmentId: 'enrollment-1', rawScore: 8, baseScore: 10 }],
        },
        caller as never,
      ),
    ).rejects.toThrow('audit store unavailable');

    expect(tx.grade.upsert).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'grade.component_pushed',
        entityId: 'load-1',
        meta: expect.objectContaining({
          component: GradeComponent.WW,
          sourceTaskId: 'task-1',
          created: 1,
        }),
      }),
    );
  });
});
