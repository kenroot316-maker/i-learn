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
  Skeleton,
  Textarea,
} from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAssetUrls } from '@/lib/media';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import {
  AttemptClock,
  Deadline,
  KindBadge,
  ModeBadge,
  QuestionTypeBadge,
  ScoreLine,
  SubmissionBadge,
  trim,
} from '@/components/tasks/bits';
import {
  isChoice,
  type AutosaveResult,
  type LearnerTaskView,
  type StartAttemptResult,
  type SubmissionRecordPayload,
  type SubmitResult,
} from '@/components/tasks/types';

/** DepEd component codes → plain labels (docs/TERMINOLOGY.md). Codes stay in data/API. */
const COMPONENT_LABELS: Record<string, string> = {
  WW: 'Written work (WW)',
  PT: 'Performance task (PT)',
  QA: 'Quarterly assessment (QA)',
  FINAL: 'Final grade',
};

/**
 * /student/tasks/[id] — answer it, hand it in, and read the mark.
 *
 * Four rules from the API decide the shape of this page, and each one exists to
 * protect the learner rather than the server:
 *
 *  1. **The countdown is decoration.** `expiresAt` was computed from the
 *     server's `startedAt` and is re-checked at submit. This page shows the time
 *     left so the learner can pace themselves — it does not decide anything.
 *  2. **Nothing is sent back as a timestamp.** `SubmitDto` has no such field, so
 *     a page cannot supply an excuse for itself.
 *  3. **Autosave needs an open attempt.** It is called on a timer and on blur,
 *     gated on the attempt the server says is open, and it writes one question
 *     at a time — so it can never wipe an answer to a question being ignored.
 *  4. **`GET /student/tasks/:id` returns `submission: null` once handed in**,
 *     because the open attempt is gone. The learner's own record therefore comes
 *     from `/submission`, and this page reads both.
 */

type AnswerDraft = {
  selected: string[];
  text: string;
  number: string;
  files: string[];
};

const EMPTY_ANSWER: AnswerDraft = { selected: [], text: '', number: '', files: [] };

export function TaskRunner({ taskId }: { taskId: string }) {
  const view = useApi<LearnerTaskView>(`/student/tasks/${taskId}`);
  const record = useApi<SubmissionRecordPayload>(`/student/tasks/${taskId}/submission`);

  const [answers, setAnswers] = useState<Record<string, AnswerDraft>>({});
  /** The submission's own written response and files, for TEXT and FILE tasks. */
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);

  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  // Synchronous guards close the gap before React can render disabled controls.
  const startInFlightRef = useRef(false);
  const submitInFlightRef = useRef(false);
  const uploadInFlightRef = useRef(false);

  const task = view.data?.task;
  const open = view.data?.submission ?? null;
  const questions = useMemo(
    () => [...(view.data?.questions ?? [])].sort((a, b) => a.order - b.order),
    [view.data],
  );

  /* ------------------------------- hydration -------------------------------- */

  const attempts = record.data?.attempts ?? [];
  const latest = attempts[0] ?? null;
  const handedIn =
    latest !== null &&
    latest.status !== 'IN_PROGRESS' &&
    latest.status !== 'NOT_STARTED' &&
    latest.status !== 'EXCUSED';

  // Seed the form from what the server already holds, once. Doing this on every
  // render would fight the learner's typing; doing it on every reload would
  // overwrite a box they had cleared on purpose.
  useEffect(() => {
    if (hydrated || !view.data || !record.data) return;
    const draft: Record<string, AnswerDraft> = {};
    const saved = latest?.answers ?? [];
    const byQuestion = new Map(saved.map((answer) => [answer.questionId, answer]));

    if (open) {
      for (const question of questions) {
        const answer = byQuestion.get(question.id);
        draft[question.id] = answer
          ? {
              selected: answer.selectedOptionIds ?? [],
              text: answer.textAnswer ?? '',
              number: answer.numericAnswer === null ? '' : trim(answer.numericAnswer),
              files: answer.fileAssetIds ?? [],
            }
          : { ...EMPTY_ANSWER };
      }
      setText(open.textResponse ?? '');
      setAttachments(open.attachmentIds);
    }
    setAnswers(draft);
    setHydrated(true);
  }, [hydrated, view.data, record.data, latest, open, questions]);

  const assetIds = useMemo(
    () => [...attachments, ...Object.values(answers).flatMap((answer) => answer.files)],
    [attachments, answers],
  );
  const urls = useAssetUrls(assetIds);

  /* -------------------------------- autosave -------------------------------- */

  /** The body an autosave or a submit sends: the form, as it stands. */
  const buildBody = useCallback(() => {
    const body: Record<string, unknown> = {};
    if (view.data?.task.submissionMode === 'ONLINE') {
      body.answers = questions.map((question) => {
        const draft = answers[question.id] ?? EMPTY_ANSWER;
        const entry: Record<string, unknown> = { questionId: question.id };
        if (isChoice(question.type)) entry.selectedOptionIds = draft.selected;
        else if (question.type === 'NUMBER') {
          entry.numericAnswer = draft.number.trim() === '' ? null : Number(draft.number);
        } else if (question.type === 'FILE_UPLOAD') entry.fileAssetIds = draft.files;
        else entry.textAnswer = draft.text;
        return entry;
      });
    }
    if (view.data?.task.submissionMode === 'TEXT') body.textResponse = text;
    if (view.data?.task.submissionMode === 'FILE') body.attachmentIds = attachments;
    return body;
  }, [answers, text, attachments, questions, view.data]);

  const dirty = useRef(false);
  const draftRevision = useRef(0);
  const autosaveInFlight = useRef(false);
  useEffect(() => {
    if (hydrated) {
      draftRevision.current += 1;
      dirty.current = true;
    }
  }, [answers, text, attachments, hydrated]);

  const autosave = useCallback(
    async (_silent: boolean) => {
      if (!open || !hydrated || !dirty.current || autosaveInFlight.current || submitInFlightRef.current) return;
      const revisionAtStart = draftRevision.current;
      autosaveInFlight.current = true;
      let saved = false;
      try {
        const res = await api<AutosaveResult>(`/student/tasks/${taskId}/autosave`, {
          method: 'PATCH',
          body: JSON.stringify(buildBody()),
        });
        setSavedAt(res.at);
        saved = true;
        // Do not mark newer edits as saved when this response belongs to an
        // older snapshot of the learner's draft.
        if (draftRevision.current === revisionAtStart) dirty.current = false;
      } catch (e) {
        // An autosave that fails is worth saying out loud — it is the difference
        // between losing an evening's work and not — but it must not block typing.
        setError((e as Error).message);
      } finally {
        autosaveInFlight.current = false;
        // If the learner typed while this snapshot was in flight, immediately
        // persist the newer revision instead of waiting for the next 20s tick.
        if (saved && dirty.current && draftRevision.current !== revisionAtStart) {
          void autosave(true);
        }
      }
    },
    [open, hydrated, buildBody, taskId],
  );

  useEffect(() => {
    if (!open || !hydrated) return;
    const id = window.setInterval(() => {
      if (dirty.current) void autosave(true);
    }, 20_000);
    return () => window.clearInterval(id);
  }, [open, hydrated, autosave]);

  /* --------------------------------- actions -------------------------------- */

  async function start() {
    if (startInFlightRef.current || submitInFlightRef.current) return;
    startInFlightRef.current = true;
    setBusy('start');
    setError(null);
    try {
      const res = await api<StartAttemptResult>(`/student/tasks/${taskId}/start`, { method: 'POST' });
      setHydrated(false);
      setNote(res.resumed ? 'Picking up where you left off.' : 'Your attempt has started.');
      view.reload();
      record.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      startInFlightRef.current = false;
      setBusy(null);
    }
  }

  async function submit() {
    if (submitInFlightRef.current || startInFlightRef.current) return;
    submitInFlightRef.current = true;
    setBusy('submit');
    setError(null);
    try {
      const res = await api<SubmitResult>(`/student/tasks/${taskId}/submit`, {
        method: 'POST',
        body: JSON.stringify(buildBody()),
      });
      setResult(res);
      setConfirming(false);
      setHydrated(false);
      view.reload();
      record.reload();
    } catch (e) {
      setError((e as Error).message);
      setConfirming(false);
    } finally {
      submitInFlightRef.current = false;
      setBusy(null);
    }
  }

  async function upload(files: FileList | null, target: string | 'submission') {
    if (!files?.length || uploadInFlightRef.current || submitInFlightRef.current) return;
    uploadInFlightRef.current = true;
    setBusy(target === 'submission' ? 'upload' : `upload:${target}`);
    setError(null);
    try {
      const ids: string[] = [];
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append('file', file);
        // The learner's own coursework — the one non-avatar kind their role may
        // upload, because "attach your lab report" has to work for the person
        // holding the lab report.
        const asset = await apiUpload<{ id: string }>('/media?kind=TASK_SUBMISSION', form);
        ids.push(asset.id);
      }
      if (target === 'submission') setAttachments((current) => [...current, ...ids]);
      else
        setAnswers((current) => ({
          ...current,
          [target]: {
            ...(current[target] ?? EMPTY_ANSWER),
            files: [...(current[target]?.files ?? []), ...ids],
          },
        }));
      setNote(`${ids.length} file${ids.length === 1 ? '' : 's'} uploaded.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      uploadInFlightRef.current = false;
      setBusy(null);
    }
  }

  /* --------------------------------- render --------------------------------- */

  if (view.loading || record.loading) {
    return (
      <>
        <PageHeader title="Task" sub="Loading…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (view.error || record.error) {
    return (
      <>
        <PageHeader title="Task" sub="We couldn't load this task's records." />
        <Card className="p-5">
          {view.error && <ErrorNote>{view.error}</ErrorNote>}
          {record.error && <div className={view.error ? 'mt-3' : ''}><ErrorNote>{record.error}</ErrorNote></div>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <RetryButton
              onClick={() => {
                view.reload();
                record.reload();
              }}
              loading={view.loading || record.loading}
            />
            <Link href="/student/tasks">
              <Button variant="secondary">Back to my tasks</Button>
            </Link>
          </div>
        </Card>
      </>
    );
  }

  if (!view.data || !task) {
    return (
      <>
        <PageHeader title="Task" />
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="This task is not available"
            body="It may not be published yet, its opening time may not have come, or it may not be set for your section."
            action={
              <Link href="/student/tasks">
                <Button variant="secondary">Back to my tasks</Button>
              </Link>
            }
          />
        </Card>
        {view.error && (
          <div className="mt-4">
            <ErrorNote>{view.error}</ErrorNote>
          </div>
        )}
      </>
    );
  }

  const back = (
    <Link href="/student/tasks">
      <Button variant="ghost" size="sm">
        <Icon name="arrowLeft" className="h-4 w-4" />
        My tasks
      </Button>
    </Link>
  );

  const head = (
    <PageHeader
      title={task.title}
      sub={
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-ink-3">
            {task.subjectCode} · {task.sectionName}
          </span>
          <KindBadge kind={task.kind} />
          <Badge tone="gray">{COMPONENT_LABELS[task.component] ?? task.component}</Badge>
          <ModeBadge mode={task.submissionMode} />
        </span>
      }
      actions={
        <>
          {back}
          {open && task.submissionMode !== 'NONE' && (
            <Button size="sm" loading={busy === 'submit'} onClick={() => setConfirming(true)}>
              <Icon name="send" className="h-4 w-4" />
              Hand in
            </Button>
          )}
          {!open &&
            task.submissionMode !== 'NONE' &&
            (!handedIn || (task.allowResubmit && attempts.length < task.maxAttempts)) && (
              <Button
                size="sm"
                loading={busy === 'start'}
                disabled={!view.data.timing.open}
                onClick={start}
              >
                <Icon name="pencil" className="h-4 w-4" />
                {latest ? 'Try again' : 'Start'}
              </Button>
            )}
        </>
      }
    />
  );

  const banners = (
    <>
      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3 text-[13px] text-accent">
          <Icon name="infoCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}
      {view.data.excused && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-hairline bg-surface px-4 py-3 text-[13px] text-ink-2">
          <Icon name="shield" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This task has been excused for you, so there is nothing to hand in and it will not count
            towards your grade either way.
          </span>
        </div>
      )}
    </>
  );

  // Handed in already: the learner's own record, and their mark if there is one.
  if (handedIn && latest) {
    return (
      <>
        {head}
        {banners}
        <RecordCard payload={record.data!} urls={urls} />
        <Card className="mt-5">
          <CardHeader
            title="What you handed in"
            sub={`Attempt ${latest.attempt} · ${formatDateTime(latest.submittedAt ?? '')}`}
          />
          <div className="space-y-4 px-5 pb-5">
            {latest.textResponse && (
              <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
                {latest.textResponse}
              </p>
            )}
            {latest.attachmentIds.length > 0 && (
              <FileLinks ids={latest.attachmentIds} urls={urls} />
            )}
            {questions.map((question) => (
              <AnsweredQuestion
                key={question.id}
                question={question}
                answer={latest.answers.find((entry) => entry.questionId === question.id) ?? null}
                urls={urls}
              />
            ))}
            {!latest.textResponse && latest.attachmentIds.length === 0 && questions.length === 0 && (
              <p className="text-[13px] text-ink-3">
                This task was recorded without a written response — your teacher marked it directly.
              </p>
            )}
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      {head}
      {banners}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-[13px] text-ink-2">Deadline</p>
          <div className="mt-1.5">
            <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
          </div>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] text-ink-2">Worth</p>
          <p className="mt-1.5 text-[22px] leading-none font-semibold tabular-nums text-ink">
            {trim(task.maxScore)}
            <span className="text-[14px] font-normal text-ink-3"> points</span>
          </p>
          {open && <p className="mt-2 text-[12px] text-ink-3">Attempt {open.attempt} of {task.maxAttempts}</p>}
        </Card>
        <Card className="p-5">
          <p className="text-[13px] text-ink-2">Time left</p>
          <div className="mt-1.5">
            {open?.expiresAt ? (
              <AttemptClock expiresAt={open.expiresAt} onExpired={() => void submit()} />
            ) : (
              <span className="text-[13px] text-ink-3">No time limit</span>
            )}
          </div>
        </Card>
      </div>

      {task.instructions && (
        <Card className="mt-5">
          <CardHeader title="What to do" />
          <div className="px-5 pb-5">
            <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
              {task.instructions}
            </p>
          </div>
        </Card>
      )}

      {!view.data.timing.open && !open && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
          <Icon name="lock" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {view.data.timing.reason ?? 'This task is not open right now.'}
            {view.data.timing.penaltyPercent > 0 &&
              ` A late hand-in loses ${view.data.timing.penaltyPercent}%.`}
          </span>
        </div>
      )}

      {task.submissionMode === 'NONE' ? (
        <Card className="mt-5">
          <EmptyState
            icon="infoCircle"
            title="Nothing to hand in"
            body="This is a note for the class rather than a piece of work, so your teacher does not collect anything here."
          />
        </Card>
      ) : !open ? (
        <Card className="mt-5">
          <EmptyState
            icon="clipboardCheck"
            title={latest ? 'You have already used your attempt' : 'Ready when you are'}
            body={
              latest
                ? 'There is no attempt left on this task. If something went wrong, ask your teacher to reopen it.'
                : task.submissionMode === 'PAPER'
                  ? 'This one is handed in on paper. Your teacher ticks you off from their board — there is nothing to do here.'
                  : 'Starting gives you the questions and, where there is one, the clock. Nothing is saved until you begin.'
            }
            action={
              view.data.timing.open && !latest && task.submissionMode !== 'PAPER' ? (
                <Button loading={busy === 'start'} onClick={start}>
                  <Icon name="pencil" className="h-4 w-4" />
                  Start
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <Card className="mt-5">
          <CardHeader
            title="Your answers"
            sub={
              savedAt
                ? `Saved automatically at ${formatDateTime(savedAt)}`
                : 'Saved automatically as you go'
            }
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void autosave(false)}
                disabled={!hydrated}
              >
                <Icon name="checkCircle" className="h-4 w-4" />
                Save now
              </Button>
            }
          />
          <div className="space-y-4 px-5 pb-5">
            {task.submissionMode === 'TEXT' && (
              <Field
                label="Your response"
                hint="Write as much as you need. It is saved as you go, so a dropped connection costs seconds."
              >
                <Textarea
                  rows={10}
                  maxLength={50000}
                  value={text}
                  onBlur={() => void autosave(true)}
                  onChange={(event) => setText(event.target.value)}
                />
              </Field>
            )}

            {task.submissionMode === 'FILE' && (
              <div>
                <p className="mb-2 text-[13px] font-medium text-ink">Your files</p>
                <FileLinks ids={attachments} urls={urls} />
                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-apple border border-hairline bg-white px-3 py-2 text-[13px] text-ink transition-colors duration-apple hover:border-accent/30">
                  <Icon name="upload" className="h-4 w-4" />
                  {busy === 'upload' ? 'Uploading…' : 'Add a file'}
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      void upload(event.target.files, 'submission');
                      event.target.value = '';
                    }}
                  />
                </label>
              </div>
            )}

            {questions.map((question) => (
              <AnswerQuestion
                key={question.id}
                question={question}
                draft={answers[question.id] ?? EMPTY_ANSWER}
                urls={urls}
                uploading={busy === `upload:${question.id}`}
                onBlur={() => void autosave(true)}
                onUpload={(files) => void upload(files, question.id)}
                onChange={(next) =>
                  setAnswers((current) => ({ ...current, [question.id]: next }))
                }
              />
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Hand this in?"
        sub="Once it is in, you cannot change it yourself."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy === 'submit'}>
              Keep working
            </Button>
            <Button loading={busy === 'submit'} onClick={submit}>
              Hand in
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px] text-ink-2">
          <p>
            This hands in what you have now. If you started a timed attempt, the clock stops when it
            is in — and the time the server records is its own, not your device&rsquo;s.
          </p>
          <p>
            {task.maxAttempts > 1
              ? `You get ${task.maxAttempts} attempts on this task, so you could still try again.`
              : 'This is a single-attempt task: after this there is nothing left to change.'}
          </p>
          {dirty.current && (
            <p className="flex items-start gap-1.5 text-ink-3">
              <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Handing in sends your answers with it, so anything you typed since the last automatic
              save is included.
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={result !== null}
        onClose={() => setResult(null)}
        title={result?.autoSubmitted ? 'Time was up — handed in for you' : 'Handed in'}
        sub={result?.note}
        footer={
          <Button
            onClick={() => {
              setResult(null);
              record.reload();
            }}
          >
            See how I did
          </Button>
        }
      >
        {result && (
          <div className="space-y-3 text-[13px] text-ink-2">
            <p className="flex items-center gap-2">
              <SubmissionBadge status={result.status} />
              {result.score !== null && (
                <span className="text-[15px] font-medium text-ink">
                  <ScoreLine score={result.score} maxScore={task.maxScore} autoScore={result.autoScore} />
                </span>
              )}
            </p>
            {result.late && (
              <p className="text-warning">
                This counted as late
                {result.penaltyApplied ? `, so ${trim(result.penaltyApplied)}% came off` : ''}.
              </p>
            )}
            {result.autoSubmitted && (
              <p>
                Your attempt ran out of time, so what you had saved was handed in rather than lost.
              </p>
            )}
            {result.pendingManualGrading && (
              <p>Anything you wrote out is with your teacher now — the mark appears once it is read.</p>
            )}
            {result.duplicateFiles && result.duplicateFiles.length > 0 && (
              <p className="text-warning">
                One of these files matches another submission on this task. That is recorded, and your
                teacher can see it.
              </p>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

/* --------------------------------- pieces ---------------------------------- */

function AnswerQuestion({
  question,
  draft,
  urls,
  uploading,
  onBlur,
  onUpload,
  onChange,
}: {
  question: LearnerTaskView['questions'][number];
  draft: AnswerDraft;
  urls: Record<string, string>;
  uploading: boolean;
  onBlur: () => void;
  onUpload: (files: FileList | null) => void;
  onChange: (next: AnswerDraft) => void;
}) {
  return (
    <div className="rounded-xl border border-hairline p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[14px] font-medium text-ink">
          <span className="mr-2 text-ink-3 tabular-nums">{question.order}.</span>
          {question.prompt}
        </p>
        <span className="flex shrink-0 items-center gap-2">
          <QuestionTypeBadge type={question.type} />
          <span className="text-[12px] text-ink-3">{trim(question.points)} pts</span>
        </span>
      </div>

      <div className="mt-3">
        {isChoice(question.type) ? (
          <div className="space-y-2">
            {/* Rendered in the order the server sent: the options were shuffled per
                attempt deliberately, and sorting them would undo that. */}
            {question.options.map((option) => {
              const picked = draft.selected.includes(option.id);
              const single = question.type !== 'MULTIPLE_ANSWER';
              return (
                <label
                  key={option.id}
                  className={
                    'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-[13px] transition-colors duration-apple ' +
                    (picked ? 'border-accent/30 bg-accent/5' : 'border-hairline bg-white hover:border-accent/20')
                  }
                >
                  <input
                    type={single ? 'radio' : 'checkbox'}
                    name={question.id}
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={picked}
                    onChange={(event) =>
                      onChange({
                        ...draft,
                        selected: event.target.checked
                          ? single
                            ? [option.id]
                            : [...draft.selected, option.id]
                          : draft.selected.filter((id) => id !== option.id),
                      })
                    }
                  />
                  <span className="text-ink">{option.label}</span>
                </label>
              );
            })}
          </div>
        ) : question.type === 'NUMBER' ? (
          <Field
            label="Your answer"
            hint={
              question.tolerance !== null
                ? `Accepted within ±${trim(question.tolerance)} of the expected value.`
                : undefined
            }
          >
            <Input
              type="number"
              step="any"
              value={draft.number}
              onBlur={onBlur}
              onChange={(event) => onChange({ ...draft, number: event.target.value })}
            />
          </Field>
        ) : question.type === 'FILE_UPLOAD' ? (
          <div>
            <FileLinks ids={draft.files} urls={urls} />
            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-apple border border-hairline bg-white px-3 py-2 text-[13px] text-ink transition-colors duration-apple hover:border-accent/30">
              <Icon name="upload" className="h-4 w-4" />
              {uploading ? 'Uploading…' : 'Add a file'}
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  onUpload(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
          </div>
        ) : (
          <Field label="Your answer">
            <Textarea
              rows={question.type === 'LONG_TEXT' ? 6 : 2}
              maxLength={20000}
              value={draft.text}
              onBlur={onBlur}
              onChange={(event) => onChange({ ...draft, text: event.target.value })}
            />
          </Field>
        )}
      </div>
    </div>
  );
}

/** A question the learner already answered, read back with the mark it earned. */
function AnsweredQuestion({
  question,
  answer,
  urls,
}: {
  question: LearnerTaskView['questions'][number];
  answer: {
    selectedOptionIds: string[];
    textAnswer: string | null;
    numericAnswer: number | null;
    fileAssetIds: string[];
    awardedPoints: number | null;
    feedback: string | null;
  } | null;
  urls: Record<string, string>;
}) {
  const chosen = new Set(answer?.selectedOptionIds ?? []);
  return (
    <div className="rounded-xl border border-hairline p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[14px] font-medium text-ink">
          <span className="mr-2 text-ink-3 tabular-nums">{question.order}.</span>
          {question.prompt}
        </p>
        <span className="shrink-0 text-[12px] text-ink-3">
          {answer?.awardedPoints === null || answer?.awardedPoints === undefined
            ? 'Not marked'
            : `${trim(answer.awardedPoints)} / ${trim(question.points)}`}
        </span>
      </div>

      <div className="mt-2 text-[13px] text-ink-2">
        {isChoice(question.type) ? (
          <p>
            {question.options
              .filter((option) => chosen.has(option.id))
              .map((option) => option.label)
              .join(', ') || 'Left blank'}
          </p>
        ) : question.type === 'FILE_UPLOAD' ? (
          <FileLinks ids={answer?.fileAssetIds ?? []} urls={urls} />
        ) : (
          <p className="whitespace-pre-wrap">
            {answer?.textAnswer ??
              (answer?.numericAnswer === null || answer?.numericAnswer === undefined
                ? 'Left blank'
                : trim(answer.numericAnswer))}
          </p>
        )}
      </div>

      {answer?.feedback && (
        <p className="mt-2 rounded-lg border border-hairline bg-surface/50 px-3 py-2 text-[12px] text-ink-2">
          <span className="font-medium text-ink">Your teacher: </span>
          {answer.feedback}
        </p>
      )}
    </div>
  );
}

/** The learner's own mark and feedback, for the attempt they handed in. */
function RecordCard({
  payload,
  urls,
}: {
  payload: SubmissionRecordPayload;
  urls: Record<string, string>;
}) {
  const latest = payload.attempts[0];
  if (!latest) return null;
  const marked = latest.status === 'GRADED' || latest.status === 'RETURNED';

  return (
    <Card>
      <CardHeader
        title="Your mark"
        sub={
          marked && latest.gradedByName
            ? `Marked by ${latest.gradedByName}${latest.gradedAt ? ` on ${formatDateTime(latest.gradedAt)}` : ''}`
            : latest.status === 'SUBMITTED' || latest.status === 'LATE'
              ? 'With your teacher — nothing to do until it is marked'
              : undefined
        }
        action={<SubmissionBadge status={latest.status} />}
      />
      <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
        <div>
          <p className="text-[13px] text-ink-2">Score</p>
          <p className="mt-1.5">
            {marked || latest.score !== null ? (
              <span className="text-[26px] leading-none font-semibold text-ink">
                <ScoreLine score={latest.score} maxScore={latest.maxScore} autoScore={latest.autoScore} />
              </span>
            ) : (
              <span className="text-[15px] text-ink-3">Not marked yet</span>
            )}
          </p>
          {latest.isLate && (
            <p className="mt-2 text-[12px] text-warning">
              Handed in late
              {latest.penaltyApplied ? ` — ${trim(latest.penaltyApplied)}% came off` : ''}.
            </p>
          )}
        </div>
        <div>
          <p className="text-[13px] text-ink-2">Feedback</p>
          <p className="mt-1.5 text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
            {latest.feedback ?? <span className="text-ink-3">None given.</span>}
          </p>
        </div>
      </div>

      {payload.attempts.length > 1 && (
        <div className="border-t border-hairline px-5 py-4">
          <p className="mb-2 text-[13px] font-medium text-ink">Earlier attempts</p>
          <ul className="space-y-1.5">
            {payload.attempts.slice(1).map((attempt) => (
              <li key={attempt.id} className="flex flex-wrap items-center gap-3 text-[13px]">
                <span className="text-ink-2">Attempt {attempt.attempt}</span>
                <SubmissionBadge status={attempt.status} />
                <span className="text-ink-3">
                  {attempt.submittedAt ? formatDateTime(attempt.submittedAt) : '—'}
                </span>
                <span className="ml-auto tabular-nums text-ink">
                  <ScoreLine score={attempt.score} maxScore={attempt.maxScore} autoScore={attempt.autoScore} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Signed-URL file chips. A file the caller may not read says so rather than vanishing. */
function FileLinks({ ids, urls }: { ids: string[]; urls: Record<string, string> }) {
  if (ids.length === 0) return null;
  return (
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
            File {position + 1}
          </span>
        );
      })}
    </div>
  );
}
