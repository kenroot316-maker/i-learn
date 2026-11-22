import {
  GradeComponent,
  SubmissionMode,
  TaskKind,
  TaskStatus,
} from '@prisma/client';
import { TasksService } from './tasks.service';

const caller = {
  sub: 'teacher-1',
  campusId: 'campus-1',
  role: 'FACULTY',
  name: 'Test Teacher',
  email: 'teacher@example.test',
} as any;

function fixture(writeInTransaction = jest.fn().mockResolvedValue(undefined)) {
  const createdTask = {
    id: 'task-1',
    status: TaskStatus.DRAFT,
    kind: TaskKind.QUIZ,
    component: GradeComponent.WW,
  };
  const existingTask = {
    id: 'task-1',
    sectionSubjectId: 'load-1',
    status: TaskStatus.DRAFT,
    kind: TaskKind.QUIZ,
    title: 'Old title',
    instructions: null,
    component: GradeComponent.WW,
    submissionMode: SubmissionMode.ONLINE,
    availableFrom: null,
    dueAt: null,
    closesAt: null,
    timeLimitMinutes: null,
    allowLate: true,
    latePenaltyPercent: null,
    closesHard: false,
    maxAttempts: 1,
    allowResubmit: false,
    randomizeOptions: true,
    maxScore: 10,
    rubric: null,
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    task: {
      create: jest.fn().mockResolvedValue(createdTask),
      update: jest.fn().mockResolvedValue({ ...existingTask, title: 'Renamed task' }),
    },
    taskAnswer: {
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const prisma = {
    $transaction: jest.fn((work: (client: any) => Promise<unknown>) => work(tx)),
  };
  const audit = {
    writeInTransaction,
    write: jest.fn(),
  };
  const service = new TasksService(prisma as any, audit as any, {} as any);

  jest.spyOn(service as any, 'assertQuizzesEnabled').mockResolvedValue(undefined);
  jest.spyOn(service as any, 'assertTasksEnabled').mockResolvedValue(undefined);
  jest.spyOn(service as any, 'loadOf').mockResolvedValue({
    loadId: 'load-1',
    isBasicEd: false,
  });

  return { service, prisma, tx, audit, existingTask };
}

describe('TasksService audit atomicity', () => {
  it('appends task-created evidence through the tenant transaction client', async () => {
    const { service, tx, audit } = fixture();

    await service.createTask('campus-1', caller, {
      loadId: 'load-1',
      kind: TaskKind.QUIZ,
      title: 'Unit quiz',
      component: GradeComponent.WW,
      maxScore: 10,
    });

    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        campusId: 'campus-1',
        userId: caller.sub,
        action: 'task.created',
        entity: 'Task',
        entityId: 'task-1',
      }),
    );
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('does not resolve a task update when its in-transaction audit append fails', async () => {
    const auditFailure = new Error('audit store unavailable');
    const writeInTransaction = jest.fn().mockRejectedValue(auditFailure);
    const { service, tx, prisma, audit, existingTask } = fixture(writeInTransaction);

    jest.spyOn(service as any, 'lockTaskAndLoad').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'loadTask').mockResolvedValue(existingTask);

    await expect(
      service.updateTask('campus-1', caller, 'task-1', { title: 'Renamed task' }),
    ).rejects.toBe(auditFailure);

    expect(tx.task.update).toHaveBeenCalled();
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'task.updated',
        entityId: 'task-1',
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(audit.write).not.toHaveBeenCalled();
  });
});
