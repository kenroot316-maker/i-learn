import type { GradeComponent } from '@/components/faculty/types';

/**
 * Shapes for M17 — teacher-authored tasks.
 *
 * These mirror the API's own projections field for field. The one deliberate
 * difference from the elections types next door: nothing here is ever the
 * answer key. `TaskOption` has no `isCorrect` and `Question` has no
 * `explanation`, because the learner-facing projection strips both and this
 * type is what learner pages are written against. The author view declares the
 * extra fields it actually receives — see `AuthorQuestion`.
 */

export const TASK_KINDS = ['ASSIGNMENT', 'ACTIVITY', 'PROJECT', 'QUIZ'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const SUBMISSION_MODES = ['ONLINE', 'FILE', 'TEXT', 'PAPER', 'NONE'] as const;
export type SubmissionMode = (typeof SUBMISSION_MODES)[number];

export const QUESTION_TYPES = [
  'MULTIPLE_CHOICE',
  'MULTIPLE_ANSWER',
  'TRUE_FALSE',
  'SHORT_TEXT',
  'LONG_TEXT',
  'NUMBER',
  'FILE_UPLOAD',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const SUBMISSION_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'SUBMITTED',
  'LATE',
  'GRADED',
  'RETURNED',
  'EXCUSED',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** The learner's computed bucket. Signed-off, unlike a stored status. */
export type ToDoBucket = 'overdue' | 'dueSoon' | 'upcoming' | 'submitted' | 'excused';

/* --------------------------------- labels --------------------------------- */

export const KIND_LABELS: Record<TaskKind, string> = {
  ASSIGNMENT: 'Assignment',
  ACTIVITY: 'Activity',
  PROJECT: 'Project',
  QUIZ: 'Quiz',
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export const MODE_LABELS: Record<SubmissionMode, string> = {
  ONLINE: 'Online — answer on screen',
  FILE: 'File upload',
  TEXT: 'Written response',
  PAPER: 'Paper — tick off the board',
  NONE: 'No submission',
};

/** Short form for a badge, where the long label would wrap. */
export const MODE_SHORT: Record<SubmissionMode, string> = {
  ONLINE: 'Online',
  FILE: 'File',
  TEXT: 'Written',
  PAPER: 'Paper',
  NONE: 'None',
};

export const SUBMISSION_LABELS: Record<SubmissionStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  SUBMITTED: 'Submitted',
  LATE: 'Late',
  GRADED: 'Graded',
  RETURNED: 'Returned',
  EXCUSED: 'Excused',
};

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'Multiple choice',
  MULTIPLE_ANSWER: 'Multiple answers',
  TRUE_FALSE: 'True / false',
  SHORT_TEXT: 'Short answer',
  LONG_TEXT: 'Paragraph',
  NUMBER: 'Number',
  FILE_UPLOAD: 'File upload',
};

/** Types a machine can mark. Everything else lands in the grading queue. */
export const AUTO_GRADED_TYPES: readonly QuestionType[] = [
  'MULTIPLE_CHOICE',
  'MULTIPLE_ANSWER',
  'TRUE_FALSE',
  'SHORT_TEXT',
  'NUMBER',
];

/** Types whose answer is chosen from `options` rather than typed. */
export const CHOICE_TYPES: readonly QuestionType[] = [
  'MULTIPLE_CHOICE',
  'MULTIPLE_ANSWER',
  'TRUE_FALSE',
];

/** Types whose whole answer is a single key row the learner never sees. */
export const KEY_ROW_TYPES: readonly QuestionType[] = ['SHORT_TEXT', 'NUMBER'];

export function isAutoGraded(type: QuestionType): boolean {
  return AUTO_GRADED_TYPES.includes(type);
}

export function isChoice(type: QuestionType): boolean {
  return CHOICE_TYPES.includes(type);
}

/* --------------------------------- payloads -------------------------------- */

/** `GET /tasks/loads` — one row per class the caller actually teaches. */
export interface TaskLoad {
  id: string;
  subjectCode: string;
  subjectName: string;
  sectionName: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
  termCode: string;
  termType: string;
  isBasicEd: boolean;
  taskCount: number;
}

/** `GET /tasks` — a row in the teacher's list, with its board numbers inline. */
export interface TaskListRow {
  id: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  component: GradeComponent;
  submissionMode: SubmissionMode;
  loadId: string;
  subjectCode: string;
  subjectName: string;
  sectionName: string;
  gradeLevel: string;
  termCode: string;
  availableFrom: string | null;
  dueAt: string | null;
  closesAt: string | null;
  maxScore: number;
  questionCount: number;
  hasManualQuestions: boolean;
  timeLimitMinutes: number | null;
  archivedAt: string | null;
  /** Enrolled in the section — the denominator, counted from Enrollment. */
  enrolled: number;
  submitted: number;
  started: number;
  excused: number;
  /** Enrolled, not excused, and nothing handed in. Computed, not inferred. */
  missing: number;
  /** Handed in but not yet marked — the grading queue's size for this task. */
  toGrade: number;
  overdue: boolean;
}

export interface TaskListCounts {
  total: number;
  draft: number;
  published: number;
  archived: number;
  overdue: number;
  awaitingGrading: number;
  missing: number;
}

export interface TaskListPayload {
  tasks: TaskListRow[];
  counts: TaskListCounts;
}

/** The author's option: the key, plus the order the author arranged. */
export interface TaskOption {
  id: string;
  order: number;
  label: string;
}

/**
 * The learner's option — no `order`, deliberately.
 *
 * `studentView` runs the options through `orderOptions`, which shuffles them per
 * learner from a seed derived from the submission id. The served array *is* the
 * display order, so a page must render it as given and never sort it: sorting by
 * a field that is not there would silently undo the shuffle, and the shuffle is
 * what stops two neighbours comparing screens.
 */
export interface LearnerOption {
  id: string;
  label: string;
}

/**
 * The learner-facing question. `TaskService.studentView` builds exactly this —
 * no `isCorrect`, no `explanation` — and the author view adds them back.
 *
 * `tolerance` is the one piece of `meta` a learner is allowed to see: the plus
 * or minus a numeric answer is marked within. The rest of `meta` stays behind
 * the author projection, because it is where an answer key's supporting detail
 * would live.
 */
export interface TaskQuestion {
  id: string;
  order: number;
  type: QuestionType;
  prompt: string;
  points: number;
  required: boolean;
  /** Already in display order. Do not sort. */
  options: LearnerOption[];
  tolerance: number | null;
}

/**
 * The author's question. The key is present only because the author owns it —
 * and the projection swaps sides on `meta` too: the author gets the raw `meta`
 * object, and `tolerance` is a learner-view derivation the author view never
 * computes.
 */
export interface AuthorQuestion extends Omit<TaskQuestion, 'tolerance' | 'options'> {
  meta: unknown;
  explanation: string | null;
  options: Array<TaskOption & { isCorrect: boolean }>;
}

export interface TaskDetail {
  id: string;
  title: string;
  instructions: string | null;
  kind: TaskKind;
  component: GradeComponent;
  submissionMode: SubmissionMode;
  subjectCode: string;
  subjectName: string;
  sectionName: string;
  /** Carried on the detail view, not only on the board's `scope`. */
  termCode: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
  maxScore: number;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  allowResubmit: boolean;
  dueAt: string | null;
  closesAt: string | null;
  availableFrom: string | null;
  rubric: unknown;
  status: TaskStatus;
  loadId: string;
  allowLate: boolean;
  latePenaltyPercent: number | null;
  closesHard: boolean;
  randomizeOptions: boolean;
  archivedAt: string | null;
  overrideCount: number;
  questions: AuthorQuestion[];
}

/** `GET /tasks/:id` → `{ task, canAuthor }`. */
export interface TaskDetailPayload {
  task: TaskDetail;
  canAuthor: boolean;
}

/* ----------------------------------- board --------------------------------- */

/**
 * One row of the submission board — one *enrolled learner*, not one submission.
 *
 * The distinction is the whole point: a learner who has never opened the task
 * has no submission row at all, and is here anyway, with `missing: true`. Every
 * flag below is derived server-side; nothing is inferred in the UI.
 */
export interface BoardRow {
  studentId: string;
  enrollmentId: string;
  lrn: string | null;
  /** `"Last, First"` — the register order, already sorted by the server. */
  name: string;
  firstName: string;
  lastName: string;
  submissionId: string | null;
  /** Null until they start. The latest attempt, not a count of attempts. */
  attempt: number | null;
  /** `EXCUSED` whenever an accommodation says so, whatever the submission says. */
  status: SubmissionStatus;
  submitted: boolean;
  /** Enrolled, not excused, nothing handed in — and the task wants something. */
  missing: boolean;
  /** Handed in and still unmarked. These rows *are* the grading queue. */
  needsGrading: boolean;
  isLate: boolean;
  penaltyApplied: number | null;
  submittedAt: string | null;
  score: number | null;
  autoScore: number | null;
  percent: number | null;
  /** Questions left untouched. 0 once they have answered them all. */
  unanswered: number;
  excused: boolean;
  hasOverride: boolean;
  extendedDueAt: string | null;
}

export interface BoardCounts {
  total: number;
  submitted: number;
  missing: number;
  late: number;
  graded: number;
  ungraded: number;
  excused: number;
}

/**
 * `GET /tasks/:id/board`.
 *
 * `counts` is always over the **whole class**, never over the filtered rows —
 * so the strip is a stable summary and the tabs cannot disagree with it.
 */
export interface BoardPayload {
  task: {
    id: string;
    title: string;
    kind: TaskKind;
    status: TaskStatus;
    component: GradeComponent;
    submissionMode: SubmissionMode;
    dueAt: string | null;
    closesAt: string | null;
    maxScore: number;
    allowLate: boolean;
    latePenaltyPercent: number | null;
    closesHard: boolean;
  };
  scope: {
    loadId: string;
    sectionName: string;
    subjectCode: string;
    termCode: string;
  };
  counts: BoardCounts;
  rows: BoardRow[];
}

/* --------------------------------- grading --------------------------------- */

export interface GradingItem {
  submissionId: string;
  studentId: string;
  /** `"Last, First"`, as the board names them. */
  name: string;
  lrn: string | null;
  attempt: number;
  status: SubmissionStatus;
  isLate: boolean;
  penaltyApplied: number | null;
  submittedAt: string | null;
  /** The teacher's mark, once set. Null while still in the queue. */
  score: number | null;
  /** What the machine marked, before any human touched it. */
  autoScore: number | null;
  /** The points on questions no machine can mark — the reading the human owes. */
  manualPoints: number;
  textResponse: string | null;
  attachmentIds: string[];
  answers: Array<{
    questionId: string;
    selectedOptionIds: string[];
    textAnswer: string | null;
    numericAnswer: number | null;
    fileAssetIds: string[];
    awardedPoints: number | null;
    feedback: string | null;
  }>;
}

export interface GradingPayload {
  task: { id: string; title: string; maxScore: number; kind: TaskKind };
  /**
   * The same question projection the author sees — minus nothing. This route is
   * the one place a key legitimately reaches the browser, because the marker is
   * the person entitled to it.
   */
  questions: Array<{
    id: string;
    order: number;
    type: QuestionType;
    prompt: string;
    points: number;
    required: boolean;
    tolerance: number | null;
    options: Array<TaskOption & { isCorrect: boolean }>;
  }>;
  /** How many submissions are still waiting on a human. */
  queued: number;
  items: GradingItem[];
}

/** `POST /tasks/:id/submissions/:submissionId/grade` — the same response as the board row. */
export interface GradeResult {
  submissionId: string;
  /** The final score, late penalty already applied. */
  score: number | null;
  status: SubmissionStatus;
}

/* ------------------------------ gradebook push ----------------------------- */

export interface PushPreviewStudent {
  studentId: string;
  name: string;
  enrollmentId: string;
  rawScore: number;
  baseScore: number;
  percent: number | null;
  counted: Array<{ taskId: string; title: string; score: number; maxScore: number; percent: number }>;
  excluded: Array<{ taskId: string; title: string; reason: 'not-graded' | 'excused' | 'dropped-lowest' }>;
}

export interface PushPreviewPayload {
  loadId: string;
  component: GradeComponent;
  termCode: string;
  subjectCode: string;
  sectionName: string;
  includedTasks: number;
  dropLowest: boolean;
  /**
   * The term's lock, as an object rather than a boolean — `lockedAt` is the
   * part worth showing ("locked on Tuesday"), and the server already sends it.
   */
  locked: { locked: boolean; lockedAt: string | null };
  students: PushPreviewStudent[];
}

/* ----------------------------------- bulk ---------------------------------- */

export interface BulkRemindContact {
  studentId: string;
  name: string;
  guardianEmail: string | null;
}

/**
 * `POST /tasks/:id/bulk` answers in a different shape per action, because the
 * actions are not the same kind of thing. Three of them change data and report a
 * count. `remind` changes nothing at all — it hands back the contact list,
 * because this product has no per-class delivery channel, and the teacher is
 * the one who does the reminding.
 */
export type BulkResult =
  | { action: 'extend'; applied: number; extendedDueAt: string; loadId: string }
  | { action: 'excuse'; applied: number; loadId: string }
  | { action: 'record-paper'; applied: number; skipped: number; loadId: string }
  | {
      action: 'remind';
      contact: BulkRemindContact[];
      announcementId: string | null;
      loadId: string;
    };

/* --------------------------------- analytics ------------------------------- */

export interface AnalyticsPayload {
  task: { id: string; title: string; maxScore: number; kind: TaskKind };
  graded: number;
  average: number | null;
  difficulty: Array<{
    questionId: string;
    order: number;
    prompt: string;
    type: QuestionType;
    points: number;
    answered: number;
    correct: number;
    /** Null until at least one answer has been marked — not the same as 0%. */
    correctRate: number | null;
    averageAwarded: number;
    /** The server's own reading of the numbers, when it has one worth saying. */
    flag: string | null;
  }>;
  distribution: Array<{ label: string; min: number; max: number; count: number }>;
}

/* ---------------------------------- learner -------------------------------- */

export interface LearnerTaskRow {
  id: string;
  title: string;
  kind: TaskKind;
  component: GradeComponent;
  submissionMode: SubmissionMode;
  subjectCode: string;
  sectionName: string;
  termCode: string;
  dueAt: string | null;
  closesAt: string | null;
  maxScore: number;
  questionCount: number;
  timeLimitMinutes: number | null;
  open: boolean;
  status: SubmissionStatus | 'EXCUSED';
  score: number | null;
  autoScore: number | null;
  feedback: string | null;
  submittedAt: string | null;
  isLate: boolean;
  bucket: ToDoBucket;
  studentId: string;
}

export interface LearnerTasksPayload {
  student: { id: string; name: string; sectionName: string | null };
  toDo: { overdue: number; dueSoon: number; upcoming: number; submitted: number };
  tasks: LearnerTaskRow[];
}

/**
 * `GET /tasks/learner/:studentId` — the same rows without the to-do summary.
 *
 * Deliberately a different shape from the learner's own call: a parent or a
 * teacher is reading, not working, so there is no "to do" here to act on. The
 * API decides who may read which learner (`PARENT` is limited to their own
 * children, `FACULTY` to sections they teach) and answers 404 — never 403 — for
 * a learner the caller has no business knowing exists.
 */
export interface LearnerTasksViewPayload {
  student: { id: string; name: string };
  tasks: LearnerTaskRow[];
}

/** `POST /student/tasks/:id/start` — the server's attempt, or the one already open. */
export interface StartAttemptResult {
  submissionId: string;
  attempt: number;
  resumed: boolean;
}

/** `PATCH /student/tasks/:id/autosave` — what was written, and when. */
export interface AutosaveResult {
  saved: number;
  at: string;
}

export interface LearnerTaskView {
  task: {
    id: string;
    title: string;
    instructions: string | null;
    kind: TaskKind;
    component: GradeComponent;
    submissionMode: SubmissionMode;
    subjectCode: string;
    subjectName: string;
    sectionName: string;
    maxScore: number;
    timeLimitMinutes: number | null;
    maxAttempts: number;
    allowResubmit: boolean;
    dueAt: string | null;
    closesAt: string | null;
    availableFrom: string | null;
    rubric: unknown;
  };
  submission: {
    id: string;
    attempt: number;
    status: SubmissionStatus;
    startedAt: string | null;
    expiresAt: string | null;
    textResponse: string | null;
    attachmentIds: string[];
  } | null;
  timing: { open: boolean; late: boolean; penaltyPercent: number; reason: string | null };
  excused: boolean;
  questions: TaskQuestion[];
}

export interface SubmissionRecord {
  id: string;
  attempt: number;
  status: SubmissionStatus;
  score: number | null;
  autoScore: number | null;
  maxScore: number;
  feedback: string | null;
  isLate: boolean;
  penaltyApplied: number | null;
  submittedAt: string | null;
  gradedAt: string | null;
  gradedByName: string | null;
  textResponse: string | null;
  attachmentIds: string[];
  answers: Array<{
    questionId: string;
    selectedOptionIds: string[];
    textAnswer: string | null;
    numericAnswer: number | null;
    fileAssetIds: string[];
    awardedPoints: number | null;
    feedback: string | null;
  }>;
}

export interface SubmissionRecordPayload {
  task: { id: string; title: string; maxScore: number; kind: TaskKind };
  attempts: SubmissionRecord[];
}

/* ----------------------------------- misc ---------------------------------- */

export interface UploadedAsset {
  id: string;
  checksum: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
}

/** `MediaService.createAsset` — the fields an upload response carries back. */
export interface MediaAssetPayload {
  id: string;
  checksum: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  url?: string | null;
}

/**
 * `POST /student/tasks/:id/submit`.
 *
 * Note what is *not* here: the submission time. The server stamps it — either the
 * moment of the request or, for an attempt whose clock already ran out, the
 * expiry that was set when it started. There is no field to send one, which is
 * why the client can be honest about a countdown being decoration.
 */
export interface SubmitResult {
  submissionId: string;
  status: SubmissionStatus;
  /** The server's moment, not the browser's. */
  submittedAt: string | null;
  late: boolean;
  /** The late penalty already taken off `score`, in percent. */
  penaltyApplied: number | null;
  autoScore: number | null;
  /** Null whenever anything still needs a human. */
  score: number | null;
  /** True when written answers are now sitting in the teacher's queue. */
  pendingManualGrading: boolean;
  /** True when the attempt's clock ran out and the autosave was submitted for them. */
  autoSubmitted: boolean;
  duplicateFiles?: Array<{ assetId: string; scope: string; matches: string[] }>;
  /** The server's own sentence about what just happened. */
  note: string;
}
