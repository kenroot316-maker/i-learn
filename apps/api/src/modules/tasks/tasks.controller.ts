import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { GradeComponent, QuestionType, SubmissionMode, TaskKind, TaskStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { TasksService } from './tasks.service';

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

const KINDS = Object.values(TaskKind) as string[];
const STATUSES = Object.values(TaskStatus) as string[];
const MODES = Object.values(SubmissionMode) as string[];
const QUESTION_TYPES = Object.values(QuestionType) as string[];
/** Reuses GradeComponent rather than a duplicate enum — see the schema note. */
const COMPONENTS = Object.values(GradeComponent) as string[];
const BOARD_FILTERS = ['all', 'submitted', 'missing', 'late', 'ungraded'];
const BULK_ACTIONS = ['extend', 'excuse', 'record-paper', 'remind'];

export class CreateTaskDto {
  @IsString()
  @IsNotEmpty()
  loadId!: string;

  @IsIn(KINDS)
  kind!: TaskKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  instructions?: string;

  @IsIn(COMPONENTS)
  component!: GradeComponent;

  @IsOptional()
  @IsIn(MODES)
  submissionMode?: SubmissionMode;

  @IsOptional()
  @IsISO8601()
  availableFrom?: string | null;

  @IsOptional()
  @IsISO8601()
  dueAt?: string | null;

  @IsOptional()
  @IsISO8601()
  closesAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  timeLimitMinutes?: number | null;

  @IsOptional()
  @IsBoolean()
  allowLate?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  latePenaltyPercent?: number | null;

  @IsOptional()
  @IsBoolean()
  closesHard?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxAttempts?: number;

  @IsOptional()
  @IsBoolean()
  allowResubmit?: boolean;

  @IsOptional()
  @IsBoolean()
  randomizeOptions?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000)
  maxScore?: number;

  @IsOptional()
  rubric?: unknown;
}

/**
 * Declared field-by-field rather than via PartialType, so the whitelist the
 * global ValidationPipe enforces is visible in this file. `loadId` and `kind`
 * are absent on purpose: moving a task between classes or turning an assignment
 * into a quiz would orphan every submission already collected against it.
 */
export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  instructions?: string;

  @IsOptional()
  @IsIn(COMPONENTS)
  component?: GradeComponent;

  @IsOptional()
  @IsIn(MODES)
  submissionMode?: SubmissionMode;

  @IsOptional()
  @IsISO8601()
  availableFrom?: string | null;

  @IsOptional()
  @IsISO8601()
  dueAt?: string | null;

  @IsOptional()
  @IsISO8601()
  closesAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  timeLimitMinutes?: number | null;

  @IsOptional()
  @IsBoolean()
  allowLate?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  latePenaltyPercent?: number | null;

  @IsOptional()
  @IsBoolean()
  closesHard?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxAttempts?: number;

  @IsOptional()
  @IsBoolean()
  allowResubmit?: boolean;

  @IsOptional()
  @IsBoolean()
  randomizeOptions?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000)
  maxScore?: number;

  @IsOptional()
  rubric?: unknown;
}

export class TaskListQuery {
  @IsOptional()
  @IsString()
  loadId?: string;

  @IsOptional()
  @IsIn(STATUSES)
  status?: TaskStatus;

  @IsOptional()
  @IsIn(KINDS)
  kind?: TaskKind;
}

export class BoardQuery {
  @IsOptional()
  @IsIn(BOARD_FILTERS)
  status?: 'all' | 'submitted' | 'missing' | 'late' | 'ungraded';

  @IsOptional()
  @IsString()
  section?: string;
}

export class OptionInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  label!: string;

  @IsOptional()
  @IsBoolean()
  isCorrect?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;
}

export class QuestionInputDto {
  @IsIn(QUESTION_TYPES)
  type!: QuestionType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  prompt!: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(1000)
  points?: number;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @IsOptional()
  meta?: unknown;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  explanation?: string;

  /** The answer key lives here — `isCorrect` on an option, nowhere else. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(26)
  @ValidateNested({ each: true })
  @Type(() => OptionInputDto)
  options?: OptionInputDto[];
}

export class UpdateQuestionDto {
  @IsOptional()
  @IsIn(QUESTION_TYPES)
  type?: QuestionType;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  prompt?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(1000)
  points?: number;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  meta?: unknown;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  explanation?: string;
}

export class UpdateOptionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  label?: string;

  @IsOptional()
  @IsBoolean()
  isCorrect?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;
}

export class GradeAnswerDto {
  @IsString()
  @IsNotEmpty()
  questionId!: string;

  @IsNumber()
  @Min(0)
  awardedPoints!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string;
}

export class GradeSubmissionDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  score?: number;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  feedback?: string;

  /** When true the learner sees the mark immediately; otherwise it stays internal. */
  @IsOptional()
  @IsBoolean()
  return?: boolean;

  @IsOptional()
  rubricScores?: unknown;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => GradeAnswerDto)
  answers?: GradeAnswerDto[];
}

export class OverrideDto {
  @IsOptional()
  @IsISO8601()
  extendedDueAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  extraMinutes?: number | null;

  @IsOptional()
  @IsBoolean()
  excused?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class BulkDto {
  @IsIn(BULK_ACTIONS)
  action!: 'extend' | 'excuse' | 'record-paper' | 'remind';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  studentIds?: string[];

  @IsOptional()
  @IsISO8601()
  extendedDueAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  /**
   * Reminders have no per-class delivery channel in this product, so the
   * default is to hand the teacher the contact list. Setting this posts a
   * campus-wide Announcement instead — and the response says so.
   */
  @IsOptional()
  @IsBoolean()
  notifyCampus?: boolean;
}

export class PushOptionsDto {
  @IsOptional()
  @IsBoolean()
  dropLowest?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  includeTaskIds?: string[];
}

export class AnswerDto {
  @IsString()
  @IsNotEmpty()
  questionId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(26)
  @IsString({ each: true })
  selectedOptionIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  textAnswer?: string | null;

  @IsOptional()
  @IsNumber()
  numericAnswer?: number | null;

  /** MediaAsset ids, for FILE_UPLOAD questions. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  fileAssetIds?: string[];
}

/**
 * The learner's own work, as opposed to their answers.
 *
 * A `TEXT` or `FILE` task has no questions to hang anything off —
 * "write a paragraph about X" and "upload your lab report" are the common case,
 * and without these two fields those modes would collect nothing at all.
 *
 * Shared by autosave and submit so the two cannot drift: whatever a learner
 * autosaves is exactly what a submit can carry.
 */
export class SubmissionBodyDto {
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  textResponse?: string | null;

  /** MediaAsset ids, uploaded through the Phase 0 media pipeline first. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  attachmentIds?: string[];
}

export class AnswersDto extends SubmissionBodyDto {
  /**
   * Empty is allowed: an autosave fires on a timer and on blur, and one that
   * arrives with nothing changed should be a no-op rather than a 400.
   */
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];
}

export class SubmitDto extends SubmissionBodyDto {
  /**
   * No timestamp field, and that absence is the point: a client-supplied
   * submission time is a client-supplied excuse. The server stamps it.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers?: AnswerDto[];
}

/* -------------------------------------------------------------------------- */
/* Controllers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Academic tasks (M17) — the teacher's side.
 *
 * **No `@Roles()` on these routes, and that is deliberate**, matching the
 * elections precedent. The real rule is "are you this load's faculty?" — a
 * row-level fact (`SectionSubject.facultyId`) that static route metadata cannot
 * read. Every handler authorises inside the service, inside the tenant
 * transaction, via `resolveLoad()`, which is the same ownership column
 * `resolveScope()` already reads for attendance and grading. A `@Roles()` list
 * here would be a second, weaker guess at the same question: it would either
 * lock out an administrator who genuinely teaches a class, or wave through one
 * who does not.
 *
 * The feature gates (`tasks`, `tasks.onlineQuizzes`, `tasks.analytics`) are
 * likewise first-in-service, so a campus that did not buy them gets 403 from
 * every route here, reads included.
 *
 * **Route order matters.** `loads` and `learner/:studentId` are declared BEFORE
 * `:id`, because Nest matches in declaration order and `GET /tasks/:id` would
 * otherwise swallow them.
 */
@Controller('tasks')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  /* ----------------------------- static paths ----------------------------- */

  /** The caller's own teaching loads — the class picker. */
  @Get('loads')
  loads(@Req() req: { user: AuthUser }) {
    return this.tasks.myLoads(requireTenantCampusId(), req.user);
  }

  /**
   * One learner's work, as seen by a parent, a teacher who handles them, or an
   * administrator. Declared before `:id` for the route-order reason above.
   */
  @Get('learner/:studentId')
  learner(@Param('studentId') studentId: string, @Req() req: { user: AuthUser }) {
    return this.tasks.learnerTasks(requireTenantCampusId(), req.user, studentId);
  }

  @Get()
  list(@Query() query: TaskListQuery, @Req() req: { user: AuthUser }) {
    return this.tasks.listTasks(requireTenantCampusId(), req.user, {
      loadId: query.loadId,
      status: query.status,
      kind: query.kind,
    });
  }

  @Post()
  create(@Body() dto: CreateTaskDto, @Req() req: { user: AuthUser }) {
    return this.tasks.createTask(requireTenantCampusId(), req.user, dto);
  }

  /* ------------------------------- one task ------------------------------- */

  @Get(':id')
  get(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.getTask(requireTenantCampusId(), req.user, id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.updateTask(requireTenantCampusId(), req.user, id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.removeTask(requireTenantCampusId(), req.user, id);
  }

  @Post(':id/publish')
  publish(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.publish(requireTenantCampusId(), req.user, id);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.archive(requireTenantCampusId(), req.user, id);
  }

  @Post(':id/unarchive')
  unarchive(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.unarchive(requireTenantCampusId(), req.user, id);
  }

  @Post(':id/duplicate')
  duplicate(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.duplicate(requireTenantCampusId(), req.user, id);
  }

  /* ------------------------------- the board ------------------------------ */

  /** The teacher's default screen: who has not submitted, what needs grading. */
  @Get(':id/board')
  board(
    @Param('id') id: string,
    @Query() query: BoardQuery,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.board(requireTenantCampusId(), req.user, id, {
      status: query.status,
      section: query.section,
    });
  }

  @Get(':id/board.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="submissions.csv"')
  async boardCsv(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const { task, scope, rows } = await this.tasks.boardCsv(
      requireTenantCampusId(),
      req.user,
      id,
    );
    return toCsv(task.title, scope, rows, task.maxScore);
  }

  /* -------------------------------- grading ------------------------------- */

  @Get(':id/grading')
  grading(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.gradingQueue(requireTenantCampusId(), req.user, id);
  }

  @Post(':id/submissions/:submissionId/grade')
  grade(
    @Param('id') id: string,
    @Param('submissionId') submissionId: string,
    @Body() dto: GradeSubmissionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.gradeSubmission(requireTenantCampusId(), req.user, id, submissionId, dto);
  }

  /* ------------------------- per-learner overrides ------------------------ */

  @Post(':id/students/:studentId/override')
  setOverride(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Body() dto: OverrideDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.setOverride(requireTenantCampusId(), req.user, id, studentId, dto);
  }

  @Delete(':id/students/:studentId/override')
  removeOverride(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.removeOverride(requireTenantCampusId(), req.user, id, studentId);
  }

  /* ------------------------------ bulk actions ---------------------------- */

  /**
   * One transaction for the whole selection, so a partly-applied extension is
   * not a state a teacher can land in.
   */
  @Post(':id/bulk')
  bulk(@Param('id') id: string, @Body() dto: BulkDto, @Req() req: { user: AuthUser }) {
    return this.tasks.bulk(requireTenantCampusId(), req.user, id, dto);
  }

  /* ------------------------------- gradebook ------------------------------ */

  /**
   * What would be pushed, without pushing it. Sharing one code path with push
   * is what makes the preview trustworthy.
   *
   * Read from bare query strings rather than a DTO class: a repeated query
   * parameter arrives as an array only when the client repeats it, and a
   * one-element array would otherwise fail validation on the most common case.
   */
  @Get(':id/push-preview')
  pushPreview(
    @Param('id') id: string,
    @Query('dropLowest') dropLowest: string | undefined,
    @Query('includeTaskIds') includeTaskIds: string | undefined,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.pushPreview(requireTenantCampusId(), req.user, id, {
      dropLowest: dropLowest === 'true',
      includeTaskIds: splitIds(includeTaskIds),
    });
  }

  @Post(':id/push-to-gradebook')
  push(
    @Param('id') id: string,
    @Body() dto: PushOptionsDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.pushToGradebook(requireTenantCampusId(), req.user, id, {
      dropLowest: dto.dropLowest === true,
      includeTaskIds: dto.includeTaskIds,
    });
  }

  /* ------------------------------- analytics ------------------------------ */

  @Get(':id/analytics')
  analytics(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.analytics(requireTenantCampusId(), req.user, id);
  }

  /* ---------------------------- question builder -------------------------- */

  @Post(':id/questions')
  addQuestion(
    @Param('id') id: string,
    @Body() dto: QuestionInputDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.addQuestion(requireTenantCampusId(), req.user, id, dto);
  }

  @Patch(':id/questions/:questionId')
  updateQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: UpdateQuestionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.updateQuestion(requireTenantCampusId(), req.user, id, questionId, dto);
  }

  @Delete(':id/questions/:questionId')
  removeQuestion(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.removeQuestion(requireTenantCampusId(), req.user, id, questionId);
  }

  @Post(':id/questions/:questionId/options')
  addOption(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: OptionInputDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.addOption(requireTenantCampusId(), req.user, id, questionId, dto);
  }

  @Patch(':id/questions/:questionId/options/:optionId')
  updateOption(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Param('optionId') optionId: string,
    @Body() dto: UpdateOptionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.updateOption(
      requireTenantCampusId(),
      req.user,
      id,
      questionId,
      optionId,
      dto,
    );
  }

  @Delete(':id/questions/:questionId/options/:optionId')
  removeOption(
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Param('optionId') optionId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.removeOption(requireTenantCampusId(), req.user, id, questionId, optionId);
  }
}

/**
 * Academic tasks — the learner's side.
 *
 * A separate controller at a separate prefix (`/student/tasks`) so the student
 * surface can never accidentally gain a teacher route. The learner is resolved
 * from the caller's own account (`Student.userId`), never from a parameter, so
 * that "who am I submitting as" is not an input this API accepts.
 *
 * `GET /student/tasks/:id` is the one payload a learner sees, and it is the
 * only projection in the module that strips the answer key. See
 * `TasksService.studentView()`.
 */
@Controller('student/tasks')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TasksStudentController {
  constructor(private readonly tasks: TasksService) {}

  /** The to-do list: overdue, due soon, upcoming, submitted — computed on read. */
  @Get()
  mine(@Req() req: { user: AuthUser }) {
    return this.tasks.myTasks(requireTenantCampusId(), req.user);
  }

  @Get(':id')
  one(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.studentTask(requireTenantCampusId(), req.user, id);
  }

  /** Start or resume the one open attempt. The server stamps `startedAt`. */
  @Post(':id/start')
  start(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.startAttempt(requireTenantCampusId(), req.user, id);
  }

  /** Autosave. Idempotent and per-question, so it never deletes other answers. */
  @Patch(':id/autosave')
  autosave(@Param('id') id: string, @Body() dto: AnswersDto, @Req() req: { user: AuthUser }) {
    return this.tasks.autosave(requireTenantCampusId(), req.user, id, dto);
  }

  @Post(':id/submit')
  submit(@Param('id') id: string, @Body() dto: SubmitDto, @Req() req: { user: AuthUser }) {
    return this.tasks.submit(requireTenantCampusId(), req.user, id, dto);
  }

  /** Every attempt and its feedback, for the learner's own record. */
  @Get(':id/submission')
  submission(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.mySubmission(requireTenantCampusId(), req.user, id);
  }
}

/* -------------------------------------------------------------------------- */
/* CSV                                                                        */
/* -------------------------------------------------------------------------- */

/** `?includeTaskIds=a,b` → `['a','b']`. Absent means "every task in the component". */
function splitIds(value: string | undefined): string[] | undefined {
  const ids = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return ids.length ? ids : undefined;
}

/** Wrap a cell so a comma, quote, or newline inside a name cannot break the file. */
function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(
  title: string,
  scope: { sectionName: string; subjectCode: string; termCode: string },
  rows: Array<Record<string, unknown>>,
  maxScore: number,
): string {
  const header = [
    'Student',
    'LRN',
    'Status',
    'Submitted at',
    'Late',
    'Score',
    'Max',
    'Percent',
    'Penalty %',
  ];
  const body = rows.map((row) =>
    [
      row.name,
      row.lrn,
      row.status,
      row.submittedAt ? new Date(String(row.submittedAt)).toISOString() : '',
      row.isLate ? 'yes' : 'no',
      row.score,
      maxScore,
      row.percent,
      row.penaltyApplied,
    ].map(cell),
  );
  // The title is emitted as a comment line so the file is self-describing when a
  // teacher opens it a term later and no longer remembers which export it was.
  const meta = `# ${cell(title)} — ${cell(scope.subjectCode)} ${cell(scope.sectionName)} ${cell(scope.termCode)}`;
  return [meta, header.map(cell).join(','), ...body.map((row) => row.join(','))].join('\r\n');
}
