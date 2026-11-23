import { QuestionType, SubmissionStatus } from '@prisma/client';
import {
  aggregateAll,
  aggregateForEnrollment,
  applyPenalty,
  attemptExpiresAt,
  autoGrade,
  boardCounts,
  isAutoGradable,
  normalizeText,
  orderOptions,
  questionAnalytics,
  submissionTiming,
  taskStudentOverrideKey,
  type AggregateInput,
  type AggregateRow,
  type GradableQuestion,
} from './tasks.grade';

/**
 * The task core, tested without a database.
 *
 * The gradebook bridge is only as trustworthy as the arithmetic under it: if
 * `aggregateForEnrollment` counts an ungraded task as a zero, a teacher pushing
 * mid-quarter fails their whole class, and no amount of lock-checking in
 * `GradingService` would catch it. Same for the key: if `autoGrade` handed out
 * points for a near-miss, the score would reach a real grade row.
 */

/* --------------------------------- timing --------------------------------- */

const AT = (iso: string) => new Date(iso);
const DUE = AT('2026-10-20T08:00:00Z');
const CLOSES = AT('2026-10-27T08:00:00Z');

const policy = (over: Partial<Parameters<typeof submissionTiming>[0]['policy']> = {}) => ({
  dueAt: DUE,
  closesAt: null as Date | null,
  allowLate: true,
  latePenaltyPercent: null as number | null,
  closesHard: false,
  ...over,
});

describe('submissionTiming', () => {
  it('accepts on-time work with no penalty', () => {
    const result = submissionTiming({ policy: policy(), now: AT('2026-10-19T08:00:00Z') });
    expect(result).toEqual({ accepted: true, refusedReason: null, late: false, penaltyPercent: 0 });
  });

  it('marks late work late and applies the stated penalty', () => {
    const result = submissionTiming({
      policy: policy({ latePenaltyPercent: 10 }),
      now: AT('2026-10-21T08:00:00Z'),
    });
    expect(result.accepted).toBe(true);
    expect(result.late).toBe(true);
    expect(result.penaltyPercent).toBe(10);
  });

  it('refuses late work when the task does not allow it', () => {
    const result = submissionTiming({
      policy: policy({ allowLate: false }),
      now: AT('2026-10-21T08:00:00Z'),
    });
    expect(result.accepted).toBe(false);
    expect(result.refusedReason).toMatch(/does not accept late work/);
  });

  it('treats closesAt as an absolute cutoff even when late work is allowed', () => {
    const result = submissionTiming({
      policy: policy({ allowLate: true, closesAt: CLOSES }),
      now: AT('2026-10-27T08:00:01Z'),
    });
    expect(result.accepted).toBe(false);
    expect(result.refusedReason).toMatch(/has closed/);
  });

  it('makes dueAt itself the cutoff when closesHard is set without a closesAt', () => {
    const before = submissionTiming({
      policy: policy({ closesHard: true }),
      now: AT('2026-10-20T07:59:59Z'),
    });
    const after = submissionTiming({
      policy: policy({ closesHard: true }),
      now: AT('2026-10-20T08:00:01Z'),
    });
    expect(before.accepted).toBe(true);
    expect(before.late).toBe(false);
    expect(after.accepted).toBe(false);
  });

  it('lets closesAt win over closesHard — the later, explicit cutoff is the one that binds', () => {
    const result = submissionTiming({
      policy: policy({ closesHard: true, closesAt: CLOSES }),
      now: AT('2026-10-24T08:00:00Z'),
    });
    expect(result.accepted).toBe(true);
    expect(result.late).toBe(true);
  });

  it('accepts everything when the task has no deadline at all', () => {
    const result = submissionTiming({
      policy: policy({ dueAt: null }),
      now: AT('2030-01-01T00:00:00Z'),
    });
    expect(result.accepted).toBe(true);
    expect(result.late).toBe(false);
  });
});

describe('attemptExpiresAt', () => {
  const started = AT('2026-10-20T08:00:00Z');

  it('is null when the task is untimed', () => {
    expect(attemptExpiresAt(started, null, null)).toBeNull();
    expect(attemptExpiresAt(started, 0, null)).toBeNull();
  });

  it('adds the time limit', () => {
    expect(attemptExpiresAt(started, 30, null)?.toISOString()).toBe('2026-10-20T08:30:00.000Z');
  });

  it('adds an accommodation to the limit', () => {
    expect(attemptExpiresAt(started, 30, 15)?.toISOString()).toBe('2026-10-20T08:45:00.000Z');
  });

  it('does not invent a limit from extra minutes alone', () => {
    // An accommodation is an addition to a limit, not a limit in itself.
    expect(attemptExpiresAt(started, null, 15)).toBeNull();
  });
});

describe('applyPenalty', () => {
  it('passes a score through untouched at zero penalty', () => {
    expect(applyPenalty(80, 0)).toBe(80);
  });

  it('deducts the penalty', () => {
    expect(applyPenalty(80, 10)).toBe(72);
  });

  it('floors at zero rather than going negative', () => {
    expect(applyPenalty(10, 150)).toBe(0);
  });

  it('keeps an ungraded submission ungraded', () => {
    expect(applyPenalty(null, 10)).toBeNull();
  });
});

/* ------------------------------- auto-grading ------------------------------ */

const question = (over: Partial<GradableQuestion> = {}): GradableQuestion => ({
  id: 'q1',
  type: QuestionType.MULTIPLE_CHOICE,
  points: 5,
  required: true,
  options: [
    { id: 'o_correct', label: 'Manila', isCorrect: true },
    { id: 'o_wrong', label: 'Cebu', isCorrect: false },
  ],
  ...over,
});

const choose = (questionId: string, ...selectedOptionIds: string[]) => ({
  questionId,
  selectedOptionIds,
});

describe('autoGradeAnswer', () => {
  it('awards full points for exactly the key', () => {
    const result = autoGrade([question()], [choose('q1', 'o_correct')]);
    expect(result.autoScore).toBe(5);
    expect(result.fullyGraded).toBe(true);
  });

  it('awards nothing for a wrong choice', () => {
    expect(autoGrade([question()], [choose('q1', 'o_wrong')]).autoScore).toBe(0);
  });

  it('awards nothing for no answer at all', () => {
    expect(autoGrade([question()], []).autoScore).toBe(0);
  });

  it('is all-or-nothing on a multi-answer question', () => {
    const multi = question({
      id: 'q2',
      type: QuestionType.MULTIPLE_ANSWER,
      points: 10,
      options: [
        { id: 'a', label: 'A', isCorrect: true },
        { id: 'b', label: 'B', isCorrect: true },
        { id: 'c', label: 'C', isCorrect: false },
      ],
    });
    expect(autoGrade([multi], [choose('q2', 'a', 'b')]).autoScore).toBe(10);
    expect(autoGrade([multi], [choose('q2', 'a')]).autoScore).toBe(0);
    expect(autoGrade([multi], [choose('q2', 'a', 'b', 'c')]).autoScore).toBe(0);
  });

  it('ignores the order a selection was made in', () => {
    const multi = question({
      id: 'q2',
      type: QuestionType.MULTIPLE_ANSWER,
      points: 10,
      options: [
        { id: 'a', label: 'A', isCorrect: true },
        { id: 'b', label: 'B', isCorrect: true },
      ],
    });
    expect(autoGrade([multi], [choose('q2', 'b', 'a')]).autoScore).toBe(10);
  });

  it('accepts a numeric answer within tolerance and refuses one outside it', () => {
    const numeric = question({
      id: 'q3',
      type: QuestionType.NUMBER,
      points: 4,
      tolerance: 0.01,
      options: [{ id: 'k', label: '3.14', isCorrect: true }],
    });
    const answer = (numericAnswer: number) => [{ questionId: 'q3', selectedOptionIds: [], numericAnswer }];
    expect(autoGrade([numeric], answer(3.14)).autoScore).toBe(4);
    expect(autoGrade([numeric], answer(3.145)).autoScore).toBe(4);
    expect(autoGrade([numeric], answer(3.2)).autoScore).toBe(0);
  });

  it('treats tolerance 0 as an exact match', () => {
    const numeric = question({
      id: 'q3',
      type: QuestionType.NUMBER,
      points: 4,
      options: [{ id: 'k', label: '100', isCorrect: true }],
    });
    const answer = (numericAnswer: number) => [{ questionId: 'q3', selectedOptionIds: [], numericAnswer }];
    expect(autoGrade([numeric], answer(100)).autoScore).toBe(4);
    expect(autoGrade([numeric], answer(100.5)).autoScore).toBe(0);
  });

  it('matches a short answer case- and whitespace-insensitively', () => {
    const short = question({
      id: 'q4',
      type: QuestionType.SHORT_TEXT,
      points: 2,
      options: [{ id: 'k', label: 'Jose Rizal', isCorrect: true }],
    });
    const answer = (textAnswer: string) => [{ questionId: 'q4', selectedOptionIds: [], textAnswer }];
    expect(autoGrade([short], answer('  jose   rizal ')).autoScore).toBe(2);
    expect(autoGrade([short], answer('Andres Bonifacio')).autoScore).toBe(0);
  });

  it('sends essays and file uploads to a human', () => {
    const essay = question({ id: 'q5', type: QuestionType.LONG_TEXT, points: 20 });
    const upload = question({ id: 'q6', type: QuestionType.FILE_UPLOAD, points: 20 });
    const result = autoGrade([essay, upload], []);
    expect(result.fullyGraded).toBe(false);
    expect(result.manualPoints).toBe(40);
    expect(result.autoScore).toBe(0);
    expect(result.outcomes.every((outcome) => outcome.manual)).toBe(true);
  });

  it('sends a keyless question to a human instead of failing the class', () => {
    const keyless = question({
      id: 'q7',
      options: [
        { id: 'a', label: 'A', isCorrect: false },
        { id: 'b', label: 'B', isCorrect: false },
      ],
    });
    const result = autoGrade([keyless], [choose('q7', 'a')]);
    expect(result.outcomes[0].manual).toBe(true);
    expect(result.outcomes[0].awarded).toBeNull();
    expect(result.autoScore).toBe(0);
  });

  it('mixes auto-graded and manual questions in one task', () => {
    const result = autoGrade(
      [question(), question({ id: 'q8', type: QuestionType.LONG_TEXT, points: 15 })],
      [choose('q1', 'o_correct')],
    );
    expect(result.autoScore).toBe(5);
    expect(result.manualPoints).toBe(15);
    expect(result.fullyGraded).toBe(false);
  });

  it('never calls a questionless task fully graded', () => {
    // A TEXT or FILE task — "write a paragraph", "upload your lab report" — has
    // no questions at all. Nothing was machine-checked, so the submission is
    // still entirely a human's to mark. Reporting `fullyGraded: true` here is
    // what made `submit()` auto-score written work 0 and keep it out of the
    // grading queue.
    const result = autoGrade([], []);
    expect(result.fullyGraded).toBe(false);
    expect(result.autoScore).toBe(0);
    expect(result.manualPoints).toBe(0);
    expect(result.outcomes).toEqual([]);
  });

  it('knows which types it can grade', () => {
    expect(isAutoGradable(QuestionType.MULTIPLE_CHOICE)).toBe(true);
    expect(isAutoGradable(QuestionType.NUMBER)).toBe(true);
    expect(isAutoGradable(QuestionType.SHORT_TEXT)).toBe(true);
    expect(isAutoGradable(QuestionType.LONG_TEXT)).toBe(false);
    expect(isAutoGradable(QuestionType.FILE_UPLOAD)).toBe(false);
  });
});

describe('normalizeText', () => {
  it('collapses case and whitespace', () => {
    expect(normalizeText('  Jose   RIZAL ')).toBe('jose rizal');
    expect(normalizeText(null)).toBe('');
  });
});

/* ------------------------------ option order ------------------------------- */

describe('orderOptions', () => {
  const options = [
    { id: 'a', label: 'A', isCorrect: true },
    { id: 'b', label: 'B', isCorrect: false },
    { id: 'c', label: 'C', isCorrect: false },
    { id: 'd', label: 'D', isCorrect: false },
  ];
  const mc = { id: 'q1', type: QuestionType.MULTIPLE_CHOICE };

  it('is stable for the same attempt', () => {
    const first = orderOptions(mc, options, 'sub_1', true).map((option) => option.id);
    const second = orderOptions(mc, options, 'sub_1', true).map((option) => option.id);
    expect(second).toEqual(first);
  });

  it('differs between attempts', () => {
    const seen = new Set<string>();
    for (let index = 0; index < 40; index += 1) {
      seen.add(orderOptions(mc, options, `sub_${index}`, true).map((o) => o.id).join(''));
    }
    // Not a randomness claim — a claim that the order is not one fixed sequence
    // repeated for every student, which is what a broken seed would produce.
    expect(seen.size).toBeGreaterThan(1);
  });

  it('never invents or drops an option', () => {
    const ordered = orderOptions(mc, options, 'sub_1', true).map((option) => option.id).sort();
    expect(ordered).toEqual(['a', 'b', 'c', 'd']);
  });

  it('leaves the order alone when randomization is off', () => {
    expect(orderOptions(mc, options, 'sub_1', false).map((o) => o.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not shuffle True/False — the order is part of the meaning', () => {
    const tf = [
      { id: 't', label: 'True', isCorrect: true },
      { id: 'f', label: 'False', isCorrect: false },
    ];
    expect(
      orderOptions({ id: 'q2', type: QuestionType.TRUE_FALSE }, tf, 'sub_9', true).map((o) => o.id),
    ).toEqual(['t', 'f']);
  });
});

/* ------------------------------ aggregation -------------------------------- */

const TASKS: AggregateInput[] = [
  { taskId: 't1', title: 'Essay', maxScore: 50 },
  { taskId: 't2', title: 'Worksheet', maxScore: 30 },
  { taskId: 't3', title: 'Recitation', maxScore: 20 },
];

const row = (
  taskId: string,
  enrollmentId: string,
  score: number | null,
  over: Partial<AggregateRow> = {},
): AggregateRow => ({
  taskId,
  enrollmentId,
  attempt: 1,
  score,
  status: score === null ? SubmissionStatus.NOT_STARTED : SubmissionStatus.GRADED,
  excused: false,
  ...over,
});

describe('taskStudentOverrideKey', () => {
  it('keeps an excuse scoped to the exact task and learner pair', () => {
    const excused = new Set([taskStudentOverrideKey('task-a', 'student-1')]);
    expect(excused.has(taskStudentOverrideKey('task-a', 'student-1'))).toBe(true);
    expect(excused.has(taskStudentOverrideKey('task-b', 'student-1'))).toBe(false);
    expect(excused.has(taskStudentOverrideKey('task-a', 'student-2'))).toBe(false);
  });
});

describe('aggregateForEnrollment', () => {
  it('sums graded work on both sides of the fraction', () => {
    const result = aggregateForEnrollment(
      TASKS,
      [row('t1', 'e1', 40), row('t2', 'e1', 24), row('t3', 'e1', 16)],
      'e1',
    );
    expect(result.rawScore).toBe(80);
    expect(result.baseScore).toBe(100);
    expect(result.percent).toBe(80);
    expect(result.excluded).toEqual([]);
  });

  it('does not count an ungraded task as a zero', () => {
    // This is the test that protects a whole class from failing mid-quarter.
    const result = aggregateForEnrollment(TASKS, [row('t1', 'e1', 40)], 'e1');
    expect(result.rawScore).toBe(40);
    expect(result.baseScore).toBe(50);
    expect(result.percent).toBe(80);
    expect(result.excluded.map((entry) => entry.reason)).toEqual(['not-graded', 'not-graded']);
  });

  it('uses the latest graded attempt regardless of row order', () => {
    const older = row('t1', 'e1', 45, { attempt: 1 });
    const latest = row('t1', 'e1', 12, { attempt: 2 });
    const firstOrder = aggregateForEnrollment(TASKS, [older, latest], 'e1');
    const reverseOrder = aggregateForEnrollment(TASKS, [latest, older], 'e1');
    expect(firstOrder.rawScore).toBe(12);
    expect(reverseOrder.rawScore).toBe(12);
    expect(firstOrder.baseScore).toBe(50);
    expect(reverseOrder.baseScore).toBe(50);
  });

  it('does not let a newer ungraded resubmission erase the latest graded score', () => {
    const graded = row('t1', 'e1', 45, { attempt: 1 });
    const inProgress = row('t1', 'e1', null, {
      attempt: 2,
      status: SubmissionStatus.IN_PROGRESS,
    });
    const result = aggregateForEnrollment(TASKS, [inProgress, graded], 'e1');
    expect(result.rawScore).toBe(45);
    expect(result.baseScore).toBe(50);
  });

  it('counts a graded zero as a real zero', () => {
    const result = aggregateForEnrollment(TASKS, [row('t1', 'e1', 0)], 'e1');
    expect(result.baseScore).toBe(50);
    expect(result.percent).toBe(0);
    expect(result.excluded.map((entry) => entry.reason)).toEqual(['not-graded', 'not-graded']);
  });

  it('removes an excused task from both sides', () => {
    const result = aggregateForEnrollment(
      TASKS,
      [row('t1', 'e1', 40), row('t2', 'e1', null, { excused: true })],
      'e1',
    );
    expect(result.baseScore).toBe(50);
    expect(result.excluded.some((entry) => entry.reason === 'excused')).toBe(true);
  });

  it('returns a null percent rather than dividing by zero', () => {
    const result = aggregateForEnrollment(TASKS, [], 'e1');
    expect(result.baseScore).toBe(0);
    expect(result.percent).toBeNull();
  });

  it('ignores a task worth zero points', () => {
    const withZero: AggregateInput[] = [{ taskId: 't0', title: 'Attendance', maxScore: 0 }];
    const result = aggregateForEnrollment(withZero, [row('t0', 'e1', 0)], 'e1');
    expect(result.baseScore).toBe(0);
    expect(result.percent).toBeNull();
  });

  it('drops the weakest percentage, not the smallest raw score', () => {
    const result = aggregateForEnrollment(
      TASKS,
      [row('t1', 'e1', 25), row('t2', 'e1', 30), row('t3', 'e1', 5)],
      'e1',
      { dropLowest: true },
    );
    // 25/50 = 50%, 30/30 = 100%, 5/20 = 25% → the recitation is the one cut.
    expect(result.excluded).toContainEqual(
      expect.objectContaining({ taskId: 't3', reason: 'dropped-lowest' }),
    );
    expect(result.rawScore).toBe(55);
    expect(result.baseScore).toBe(80);
  });

  it('does not drop anything when only one task counts', () => {
    const result = aggregateForEnrollment(TASKS, [row('t1', 'e1', 25)], 'e1', { dropLowest: true });
    expect(result.rawScore).toBe(25);
    expect(result.baseScore).toBe(50);
    expect(result.excluded.some((entry) => entry.reason === 'dropped-lowest')).toBe(false);
  });

  it('keeps students independent — one student’s blank is not another’s zero', () => {
    const rows = [row('t1', 'e1', 40), row('t1', 'e2', 10)];
    const all = aggregateAll(TASKS, rows, ['e1', 'e2']);
    const [one, two] = all;
    expect(one.percent).toBe(80);
    expect(two.rawScore).toBe(10);
    expect(two.baseScore).toBe(50);
    expect(two.percent).toBe(20);
  });

  it('rounds to two decimals like the gradebook does', () => {
    const odd: AggregateInput[] = [{ taskId: 't1', title: 'Quiz', maxScore: 3 }];
    const result = aggregateForEnrollment(odd, [row('t1', 'e1', 1)], 'e1');
    expect(result.percent).toBe(33.33);
  });
});

/* --------------------------------- board ----------------------------------- */

describe('boardCounts', () => {
  const s = (
    status: SubmissionStatus,
    graded = false,
    excused = false,
  ): { status: SubmissionStatus; graded: boolean; excused: boolean } => ({ status, graded, excused });

  it('counts students who never opened the task as missing', () => {
    const counts = boardCounts([
      s(SubmissionStatus.SUBMITTED),
      s(SubmissionStatus.NOT_STARTED),
      s(SubmissionStatus.NOT_STARTED),
    ]);
    expect(counts).toMatchObject({ total: 3, submitted: 1, missing: 2 });
  });

  it('counts an in-progress attempt as missing', () => {
    expect(boardCounts([s(SubmissionStatus.IN_PROGRESS)]).missing).toBe(1);
  });

  it('counts a late submission as submitted and late', () => {
    expect(boardCounts([s(SubmissionStatus.LATE)])).toMatchObject({
      submitted: 1,
      late: 1,
      missing: 0,
    });
  });

  it('keeps excused separate from both', () => {
    const counts = boardCounts([s(SubmissionStatus.EXCUSED, false, true), s(SubmissionStatus.SUBMITTED)]);
    expect(counts).toMatchObject({ total: 2, excused: 1, submitted: 1, missing: 0 });
  });

  it('does not label non-digital PAPER/NONE tasks as missing or submitted', () => {
    const counts = boardCounts([
      { ...s(SubmissionStatus.NOT_STARTED), missing: false, submitted: false },
      { ...s(SubmissionStatus.EXCUSED, false, true), missing: false, submitted: false },
      { ...s(SubmissionStatus.NOT_STARTED), missing: false, submitted: false },
    ]);
    expect(counts).toMatchObject({ total: 3, excused: 1, submitted: 0, missing: 0 });
  });

  it('separates graded from ungraded, and does not put an excused learner in the grading queue', () => {
    const counts = boardCounts([
      s(SubmissionStatus.GRADED, true),
      s(SubmissionStatus.SUBMITTED, false),
      s(SubmissionStatus.EXCUSED, false, true),
    ]);
    // The excused row is counted as excused and nowhere else: there is nothing
    // for the teacher to grade, so listing it under "ungraded" would put work in
    // the queue that can never leave it.
    expect(counts).toMatchObject({ graded: 1, ungraded: 1, excused: 1 });
  });

  it('always adds up', () => {
    const rows = [
      s(SubmissionStatus.SUBMITTED),
      s(SubmissionStatus.NOT_STARTED),
      s(SubmissionStatus.LATE),
      s(SubmissionStatus.EXCUSED, false, true),
      s(SubmissionStatus.IN_PROGRESS),
    ];
    const counts = boardCounts(rows);
    expect(counts.submitted + counts.missing + counts.excused).toBe(counts.total);
  });
});

/* ------------------------------- analytics --------------------------------- */

describe('questionAnalytics', () => {
  const questions = [
    { id: 'q1', points: 5 },
    { id: 'q2', points: 5 },
  ];

  it('computes a correct rate and flags a question most learners missed', () => {
    const outcomes = [
      ...Array.from({ length: 8 }, () => ({ questionId: 'q1', awarded: 0, correct: false })),
      ...Array.from({ length: 2 }, () => ({ questionId: 'q1', awarded: 5, correct: true })),
    ];
    const [first] = questionAnalytics(questions, outcomes);
    expect(first.answered).toBe(10);
    expect(first.correctRate).toBe(20);
    expect(first.flag).toMatch(/reteaching/);
  });

  it('flags a question everyone got right as possibly non-discriminating', () => {
    const outcomes = Array.from({ length: 10 }, () => ({
      questionId: 'q1',
      awarded: 5,
      correct: true,
    }));
    const [first] = questionAnalytics(questions, outcomes);
    expect(first.correctRate).toBe(100);
    expect(first.flag).toMatch(/not be discriminating/);
  });

  it('withholds a verdict on a thin sample', () => {
    const outcomes = [{ questionId: 'q1', awarded: 0, correct: false }];
    const [first] = questionAnalytics(questions, outcomes);
    expect(first.correctRate).toBe(0);
    expect(first.flag).toBeNull();
  });

  it('excludes manual questions from the rate rather than scoring them zero', () => {
    const outcomes = [
      { questionId: 'q2', awarded: null, correct: null },
      { questionId: 'q2', awarded: 5, correct: true },
    ];
    const [, second] = questionAnalytics(questions, outcomes);
    expect(second.answered).toBe(1);
    expect(second.correctRate).toBe(100);
  });

  it('reports a null rate when nothing has been graded', () => {
    const [, second] = questionAnalytics(questions, []);
    expect(second.answered).toBe(0);
    expect(second.correctRate).toBeNull();
  });
});
