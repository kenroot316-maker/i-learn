'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  ProgressBar,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAssetUrls } from '@/lib/media';
import { RetryButton } from '@/components/portal/retry';
import { QuestionTypeBadge, SubmissionBadge, trim } from '@/components/tasks/bits';
import {
  CHOICE_TYPES,
  KEY_ROW_TYPES,
  type GradingItem,
  type GradingPayload,
  type GradeResult,
  type QuestionType,
} from '@/components/tasks/types';

/**
 * /faculty/tasks/[id]/grading — the marking queue.
 *
 * Built for a teacher with forty submissions and half an hour. That is a UI
 * problem, so the shape is deliberate:
 *
 *  - **One submission fills the screen.** No list to hold in your head.
 *  - **Arrow keys move.** The common action is "next", so it costs one keystroke.
 *  - **Saving advances.** Marking and moving on are one gesture, not two.
 *  - **The total is not typed, it is accumulated.** Every question carries its own
 *    mark and the server sums them, so a quiz cannot be mis-added by hand.
 *
 * One rule from the API drives the whole layout, and it is worth stating because
 * it is invisible until it bites: `sumAwarded` returns **null** if *any* question
 * is still unmarked, and a null total is stored as `score: null`. Marking four of
 * five questions and saving would therefore silently record no score at all. So
 * the save button stays disabled until every question has an explicit mark —
 * including the ones the learner skipped, which the teacher must consciously
 * zero rather than leave to ambiguity.
 */
export function TaskGrading({ taskId }: { taskId: string }) {
  const [payload, setPayload] = useState<GradingPayload | null>(null);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  /** `questionId → the mark being typed`. A blank string means "not marked yet". */
  const [marks, setMarks] = useState<Record<string, { points: string; feedback: string }>>({});
  /** The score for a task with no questions — where the total *is* the mark. */
  const [total, setTotal] = useState('');
  const [feedback, setFeedback] = useState('');
  const [confirmReturn, setConfirmReturn] = useState(false);
  const gradeInFlightRef = useRef(false);
  const gradingLoadRequestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++gradingLoadRequestRef.current;
    setLoading(true);
    setError(null);
    setPayload(null);
    try {
      const result = await api<GradingPayload>(`/tasks/${taskId}/grading`);
      if (requestId === gradingLoadRequestRef.current) {
        setPayload(result);
        setIndex(0);
      }
    } catch (e) {
      if (requestId === gradingLoadRequestRef.current) setError((e as Error).message);
    } finally {
      if (requestId === gradingLoadRequestRef.current) setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = payload?.items ?? [];
  const item: GradingItem | null = items[index] ?? null;
  const questions = payload?.questions ?? [];

  /**
   * Seed the form from whatever this submission already carries, so a half-marked
   * paper resumes where it was left rather than starting blank. An auto-graded
   * answer arrives with its points already set, which is why a quiz usually opens
   * with most of the grid filled in.
   */
  useEffect(() => {
    if (!item) {
      setMarks({});
      setTotal('');
      setFeedback('');
      return;
    }
    const next: Record<string, { points: string; feedback: string }> = {};
    const awarded = new Map(item.answers.map((answer) => [answer.questionId, answer]));
    for (const question of questions) {
      const answer = awarded.get(question.id);
      next[question.id] = {
        points: answer?.awardedPoints === null || answer?.awardedPoints === undefined
          ? ''
          : trim(answer.awardedPoints),
        feedback: answer?.feedback ?? '',
      };
    }
    setMarks(next);
    setTotal(item.score === null ? '' : trim(item.score));
    setFeedback(item.score === null ? '' : '');
  }, [item, questions]);

  /* Attachments, on both the submission and any file-upload question. Resolved
     through the same signed-URL helper the election galleries use — the API
     decides who may see a file, and this hook only asks. */
  const assetIds = useMemo(() => {
    if (!item) return [];
    return [...item.attachmentIds, ...item.answers.flatMap((answer) => answer.fileAssetIds)];
  }, [item]);
  const urls = useAssetUrls(assetIds);

  const hasQuestions = questions.length > 0;
  const marked = hasQuestions
    ? questions.filter((question) => marks[question.id]?.points !== '' && marks[question.id] !== undefined).length
    : 0;
  const complete = hasQuestions ? marked === questions.length : total !== '';
  const runningTotal = hasQuestions
    ? questions.reduce((sum, question) => sum + (Number(marks[question.id]?.points) || 0), 0)
    : Number(total) || 0;

  const move = useCallback(
    (delta: number) => {
      setIndex((current) => Math.min(Math.max(0, current + delta), Math.max(0, items.length - 1)));
      setError(null);
      setNote(null);
    },
    [items.length],
  );

  /** Arrow keys page through the queue — unless the teacher is typing in a box. */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (event.key === 'ArrowLeft') move(-1);
      if (event.key === 'ArrowRight') move(1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move]);

  async function save(alsoReturn: boolean) {
    if (!item || gradeInFlightRef.current) return;
    const selectedItem = item;
    const selectedIndex = index;
    const selectedQuestions = [...questions];
    const selectedMarks = { ...marks };
    const selectedTotal = total;
    const selectedFeedback = feedback.trim();

    const body: Record<string, unknown> = {
      feedback: selectedFeedback || undefined,
      return: alsoReturn,
    };
    if (selectedQuestions.length > 0) {
      const answers: Array<{ questionId: string; awardedPoints: number; feedback?: string }> = [];
      for (const question of selectedQuestions) {
        const raw = selectedMarks[question.id]?.points ?? '';
        if (raw.trim() === '') {
          setError(`Enter a mark for question ${question.order}, or use Zero the rest.`);
          return;
        }
        const points = Number(raw);
        if (!Number.isFinite(points) || points < 0 || points > question.points) {
          setError(`Question ${question.order} must have a valid mark from 0 to ${trim(question.points)}.`);
          return;
        }
        const answerFeedback = selectedMarks[question.id]?.feedback.trim();
        answers.push({
          questionId: question.id,
          awardedPoints: points,
          ...(answerFeedback ? { feedback: answerFeedback } : {}),
        });
      }
      body.answers = answers;
    } else {
      if (selectedTotal.trim() === '') {
        setError('Enter a score before saving this mark.');
        return;
      }
      const score = Number(selectedTotal);
      if (!Number.isFinite(score) || score < 0 || score > payload!.task.maxScore) {
        setError(`The score must be between 0 and ${trim(payload!.task.maxScore)}.`);
        return;
      }
      body.score = score;
    }

    gradeInFlightRef.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await api<GradeResult>(
        `/tasks/${taskId}/submissions/${selectedItem.submissionId}/grade`,
        { method: 'POST', body: JSON.stringify(body) },
      );

      // Reload the authoritative queue after the grade mutation.
      const next = await api<GradingPayload>(`/tasks/${taskId}/grading`);
      const landedOn = Math.min(selectedIndex, Math.max(0, next.items.length - 1));
      setPayload(next);
      setIndex(landedOn);
      setNote(
        next.items.length === 0
          ? `Marked ${selectedItem.name} — that was the last one. The queue is clear.`
          : `Marked ${selectedItem.name} — ${trim(result.score ?? 0)} of ${trim(next.task.maxScore)}. Next up.`,
      );
      setConfirmReturn(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      gradeInFlightRef.current = false;
      setBusy(false);
    }
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Grading" sub="Loading the queue…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (!payload) {
    return (
      <>
        <PageHeader title="Grading" />
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="This queue is not available"
            body="The task may belong to another teacher's class, or to another campus."
            action={
              <Link href="/faculty/tasks">
                <Button variant="secondary">Back to tasks</Button>
              </Link>
            }
          />
        </Card>
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
            <div className="mt-3">
              <RetryButton onClick={() => void load()} loading={loading} />
            </div>
          </div>
        )}
      </>
    );
  }

  const back = (
    <Link href={`/faculty/tasks/${taskId}`}>
      <Button variant="ghost" size="sm">
        <Icon name="arrowLeft" className="h-4 w-4" />
        Submission board
      </Button>
    </Link>
  );

  if (items.length === 0) {
    return (
      <>
        <PageHeader title={payload.task.title} sub="Grading" actions={back} />
        <Card>
          <EmptyState
            icon="checkCircle"
            title="Nothing is waiting on you"
            body="Every submission on this task has been marked, or none has come in yet."
          />
        </Card>
      </>
    );
  }

  // The queue is not empty and `index` is clamped to it, so this always holds.
  // Stated as a guard rather than a non-null assertion so the compiler — not a
  // comment — is what keeps the rest of this page honest.
  if (!item) return null;

  return (
    <>
      <PageHeader
        title={payload.task.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-3">
              Grading · {index + 1} of {items.length}
            </span>
            {payload.queued > 0 && <Badge tone="blue">{payload.queued} in the queue</Badge>}
          </span>
        }
        actions={back}
      />

      <div className="mb-4">
        <ProgressBar value={Math.round(((index + 1) / items.length) * 100)} />
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}

      <Card>
        <CardHeader
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              <span>{item.name}</span>
              <SubmissionBadge status={item.status} />
              {item.attempt > 1 && <Badge tone="gray">Attempt {item.attempt}</Badge>}
              {item.isLate && (
                <Badge tone="amber">
                  Late{item.penaltyApplied ? ` · −${trim(item.penaltyApplied)}%` : ''}
                </Badge>
              )}
            </span>
          }
          sub={
            item.submittedAt
              ? `Handed in ${formatDateTime(item.submittedAt)}`
              : 'Not handed in — opened from the queue'
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => move(-1)}
                disabled={index === 0}
                title="Previous (←)"
              >
                <Icon name="chevronLeft" className="h-4 w-4" />
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => move(1)}
                disabled={index >= items.length - 1}
                title="Next (→)"
              >
                Next
                <Icon name="chevronRight" className="h-4 w-4" />
              </Button>
            </div>
          }
        />

        <div className="space-y-5 px-5 pb-5">
          {/* The learner's own written response, when the task asked for one. */}
          {item.textResponse && (
            <div className="rounded-xl border border-hairline bg-surface/50 p-4">
              <p className="mb-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                Their response
              </p>
              <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
                {item.textResponse}
              </p>
            </div>
          )}

          {item.attachmentIds.length > 0 && (
            <AttachmentRow label="Files handed in" ids={item.attachmentIds} urls={urls} />
          )}

          {!hasQuestions && (
            <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
              <Field
                label="Score"
                required
                hint={`Out of ${trim(payload.task.maxScore)}`}
              >
                <Input
                  type="number"
                  min={0}
                  max={payload.task.maxScore}
                  step="0.01"
                  value={total}
                  onChange={(event) => setTotal(event.target.value)}
                />
              </Field>
              <Field label="Feedback" hint="The learner sees this once you return the mark.">
                <Textarea
                  rows={3}
                  maxLength={4000}
                  value={feedback}
                  placeholder="Clear working — watch your units in item 3."
                  onChange={(event) => setFeedback(event.target.value)}
                />
              </Field>
            </div>
          )}

          {hasQuestions &&
            questions.map((question) => (
              <QuestionMark
                key={question.id}
                order={question.order}
                type={question.type}
                prompt={question.prompt}
                points={question.points}
                required={question.required}
                tolerance={question.tolerance}
                options={question.options}
                answer={item.answers.find((entry) => entry.questionId === question.id) ?? null}
                mark={marks[question.id] ?? { points: '', feedback: '' }}
                urls={urls}
                onChange={(patch) =>
                  setMarks((current) => ({
                    ...current,
                    [question.id]: { ...(current[question.id] ?? { points: '', feedback: '' }), ...patch },
                  }))
                }
              />
            ))}

          {hasQuestions && (
            <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
              <div className="rounded-xl border border-hairline bg-surface/50 p-4">
                <p className="text-[13px] text-ink-2">Running total</p>
                <p className="mt-1 text-[24px] leading-none font-semibold tabular-nums text-ink">
                  {trim(runningTotal)}
                  <span className="text-[15px] font-normal text-ink-3">
                    {' '}
                    / {trim(payload.task.maxScore)}
                  </span>
                </p>
                <p className="mt-2 text-[12px] text-ink-3">
                  {complete
                    ? 'Every question is marked.'
                    : `${questions.length - marked} question${
                        questions.length - marked === 1 ? '' : 's'
                      } still to mark`}
                </p>
              </div>
              <Field label="Feedback" hint="The learner sees this once you return the mark.">
                <Textarea
                  rows={3}
                  maxLength={4000}
                  value={feedback}
                  placeholder="Good grasp of the method — slow down on the algebra."
                  onChange={(event) => setFeedback(event.target.value)}
                />
              </Field>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-5">
            <Button
              loading={busy}
              disabled={!complete || busy}
              title={complete ? undefined : 'Mark every question first — including the ones they skipped'}
              onClick={() => save(false)}
            >
              <Icon name="checkCircle" className="h-4 w-4" />
              Save mark
            </Button>
            <Button
              variant="secondary"
              disabled={!complete || busy}
              onClick={() => setConfirmReturn(true)}
            >
              <Icon name="send" className="h-4 w-4" />
              Save and return
            </Button>
            {hasQuestions && !complete && (
              <Button
                variant="ghost"
                onClick={() =>
                  setMarks((current) => {
                    const next = { ...current };
                    for (const question of questions) {
                      if (next[question.id]?.points !== '' && next[question.id] !== undefined) continue;
                      next[question.id] = { points: '0', feedback: next[question.id]?.feedback ?? '' };
                    }
                    return next;
                  })
                }
              >
                Zero the rest
              </Button>
            )}
            <span className="ml-auto text-[12px] text-ink-3">
              ← and → move through the queue
            </span>
          </div>

          {!complete && (
            <p className="flex items-start gap-1.5 text-[12px] text-ink-3">
              <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              The total is the sum of the marks above, so it is only recorded once every question
              has one. A question the learner skipped still needs an explicit zero.
            </p>
          )}
        </div>
      </Card>

      <Modal
        open={confirmReturn}
        onClose={() => {
          if (!gradeInFlightRef.current) setConfirmReturn(false);
        }}
        title={`Return ${item.name}?`}
        sub="They will see the score and your feedback the moment it is saved."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmReturn(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={busy}
              onClick={() => {
                void save(true);
              }}
            >
              Save and return
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          Returning is still a saved mark — it is not a delivery, and the learner can read it as
          soon as they open the task. Saving without returning keeps the mark internal until you
          choose to hand the whole set back.
        </p>
        {item.isLate && item.penaltyApplied ? (
          <p className="mt-3 text-[13px] text-warning">
            A late penalty of {trim(item.penaltyApplied)}% is applied to this score by the server,
            so the total they see will be lower than the one you typed.
          </p>
        ) : null}
      </Modal>
    </>
  );
}

/* --------------------------------- pieces ---------------------------------- */

/**
 * One question, the learner's answer, and the mark.
 *
 * The key is shown here and only here. This is the one projection in the module
 * where `isCorrect` legitimately reaches the browser, because a marker who cannot
 * see the key cannot mark.
 */
function QuestionMark({
  order,
  type,
  prompt,
  points,
  required,
  tolerance,
  options,
  answer,
  mark,
  urls,
  onChange,
}: {
  order: number;
  type: QuestionType;
  prompt: string;
  points: number;
  required: boolean;
  tolerance: number | null;
  options: Array<{ id: string; label: string; isCorrect: boolean }>;
  answer: GradingItem['answers'][number] | null;
  mark: { points: string; feedback: string };
  urls: Record<string, string>;
  onChange: (patch: { points?: string; feedback?: string }) => void;
}) {
  const chosen = new Set(answer?.selectedOptionIds ?? []);
  const keyLabel = options.find((option) => option.isCorrect)?.label ?? null;
  const typed =
    answer?.textAnswer ??
    (answer?.numericAnswer === null || answer?.numericAnswer === undefined
      ? null
      : trim(answer.numericAnswer));

  const isChoice = CHOICE_TYPES.includes(type);
  const isKeyRow = KEY_ROW_TYPES.includes(type);

  return (
    <div className="rounded-xl border border-hairline p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[14px] font-medium text-ink">
          <span className="mr-2 text-ink-3 tabular-nums">{order}.</span>
          {prompt}
        </p>
        <span className="flex shrink-0 items-center gap-2">
          {required && <Badge tone="gray">Required</Badge>}
          <QuestionTypeBadge type={type} />
        </span>
      </div>

      <div className="mt-3 space-y-2">
        {isChoice &&
          options.map((option) => {
            const picked = chosen.has(option.id);
            return (
              <div
                key={option.id}
                className={
                  'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[13px] ' +
                  (picked
                    ? 'border-accent/30 bg-accent/5'
                    : 'border-hairline bg-white')
                }
              >
                <span
                  className={
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ' +
                    (picked ? 'border-accent bg-accent text-white' : 'border-hairline')
                  }
                >
                  {picked && <Icon name="check" className="h-3 w-3" />}
                </span>
                <span className="flex-1 text-ink">{option.label}</span>
                {option.isCorrect && (
                  <Badge tone="green">
                    <span className="inline-flex items-center gap-1">
                      <Icon name="checkCircle" className="h-3 w-3" />
                      Key
                    </span>
                  </Badge>
                )}
              </div>
            );
          })}

        {(type === 'LONG_TEXT' || isKeyRow || type === 'FILE_UPLOAD') && (
          <div className="rounded-lg border border-hairline bg-surface/50 p-3">
            <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
              Their answer
            </p>
            {type === 'FILE_UPLOAD' ? (
              (answer?.fileAssetIds.length ?? 0) === 0 ? (
                <p className="text-[13px] text-ink-3">No file handed in.</p>
              ) : (
                <AttachmentRow label="" ids={answer?.fileAssetIds ?? []} urls={urls} />
              )
            ) : typed ? (
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink">{typed}</p>
            ) : (
              <p className="text-[13px] text-ink-3">Left blank.</p>
            )}
            {isKeyRow && keyLabel && (
              <p className="mt-2 flex items-center gap-1.5 text-[12px] text-success">
                <Icon name="checkCircle" className="h-3.5 w-3.5" />
                Key: {keyLabel}
                {tolerance !== null && (
                  <span className="text-ink-3">· accepted within ±{trim(tolerance)}</span>
                )}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[140px_1fr]">
        <Field label="Points" required hint={`Out of ${trim(points)}`}>
          <Input
            type="number"
            min={0}
            max={points}
            step="0.01"
            value={mark.points}
            placeholder="—"
            onChange={(event) => onChange({ points: event.target.value })}
          />
        </Field>
        <Field label="Note on this answer" hint="Optional, and shown to the learner.">
          <Input
            maxLength={2000}
            value={mark.feedback}
            placeholder="Right method, arithmetic slip."
            onChange={(event) => onChange({ feedback: event.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}

/** Signed-URL file links. A blank label renders the row bare (inside a question). */
function AttachmentRow({
  label,
  ids,
  urls,
}: {
  label: string;
  ids: string[];
  urls: Record<string, string>;
}) {
  return (
    <div>
      {label && (
        <p className="mb-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{label}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {ids.map((id, position) => {
          const url = urls[id];
          return url ? (
            <a
              key={id}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-2.5 py-1.5 text-[12px] text-ink transition-colors duration-apple hover:border-accent/30 hover:text-accent"
            >
              <Icon name="paperclip" className="h-3.5 w-3.5" />
              File {position + 1}
              <Icon name="externalLink" className="h-3 w-3 text-ink-3" />
            </a>
          ) : (
            <span
              key={id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[12px] text-ink-3"
            >
              <Icon name="paperclip" className="h-3.5 w-3.5" />
              File {position + 1} — not available to you
            </span>
          );
        })}
      </div>
    </div>
  );
}
