import { QuestionType, SubmissionStatus } from '@prisma/client';
import { percentOf, roundTo } from '../grading/grading.transmutation';

/**
 * The pure core of M17 — timing, auto-grading, option order, and the component
 * aggregate that reaches the gradebook. No database, no Nest, no clock of its
 * own: every function takes `now` as an argument so the behaviour is testable
 * rather than merely observed. `tasks.grade.spec.ts` proves each rule.
 *
 * The rule this file exists to protect: **a task is never a grade.** `Grade` is
 * unique per (enrollment, subject, term, component), so the only thing a task
 * can contribute is a part of a component's numerator and denominator. The
 * aggregate computed here is what `GradingService.pushComponentAggregate()`
 * writes onto the existing component row.
 */

/* ------------------------------- answer keys ------------------------------ */

/**
 * WHERE THE ANSWER KEY LIVES, stated once so it is never re-decided: every
 * objective question's key is `TaskOption.isCorrect`. There is no second
 * location — no expected value in `meta`, no column on the question.
 *
 * That matters because the key has exactly one thing that must strip it
 * (`TasksService.studentView`), and a key that lives in two shapes is a key
 * that eventually leaks through the one path someone forgot. NUMBER and
 * SHORT_TEXT put their key in an option row too, precisely so this stays true.
 */

export interface GradableOption {
  id: string;
  label: string;
  isCorrect: boolean;
}

export interface GradableQuestion {
  id: string;
  type: QuestionType;
  points: number;
  required: boolean;
  /** Tolerance for NUMBER, as a fraction of the expected value. */
  tolerance?: number | null;
  options: GradableOption[];
}

export interface GradableAnswer {
  questionId: string;
  selectedOptionIds: string[];
  textAnswer?: string | null;
  numericAnswer?: number | null;
}

export interface QuestionOutcome {
  questionId: string;
  /** Null when the question is not auto-gradable — it goes to the queue instead. */
  awarded: number | null;
  correct: boolean | null;
  /** Why it was left to a human, when it was. */
  manual: boolean;
}

/** Question types whose answer can be decided without a human. */
const AUTO_GRADED: ReadonlySet<QuestionType> = new Set([
  QuestionType.MULTIPLE_CHOICE,
  QuestionType.MULTIPLE_ANSWER,
  QuestionType.TRUE_FALSE,
  QuestionType.NUMBER,
  QuestionType.SHORT_TEXT,
]);

export function isAutoGradable(type: QuestionType): boolean {
  return AUTO_GRADED.has(type);
}

/** Case- and whitespace-insensitive comparison for typed short answers. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Set equality — order is never meaningful for a selection. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = new Set(a);
  return b.every((id) => left.has(id));
}

/**
 * Auto-grade one answer.
 *
 * MULTIPLE_CHOICE / TRUE_FALSE / MULTIPLE_ANSWER are **all-or-nothing**: the
 * selection must equal the key set exactly. Partial credit on a multi-answer
 * question is a policy decision a teacher should make deliberately, not one
 * hidden inside `correct/incorrect`, so the honest default is full marks or
 * none, and the teacher can override the score on a graded submission.
 */
export function autoGradeAnswer(
  question: GradableQuestion,
  answer: GradableAnswer | undefined,
): QuestionOutcome {
  const base = { questionId: question.id };
  if (!isAutoGradable(question.type)) {
    return { ...base, awarded: null, correct: null, manual: true };
  }

  const key = question.options.filter((option) => option.isCorrect);
  // A question with no key is ungradeable, not "everyone is wrong" — sending it
  // to the queue is the honest outcome rather than scoring 40 students zero.
  if (!key.length) {
    return { ...base, awarded: null, correct: null, manual: true };
  }
  if (!answer) {
    return { ...base, awarded: 0, correct: false, manual: false };
  }

  switch (question.type) {
    case QuestionType.NUMBER: {
      const expected = Number(key[0].label);
      if (!Number.isFinite(expected)) {
        return { ...base, awarded: null, correct: null, manual: true };
      }
      const given = answer.numericAnswer;
      if (typeof given !== 'number' || !Number.isFinite(given)) {
        return { ...base, awarded: 0, correct: false, manual: false };
      }
      const tolerance = Math.abs(question.tolerance ?? 0);
      const limit = tolerance > 0 ? Math.abs(expected) * tolerance : 0;
      const correct = Math.abs(given - expected) <= limit + Number.EPSILON;
      return { ...base, awarded: correct ? question.points : 0, correct, manual: false };
    }
    case QuestionType.SHORT_TEXT: {
      const given = normalizeText(answer.textAnswer);
      if (!given) return { ...base, awarded: 0, correct: false, manual: false };
      const correct = key.some((option) => normalizeText(option.label) === given);
      return { ...base, awarded: correct ? question.points : 0, correct, manual: false };
    }
    default: {
      const picked = answer.selectedOptionIds ?? [];
      const correct = sameSet(picked, key.map((option) => option.id));
      return { ...base, awarded: correct ? question.points : 0, correct, manual: false };
    }
  }
}

export interface AutoGradeResult {
  /** Total across every auto-gradable question. */
  autoScore: number;
  /** Points still needing a human. */
  manualPoints: number;
  /**
   * True when nothing at all is left to grade.
   *
   * A task with **no questions** is never fully graded. There is nothing for the
   * machine to have checked, so "nothing left to grade" would be a lie: it would
   * let `submit()` auto-score a written paragraph 0 without anyone reading it and
   * keep it out of the grading queue. The learner's prose is exactly the thing a
   * human has to mark, so it stays manual.
   */
  fullyGraded: boolean;
  outcomes: QuestionOutcome[];
}

export function autoGrade(
  questions: readonly GradableQuestion[],
  answers: readonly GradableAnswer[],
): AutoGradeResult {
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
  const outcomes = questions.map((question) =>
    autoGradeAnswer(question, byQuestion.get(question.id)),
  );
  const autoScore = roundTo(
    outcomes.reduce((sum, outcome) => sum + (outcome.awarded ?? 0), 0),
    2,
  );
  const manualPoints = roundTo(
    questions
      .filter((question, index) => outcomes[index].manual)
      .reduce((sum, question) => sum + question.points, 0),
    2,
  );
  return {
    autoScore,
    manualPoints,
    // `outcomes.length > 0` is load-bearing, not a formality: a questionless
    // task produces no outcomes, and `!some(manual)` over an empty list is
    // `true` — which would report a submission nobody has read as fully graded.
    fullyGraded: outcomes.length > 0 && !outcomes.some((outcome) => outcome.manual),
    outcomes,
  };
}

/* ------------------------------- option order ------------------------------ */

/**
 * A deterministic shuffle, so option order is stable per attempt.
 *
 * The student must not see the options reshuffle under them on a re-render, and
 * a resumed attempt must present the same order it did before — so the order is
 * derived from the submission id rather than from `Math.random()` or from the
 * database's row order (which is not guaranteed).
 *
 * FNV-1a, then an xorshift walk. Not cryptographic and does not need to be: its
 * only job is to be stable and to not correlate with the key's position.
 */
function seedFrom(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash === 0 ? 0x9e3779b9 : hash;
}

function nextRandom(state: { value: number }): number {
  let x = state.value;
  x ^= x << 13;
  x >>>= 0;
  x ^= x >> 17;
  x ^= x << 5;
  x >>>= 0;
  state.value = x;
  return x / 0x100000000;
}

/** Fisher–Yates driven by the seeded stream. Returns a new array. */
export function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = items.slice();
  const state = { value: seed };
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(nextRandom(state) * (index + 1));
    [out[index], out[swap]] = [out[swap], out[index]];
  }
  return out;
}

/**
 * Options in the order this attempt should see them.
 *
 * Only choice questions are shuffled. TRUE_FALSE keeps True-then-False, and
 * NUMBER/SHORT_TEXT have a single key row that is never shown as a list —
 * shuffling those would be meaningless at best and confusing at worst.
 */
export function orderOptions(
  question: Pick<GradableQuestion, 'id' | 'type'>,
  options: readonly GradableOption[],
  submissionKey: string,
  randomize: boolean,
): GradableOption[] {
  if (!randomize) return options.slice();
  if (question.type !== QuestionType.MULTIPLE_CHOICE && question.type !== QuestionType.MULTIPLE_ANSWER) {
    return options.slice();
  }
  return shuffle(options, seedFrom(`${submissionKey}:${question.id}`));
}

/* --------------------------------- timing --------------------------------- */

export interface LatePolicy {
  dueAt: Date | null;
  closesAt: Date | null;
  allowLate: boolean;
  latePenaltyPercent: number | null;
  closesHard: boolean;
}

export interface TimingInput {
  /** The task's policy, with the student's override already applied. */
  policy: LatePolicy;
  now: Date;
}

export interface Timing {
  /** Whether the submission may be accepted at all. */
  accepted: boolean;
  /** Why not, in a sentence a student can act on. */
  refusedReason: string | null;
  late: boolean;
  /** Percentage points off the awarded score. Never negative. */
  penaltyPercent: number;
}

/**
 * The one place a submission's lateness is decided. The browser's countdown is
 * a courtesy; this runs on the server against the server's clock.
 *
 * Order of precedence, which is the whole rule:
 *  1. `closesAt`, when set, is an absolute cutoff. Past it nothing is accepted.
 *  2. Otherwise `closesHard` makes `dueAt` itself the cutoff.
 *  3. Otherwise, past `dueAt` a submission is late; refused outright when the
 *     task does not allow late work, and penalised by `latePenaltyPercent`
 *     when it does.
 */
export function submissionTiming({ policy, now }: TimingInput): Timing {
  const hardStop = policy.closesAt ?? (policy.closesHard ? policy.dueAt : null);
  if (hardStop && now.getTime() > hardStop.getTime()) {
    return {
      accepted: false,
      refusedReason: 'This task has closed and no longer accepts submissions.',
      late: true,
      penaltyPercent: 0,
    };
  }

  if (policy.dueAt && now.getTime() > policy.dueAt.getTime()) {
    if (!policy.allowLate) {
      return {
        accepted: false,
        refusedReason: 'The deadline has passed and this task does not accept late work.',
        late: true,
        penaltyPercent: 0,
      };
    }
    return {
      accepted: true,
      refusedReason: null,
      late: true,
      penaltyPercent: Math.max(0, policy.latePenaltyPercent ?? 0),
    };
  }

  return { accepted: true, refusedReason: null, late: false, penaltyPercent: 0 };
}

/** The cut-off after which the attempt auto-submits, or null when untimed. */
export function attemptExpiresAt(
  startedAt: Date,
  timeLimitMinutes: number | null | undefined,
  extraMinutes: number | null | undefined,
): Date | null {
  const minutes = (timeLimitMinutes ?? 0) + (extraMinutes ?? 0);
  if (!timeLimitMinutes || minutes <= 0) return null;
  return new Date(startedAt.getTime() + minutes * 60_000);
}

/** A penalised score, floored at zero. */
export function applyPenalty(score: number | null, penaltyPercent: number): number | null {
  if (score === null) return null;
  if (penaltyPercent <= 0) return roundTo(score, 2);
  return roundTo(Math.max(0, score * (1 - penaltyPercent / 100)), 2);
}

/* ------------------------------- aggregation ------------------------------ */

export interface AggregateInput {
  taskId: string;
  title: string;
  maxScore: number;
}

export interface AggregateRow {
  taskId: string;
  enrollmentId: string;
  /** Latest attempt number; a learner contributes only their newest attempt. */
  attempt: number;
  /** The graded score, or null when nothing has been graded for this student yet. */
  score: number | null;
  status: SubmissionStatus;
  excused: boolean;
}

export interface AggregateTaskLine {
  taskId: string;
  title: string;
  score: number;
  maxScore: number;
  percent: number;
}

export interface AggregateResult {
  enrollmentId: string;
  rawScore: number;
  baseScore: number;
  percent: number | null;
  counted: AggregateTaskLine[];
  /**
   * Tasks that exist for the class but did not count for this student, with the
   * reason. This is what makes the preview auditable to a teacher rather than
   * just a number they are asked to trust.
   */
  excluded: Array<{ taskId: string; title: string; reason: 'not-graded' | 'excused' | 'dropped-lowest' }>;
}

/**
 * One student's component aggregate.
 *
 * **The decision that matters: only graded work counts, on both sides of the
 * fraction.** A task the student has not been graded on contributes neither its
 * score nor its `maxScore`. Counting an ungraded task's full points as a zero
 * would show the whole class failing the moment a teacher pushes mid-quarter,
 * and counting the denied points without the score would be worse.
 *
 * A graded zero *is* a zero and counts — that is a real mark the teacher
 * entered, not an absence of information.
 *
 * The consequence, stated plainly: students can have different denominators,
 * because they have different amounts of graded work. That is standard practice
 * for a running component average, and it is exactly why the teacher sees the
 * preview (`pushPreview`) before anything reaches the gradebook.
 */
export function aggregateForEnrollment(
  tasks: readonly AggregateInput[],
  rows: readonly AggregateRow[],
  enrollmentId: string,
  options: { dropLowest?: boolean } = {},
): AggregateResult {
  const byTask = new Map<string, AggregateRow>();
  for (const row of rows) {
    if (row.enrollmentId !== enrollmentId) continue;
    const current = byTask.get(row.taskId);
    const rowIsGraded = row.score !== null;
    const currentIsGraded = current?.score !== null && current !== undefined;
    // A fresh in-progress resubmission must not erase the last graded mark.
    // Prefer the newest scored attempt; only use the newest unscored attempt
    // when the learner has never had a graded attempt for this task.
    if (
      !current ||
      (rowIsGraded && !currentIsGraded) ||
      (rowIsGraded === currentIsGraded && row.attempt > current.attempt)
    ) {
      byTask.set(row.taskId, row);
    }
  }

  const counted: AggregateTaskLine[] = [];
  const excluded: AggregateResult['excluded'] = [];

  for (const task of tasks) {
    const row = byTask.get(task.taskId);
    if (!row || row.excused) {
      excluded.push({
        taskId: task.taskId,
        title: task.title,
        reason: row?.excused ? 'excused' : 'not-graded',
      });
      continue;
    }
    if (row.score === null) {
      excluded.push({ taskId: task.taskId, title: task.title, reason: 'not-graded' });
      continue;
    }
    // A task worth zero points cannot contribute a denominator, so counting it
    // would divide by an unchanged total while adding a real score. Skip it.
    if (task.maxScore <= 0) {
      excluded.push({ taskId: task.taskId, title: task.title, reason: 'not-graded' });
      continue;
    }
    counted.push({
      taskId: task.taskId,
      title: task.title,
      score: row.score,
      maxScore: task.maxScore,
      percent: percentOf(row.score, task.maxScore) ?? 0,
    });
  }

  let working = counted;
  if (options.dropLowest && counted.length > 1) {
    // Drop the single weakest *percentage*, not the smallest raw score — a
    // 5/5 quiz is a better performance than 50/100 and must not be the one cut.
    let weakest = 0;
    for (let index = 1; index < counted.length; index += 1) {
      if (counted[index].percent < counted[weakest].percent) weakest = index;
    }
    const [dropped] = counted.slice(weakest, weakest + 1);
    working = counted.filter((_, index) => index !== weakest);
    excluded.push({ taskId: dropped.taskId, title: dropped.title, reason: 'dropped-lowest' });
  }

  const rawScore = roundTo(working.reduce((sum, line) => sum + line.score, 0), 2);
  const baseScore = roundTo(working.reduce((sum, line) => sum + line.maxScore, 0), 2);

  return {
    enrollmentId,
    rawScore,
    baseScore,
    percent: baseScore > 0 ? percentOf(rawScore, baseScore) : null,
    counted: working,
    excluded,
  };
}

/** Every enrolled student's aggregate for one component, keyed by enrollment. */
export function aggregateAll(
  tasks: readonly AggregateInput[],
  rows: readonly AggregateRow[],
  enrollmentIds: readonly string[],
  options: { dropLowest?: boolean } = {},
): AggregateResult[] {
  return enrollmentIds.map((enrollmentId) =>
    aggregateForEnrollment(tasks, rows, enrollmentId, options),
  );
}

/**
 * Stable composite key for a learner accommodation. Excuses are task-specific:
 * the same learner may be excused from one task but still owe other tasks.
 */
export function taskStudentOverrideKey(taskId: string, studentId: string): string {
  return `${taskId}:${studentId}`;
}

/* ------------------------------- board counts ------------------------------ */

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
 * The board's summary line — the teacher's default screen answers "who has not
 * submitted, and what still needs grading" without a second click.
 *
 * For digitally-submitted work, submitted + missing + excused accounts
 * for the class. PAPER/NONE tasks can leave learners outside those counters:
 * they have no in-app submission requirement and must not be called "missing".
 */
export function boardCounts(
  statuses: ReadonlyArray<{
    status: SubmissionStatus;
    excused: boolean;
    graded: boolean;
    /** Explicit task-mode aware value from the board row; absent keeps legacy inference. */
    missing?: boolean;
    submitted?: boolean;
  }>,
): BoardCounts {
  const counts: BoardCounts = {
    total: statuses.length,
    submitted: 0,
    missing: 0,
    late: 0,
    graded: 0,
    ungraded: 0,
    excused: 0,
  };
  for (const row of statuses) {
    if (row.excused) {
      counts.excused += 1;
      continue;
    }
    const inferredMissing =
      row.status === SubmissionStatus.NOT_STARTED || row.status === SubmissionStatus.IN_PROGRESS;
    const missing = row.missing ?? inferredMissing;
    const submitted = row.submitted ?? !inferredMissing;

    if (missing) {
      counts.missing += 1;
      continue;
    }
    if (!submitted) continue; // PAPER/NONE: no in-app work is expected.
    counts.submitted += 1;
    if (row.status === SubmissionStatus.LATE) counts.late += 1;
    if (row.graded) counts.graded += 1;
    else counts.ungraded += 1;
  }
  return counts;
}

/* ------------------------------- analytics -------------------------------- */

export interface QuestionAnalytics {
  questionId: string;
  answered: number;
  correct: number;
  correctRate: number | null;
  averageAwarded: number;
  /** Set when the question is effectively discriminating nothing. */
  flag: string | null;
}

/**
 * Per-question difficulty, from the Outcomes the service already computed.
 * This is the surface that turns a teacher's "everyone failed #4" hunch into a
 * fact — the `tasks.analytics` flag's whole reason to exist.
 */
export function questionAnalytics(
  questions: ReadonlyArray<{ id: string; points: number }>,
  outcomes: ReadonlyArray<{ questionId: string; awarded: number | null; correct: boolean | null }>,
): QuestionAnalytics[] {
  return questions.map((question) => {
    const rows = outcomes.filter(
      (outcome) => outcome.questionId === question.id && outcome.awarded !== null,
    );
    const correct = rows.filter((outcome) => outcome.correct === true).length;
    const averageAwarded = rows.length
      ? roundTo(rows.reduce((sum, outcome) => sum + (outcome.awarded ?? 0), 0) / rows.length, 2)
      : 0;
    const correctRate = rows.length ? roundTo((correct / rows.length) * 100, 1) : null;
    let flag: string | null = null;
    if (rows.length >= 5 && correctRate !== null) {
      if (correctRate <= 25) flag = 'Most learners missed this — consider reteaching it.';
      else if (correctRate >= 98) flag = 'Almost everyone got this right — it may not be discriminating.';
    }
    return {
      questionId: question.id,
      answered: rows.length,
      correct,
      correctRate,
      averageAwarded,
      flag,
    };
  });
}
