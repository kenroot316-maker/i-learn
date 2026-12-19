import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EnrollmentStatus,
  GradeComponent,
  Prisma,
  QuestionType,
  Role,
  SubmissionMode,
  SubmissionStatus,
  TaskKind,
  TaskStatus,
} from '@prisma/client';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { isoDay, manilaDayOf } from '../academic/academic.util';
import { AuditService } from '../audit/audit.service';
import { GradingService } from '../grading/grading.service';
import { usesTransmutation } from '../grading/grading.transmutation';
import {
  aggregateAll,
  applyPenalty,
  attemptExpiresAt,
  autoGrade,
  boardCounts,
  orderOptions,
  questionAnalytics,
  submissionTiming,
  type AggregateRow,
  type GradableAnswer,
  type GradableQuestion,
  type LatePolicy,
} from './tasks.grade';

type Tx = Prisma.TransactionClient;

/**
 * Roles that may read any load's boards without teaching it. Typed as plain
 * strings because `AuthUser.role` is a string, not the `Role` enum — the guard
 * verifies the JWT, it does not narrow the claim to the enum.
 */
const OVERSIGHT_ROLES: readonly string[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN];

/** Attempts get this much slack past `expiresAt` before we force the close. */
const SUBMIT_GRACE_MS = 60_000;

/** Question kinds this module can auto-mark. Mirrors tasks.grade.isAutoGradable. */
const KEYED_TYPES: QuestionType[] = [
  QuestionType.MULTIPLE_CHOICE,
  QuestionType.MULTIPLE_ANSWER,
  QuestionType.TRUE_FALSE,
  QuestionType.NUMBER,
  QuestionType.SHORT_TEXT,
];

export interface TaskAnswersPayload {
  questionId: string;
  selectedOptionIds?: string[];
  textAnswer?: string | null;
  numericAnswer?: number | null;
  /** MediaAsset ids, for FILE_UPLOAD questions. */
  fileAssetIds?: string[];
}

/**
 * The learner's own contribution to a submission, as opposed to its answers.
 *
 * `textResponse` and `attachments` live on the submission because TEXT and FILE
 * tasks have no questions to hang them off — an assignment that says "write a
 * paragraph about X" and "upload your lab report" is the common case, and
 * without these two fields those modes would collect nothing at all.
 */
export interface SubmissionBody {
  textResponse?: string | null;
  attachmentIds?: string[];
}

/**
 * M17 — teacher-authored coursework.
 *
 * Two facts shape almost every method here.
 *
 * **1. "My classes" is `load.facultyId === caller.sub`.** That is the same
 * ownership fact `resolveScope()` enforces in grading and attendance, read from
 * the same column. Authorship is derived from it rather than from a role list,
 * which means an administrator who genuinely teaches a load can author on it,
 * and no administrator can author on someone else's. A parallel check here is
 * how the two would drift.
 *
 * **2. A task is never a grade.** `Grade` is unique per (enrollment, subject,
 * term, component), so this service stores granular per-task scores and hands a
 * component aggregate to `GradingService.pushComponentAggregate()` — which
 * owns the lock check. Nothing in this file writes a `Grade` row.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly grading: GradingService,
  ) {}

  /* ---------------------------- ownership ------------------------------- */

  /**
   * The load this task lives on, with the ownership rule applied.
   *
   * `mode` distinguishes the two questions this module asks. `author` means "may
   * I create/edit/grade here", and the answer is exactly "are you this load's
   * faculty". `read` additionally admits the oversight roles, who may look at a
   * board but never change it — a campus admin reviewing what the faculty has
   * set is a legitimate need; a campus admin silently grading is not.
   */
  private async resolveLoad(
    tx: Tx,
    caller: AuthUser,
    loadId: string,
    mode: 'author' | 'read',
  ) {
    const load = await tx.sectionSubject.findUnique({
      where: { id: loadId },
      include: {
        subject: true,
        term: true,
        section: { select: { id: true, name: true, gradeLevel: true, levelType: true, program: true } },
      },
    });
    if (!load) throw new NotFoundException('Teaching load not found');

    const isMine = load.facultyId === caller.sub;
    if (mode === 'author') {
      if (!isMine) {
        throw new ForbiddenException('You can only manage tasks for your own classes.');
      }
    } else if (!isMine && !OVERSIGHT_ROLES.includes(caller.role)) {
      throw new ForbiddenException('You can only view tasks for your own classes.');
    }

    return {
      loadId: load.id,
      sectionId: load.sectionId,
      sectionName: load.section.name,
      gradeLevel: load.section.gradeLevel,
      levelType: load.section.levelType,
      program: load.section.program,
      subjectId: load.subjectId,
      subjectCode: load.subject.code,
      subjectName: load.subject.name,
      termId: load.termId,
      termCode: load.term.code,
      isBasicEd: usesTransmutation(load.section.levelType),
      isMine,
    };
  }

  private loadOf(tx: Tx, caller: AuthUser, loadId: string) {
    return this.resolveLoad(tx, caller, loadId, 'author');
  }

  /**
   * The component rules, mirroring `GradingService.saveScores`. Checked at task
   * creation so a teacher gets the error while they are still choosing, and
   * checked again authoritatively by the bridge at push time. The duplicate is
   * deliberate: this one is a courtesy, that one is the gate.
   */
  private assertComponentForLevel(isBasicEd: boolean, component: GradeComponent): void {
    if (isBasicEd && !usesTransmutationComponent(component)) {
      throw new BadRequestException(
        'Basic Ed tasks feed WW, PT, or QA. The final grade is computed from those three.',
      );
    }
    if (!isBasicEd && component !== GradeComponent.FINAL) {
      throw new BadRequestException('College subjects are graded on the FINAL component only.');
    }
  }

  private async assertTasksEnabled(campusId: string): Promise<void> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
  }

  private async assertQuizzesEnabled(campusId: string): Promise<void> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    await assertFeatureEnabled(this.prisma, campusId, 'tasks.onlineQuizzes');
  }

  private async assertAnalyticsEnabled(campusId: string): Promise<void> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks.analytics');
  }

  /* ------------------------------ reading -------------------------------- */

  /** The caller's own loads, for the class picker. */
  async myLoads(campusId: string, caller: AuthUser) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const loads = await tx.sectionSubject.findMany({
        // Deliberately not branched on role: a task belongs to whoever the load
        // says teaches it, so an administrator who genuinely teaches a class
        // sees it here too. `resolveLoad` is the gate, and it says the same.
        where: { facultyId: caller.sub },
        include: {
          subject: { select: { code: true, name: true } },
          term: { select: { code: true, type: true } },
          section: { select: { name: true, gradeLevel: true, levelType: true, program: true } },
          _count: { select: { tasks: true } },
        },
        orderBy: [{ section: { name: 'asc' } }, { subject: { code: 'asc' } }],
      });
      return loads.map((load) => ({
        id: load.id,
        subjectCode: load.subject.code,
        subjectName: load.subject.name,
        sectionName: load.section.name,
        gradeLevel: load.section.gradeLevel,
        levelType: load.section.levelType,
        program: load.section.program,
        termCode: load.term.code,
        termType: load.term.type,
        isBasicEd: usesTransmutation(load.section.levelType),
        taskCount: load._count.tasks,
      }));
    });
  }

  /**
   * The teacher's list. Default ordering answers the day's question first: what
   * is due or overdue soonest.
   */
  async listTasks(
    campusId: string,
    caller: AuthUser,
    filter: { loadId?: string; status?: TaskStatus; kind?: TaskKind } = {},
  ) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const tasks = await tx.task.findMany({
        where: {
          ...(filter.loadId ? { sectionSubjectId: filter.loadId } : {}),
          ...(filter.status ? { status: filter.status } : {}),
          ...(filter.kind ? { kind: filter.kind } : {}),
          load: { facultyId: caller.sub },
        },
        include: {
          load: {
            include: {
              subject: { select: { code: true, name: true } },
              section: { select: { name: true, gradeLevel: true, levelType: true } },
              term: { select: { code: true } },
            },
          },
          questions: { select: { id: true, points: true, type: true } },
          _count: { select: { submissions: true } },
        },
        orderBy: [{ archivedAt: 'asc' }, { dueAt: 'asc' }, { createdAt: 'desc' }],
      });
      if (!tasks.length) return { tasks: [], counts: emptyTaskCounts() };

      // One grouped pass for the board numbers, rather than a query per task.
      const byTask = await tx.taskSubmission.groupBy({
        by: ['taskId', 'status'],
        where: { taskId: { in: tasks.map((task) => task.id) } },
        _count: { _all: true },
      });
      const grouped = new Map<string, Record<string, number>>();
      for (const row of byTask) {
        const bucket = grouped.get(row.taskId) ?? {};
        bucket[row.status] = row._count._all;
        grouped.set(row.taskId, bucket);
      }

      // Who *should* have submitted, counted from Enrollment rather than from
      // submission rows — the same construction the board uses, so "missing"
      // means "enrolled and has not handed in" and not "absent from a table".
      // One grouped query for every section in the page, not one per task.
      const enrolled = await tx.enrollment.groupBy({
        by: ['sectionId'],
        where: {
          sectionId: { in: [...new Set(tasks.map((task) => task.load.sectionId))] },
          status: EnrollmentStatus.ENROLLED,
        },
        _count: { _all: true },
      });
      const enrolledBySection = new Map(
        enrolled.map((row) => [row.sectionId, row._count._all]),
      );

      const now = new Date();
      const rows = tasks.map((task) => {
        const bucket = grouped.get(task.id) ?? {};
        const submitted =
          (bucket[SubmissionStatus.SUBMITTED] ?? 0) +
          (bucket[SubmissionStatus.LATE] ?? 0) +
          (bucket[SubmissionStatus.GRADED] ?? 0) +
          (bucket[SubmissionStatus.RETURNED] ?? 0);
        // Handed in but nobody has marked it yet — the queue's size, without
        // the teacher having to open the task to find out it is empty.
        const toGrade =
          (bucket[SubmissionStatus.SUBMITTED] ?? 0) + (bucket[SubmissionStatus.LATE] ?? 0);
        const enrolled = enrolledBySection.get(task.load.sectionId) ?? 0;
        const excused = bucket[SubmissionStatus.EXCUSED] ?? 0;
        return {
          id: task.id,
          title: task.title,
          kind: task.kind,
          status: task.status,
          component: task.component,
          submissionMode: task.submissionMode,
          loadId: task.sectionSubjectId,
          subjectCode: task.load.subject.code,
          subjectName: task.load.subject.name,
          sectionName: task.load.section.name,
          gradeLevel: task.load.section.gradeLevel,
          termCode: task.load.term.code,
          availableFrom: task.availableFrom,
          dueAt: task.dueAt,
          closesAt: task.closesAt,
          maxScore: task.maxScore,
          questionCount: task.questions.length,
          hasManualQuestions: task.questions.some(
            (question) => !KEYED_TYPES.includes(question.type),
          ),
          timeLimitMinutes: task.timeLimitMinutes,
          archivedAt: task.archivedAt,
          enrolled,
          excused,
          // Floored at zero: a learner can be enrolled after a task is set, and
          // a negative "missing" would read as a bug rather than as new intake.
          missing: Math.max(0, enrolled - submitted - excused),
          toGrade,
          submitted,
          started: bucket[SubmissionStatus.IN_PROGRESS] ?? 0,
          overdue:
            task.status === TaskStatus.PUBLISHED &&
            Boolean(task.dueAt) &&
            task.dueAt!.getTime() < now.getTime(),
        };
      });

      return {
        tasks: rows,
        counts: {
          total: rows.length,
          draft: rows.filter((row) => row.status === TaskStatus.DRAFT).length,
          published: rows.filter((row) => row.status === TaskStatus.PUBLISHED).length,
          archived: rows.filter((row) => row.status === TaskStatus.ARCHIVED).length,
          overdue: rows.filter((row) => row.overdue).length,
          // Only live tasks count toward the queue and the missing list — an
          // archived task's abandoned work is history, not something to chase.
          awaitingGrading: rows
            .filter((row) => row.status !== TaskStatus.ARCHIVED)
            .reduce((sum, row) => sum + row.toGrade, 0),
          missing: rows
            .filter((row) => row.status === TaskStatus.PUBLISHED)
            .reduce((sum, row) => sum + row.missing, 0),
        },
      };
    });
  }

  /** One task with everything its author needs — including the answer key. */
  async getTask(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.resolveLoad(tx, caller, task.sectionSubjectId, 'read');
      return { task: await this.authorView(tx, task), canAuthor: task.load.facultyId === caller.sub };
    });
  }

  /* ------------------------------ authoring ------------------------------ */

  async createTask(campusId: string, caller: AuthUser, dto: CreateTaskInput) {
    if (dto.kind === TaskKind.QUIZ) await this.assertQuizzesEnabled(campusId);
    else await this.assertTasksEnabled(campusId);

    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const load = await this.loadOf(tx, caller, dto.loadId);
      this.assertComponentForLevel(load.isBasicEd, dto.component);
      const timing = normalizeTiming(dto);

      const task = await tx.task.create({
        data: {
          campusId,
          sectionSubjectId: load.loadId,
          createdById: caller.sub,
          kind: dto.kind,
          title: dto.title.trim(),
          instructions: dto.instructions?.trim() || null,
          status: TaskStatus.DRAFT,
          submissionMode: dto.submissionMode ?? defaultModeFor(dto.kind),
          component: dto.component,
          ...timing,
          timeLimitMinutes: dto.kind === TaskKind.QUIZ ? (dto.timeLimitMinutes ?? null) : null,
          allowLate: dto.allowLate ?? true,
          latePenaltyPercent: dto.allowLate === false ? null : (dto.latePenaltyPercent ?? null),
          closesHard: dto.closesHard ?? false,
          maxAttempts: dto.maxAttempts ?? 1,
          allowResubmit: dto.allowResubmit ?? false,
          randomizeOptions: dto.randomizeOptions ?? true,
          // A quiz's total is the sum of its questions, so it starts at zero and
          // is recomputed whenever a question changes. Other kinds are worth
          // what the teacher says they are worth.
          maxScore: dto.kind === TaskKind.QUIZ ? 0 : (dto.maxScore ?? 100),
          rubric: jsonInput(dto.rubric),
        },
      });
      return { task, load };
    });

    await this.record(campusId, caller, 'task.created', result.task.id, {
      loadId: result.load.loadId,
      kind: result.task.kind,
      component: result.task.component,
    });
    return { id: result.task.id, status: result.task.status };
  }

  async updateTask(campusId: string, caller: AuthUser, taskId: string, dto: UpdateTaskInput) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const existing = await this.loadTask(tx, taskId);
      const load = await this.loadOf(tx, caller, existing.sectionSubjectId);
      if (existing.status === TaskStatus.ARCHIVED) {
        throw new ConflictException('This task is archived. Unarchive it before editing.');
      }

      const component = dto.component ?? existing.component;
      this.assertComponentForLevel(load.isBasicEd, component);

      // Structure lock: once a learner has answered, the questions are frozen.
      // Editing a prompt or an option under an existing answer would silently
      // rewrite what a student was asked, and the stored answer would no longer
      // correspond to any question. Titles, instructions and dates stay editable.
      const answered = await tx.taskAnswer.count({
        where: { question: { taskId }, submission: { status: { not: SubmissionStatus.NOT_STARTED } } },
      });
      const requestedMode = dto.submissionMode ?? existing.submissionMode;
      if (answered > 0 && requestedMode !== existing.submissionMode) {
        throw new ConflictException(
          'Learners have already answered this task, so its submission mode cannot change.',
        );
      }
      if (answered > 0 && dto.component && dto.component !== existing.component) {
        throw new ConflictException(
          'Learners have already answered this task, so the component it feeds cannot change.',
        );
      }

      // `existing` supplies the dates the request did not mention, so an edit
      // that only renames a task cannot silently clear its deadline.
      const timing = normalizeTiming({ ...existing, ...dto });
      const updated = await tx.task.update({
        where: { id: taskId },
        data: {
          title: dto.title?.trim() ?? existing.title,
          instructions:
            dto.instructions === undefined ? existing.instructions : dto.instructions?.trim() || null,
          component,
          submissionMode: requestedMode,
          ...timing,
          timeLimitMinutes:
            existing.kind === TaskKind.QUIZ
              ? dto.timeLimitMinutes === undefined
                ? existing.timeLimitMinutes
                : dto.timeLimitMinutes
              : null,
          allowLate: dto.allowLate ?? existing.allowLate,
          latePenaltyPercent:
            dto.latePenaltyPercent === undefined ? existing.latePenaltyPercent : dto.latePenaltyPercent,
          closesHard: dto.closesHard ?? existing.closesHard,
          maxAttempts: dto.maxAttempts ?? existing.maxAttempts,
          allowResubmit: dto.allowResubmit ?? existing.allowResubmit,
          randomizeOptions: dto.randomizeOptions ?? existing.randomizeOptions,
          maxScore:
            existing.kind === TaskKind.QUIZ
              ? existing.maxScore
              : (dto.maxScore ?? existing.maxScore),
          rubric: jsonInput(dto.rubric),
        },
      });
      return { updated, load, answered };
    });

    await this.record(campusId, caller, 'task.updated', taskId, {
      loadId: result.load.loadId,
      answered: result.answered,
    });
    return { id: taskId, ok: true };
  }

  /**
   * DRAFT → PUBLISHED. Refuses to publish a task no learner could complete:
   * an online task with nothing to answer, or a quiz with no questions.
   */
  async publish(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      if (task.status === TaskStatus.PUBLISHED) {
        throw new ConflictException('This task is already published.');
      }
      if (task.status === TaskStatus.ARCHIVED) {
        throw new ConflictException('An archived task cannot be published. Unarchive it first.');
      }
      if (task.kind === TaskKind.QUIZ && task.questions.length === 0) {
        throw new BadRequestException('A quiz needs at least one question before it can be published.');
      }
      if (task.submissionMode === SubmissionMode.ONLINE && task.questions.length === 0) {
        throw new BadRequestException(
          'An online task needs at least one question. Use TEXT or FILE mode for written work.',
        );
      }
      if (task.maxScore <= 0) {
        throw new BadRequestException('A task worth zero points cannot be published.');
      }
      const updated = await tx.task.update({
        where: { id: taskId },
        data: { status: TaskStatus.PUBLISHED },
      });
      return { updated, loadId: task.sectionSubjectId };
    });
    await this.record(campusId, caller, 'task.published', taskId, { loadId: result.loadId });
    return { id: taskId, status: result.updated.status };
  }

  async archive(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const updated = await tx.task.update({
        where: { id: taskId },
        data: { status: TaskStatus.ARCHIVED, archivedAt: new Date() },
      });
      return { updated };
    });
    await this.record(campusId, caller, 'task.archived', taskId, {});
    return { id: taskId, status: result.updated.status };
  }

  async unarchive(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await tx.task.update({
        where: { id: taskId },
        data: { status: TaskStatus.DRAFT, archivedAt: null },
      });
      return true;
    });
    await this.record(campusId, caller, 'task.unarchived', taskId, {});
    return { id: taskId, status: TaskStatus.DRAFT };
  }

  /**
   * A hard delete, permitted **only** for a draft nobody has touched. Anything
   * else is archived: a task whose scores reached the gradebook cannot be
   * destroyed without invalidating a grade, and a task a learner has answered
   * is part of their record.
   */
  async removeTask(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      if (task.status !== TaskStatus.DRAFT) {
        throw new ConflictException(
          'Only a draft can be deleted. Archive this task instead — it stays in the record.',
        );
      }
      const submissions = await tx.taskSubmission.count({ where: { taskId } });
      if (submissions > 0) {
        throw new ConflictException('Learners have already worked on this task. Archive it instead.');
      }
      const pushed = await tx.auditLog.count({
        where: { action: 'grade.component_pushed', meta: { path: ['sourceTaskId'], equals: taskId } },
      });
      if (pushed > 0) {
        throw new ConflictException(
          'This task has already been pushed to the gradebook. Archive it instead.',
        );
      }
      await tx.task.delete({ where: { id: taskId } });
      return { loadId: task.sectionSubjectId };
    });
    await this.record(campusId, caller, 'task.deleted', taskId, { loadId: result.loadId });
    return { id: taskId, deleted: true };
  }

  /** Copy a task into a fresh draft — the cheapest way to reuse a good one. */
  async duplicate(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      const load = await this.loadOf(tx, caller, task.sectionSubjectId);
      if (task.kind === TaskKind.QUIZ) {
        await assertFeatureEnabled(this.prisma, campusId, 'tasks.onlineQuizzes');
      }
      const copy = await tx.task.create({
        data: {
          campusId,
          sectionSubjectId: task.sectionSubjectId,
          createdById: caller.sub,
          kind: task.kind,
          title: `${task.title} (copy)`,
          instructions: task.instructions,
          status: TaskStatus.DRAFT,
          submissionMode: task.submissionMode,
          component: task.component,
          timeLimitMinutes: task.timeLimitMinutes,
          allowLate: task.allowLate,
          latePenaltyPercent: task.latePenaltyPercent,
          closesHard: task.closesHard,
          maxAttempts: task.maxAttempts,
          allowResubmit: task.allowResubmit,
          randomizeOptions: task.randomizeOptions,
          maxScore: task.maxScore,
          rubric: jsonInput(task.rubric),
        },
      });
      // Questions and options carry their own ids, so the copy is built
      // explicitly rather than by a nested `create` with the original ids.
      for (const question of task.questions) {
        const newQuestion = await tx.taskQuestion.create({
          data: {
            campusId,
            taskId: copy.id,
            order: question.order,
            type: question.type,
            prompt: question.prompt,
            points: question.points,
            required: question.required,
            meta: jsonInput(question.meta),
            explanation: question.explanation,
          },
        });
        if (question.options.length) {
          await tx.taskOption.createMany({
            data: question.options.map((option) => ({
              campusId,
              questionId: newQuestion.id,
              order: option.order,
              label: option.label,
              isCorrect: option.isCorrect,
            })),
          });
        }
      }
      return { copy, load };
    });
    await this.record(campusId, caller, 'task.duplicated', result.copy.id, {
      from: taskId,
      loadId: result.load.loadId,
    });
    return { id: result.copy.id, status: result.copy.status };
  }

  /* ------------------------------ questions ------------------------------ */

  /**
   * Add a question. The key is always an option row (`isCorrect`) regardless of
   * question type — see the note at the top of `tasks.grade.ts` for why there is
   * deliberately no second place an answer can live.
   */
  async addQuestion(campusId: string, caller: AuthUser, taskId: string, dto: QuestionInput) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      if (task.kind !== TaskKind.QUIZ) {
        await assertFeatureEnabled(this.prisma, campusId, 'tasks.onlineQuizzes');
      }
      assertQuestionShape(dto);

      const order = dto.order ?? nextOrder(task.questions.map((question) => question.order));
      if (task.questions.some((question) => question.order === order)) {
        throw new ConflictException(`Question ${order} already exists on this task.`);
      }
      const question = await tx.taskQuestion.create({
        data: {
          campusId,
          taskId,
          order,
          type: dto.type,
          prompt: dto.prompt.trim(),
          points: dto.points ?? 1,
          required: dto.required ?? true,
          meta: jsonInput(dto.meta),
          explanation: dto.explanation?.trim() || null,
        },
      });
      if (dto.options?.length) {
        await tx.taskOption.createMany({
          data: dto.options.map((option, index) => ({
            campusId,
            questionId: question.id,
            order: option.order ?? index + 1,
            label: option.label.trim(),
            isCorrect: option.isCorrect ?? false,
          })),
        });
      }
      await this.recomputeMaxScore(tx, taskId);
      return { question, loadId: task.sectionSubjectId };
    });
    await this.record(campusId, caller, 'task.question_added', taskId, {
      questionId: result.question.id,
      loadId: result.loadId,
    });
    return { id: result.question.id };
  }

  async updateQuestion(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    questionId: string,
    dto: Partial<QuestionInput>,
  ) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      const question = task.questions.find((row) => row.id === questionId);
      if (!question) throw new NotFoundException('Question not found on this task');
      const type = dto.type ?? question.type;
      assertQuestionShape({ ...dto, type, prompt: dto.prompt ?? question.prompt });

      await tx.taskQuestion.update({
        where: { id: questionId },
        data: {
          type,
          prompt: dto.prompt?.trim() ?? question.prompt,
          points: dto.points ?? question.points,
          required: dto.required ?? question.required,
          meta: jsonInput(dto.meta),
          explanation:
            dto.explanation === undefined ? question.explanation : dto.explanation?.trim() || null,
        },
      });
      // Changing the type can strand options that no longer mean anything.
      if (dto.type && dto.type !== question.type) {
        await tx.taskOption.deleteMany({ where: { questionId } });
      }
      await this.recomputeMaxScore(tx, taskId);
      return true;
    });
    await this.record(campusId, caller, 'task.question_updated', taskId, { questionId });
    return { id: questionId, ok: true };
  }

  async removeQuestion(campusId: string, caller: AuthUser, taskId: string, questionId: string) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      if (!task.questions.some((question) => question.id === questionId)) {
        throw new NotFoundException('Question not found on this task');
      }
      await tx.taskQuestion.delete({ where: { id: questionId } });
      // Close the gap so `order` stays a dense 1..n sequence.
      const rest = await tx.taskQuestion.findMany({
        where: { taskId },
        orderBy: { order: 'asc' },
        select: { id: true },
      });
      for (const [index, row] of rest.entries()) {
        await tx.taskQuestion.update({ where: { id: row.id }, data: { order: index + 1 } });
      }
      await this.recomputeMaxScore(tx, taskId);
      return true;
    });
    await this.record(campusId, caller, 'task.question_removed', taskId, { questionId });
    return { id: questionId, removed: true };
  }

  async addOption(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    questionId: string,
    dto: OptionInput,
  ) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      const question = task.questions.find((row) => row.id === questionId);
      if (!question) throw new NotFoundException('Question not found on this task');
      if (!KEYED_TYPES.includes(question.type)) {
        throw new BadRequestException('This question type has no options to choose from.');
      }
      if (
        dto.isCorrect &&
        (question.type === QuestionType.MULTIPLE_CHOICE || question.type === QuestionType.TRUE_FALSE)
      ) {
        // One key only. Silently accepting a second would make `autoGrade` pick
        // the first and mark a defensible answer wrong.
        throw new BadRequestException(
          'A single-choice question has exactly one correct option. Mark this one correct and clear the other.',
        );
      }
      if (
        dto.isCorrect &&
        question.type === QuestionType.NUMBER &&
        question.options.some((option) => option.isCorrect)
      ) {
        throw new BadRequestException('A numeric question has exactly one expected value.');
      }

      const order = dto.order ?? nextOrder(question.options.map((option) => option.order));
      const option = await tx.taskOption.create({
        data: {
          campusId,
          questionId,
          order,
          label: dto.label.trim(),
          isCorrect: dto.isCorrect ?? false,
        },
      });
      // A keyed question's points come from the question, not the option, so
      // adding an option never changes the task total. Nothing to recompute.
      return { option };
    });
    await this.record(campusId, caller, 'task.option_added', taskId, {
      questionId,
      optionId: result.option.id,
    });
    return { id: result.option.id };
  }

  async updateOption(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    questionId: string,
    optionId: string,
    dto: Partial<OptionInput>,
  ) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      const question = task.questions.find((row) => row.id === questionId);
      if (!question) throw new NotFoundException('Question not found on this task');
      const option = question.options.find((row) => row.id === optionId);
      if (!option) throw new NotFoundException('Option not found on this question');

      if (
        dto.isCorrect === true &&
        (question.type === QuestionType.MULTIPLE_CHOICE || question.type === QuestionType.TRUE_FALSE)
      ) {
        // Setting a new key clears the old one in the same transaction, so a
        // single-choice question can never be left with two correct answers.
        await tx.taskOption.updateMany({
          where: { questionId, id: { not: optionId } },
          data: { isCorrect: false },
        });
      }
      await tx.taskOption.update({
        where: { id: optionId },
        data: {
          label: dto.label?.trim() ?? option.label,
          isCorrect: dto.isCorrect ?? option.isCorrect,
          order: dto.order ?? option.order,
        },
      });
      return true;
    });
    await this.record(campusId, caller, 'task.option_updated', taskId, { questionId, optionId });
    return { id: optionId, ok: true };
  }

  async removeOption(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    questionId: string,
    optionId: string,
  ) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await this.assertQuestionsEditable(tx, taskId);
      const question = task.questions.find((row) => row.id === questionId);
      if (!question) throw new NotFoundException('Question not found on this task');
      const remaining = question.options.filter((option) => option.id !== optionId);
      if (
        (question.type === QuestionType.MULTIPLE_CHOICE ||
          question.type === QuestionType.MULTIPLE_ANSWER ||
          question.type === QuestionType.TRUE_FALSE) &&
        remaining.length < 2
      ) {
        throw new BadRequestException('A choice question needs at least two options.');
      }
      await tx.taskOption.delete({ where: { id: optionId } });
      for (const [index, option] of remaining.entries()) {
        await tx.taskOption.update({ where: { id: option.id }, data: { order: index + 1 } });
      }
      return true;
    });
    await this.record(campusId, caller, 'task.option_removed', taskId, { questionId, optionId });
    return { id: optionId, removed: true };
  }

  /* -------------------------------- board -------------------------------- */

  /**
   * The teacher's default screen.
   *
   * `students` comes from `Enrollment`, not from submissions — which is what
   * makes the missing list correct **by construction**. A learner who has never
   * opened the task has no submission row, and inferring "missing" from the
   * absence of rows would silently omit exactly the people the list exists to
   * find. Here they are present and labelled.
   */
  async board(campusId: string, caller: AuthUser, taskId: string, filter: BoardFilter = {}) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.resolveLoad(tx, caller, task.sectionSubjectId, 'read');
      const data = await this.boardRows(tx, task);

      let rows = data.rows;
      if (filter.status === 'missing') rows = rows.filter((row) => row.missing);
      else if (filter.status === 'submitted') rows = rows.filter((row) => row.submitted);
      else if (filter.status === 'late') rows = rows.filter((row) => row.isLate);
      else if (filter.status === 'ungraded') rows = rows.filter((row) => row.needsGrading);
      if (filter.section === 'unsubmitted') rows = rows.filter((row) => row.missing);

      return {
        task: {
          id: task.id,
          title: task.title,
          kind: task.kind,
          status: task.status,
          component: task.component,
          submissionMode: task.submissionMode,
          dueAt: task.dueAt,
          closesAt: task.closesAt,
          maxScore: task.maxScore,
          allowLate: task.allowLate,
          latePenaltyPercent: task.latePenaltyPercent,
          closesHard: task.closesHard,
        },
        scope: data.scope,
        counts: data.counts,
        rows,
      };
    });
  }

  async boardCsv(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.resolveLoad(tx, caller, task.sectionSubjectId, 'read');
      const data = await this.boardRows(tx, task);
      return { task, scope: data.scope, counts: data.counts, rows: data.rows };
    });
  }

  /* ------------------------------- grading ------------------------------- */

  /** The queue: everything submitted that a human still has to look at. */
  async gradingQueue(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.resolveLoad(tx, caller, task.sectionSubjectId, 'read');
      const questions = task.questions.map((question) => ({
        id: question.id,
        order: question.order,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        required: question.required,
        tolerance: toleranceOf(question.meta),
        options: question.options.map((option) => ({
          id: option.id,
          label: option.label,
          isCorrect: option.isCorrect,
          order: option.order,
        })),
      }));

      const submissions = await tx.taskSubmission.findMany({
        where: {
          taskId,
          status: { in: [SubmissionStatus.SUBMITTED, SubmissionStatus.LATE, SubmissionStatus.IN_PROGRESS] },
        },
        include: {
          student: { include: { person: true } },
          answers: true,
        },
        orderBy: [{ submittedAt: 'asc' }],
      });
      const overrides = await this.overrideMap(tx, taskId);

      const pending = submissions.filter((submission) => {
        const graded = autoGrade(questions, submission.answers as GradableAnswer[]);
        // A fully auto-graded quiz has nothing for a human, so it is not a queue
        // entry — it is already scored. Only the ones with manual points are.
        return !graded.fullyGraded || submission.status === SubmissionStatus.SUBMITTED;
      });

      return {
        task: { id: task.id, title: task.title, maxScore: task.maxScore, kind: task.kind },
        questions,
        queued: pending.length,
        items: pending.map((submission) => {
          const auto = autoGrade(questions, submission.answers as GradableAnswer[]);
          return {
            submissionId: submission.id,
            studentId: submission.studentId,
            name: `${submission.student.person.lastName}, ${submission.student.person.firstName}`,
            lrn: submission.student.lrn,
            status: overrides.get(submission.studentId)?.excused
              ? SubmissionStatus.EXCUSED
              : submission.status,
            attempt: submission.attempt,
            isLate: submission.isLate,
            penaltyApplied: submission.penaltyApplied,
            submittedAt: submission.submittedAt,
            score: submission.score,
            autoScore: auto.autoScore,
            manualPoints: auto.manualPoints,
            // Without these the teacher would be marking a TEXT or FILE
            // submission with nothing to read.
            textResponse: submission.textResponse,
            attachmentIds: asStringArray(submission.attachments),
            answers: submission.answers.map((answer) => ({
              questionId: answer.questionId,
              selectedOptionIds: answer.selectedOptionIds,
              textAnswer: answer.textAnswer,
              numericAnswer: answer.numericAnswer,
              fileAssetIds: answer.fileAssetIds,
              awardedPoints: answer.awardedPoints,
              feedback: answer.feedback,
            })),
          };
        }),
      };
    });
  }

  /**
   * Record a human's mark for one submission.
   *
   * `score` is capped at the task's total, then the late penalty is applied —
   * and the penalty is applied **here, once**, rather than at push time, so the
   * number the teacher sees on the board is the number that reaches the
   * gradebook.
   */
  async gradeSubmission(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    submissionId: string,
    dto: GradeSubmissionInput,
  ) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const submission = await tx.taskSubmission.findUnique({ where: { id: submissionId } });
      if (!submission || submission.taskId !== taskId) {
        throw new NotFoundException('Submission not found on this task');
      }

      // Per-question marks first — they are what a rubric is built from.
      if (dto.answers?.length) {
        const questionById = new Map(task.questions.map((question) => [question.id, question]));
        for (const entry of dto.answers) {
          const question = questionById.get(entry.questionId);
          if (!question) {
            throw new BadRequestException('An answer refers to a question not on this task.');
          }
          if (entry.awardedPoints < 0 || entry.awardedPoints > question.points) {
            throw new BadRequestException(
              `Awarded points must be between 0 and the question's ${question.points}.`,
            );
          }
          await tx.taskAnswer.updateMany({
            where: { submissionId, questionId: entry.questionId },
            data: {
              awardedPoints: entry.awardedPoints,
              feedback: entry.feedback?.trim() || null,
              autoScored: false,
            },
          });
        }
      }

      const raw =
        dto.score ??
        (await this.sumAwarded(tx, submissionId, task.questions.length > 0));
      if (raw !== null && (raw < 0 || raw > task.maxScore)) {
        throw new BadRequestException(`A score of ${raw} does not fit a ${task.maxScore}-point task.`);
      }
      const penalty = submission.isLate ? (task.latePenaltyPercent ?? 0) : 0;
      const final = applyPenalty(raw, penalty);

      const updated = await tx.taskSubmission.update({
        where: { id: submissionId },
        data: {
          score: final,
          gradedById: caller.sub,
          gradedAt: new Date(),
          feedback: dto.feedback === undefined ? submission.feedback : dto.feedback?.trim() || null,
          rubricScores: jsonInput(dto.rubricScores),
          penaltyApplied: penalty || null,
          status: dto.return ? SubmissionStatus.RETURNED : SubmissionStatus.GRADED,
        },
      });
      return { updated, loadId: task.sectionSubjectId, penalty };
    });

    await this.record(campusId, caller, 'task.submission_graded', taskId, {
      submissionId,
      loadId: result.loadId,
      score: result.updated.score,
      penalty: result.penalty,
    });
    return { submissionId, score: result.updated.score, status: result.updated.status };
  }

  /* ------------------------------ overrides ------------------------------ */

  async setOverride(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    studentId: string,
    dto: OverrideInput,
  ) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const enrolled = await tx.enrollment.findFirst({
        where: { sectionId: task.load.sectionId, studentId, status: EnrollmentStatus.ENROLLED },
        select: { id: true },
      });
      if (!enrolled) {
        throw new BadRequestException('That learner is not enrolled in this section.');
      }
      // Read-then-write, never `upsert`: this key is non-nullable so `upsert`
      // would work, but the habit is worth keeping consistent across the module.
      const existing = await tx.taskStudentOverride.findUnique({
        where: { taskId_studentId: { taskId, studentId } },
      });
      const data = {
        extendedDueAt: dto.extendedDueAt === undefined ? undefined : dto.extendedDueAt ? new Date(dto.extendedDueAt) : null,
        extraMinutes: dto.extraMinutes === undefined ? undefined : dto.extraMinutes,
        excused: dto.excused ?? undefined,
        note: dto.note === undefined ? undefined : dto.note?.trim() || null,
      };
      if (existing) {
        await tx.taskStudentOverride.update({ where: { id: existing.id }, data });
      } else {
        await tx.taskStudentOverride.create({
          data: {
            campusId,
            taskId,
            studentId,
            extendedDueAt: dto.extendedDueAt ? new Date(dto.extendedDueAt) : null,
            extraMinutes: dto.extraMinutes ?? null,
            excused: dto.excused ?? false,
            note: dto.note?.trim() || null,
          },
        });
      }
      // An excuse is also a status on the submission, so the board and the
      // gradebook aggregate agree without either having to join the override.
      if (dto.excused === true) {
        await tx.taskSubmission.updateMany({
          where: { taskId, studentId },
          data: { status: SubmissionStatus.EXCUSED },
        });
      } else if (dto.excused === false) {
        await tx.taskSubmission.updateMany({
          where: { taskId, studentId, status: SubmissionStatus.EXCUSED },
          data: {
            status: SubmissionStatus.NOT_STARTED,
            submittedAt: null,
            score: null,
            gradedAt: null,
            gradedById: null,
          },
        });
      }
      return { loadId: task.sectionSubjectId };
    });
    await this.record(campusId, caller, 'task.override_set', taskId, { studentId, ...dto });
    return { studentId, ok: true };
  }

  async removeOverride(campusId: string, caller: AuthUser, taskId: string, studentId: string) {
    await this.assertTasksEnabled(campusId);
    await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      await tx.taskStudentOverride.deleteMany({ where: { taskId, studentId } });
      await tx.taskSubmission.updateMany({
        where: { taskId, studentId, status: SubmissionStatus.EXCUSED },
        data: { status: SubmissionStatus.NOT_STARTED, submittedAt: null },
      });
      return true;
    });
    await this.record(campusId, caller, 'task.override_removed', taskId, { studentId });
    return { studentId, removed: true };
  }

  /* -------------------------- bulk board actions -------------------------- */

  /**
   * The four bulk actions the board offers. Each is one transaction regardless
   * of how many learners are selected, so a partly-applied extension is not a
   * state a teacher can end up in.
   *
   * `remind` is the honest one, and worth reading: there is no notification
   * model in this product, and there is no way to address only one class with an
   * Announcement. So a reminder does not silently pretend to send a message.
   * It returns the list of learners to contact, and only posts a campus
   * announcement when the teacher explicitly asks for one — labelled in the
   * response as campus-wide, because that is what it is.
   */
  async bulk(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    dto: BulkInput,
  ): Promise<Record<string, unknown>> {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const loadId = task.sectionSubjectId;
      const enrolled = await tx.enrollment.findMany({
        where: { sectionId: task.load.sectionId, status: EnrollmentStatus.ENROLLED },
        include: { student: { include: { person: true } } },
      });
      const targets = dto.studentIds?.length
        ? enrolled.filter((row) => dto.studentIds!.includes(row.studentId))
        : enrolled;
      if (dto.studentIds?.length && targets.length !== dto.studentIds.length) {
        throw new BadRequestException('Some selected learners are not enrolled in this section.');
      }

      switch (dto.action) {
        case 'extend': {
          if (!dto.extendedDueAt) {
            throw new BadRequestException('An extension needs a new due date.');
          }
          const when = new Date(dto.extendedDueAt);
          let applied = 0;
          for (const row of targets) {
            const existing = await tx.taskStudentOverride.findUnique({
              where: { taskId_studentId: { taskId, studentId: row.studentId } },
            });
            if (existing) {
              await tx.taskStudentOverride.update({
                where: { id: existing.id },
                data: { extendedDueAt: when, note: dto.note?.trim() || existing.note },
              });
            } else {
              await tx.taskStudentOverride.create({
                data: {
                  campusId,
                  taskId,
                  studentId: row.studentId,
                  extendedDueAt: when,
                  note: dto.note?.trim() || null,
                },
              });
            }
            applied += 1;
          }
          return { action: 'extend', applied, extendedDueAt: when, loadId };
        }

        case 'excuse': {
          let applied = 0;
          for (const row of targets) {
            const existing = await tx.taskStudentOverride.findUnique({
              where: { taskId_studentId: { taskId, studentId: row.studentId } },
            });
            if (existing) {
              await tx.taskStudentOverride.update({
                where: { id: existing.id },
                data: { excused: true, note: dto.note?.trim() || existing.note },
              });
            } else {
              await tx.taskStudentOverride.create({
                data: {
                  campusId,
                  taskId,
                  studentId: row.studentId,
                  excused: true,
                  note: dto.note?.trim() || null,
                },
              });
            }
            await tx.taskSubmission.updateMany({
              where: { taskId, studentId: row.studentId },
              data: { status: SubmissionStatus.EXCUSED },
            });
            applied += 1;
          }
          return { action: 'excuse', applied, loadId };
        }

        case 'record-paper': {
          if (task.submissionMode !== SubmissionMode.PAPER) {
            throw new BadRequestException(
              'This task is not set to paper mode, so there is nothing to tick off.',
            );
          }
          let applied = 0;
          let skipped = 0;
          for (const row of targets) {
            const existing = await tx.taskSubmission.findFirst({
              where: { taskId, studentId: row.studentId },
              orderBy: { attempt: 'desc' },
            });
            if (existing && existing.submittedAt) {
              skipped += 1;
              continue;
            }
            const timing = this.timingFor(task, null);
            if (existing) {
              await tx.taskSubmission.update({
                where: { id: existing.id },
                data: {
                  status: timing.late ? SubmissionStatus.LATE : SubmissionStatus.SUBMITTED,
                  submittedAt: new Date(),
                  isLate: timing.late,
                },
              });
            } else {
              await tx.taskSubmission.create({
                data: {
                  campusId,
                  taskId,
                  studentId: row.studentId,
                  enrollmentId: row.id,
                  status: timing.late ? SubmissionStatus.LATE : SubmissionStatus.SUBMITTED,
                  submittedAt: new Date(),
                  isLate: timing.late,
                },
              });
            }
            applied += 1;
          }
          return { action: 'record-paper', applied, skipped, loadId };
        }

        case 'remind': {
          const boardRows = await this.boardRows(tx, task);
          const missingIds = new Set(
            boardRows.rows.filter((row) => row.missing).map((row) => row.studentId),
          );
          const contact = enrolled
            .filter((row) => (dto.studentIds?.length ? dto.studentIds.includes(row.studentId) : missingIds.has(row.studentId)))
            .map((row) => ({
              studentId: row.studentId,
              name: `${row.student.person.lastName}, ${row.student.person.firstName}`,
              guardianEmail: row.student.person.email ?? null,
            }));

          let announcementId: string | null = null;
          if (dto.notifyCampus) {
            // Announced campus-wide because Announcement has no class targeting.
            // Said plainly here and in the response rather than implied.
            const announcement = await tx.announcement.create({
              data: {
                campusId,
                authorId: caller.sub,
                title: `${task.title} — reminder`,
                body: `${task.load.subject.code} · ${task.load.section.name}: ${task.title} is due${
                  task.dueAt ? ` on ${isoDay(manilaDayOf(task.dueAt))}` : ' soon'
                }. Please submit on time.`,
                audience: ['STUDENT', 'PARENT'],
              },
            });
            announcementId = announcement.id;
          }
          return { action: 'remind', contact, announcementId, loadId };
        }

        default:
          throw new BadRequestException(`Unknown bulk action: ${String(dto.action)}`);
      }
    });

    await this.record(campusId, caller, 'task.bulk_action', taskId, {
      action: dto.action,
      students: dto.studentIds?.length ?? 0,
      loadId: result.loadId ?? null,
    });
    return result;
  }

  /* ----------------------------- gradebook ------------------------------- */

  /**
   * What would be pushed, without pushing it.
   *
   * `pushPreview` and `push` share `computeComponent` deliberately: a preview
   * that is computed by a second code path is a preview of a different number.
   * What the teacher reviews is exactly what the bridge receives.
   */
  async pushPreview(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    options: { dropLowest?: boolean; includeTaskIds?: string[] } = {},
  ) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const computed = await this.computeComponent(tx, task.sectionSubjectId, task.component, options);
      const locked = await this.termLockState(tx, task.sectionSubjectId, task.component);
      return {
        loadId: task.sectionSubjectId,
        component: task.component,
        termCode: computed.termCode,
        subjectCode: computed.subjectCode,
        sectionName: computed.sectionName,
        includedTasks: computed.includedTasks,
        dropLowest: Boolean(options.dropLowest),
        locked,
        students: computed.students,
      };
    });
  }

  /**
   * The push itself. The write and the lock check belong to
   * `GradingService.pushComponentAggregate()` — this method only decides *what*
   * to send, which is the part that needs the task data.
   */
  async pushToGradebook(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    options: { dropLowest?: boolean; includeTaskIds?: string[] } = {},
  ) {
    await this.assertTasksEnabled(campusId);
    const prepared = await withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.loadOf(tx, caller, task.sectionSubjectId);
      const computed = await this.computeComponent(tx, task.sectionSubjectId, task.component, options);
      return { task, computed };
    });

    const entries = prepared.computed.students
      .filter((student) => student.baseScore > 0)
      .map((student) => ({
        enrollmentId: student.enrollmentId,
        rawScore: student.rawScore,
        baseScore: student.baseScore,
      }));
    if (!entries.length) {
      throw new BadRequestException(
        'There is nothing to push yet — no learner has a graded score for this component.',
      );
    }

    const pushed = await this.grading.pushComponentAggregate(
      campusId,
      {
        loadId: prepared.task.sectionSubjectId,
        component: prepared.task.component,
        entries,
        sourceTaskId: taskId,
      },
      caller,
    );

    return {
      ...pushed,
      settled: prepared.computed.students.filter((student) => student.baseScore === 0).length,
      includedTasks: prepared.computed.includedTasks,
    };
  }

  private async computeComponent(
    tx: Tx,
    loadId: string,
    component: GradeComponent,
    options: { dropLowest?: boolean; includeTaskIds?: string[] },
  ) {
    const load = await tx.sectionSubject.findUnique({
      where: { id: loadId },
      include: { subject: true, term: true, section: { select: { name: true } } },
    });
    if (!load) throw new NotFoundException('Teaching load not found');

    // Only published, unarchived tasks count. A DRAFT is invisible to learners,
    // so counting it would create a denominator nobody could ever fill; an
    // archived task is one the teacher has deliberately put away.
    const all = await tx.task.findMany({
      where: {
        sectionSubjectId: loadId,
        component,
        status: TaskStatus.PUBLISHED,
        archivedAt: null,
      },
      select: { id: true, title: true, maxScore: true },
      orderBy: { createdAt: 'asc' },
    });
    const included = options.includeTaskIds?.length
      ? all.filter((task) => options.includeTaskIds!.includes(task.id))
      : all;

    const enrollments = await tx.enrollment.findMany({
      where: { sectionId: load.sectionId, status: EnrollmentStatus.ENROLLED },
      include: { student: { include: { person: true } } },
    });
    const changes = await tx.taskSubmission.findMany({
      where: { taskId: { in: included.map((task) => task.id) } },
      select: { taskId: true, enrollmentId: true, score: true, status: true },
    });
    const overrides = await tx.taskStudentOverride.findMany({
      where: { task: { sectionSubjectId: loadId } },
      select: { studentId: true, excused: true },
    });
    const excused = new Set(overrides.filter((row) => row.excused).map((row) => row.studentId));
    const studentByEnrollment = new Map(enrollments.map((row) => [row.id, row.studentId]));

    const rows: AggregateRow[] = changes.map((change) => ({
      taskId: change.taskId,
      enrollmentId: change.enrollmentId,
      score: change.score,
      status: change.status,
      excused: excused.has(studentByEnrollment.get(change.enrollmentId) ?? ''),
    }));

    const aggregated = aggregateAll(
      included.map((task) => ({ taskId: task.id, title: task.title, maxScore: task.maxScore })),
      rows,
      enrollments.map((row) => row.id),
      { dropLowest: options.dropLowest },
    );

    const byEnrollment = new Map(enrollments.map((row) => [row.id, row]));
    const students = aggregated
      .map((result) => {
        const enrollment = byEnrollment.get(result.enrollmentId);
        if (!enrollment) return null;
        return {
          enrollmentId: result.enrollmentId,
          studentId: enrollment.studentId,
          name: `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`,
          rawScore: result.rawScore,
          baseScore: result.baseScore,
          percent: result.percent,
          countedTasks: result.counted.length,
          excluded: result.excluded,
          excused: excused.has(enrollment.studentId),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    return {
      subjectCode: load.subject.code,
      termCode: load.term.code,
      sectionName: load.section.name,
      includedTasks: included.map((task) => ({ id: task.id, title: task.title, maxScore: task.maxScore })),
      students,
    };
  }

  /** Whether the term's grades are already locked, so the UI can say so first. */
  private async termLockState(tx: Tx, loadId: string, component: GradeComponent) {
    const load = await tx.sectionSubject.findUnique({
      where: { id: loadId },
      select: { subjectId: true, termId: true, sectionId: true },
    });
    if (!load) return { locked: false, lockedAt: null as Date | null };
    const enrollments = await tx.enrollment.findMany({
      where: { sectionId: load.sectionId, status: EnrollmentStatus.ENROLLED },
      select: { id: true },
    });
    if (!enrollments.length) return { locked: false, lockedAt: null };
    const locked = await tx.grade.findFirst({
      where: {
        subjectId: load.subjectId,
        termId: load.termId,
        enrollmentId: { in: enrollments.map((row) => row.id) },
        lockedAt: { not: null },
      },
      select: { lockedAt: true },
    });
    return { locked: Boolean(locked), lockedAt: locked?.lockedAt ?? null };
  }

  /* ------------------------------ analytics ------------------------------ */

  /**
   * Per-question difficulty across the class. The `tasks.analytics` surface —
   * and the reason a teacher can say "everyone failed #4" and have it be a fact.
   */
  async analytics(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertAnalyticsEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const task = await this.loadTask(tx, taskId);
      await this.resolveLoad(tx, caller, task.sectionSubjectId, 'read');
      const submissions = await tx.taskSubmission.findMany({
        where: {
          taskId,
          status: {
            in: [
              SubmissionStatus.SUBMITTED,
              SubmissionStatus.LATE,
              SubmissionStatus.GRADED,
              SubmissionStatus.RETURNED,
            ],
          },
        },
        include: { answers: true },
      });

      const questions = task.questions.map((question) => ({
        id: question.id,
        order: question.order,
        prompt: question.prompt,
        type: question.type,
        points: question.points,
        tolerance: toleranceOf(question.meta),
        required: question.required,
        options: question.options.map((option) => ({
          id: option.id,
          label: option.label,
          isCorrect: option.isCorrect,
          order: option.order,
        })),
      }));

      const outcomes = submissions.flatMap((submission) =>
        autoGrade(questions, submission.answers as GradableAnswer[]).outcomes,
      );
      const perQuestion = questionAnalytics(questions, outcomes);

      const scores = submissions
        .map((submission) => submission.score)
        .filter((score): score is number => score !== null);
      const buckets = [
        { label: '90–100', min: 90, max: 100 },
        { label: '80–89', min: 80, max: 89.99 },
        { label: '75–79', min: 75, max: 79.99 },
        { label: 'Below 75', min: 0, max: 74.99 },
      ].map((bucket) => ({
        ...bucket,
        count: scores.filter((score) => {
          const percent = task.maxScore > 0 ? (score / task.maxScore) * 100 : 0;
          return percent >= bucket.min && percent <= bucket.max;
        }).length,
      }));

      return {
        task: { id: task.id, title: task.title, maxScore: task.maxScore, kind: task.kind },
        graded: scores.length,
        average: scores.length
          ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100
          : null,
        difficulty: questions.map((question, index) => ({
          order: question.order,
          prompt: question.prompt,
          type: question.type,
          points: question.points,
          ...perQuestion[index],
        })),
        distribution: buckets,
      };
    });
  }

  /* -------------------------------- student ------------------------------ */

  /**
   * The learner's to-do list. Deadlines, overdue and newly-published work are
   * **computed on read** rather than stored, so the list can never go stale and
   * needs no background job or delivery pipeline. See the plan's §3.5.
   */
  async myTasks(campusId: string, caller: AuthUser) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const tasks = await this.tasksForStudent(tx, student.id);
      const summaries = await this.summarise(tx, tasks, student.id);
      return {
        student: { id: student.id, name: student.name, sectionName: student.sectionName },
        toDo: {
          overdue: summaries.filter((row) => row.bucket === 'overdue').length,
          dueSoon: summaries.filter((row) => row.bucket === 'dueSoon').length,
          upcoming: summaries.filter((row) => row.bucket === 'upcoming').length,
          submitted: summaries.filter((row) => row.bucket === 'submitted').length,
        },
        tasks: summaries,
      };
    });
  }

  /** A parent's or a staff member's read of one learner's work. */
  async learnerTasks(campusId: string, caller: AuthUser, studentId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        include: { person: true, user: true },
      });
      if (!student) throw new NotFoundException('Learner not found');

      if (caller.role === Role.PARENT) {
        const guardian = await tx.guardian.findFirst({
          where: { userId: caller.sub },
          include: { children: { select: { studentId: true } } },
        });
        const isMine = guardian?.children.some((child) => child.studentId === studentId);
        if (!isMine) {
          // 404, not 403 — a parent must not learn that another child exists.
          throw new NotFoundException('Learner not found');
        }
      } else if (caller.role === Role.STUDENT) {
        if (student.userId !== caller.sub) throw new NotFoundException('Learner not found');
      } else if (OVERSIGHT_ROLES.includes(caller.role)) {
        // Any learner in the campus.
      } else if (caller.role === Role.FACULTY) {
        // Only a learner in a section this teacher actually handles.
        const teaches = await tx.enrollment.findFirst({
          where: {
            studentId,
            status: EnrollmentStatus.ENROLLED,
            section: { loads: { some: { facultyId: caller.sub } } },
          },
          select: { id: true },
        });
        if (!teaches) throw new NotFoundException('Learner not found');
      } else {
        throw new ForbiddenException('You cannot view this learner’s work.');
      }

      const tasks = await this.tasksForStudent(tx, studentId);
      const summaries = await this.summarise(tx, tasks, studentId);
      return {
        student: {
          id: student.id,
          name: `${student.person.lastName}, ${student.person.firstName}`,
        },
        tasks: summaries,
      };
    });
  }

  /**
   * The learner's view of one task: the same questions, **without the key**.
   *
   * `studentView` is the only method that produces a learner-facing task, and it
   * strips `isCorrect` from every option and `explanation` from every question.
   * The key has exactly one home (`TaskOption.isCorrect`) precisely so that this
   * one function is sufficient — see the note at the top of `tasks.grade.ts`.
   */
  async studentTask(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const task = await this.loadTask(tx, taskId);
      const enrolled = await tx.enrollment.findFirst({
        where: { studentId: student.id, sectionId: task.load.sectionId, status: EnrollmentStatus.ENROLLED },
        select: { id: true },
      });
      if (!enrolled) throw new NotFoundException('Task not found');

      const now = new Date();
      if (task.status !== TaskStatus.PUBLISHED || task.archivedAt) {
        throw new NotFoundException('Task not found');
      }
      if (task.availableFrom && now.getTime() < task.availableFrom.getTime()) {
        // Not yet open. A 404 rather than a 403 for the same reason as above:
        // it must not confirm work the learner is not meant to see yet.
        throw new NotFoundException('Task not found');
      }

      const override = await tx.taskStudentOverride.findUnique({
        where: { taskId_studentId: { taskId, studentId: student.id } },
      });
      const submission = await this.openAttempt(tx, taskId, student.id);

      return this.studentView(task, {
        student,
        enrolledId: enrolled.id,
        override,
        submission,
        now,
      });
    });
  }

  /**
   * Start — or resume — the one open attempt.
   *
   * At most one `IN_PROGRESS` attempt exists per learner per task, and
   * `expiresAt` is computed from the **server's** `startedAt`. That is what lets
   * the browser countdown be pure decoration: the deadline it is counting
   * towards was decided here and is re-checked at submit.
   */
  async startAttempt(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const task = await this.loadTask(tx, taskId);
      const enrolled = await tx.enrollment.findFirst({
        where: { studentId: student.id, sectionId: task.load.sectionId, status: EnrollmentStatus.ENROLLED },
        select: { id: true },
      });
      if (!enrolled) throw new NotFoundException('Task not found');
      if (task.status !== TaskStatus.PUBLISHED || task.archivedAt) {
        throw new NotFoundException('Task not found');
      }
      if (task.submissionMode === SubmissionMode.NONE) {
        throw new BadRequestException('This task has nothing to submit.');
      }

      const override = await tx.taskStudentOverride.findUnique({
        where: { taskId_studentId: { taskId, studentId: student.id } },
      });
      if (override?.excused) {
        throw new ConflictException('This task has been excused for you.');
      }

      const now = new Date();
      const timing = this.timingFor(task, override, now);
      if (!timing.accepted) throw new ForbiddenException(timing.refusedReason);

      const existing = await tx.taskSubmission.findFirst({
        where: { taskId, studentId: student.id, status: SubmissionStatus.IN_PROGRESS },
        orderBy: { attempt: 'desc' },
      });
      if (existing) return { submissionId: existing.id, attempt: existing.attempt, resumed: true };

      const attempts = await tx.taskSubmission.count({ where: { taskId, studentId: student.id } });
      if (attempts >= task.maxAttempts) {
        throw new ConflictException(
          task.maxAttempts === 1
            ? 'You have already used your one attempt at this task.'
            : `You have used all ${task.maxAttempts} attempts at this task.`,
        );
      }

      const submission = await tx.taskSubmission.create({
        data: {
          campusId,
          taskId,
          studentId: student.id,
          enrollmentId: enrolled.id,
          attempt: attempts + 1,
          status: SubmissionStatus.IN_PROGRESS,
          startedAt: now,
          expiresAt: attemptExpiresAt(now, task.timeLimitMinutes, override?.extraMinutes),
        },
      });
      return { submissionId: submission.id, attempt: submission.attempt, resumed: false };
    });
  }

  /**
   * Autosave. Cheap, idempotent, and called on a short interval and on blur, so
   * a dropped connection on school wifi costs seconds instead of an evening's
   * work. Answers are written one question at a time — an autosave must never
   * delete an answer the learner gave for a question they are not touching.
   */
  async autosave(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    dto: { answers: TaskAnswersPayload[] } & SubmissionBody,
  ) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const task = await this.loadTask(tx, taskId);
      const submission = await tx.taskSubmission.findFirst({
        where: { taskId, studentId: student.id, status: SubmissionStatus.IN_PROGRESS },
        orderBy: { attempt: 'desc' },
      });
      if (!submission) throw new NotFoundException('There is no attempt in progress to save.');
      this.assertNotExpired(submission.expiresAt);

      await this.writeAnswers(tx, campusId, task, submission.id, dto.answers);
      await this.assertAssetsExist(tx, dto.attachmentIds ?? []);
      await tx.taskSubmission.update({
        where: { id: submission.id },
        data: {
          ...(dto.textResponse === undefined ? {} : { textResponse: dto.textResponse || null }),
          ...(dto.attachmentIds === undefined ? {} : { attachments: dto.attachmentIds }),
          lastAutosaveAt: new Date(),
        },
      });
      return { saved: dto.answers.length, at: new Date().toISOString() };
    });
  }

  /**
   * Submit.
   *
   * Everything that decides the outcome is server-side: the moment of
   * submission (`now`, or the attempt's expiry if that has passed — never a
   * client-supplied timestamp, which the API has nowhere to accept), the
   * lateness verdict, the objective score, and the penalty. A timed attempt that
   * ran out submits whatever was autosaved rather than refusing, because losing
   * an evening's work to a slow page load is not discipline, it is a bug.
   */
  async submit(
    campusId: string,
    caller: AuthUser,
    taskId: string,
    dto: { answers?: TaskAnswersPayload[] } & SubmissionBody,
  ) {
    await this.assertTasksEnabled(campusId);
    const result = await withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const task = await this.loadTask(tx, taskId);
      const submission = await tx.taskSubmission.findFirst({
        where: { taskId, studentId: student.id },
        orderBy: { attempt: 'desc' },
        include: { answers: true },
      });
      if (!submission) {
        throw new NotFoundException('Start the task before submitting it.');
      }
      if (
        submission.status === SubmissionStatus.SUBMITTED ||
        submission.status === SubmissionStatus.LATE ||
        submission.status === SubmissionStatus.GRADED ||
        submission.status === SubmissionStatus.RETURNED
      ) {
        if (!task.allowResubmit) {
          throw new ConflictException('You have already submitted this task.');
        }
      }
      if (submission.status === SubmissionStatus.EXCUSED) {
        throw new ConflictException('This task has been excused for you.');
      }

      const override = await tx.taskStudentOverride.findUnique({
        where: { taskId_studentId: { taskId, studentId: student.id } },
      });

      // Fold in any answers sent with the submit, then grade from stored state.
      if (dto.answers?.length) await this.writeAnswers(tx, campusId, task, submission.id, dto.answers);
      await this.assertAssetsExist(tx, dto.attachmentIds ?? []);
      const answers = await tx.taskAnswer.findMany({ where: { submissionId: submission.id } });

      const now = new Date();
      const expiry = submission.expiresAt;
      const autoSubmitted = Boolean(expiry && now.getTime() > expiry.getTime() + SUBMIT_GRACE_MS);
      // The effective moment: the deadline if the clock already ran out.
      const moment = autoSubmitted ? expiry! : now;
      const timing = this.timingFor(task, override, moment);
      if (!timing.accepted) throw new ForbiddenException(timing.refusedReason);

      const questions = this.gradableQuestions(task);
      const graded = autoGrade(questions, answers as GradableAnswer[]);
      const penalty = timing.late ? timing.penaltyPercent : 0;
      const score = graded.fullyGraded ? applyPenalty(graded.autoScore, penalty) : null;

      // Persist the automated marks per question, not just the total. Without
      // this the submission would carry the right score while every answer still
      // read "not marked", so a learner reviewing an auto-graded quiz could see
      // what they got but not which question cost them — and a later manual
      // regrade would have no prior mark to correct.
      const outcomeByQuestion = new Map(
        graded.outcomes.map((outcome) => [outcome.questionId, outcome]),
      );
      for (const answer of answers) {
        const outcome = outcomeByQuestion.get(answer.questionId);
        if (!outcome || outcome.manual) continue;
        await tx.taskAnswer.update({
          where: { id: answer.id },
          data: { autoScored: true, awardedPoints: outcome.awarded },
        });
      }

      const updated = await tx.taskSubmission.update({
        where: { id: submission.id },
        data: {
          status: graded.fullyGraded
            ? SubmissionStatus.GRADED
            : timing.late
              ? SubmissionStatus.LATE
              : SubmissionStatus.SUBMITTED,
          submittedAt: moment,
          isLate: timing.late,
          penaltyApplied: penalty || null,
          autoScore: graded.autoScore,
          score,
          ...(dto.textResponse === undefined ? {} : { textResponse: dto.textResponse || null }),
          ...(dto.attachmentIds === undefined ? {} : { attachments: dto.attachmentIds }),
          ...(graded.fullyGraded ? { gradedAt: moment, gradedById: null } : {}),
        },
      });

      const duplicateFiles = await this.duplicateFileFlags(tx, campusId, submission.id, [
        ...answers.flatMap((answer) => answer.fileAssetIds),
        ...(dto.attachmentIds ?? []),
      ]);
      return { updated, graded, autoSubmitted, timing, loadId: task.sectionSubjectId, duplicateFiles };
    });

    await this.record(campusId, caller, 'task.submitted', taskId, {
      submissionId: result.updated.id,
      loadId: result.loadId,
      late: result.timing.late,
      autoSubmitted: result.autoSubmitted,
      autoScore: result.graded.autoScore,
    });

    return {
      submissionId: result.updated.id,
      status: result.updated.status,
      submittedAt: result.updated.submittedAt,
      late: result.timing.late,
      penaltyApplied: result.updated.penaltyApplied,
      autoScore: result.graded.autoScore,
      score: result.updated.score,
      pendingManualGrading: !result.graded.fullyGraded,
      autoSubmitted: result.autoSubmitted,
      duplicateFiles: result.duplicateFiles,
      note: result.graded.fullyGraded
        ? 'Every question was marked automatically.'
        : 'Your written answers have been sent to your teacher to mark.',
    };
  }

  async mySubmission(campusId: string, caller: AuthUser, taskId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const task = await this.loadTask(tx, taskId);
      const submissions = await tx.taskSubmission.findMany({
        where: { taskId, studentId: student.id },
        include: { answers: true, gradedBy: { select: { name: true } } },
        orderBy: { attempt: 'desc' },
      });
      return {
        task: { id: task.id, title: task.title, maxScore: task.maxScore, kind: task.kind },
        attempts: submissions.map((submission) => ({
          id: submission.id,
          attempt: submission.attempt,
          status: submission.status,
          score: submission.score,
          autoScore: submission.autoScore,
          maxScore: task.maxScore,
          feedback: submission.feedback,
          isLate: submission.isLate,
          penaltyApplied: submission.penaltyApplied,
          submittedAt: submission.submittedAt,
          gradedAt: submission.gradedAt,
          gradedByName: submission.gradedBy?.name ?? null,
          // The learner's own work, not their answers: TEXT and FILE tasks hang
          // everything off these two fields.
          textResponse: submission.textResponse,
          attachmentIds: asStringArray(submission.attachments),
          answers: submission.answers.map((answer) => ({
            questionId: answer.questionId,
            selectedOptionIds: answer.selectedOptionIds,
            textAnswer: answer.textAnswer,
            numericAnswer: answer.numericAnswer,
            fileAssetIds: answer.fileAssetIds,
            awardedPoints: answer.awardedPoints,
            feedback: answer.feedback,
          })),
        })),
      };
    });
  }

  /* ------------------------------ internals ------------------------------ */

  private async loadTask(tx: Tx, taskId: string) {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      include: {
        load: {
          include: {
            subject: { select: { code: true, name: true } },
            term: { select: { code: true } },
            section: {
              select: { id: true, name: true, gradeLevel: true, levelType: true, program: true },
            },
          },
        },
        questions: {
          orderBy: { order: 'asc' },
          include: { options: { orderBy: { order: 'asc' } } },
        },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private async authorView(tx: Tx, task: Awaited<ReturnType<TasksService['loadTask']>>) {
    const overrides = await tx.taskStudentOverride.count({ where: { taskId: task.id } });
    return {
      id: task.id,
      title: task.title,
      instructions: task.instructions,
      kind: task.kind,
      status: task.status,
      component: task.component,
      submissionMode: task.submissionMode,
      loadId: task.sectionSubjectId,
      subjectCode: task.load.subject.code,
      subjectName: task.load.subject.name,
      sectionName: task.load.section.name,
      gradeLevel: task.load.section.gradeLevel,
      levelType: task.load.section.levelType,
      program: task.load.section.program,
      termCode: task.load.term.code,
      availableFrom: task.availableFrom,
      dueAt: task.dueAt,
      closesAt: task.closesAt,
      timeLimitMinutes: task.timeLimitMinutes,
      allowLate: task.allowLate,
      latePenaltyPercent: task.latePenaltyPercent,
      closesHard: task.closesHard,
      maxAttempts: task.maxAttempts,
      allowResubmit: task.allowResubmit,
      randomizeOptions: task.randomizeOptions,
      maxScore: task.maxScore,
      rubric: task.rubric,
      archivedAt: task.archivedAt,
      overrideCount: overrides,
      // The author sees the key. This object never reaches a learner — see
      // studentView().
      questions: task.questions.map((question) => ({
        id: question.id,
        order: question.order,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        required: question.required,
        meta: question.meta,
        explanation: question.explanation,
        options: question.options.map((option) => ({
          id: option.id,
          order: option.order,
          label: option.label,
          isCorrect: option.isCorrect,
        })),
      })),
    };
  }

  /** The learner-facing projection. The key is stripped here and only here. */
  private studentView(
    task: Awaited<ReturnType<TasksService['loadTask']>>,
    context: {
      student: { id: string; name: string };
      enrolledId: string;
      override: { extendedDueAt: Date | null; extraMinutes: number | null; excused: boolean } | null;
      submission: {
        id: string;
        attempt: number;
        status: SubmissionStatus;
        startedAt: Date | null;
        expiresAt: Date | null;
        textResponse: string | null;
        attachments: Prisma.JsonValue | null;
      } | null;
      now: Date;
    },
  ) {
    const { override, submission, now } = context;
    const timing = this.timingFor(task, override, now);
    const key = submission ? `${submission.id}:${submission.attempt}` : `preview:${task.id}`;

    return {
      task: {
        id: task.id,
        title: task.title,
        instructions: task.instructions,
        kind: task.kind,
        component: task.component,
        submissionMode: task.submissionMode,
        subjectCode: task.load.subject.code,
        subjectName: task.load.subject.name,
        sectionName: task.load.section.name,
        maxScore: task.maxScore,
        timeLimitMinutes: task.timeLimitMinutes,
        maxAttempts: task.maxAttempts,
        allowResubmit: task.allowResubmit,
        // The learner's own deadline, extension already folded in, so the page
        // never has to know an override exists.
        dueAt: override?.extendedDueAt ?? task.dueAt,
        closesAt: task.closesAt,
        availableFrom: task.availableFrom,
        rubric: task.rubric,
      },
      submission: submission
        ? {
            id: submission.id,
            attempt: submission.attempt,
            status: submission.status,
            startedAt: submission.startedAt,
            expiresAt: submission.expiresAt,
            // The learner's own saved work, so resuming an attempt shows what they
            // already wrote rather than an empty box.
            textResponse: submission.textResponse,
            attachmentIds: asStringArray(submission.attachments),
          }
        : null,
      /** The server's verdict, so the page can explain a closed task honestly. */
      timing: {
        open: timing.accepted,
        late: timing.late,
        penaltyPercent: timing.penaltyPercent,
        reason: timing.refusedReason,
      },
      excused: override?.excused ?? false,
      questions: task.questions.map((question) => ({
        id: question.id,
        order: question.order,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        required: question.required,
        // Deliberately omitted: `explanation` (post-grading only) and every
        // option's `isCorrect`. Nothing else in this payload carries the key.
        options: orderOptions(
          { id: question.id, type: question.type },
          question.options.map((option) => ({ id: option.id, label: option.label, isCorrect: false })),
          key,
          task.randomizeOptions,
        ).map((option) => ({ id: option.id, label: option.label })),
        tolerance: toleranceOf(question.meta),
      })),
    };
  }

  private async requireStudent(tx: Tx, caller: AuthUser) {
    const student = await tx.student.findFirst({
      where: { userId: caller.sub },
      include: { person: true, enrollments: { select: { id: true, sectionId: true, section: { select: { name: true } } } } },
    });
    if (!student) {
      throw new ForbiddenException('This account is not linked to a learner record.');
    }
    return {
      id: student.id,
      name: `${student.person.lastName}, ${student.person.firstName}`,
      sectionId: student.enrollments[0]?.sectionId ?? null,
      sectionName: student.enrollments[0]?.section.name ?? null,
    };
  }

  private async tasksForStudent(tx: Tx, studentId: string) {
    const enrollments = await tx.enrollment.findMany({
      where: { studentId, status: EnrollmentStatus.ENROLLED },
      select: { sectionId: true },
    });
    const sectionIds = enrollments.map((row) => row.sectionId);
    if (!sectionIds.length) return [];
    return tx.task.findMany({
      where: { status: TaskStatus.PUBLISHED, archivedAt: null, load: { sectionId: { in: sectionIds } } },
      include: {
        load: {
          include: {
            subject: { select: { code: true, name: true } },
            section: { select: { name: true } },
            term: { select: { code: true } },
          },
        },
        questions: { select: { id: true, points: true } },
        overrides: { where: { studentId } },
        submissions: { where: { studentId }, orderBy: { attempt: 'desc' } },
      },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
    });
  }

  private async summarise(
    tx: Tx,
    tasks: Awaited<ReturnType<TasksService['tasksForStudent']>>,
    studentId: string,
  ) {
    const now = new Date();
    const soon = now.getTime() + 24 * 60 * 60 * 1000;
    return tasks
      .filter((task) => !task.availableFrom || task.availableFrom.getTime() <= now.getTime())
      .map((task) => {
        const override = task.overrides[0] ?? null;
        const submission = task.submissions[0] ?? null;
        const dueAt = override?.extendedDueAt ?? task.dueAt;
        const submitted =
          submission &&
          submission.status !== SubmissionStatus.NOT_STARTED &&
          submission.status !== SubmissionStatus.IN_PROGRESS &&
          submission.status !== SubmissionStatus.EXCUSED;

        let bucket: 'overdue' | 'dueSoon' | 'upcoming' | 'submitted' | 'excused' = 'upcoming';
        if (override?.excused) bucket = 'excused';
        else if (submitted) bucket = 'submitted';
        else if (dueAt && dueAt.getTime() < now.getTime()) bucket = 'overdue';
        else if (dueAt && dueAt.getTime() <= soon) bucket = 'dueSoon';

        return {
          id: task.id,
          title: task.title,
          kind: task.kind,
          component: task.component,
          submissionMode: task.submissionMode,
          subjectCode: task.load.subject.code,
          sectionName: task.load.section.name,
          termCode: task.load.term.code,
          dueAt,
          closesAt: task.closesAt,
          maxScore: task.maxScore,
          questionCount: task.questions.length,
          timeLimitMinutes: task.timeLimitMinutes,
          open: submission ? submission.status === SubmissionStatus.IN_PROGRESS : false,
          status: override?.excused ? 'EXCUSED' : (submission?.status ?? SubmissionStatus.NOT_STARTED),
          score: submission?.score ?? null,
          autoScore: submission?.autoScore ?? null,
          feedback: submission?.feedback ?? null,
          submittedAt: submission?.submittedAt ?? null,
          isLate: submission?.isLate ?? false,
          bucket,
          studentId,
        };
      });
  }

  private async boardRows(tx: Tx, task: Awaited<ReturnType<TasksService['loadTask']>>) {
    const enrollments = await tx.enrollment.findMany({
      where: { sectionId: task.load.sectionId, status: EnrollmentStatus.ENROLLED },
      include: { student: { include: { person: true } } },
    });
    const submissions = await tx.taskSubmission.findMany({
      where: { taskId: task.id },
      include: { answers: true },
      orderBy: { attempt: 'asc' },
    });
    const overrides = await this.overrideMap(tx, task.id);
    const questions = this.gradableQuestions(task);

    const latest = new Map<string, (typeof submissions)[number]>();
    for (const submission of submissions) latest.set(submission.studentId, submission);

    const rows = enrollments
      .map((enrollment) => {
        const submission = latest.get(enrollment.studentId) ?? null;
        const override = overrides.get(enrollment.studentId) ?? null;
        const excused = override?.excused ?? false;
        const submitted =
          Boolean(submission?.submittedAt) &&
          submission!.status !== SubmissionStatus.EXCUSED;
        // A learner who must submit in-app but has not is missing. A PAPER or
        // NONE task makes nobody "missing" — there is nothing for them to send.
        // PAPER is handed in offline; only modes that require an in-app
        // upload/answer can make a learner "missing" on the digital board.
        const requiresSubmission =
          task.submissionMode !== SubmissionMode.NONE &&
          task.submissionMode !== SubmissionMode.PAPER;
        const missing = requiresSubmission && !submitted && !excused;
        const needsGrading =
          !excused &&
          submitted &&
          submission!.score === null &&
          submission!.status !== SubmissionStatus.EXCUSED;
        return {
          studentId: enrollment.studentId,
          enrollmentId: enrollment.id,
          lrn: enrollment.student.lrn,
          name: `${enrollment.student.person.lastName}, ${enrollment.student.person.firstName}`,
          firstName: enrollment.student.person.firstName,
          lastName: enrollment.student.person.lastName,
          submissionId: submission?.id ?? null,
          attempt: submission?.attempt ?? null,
          status: excused ? SubmissionStatus.EXCUSED : (submission?.status ?? SubmissionStatus.NOT_STARTED),
          submitted,
          missing,
          needsGrading,
          isLate: submission?.isLate ?? false,
          penaltyApplied: submission?.penaltyApplied ?? null,
          submittedAt: submission?.submittedAt ?? null,
          score: submission?.score ?? null,
          autoScore: submission?.autoScore ?? null,
          percent:
            typeof submission?.score === 'number' && task.maxScore > 0
              ? Math.round((submission.score / task.maxScore) * 10000) / 100
              : null,
          unanswered: submission
            ? questions.filter(
                (question) => !submission.answers.some((answer) => answer.questionId === question.id),
              ).length
            : questions.length,
          excused,
          hasOverride: Boolean(override),
          extendedDueAt: override?.extendedDueAt ?? null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      scope: {
        loadId: task.sectionSubjectId,
        sectionName: task.load.section.name,
        subjectCode: task.load.subject.code,
        termCode: task.load.term.code,
      },
      counts: boardCounts(
        rows.map((row) => ({
          status: row.status,
          excused: row.excused,
          graded: row.score !== null,
          missing: row.missing,
          submitted: row.submitted,
        })),
      ),
      rows,
    };
  }

  private async overrideMap(tx: Tx, taskId: string) {
    const rows = await tx.taskStudentOverride.findMany({ where: { taskId } });
    return new Map(
      rows.map((row) => [
        row.studentId,
        { excused: row.excused, extraMinutes: row.extraMinutes, extendedDueAt: row.extendedDueAt },
      ]),
    );
  }

  /** The learner's policy: the task's, with this learner's override folded in. */
  private timingFor(
    task: { dueAt: Date | null; closesAt: Date | null; allowLate: boolean; latePenaltyPercent: number | null; closesHard: boolean },
    override: { extendedDueAt?: Date | null } | null,
    now: Date = new Date(),
  ) {
    const policy: LatePolicy = {
      // An override can only ever move a deadline later. Moving it earlier is
      // not an accommodation, and allowing it would let a teacher shorten a
      // learner's deadline by accident.
      dueAt:
        override?.extendedDueAt && task.dueAt
          ? new Date(Math.max(override.extendedDueAt.getTime(), task.dueAt.getTime()))
          : (override?.extendedDueAt ?? task.dueAt),
      closesAt: task.closesAt,
      allowLate: task.allowLate,
      latePenaltyPercent: task.latePenaltyPercent,
      closesHard: task.closesHard,
    };
    return submissionTiming({ policy, now });
  }

  private assertNotExpired(expiresAt: Date | null, now: Date = new Date()): void {
    if (expiresAt && now.getTime() > expiresAt.getTime() + SUBMIT_GRACE_MS) {
      throw new ConflictException('Time is up for this attempt. Submit to send what you have saved.');
    }
  }

  /**
   * Questions freeze the moment a learner answers one.
   *
   * Editing a prompt or an option under a stored answer would silently rewrite
   * what the student was asked, and the answer they gave would no longer
   * correspond to any question. Titles, instructions and dates stay editable
   * throughout — only the structure locks.
   */
  private async assertQuestionsEditable(tx: Tx, taskId: string): Promise<void> {
    const answered = await tx.taskAnswer.count({ where: { question: { taskId } } });
    if (answered > 0) {
      throw new ConflictException(
        'Learners have already answered this task, so its questions are frozen. Duplicate it to make a new version.',
      );
    }
  }

  /** Selected option ids, validated against the question's own options. */
  private validateSelection(
    question: { id: string; type: QuestionType; options: Array<{ id: string }> },
    entry: TaskAnswersPayload,
  ): string[] {
    const selected = entry.selectedOptionIds ?? [];
    if (!selected.length) return [];
    const allowed = new Set(question.options.map((option) => option.id));
    for (const id of selected) {
      if (!allowed.has(id)) {
        throw new BadRequestException('An answer refers to an option that is not on this question.');
      }
    }
    if (
      (question.type === QuestionType.MULTIPLE_CHOICE || question.type === QuestionType.TRUE_FALSE) &&
      selected.length > 1
    ) {
      throw new BadRequestException('Only one option may be chosen for this question.');
    }
    return selected;
  }

  /**
   * Every referenced upload must exist in THIS campus.
   *
   * The check is the query: it runs inside `withTenant`, so MediaAsset's RLS
   * policy applies and a cross-campus id simply is not found. Storing an id for
   * a file the campus cannot serve would leave a submission permanently showing
   * a broken attachment, which is worse than refusing the answer up front.
   */
  private async assertAssetsExist(tx: Tx, assetIds: string[]): Promise<void> {
    const unique = [...new Set(assetIds)].filter(Boolean);
    if (!unique.length) return;
    const found = await tx.mediaAsset.count({ where: { id: { in: unique } } });
    if (found !== unique.length) {
      throw new BadRequestException('An attached file could not be found on this campus.');
    }
  }

  private async writeAnswers(
    tx: Tx,
    campusId: string,
    task: Awaited<ReturnType<TasksService['loadTask']>>,
    submissionId: string,
    answers: TaskAnswersPayload[],
  ): Promise<void> {
    const questionById = new Map(task.questions.map((question) => [question.id, question]));
    await this.assertAssetsExist(
      tx,
      answers.flatMap((entry) => entry.fileAssetIds ?? []),
    );
    for (const entry of answers) {
      const question = questionById.get(entry.questionId);
      if (!question) throw new BadRequestException('An answer refers to a question not on this task.');
      const selected = this.validateSelection(question, entry);
      const files = entry.fileAssetIds ?? [];
      await tx.taskAnswer.upsert({
        where: { submissionId_questionId: { submissionId, questionId: entry.questionId } },
        update: {
          selectedOptionIds: selected,
          textAnswer: entry.textAnswer ?? null,
          numericAnswer: entry.numericAnswer ?? null,
          fileAssetIds: files,
        },
        create: {
          campusId,
          submissionId,
          questionId: entry.questionId,
          selectedOptionIds: selected,
          textAnswer: entry.textAnswer ?? null,
          numericAnswer: entry.numericAnswer ?? null,
          fileAssetIds: files,
        },
      });
    }
  }

  private async openAttempt(tx: Tx, taskId: string, studentId: string) {
    return tx.taskSubmission.findFirst({
      where: { taskId, studentId, status: SubmissionStatus.IN_PROGRESS },
      orderBy: { attempt: 'desc' },
      select: {
        id: true,
        attempt: true,
        status: true,
        startedAt: true,
        expiresAt: true,
        // Carried so a resume returns the learner's own words, not an empty box.
        textResponse: true,
        attachments: true,
      },
    });
  }

  /** Question shape as tasks.grade expects it. */
  private gradableQuestions(task: Awaited<ReturnType<TasksService['loadTask']>>): GradableQuestion[] {
    return task.questions.map((question) => ({
      id: question.id,
      type: question.type,
      points: question.points,
      required: question.required,
      tolerance: toleranceOf(question.meta),
      options: question.options.map((option) => ({
        id: option.id,
        label: option.label,
        isCorrect: option.isCorrect,
      })),
    }));
  }

  /**
   * Sum of the per-question marks, when the task has questions. Falls back to
   * null so the caller can require an explicit total for a questionless task.
   */
  private async sumAwarded(tx: Tx, submissionId: string, hasQuestions: boolean): Promise<number | null> {
    if (!hasQuestions) return null;
    const rows = await tx.taskAnswer.findMany({
      where: { submissionId },
      select: { awardedPoints: true },
    });
    if (rows.some((row) => row.awardedPoints === null)) return null;
    return Math.round(rows.reduce((sum, row) => sum + (row.awardedPoints ?? 0), 0) * 100) / 100;
  }

  /** Recompute a quiz's total from its questions. Other kinds keep the teacher's. */
  private async recomputeMaxScore(tx: Tx, taskId: string): Promise<void> {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      select: { kind: true },
    });
    if (!task || task.kind !== TaskKind.QUIZ) return;
    const questions = await tx.taskQuestion.findMany({ where: { taskId }, select: { points: true } });
    const total = Math.round(questions.reduce((sum, question) => sum + question.points, 0) * 100) / 100;
    await tx.task.update({ where: { id: taskId }, data: { maxScore: total } });
  }

  /**
   * The duplicate-file flag. Cheap, and it catches the same file submitted twice
   * under two names. Full similarity checking is explicitly out of scope —
   * saying so is better than implying it exists.
   *
   * Takes a flat id list rather than answers: the same file can arrive once as a
   * question's `fileAssetIds` and once as the submission's own `attachments`, and
   * comparing the whole submission as one set is what catches that.
   */
  private async duplicateFileFlags(
    tx: Tx,
    campusId: string,
    submissionId: string,
    assetIds: string[],
  ) {
    if (!assetIds.length) return [];
    const assets = await tx.mediaAsset.findMany({
      where: { id: { in: assetIds } },
      select: { id: true, checksum: true, originalName: true },
    });
    const seen = new Map<string, string[]>();
    for (const asset of assets) {
      const list = seen.get(asset.checksum) ?? [];
      list.push(asset.id);
      seen.set(asset.checksum, list);
    }
    const withinSubmission = [...seen.entries()]
      .filter(([, ids]) => ids.length > 1)
      .map(([checksum, ids]) => ({ checksum, assetIds: ids, scope: 'same-submission' as const }));

    const checksums = assets.map((asset) => asset.checksum);
    const others =
      checksums.length === 0
        ? []
        : await tx.taskSubmission.findMany({
            where: {
              campusId,
              id: { not: submissionId },
              attachments: { not: Prisma.DbNull },
            },
            select: { id: true, attachments: true },
            take: 200,
          });
    const elsewhere: Array<{ checksum: string; assetIds: string[]; scope: 'another-submission' }> = [];
    for (const other of others) {
      const ids = asStringArray(other.attachments);
      if (!ids.length) continue;
      const shared = assets.filter((asset) => ids.includes(asset.id)).map((asset) => asset.id);
      if (shared.length) {
        elsewhere.push({
          checksum: assets.find((asset) => asset.id === shared[0])!.checksum,
          assetIds: shared,
          scope: 'another-submission',
        });
      }
    }
    return [...withinSubmission, ...elsewhere];
  }

  private async record(
    campusId: string,
    caller: AuthUser,
    action: string,
    entityId: string,
    meta: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity: 'Task',
      entityId,
      meta,
    });
  }

  /* ---------------------------- S22 materials ----------------------------- */

  /**
   * The author's course page: every material on one load, archived included,
   * each row stating `visible` exactly the way a learner experiences it. The
   * `read` mode (not `author`) admits oversight — a campus admin may look at
   * what a class page holds; only the load's teacher may change it.
   */
  async loadMaterials(campusId: string, caller: AuthUser, loadId: string) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const load = await this.resolveLoad(tx, caller, loadId, 'read');
      const materials = await tx.learningMaterial.findMany({
        where: { sectionSubjectId: load.loadId },
        orderBy: [{ archivedAt: 'asc' }, { createdAt: 'desc' }],
      });
      const now = new Date();
      return {
        load: {
          id: load.loadId,
          sectionName: load.sectionName,
          subjectCode: load.subjectCode,
          subjectName: load.subjectName,
        },
        canAuthor: load.isMine,
        materials: materials.map((row) => ({
          id: row.id,
          title: row.title,
          body: row.body,
          linkUrl: row.linkUrl,
          availableFrom: row.availableFrom?.toISOString() ?? null,
          archivedAt: row.archivedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          // The author's view states visibility the way a learner experiences it.
          visible: row.archivedAt === null && (row.availableFrom === null || row.availableFrom <= now),
        })),
      };
    });
  }

  async createMaterial(
    campusId: string,
    caller: AuthUser,
    loadId: string,
    input: MaterialInput,
  ): Promise<{ id: string }> {
    await this.assertTasksEnabled(campusId);
    const title = input.title?.trim();
    if (!title) throw new BadRequestException('A material needs a title.');
    if (!input.body?.trim() && !input.linkUrl?.trim()) {
      throw new BadRequestException('A material needs a note or a link — give learners something to open.');
    }
    if (input.linkUrl && !/^https?:\/\//i.test(input.linkUrl.trim())) {
      throw new BadRequestException('The link must start with http:// or https://.');
    }
    const availableFrom = toDateOrNull(input.availableFrom);
    return withTenant(this.prisma, campusId, async (tx) => {
      const load = await this.loadOf(tx, caller, loadId);
      const material = await tx.learningMaterial.create({
        data: {
          campusId,
          sectionSubjectId: load.loadId,
          createdById: caller.sub,
          title,
          body: input.body?.trim() || null,
          linkUrl: input.linkUrl?.trim() || null,
          availableFrom,
        },
      });
      await this.record(campusId, caller, 'task.material.created', material.id, {
        loadId: load.loadId,
        title,
      });
      return { id: material.id };
    });
  }

  async updateMaterial(
    campusId: string,
    caller: AuthUser,
    materialId: string,
    input: MaterialUpdateInput,
  ): Promise<{ ok: true }> {
    await this.assertTasksEnabled(campusId);
    const title = input.title === undefined ? undefined : input.title?.trim();
    if (title !== undefined && !title) {
      throw new BadRequestException('A material needs a title.');
    }
    const body = input.body === undefined ? undefined : input.body?.trim() || null;
    const linkUrl = input.linkUrl === undefined ? undefined : input.linkUrl?.trim() || null;
    if (linkUrl !== undefined && linkUrl !== null && !/^https?:\/\//i.test(linkUrl)) {
      throw new BadRequestException('The link must start with http:// or https://.');
    }
    const availableFrom =
      input.availableFrom === undefined ? undefined : toDateOrNull(input.availableFrom);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await this.materialOfAuthor(tx, caller, materialId);
      // The merge rule: an edit may clear either field, but the material must
      // never end up with neither — learners would open a title to nothing.
      const keepsBody = body !== undefined ? body : existing.body;
      const keepsLink = linkUrl !== undefined ? linkUrl : existing.linkUrl;
      if (!keepsBody && !keepsLink) {
        throw new BadRequestException('A material needs a note or a link — give learners something to open.');
      }
      await tx.learningMaterial.update({
        where: { id: materialId },
        data: {
          ...(title !== undefined ? { title } : {}),
          ...(body !== undefined ? { body } : {}),
          ...(linkUrl !== undefined ? { linkUrl } : {}),
          ...(availableFrom !== undefined ? { availableFrom } : {}),
        },
      });
      await this.record(campusId, caller, 'task.material.updated', materialId, {
        fields: [
          ...(title !== undefined ? ['title'] : []),
          ...(body !== undefined ? ['body'] : []),
          ...(linkUrl !== undefined ? ['linkUrl'] : []),
          ...(availableFrom !== undefined ? ['availableFrom'] : []),
        ],
      });
      return { ok: true as const };
    });
  }

  async archiveMaterial(campusId: string, caller: AuthUser, materialId: string): Promise<{ ok: true }> {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.materialOfAuthor(tx, caller, materialId);
      await tx.learningMaterial.update({ where: { id: materialId }, data: { archivedAt: new Date() } });
      await this.record(campusId, caller, 'task.material.archived', materialId, {});
      return { ok: true as const };
    });
  }

  async unarchiveMaterial(campusId: string, caller: AuthUser, materialId: string): Promise<{ ok: true }> {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.materialOfAuthor(tx, caller, materialId);
      await tx.learningMaterial.update({ where: { id: materialId }, data: { archivedAt: null } });
      await this.record(campusId, caller, 'task.material.unarchived', materialId, {});
      return { ok: true as const };
    });
  }

  /**
   * The learner's course pages: visible materials across every section the
   * student is enrolled in, grouped per load. Same publication rules as the
   * faculty projection claims above, applied from the other side — archived
   * never arrives, scheduled waits for its date, enforced in the WHERE clause
   * so the database does the honesty, not the mapping after it.
   */
  async studentMaterials(campusId: string, caller: AuthUser) {
    await this.assertTasksEnabled(campusId);
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const now = new Date();
      const enrollments = await tx.enrollment.findMany({
        where: { studentId: student.id, status: EnrollmentStatus.ENROLLED },
        select: { sectionId: true },
      });
      const sectionIds = enrollments.map((row) => row.sectionId);
      const materials = sectionIds.length
        ? await tx.learningMaterial.findMany({
            where: {
              archivedAt: null,
              OR: [{ availableFrom: null }, { availableFrom: { lte: now } }],
              load: { sectionId: { in: sectionIds } },
            },
            include: {
              load: {
                include: {
                  subject: { select: { code: true, name: true } },
                  section: { select: { name: true } },
                  term: { select: { code: true } },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      const byLoad = new Map<string, unknown[]>();
      for (const row of materials) {
        const key = row.load.id;
        if (!byLoad.has(key)) byLoad.set(key, []);
        byLoad.get(key)!.push({
          id: row.id,
          title: row.title,
          body: row.body,
          linkUrl: row.linkUrl,
          availableFrom: row.availableFrom?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        });
      }
      const loads = [...byLoad.entries()].map(([loadId, items]) => {
        const first = materials.find((row) => row.load.id === loadId)!.load;
        return {
          loadId,
          subjectCode: first.subject.code,
          subjectName: first.subject.name,
          sectionName: first.section.name,
          termCode: first.term.code,
          materials: items,
        };
      });
      return { student: { id: student.id, name: student.name, sectionName: student.sectionName }, loads };
    });
  }

  /** The material's owning load, with the author gate applied. */
  private async materialOfAuthor(tx: Tx, caller: AuthUser, materialId: string) {
    const material = await tx.learningMaterial.findUnique({
      where: { id: materialId },
      select: { id: true, title: true, body: true, linkUrl: true, sectionSubjectId: true },
    });
    if (!material) throw new NotFoundException('Material not found');
    await this.loadOf(tx, caller, material.sectionSubjectId); // author gate
    return material;
  }
}

/* ------------------------------- helpers --------------------------------- */

function toDateOrNull(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('That is not a valid date.');
  return date;
}

function usesTransmutationComponent(component: GradeComponent): boolean {
  return (
    component === GradeComponent.WW || component === GradeComponent.PT || component === GradeComponent.QA
  );
}

function emptyTaskCounts() {
  return {
    total: 0,
    draft: 0,
    published: 0,
    archived: 0,
    overdue: 0,
    awaitingGrading: 0,
    missing: 0,
  };
}

function defaultModeFor(kind: TaskKind): SubmissionMode {
  if (kind === TaskKind.QUIZ) return SubmissionMode.ONLINE;
  if (kind === TaskKind.PROJECT) return SubmissionMode.FILE;
  return SubmissionMode.TEXT;
}

function nextOrder(orders: number[]): number {
  return orders.length ? Math.max(...orders) + 1 : 1;
}

/**
 * Input for a `Json?` column: `undefined` leaves it alone, `null` clears it to
 * SQL NULL.
 *
 * The distinction is not pedantic. Passing a literal `null` for a nullable Json
 * column either fails to compile or stores JSON `null` — a real value that later
 * reads as "a rubric exists and is null" rather than "there is no rubric".
 * `Prisma.DbNull` is the one that means absent.
 */
function jsonInput(
  value: unknown,
): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as Prisma.InputJsonValue;
}

function toleranceOf(meta: unknown): number | null {
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const value = (meta as Record<string, unknown>).tolerance;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** Ask sheets: 1..100, and never "the whole mark". */
function assertQuestionShape(dto: { type: QuestionType; prompt: string; points?: number }): void {
  if (!dto.prompt?.trim()) throw new BadRequestException('A question needs a prompt.');
  if (dto.points !== undefined && dto.points <= 0) {
    throw new BadRequestException('A question must be worth more than zero points.');
  }
}

/**
 * Date coherence, in one place. A task whose window does not make sense is a
 * task learners cannot complete, and the error belongs at the field rather than
 * in a mysterious refusal at submit time.
 */
function normalizeTiming(dto: {
  availableFrom?: string | Date | null;
  dueAt?: string | Date | null;
  closesAt?: string | Date | null;
  latePenaltyPercent?: number | null;
}) {  const toDate = (value: string | Date | null | undefined): Date | null => {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('That is not a valid date.');
    return date;
  };
  const availableFrom = toDate(dto.availableFrom);
  const dueAt = toDate(dto.dueAt);
  const closesAt = toDate(dto.closesAt);

  if (availableFrom && dueAt && dueAt.getTime() < availableFrom.getTime()) {
    throw new BadRequestException('The due date cannot be before the task becomes available.');
  }
  if (dueAt && closesAt && closesAt.getTime() < dueAt.getTime()) {
    throw new BadRequestException('The closing date cannot be before the due date.');
  }
  if (
    dto.latePenaltyPercent !== undefined &&
    dto.latePenaltyPercent !== null &&
    (dto.latePenaltyPercent < 0 || dto.latePenaltyPercent > 100)
  ) {
    throw new BadRequestException('A late penalty is a percentage between 0 and 100.');
  }
  return { availableFrom, dueAt, closesAt };
}

/* -------------------------------- input types ---------------------------- */

export interface CreateTaskInput {
  loadId: string;
  kind: TaskKind;
  title: string;
  instructions?: string;
  component: GradeComponent;
  submissionMode?: SubmissionMode;
  availableFrom?: string | null;
  dueAt?: string | null;
  closesAt?: string | null;
  timeLimitMinutes?: number | null;
  allowLate?: boolean;
  latePenaltyPercent?: number | null;
  closesHard?: boolean;
  maxAttempts?: number;
  allowResubmit?: boolean;
  randomizeOptions?: boolean;
  maxScore?: number;
  rubric?: unknown;
}

export type UpdateTaskInput = Partial<Omit<CreateTaskInput, 'loadId' | 'kind'>>;

export interface QuestionInput {
  type: QuestionType;
  prompt: string;
  points?: number;
  required?: boolean;
  order?: number;
  meta?: unknown;
  explanation?: string;
  options?: Array<{ label: string; isCorrect?: boolean; order?: number }>;
}

export interface OptionInput {
  label: string;
  isCorrect?: boolean;
  order?: number;
}

export interface GradeSubmissionInput {
  score?: number;
  feedback?: string;
  return?: boolean;
  rubricScores?: unknown;
  answers?: Array<{ questionId: string; awardedPoints: number; feedback?: string }>;
}

export interface OverrideInput {
  extendedDueAt?: string | null;
  extraMinutes?: number | null;
  excused?: boolean;
  note?: string | null;
}

export interface BulkInput {
  action: 'extend' | 'excuse' | 'record-paper' | 'remind';
  studentIds?: string[];
  extendedDueAt?: string | null;
  note?: string | null;
  notifyCampus?: boolean;
}

export interface BoardFilter {
  status?: 'all' | 'submitted' | 'missing' | 'late' | 'ungraded';
  section?: string;
}

export interface MaterialInput {
  title: string;
  body?: string | null;
  linkUrl?: string | null;
  availableFrom?: string | null;
}

export type MaterialUpdateInput = Partial<Omit<MaterialInput, 'title'>> & {
  title?: string | null;
};
