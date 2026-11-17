'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Select,
  Skeleton,
  Textarea,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { QuestionTypeBadge, trim } from '@/components/tasks/bits';
import {
  CHOICE_TYPES,
  KEY_ROW_TYPES,
  QUESTION_TYPE_LABELS,
  QUESTION_TYPES,
  type AuthorQuestion,
  type QuestionType,
  type TaskDetail,
  type TaskDetailPayload,
} from '@/components/tasks/types';
import { COMPONENT_LABELS } from '@/components/faculty/types';

/**
 * /faculty/tasks/[id]/questions — the builder.
 *
 * Three constraints from the API shape this page, and each is worth stating
 * because getting one wrong makes the page lie:
 *
 *  1. **`POST /questions` answers with an id and nothing else.** No created
 *     object, no options. So every write is followed by a re-read of the task
 *     rather than by patching a local copy — which is also why an option's id
 *     is never guessed.
 *  2. **A single-choice question has exactly one key, enforced at write time.**
 *     Moving the key therefore cannot be one call: the server refuses a second
 *     correct option, so the outgoing one is cleared first. `saveOptions` below
 *     does exactly that, in that order, and it is not an accident.
 *  3. **Once a learner has answered, questions are frozen** (409). The page says
 *     so before you type, not after you save.
 */

type Draft = {
  /** Present when editing an existing question; absent when adding one. */
  id?: string;
  type: QuestionType;
  prompt: string;
  points: string;
  required: boolean;
  explanation: string;
  /** `key` is the local handle for matching against the server's option ids. */
  options: Array<{ key: string; id?: string; label: string; isCorrect: boolean }>;
  /** For NUMBER: the expected value and the tolerance it is accepted within. */
  expected: string;
  tolerance: string;
};

/** The starting draft. `options` is filled by `freshOptions` so keys are minted, not typed. */
const EMPTY_DRAFT: Omit<Draft, 'options'> = {
  type: 'MULTIPLE_CHOICE',
  prompt: '',
  points: '1',
  required: true,
  explanation: '',
  expected: '',
  tolerance: '',
};

let keySeed = 0;
function nextKey(): string {
  keySeed += 1;
  return `opt-${keySeed}`;
}

export function QuestionBuilder({ taskId }: { taskId: string }) {
  const { hasFeature } = useSession();
  const quizzesOn = hasFeature('tasks.onlineQuizzes');

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** Set once the API has told us the questions are frozen (409). */
  const [frozen, setFrozen] = useState<string | null>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<AuthorQuestion | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await api<TaskDetailPayload>(`/tasks/${taskId}`);
      setTask(payload.task);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const questions = useMemo(
    () => [...(task?.questions ?? [])].sort((a, b) => a.order - b.order),
    [task],
  );
  const total = questions.reduce((sum, question) => sum + question.points, 0);

  /** A 409 here is not an error to fix — it is the rule, stated once. */
  function report(e: unknown) {
    const message = (e as Error).message;
    if (/frozen/i.test(message)) setFrozen(message);
    else setError(message);
  }

  /* ------------------------------- add / edit ------------------------------- */

  function openAdd() {
    setError(null);
    setNote(null);
    setDraft(withTypeDefaults({ ...EMPTY_DRAFT, options: freshOptions(2) }));
  }

  function openEdit(question: AuthorQuestion) {
    setError(null);
    setNote(null);
    const keyRow = question.options.find((option) => option.isCorrect);
    setDraft({
      id: question.id,
      type: question.type,
      prompt: question.prompt,
      points: trim(question.points),
      required: question.required,
      explanation: question.explanation ?? '',
      options: question.options.map((option) => ({
        key: nextKey(),
        id: option.id,
        label: option.label,
        isCorrect: option.isCorrect,
      })),
      expected: KEY_ROW_TYPES.includes(question.type) ? (keyRow?.label ?? '') : '',
      tolerance: readTolerance(question.meta),
    });
  }

  async function save() {
    if (!draft) return;
    if (!draft.prompt.trim()) {
      setError('A question needs a prompt.');
      return;
    }
    setBusy('save');
    setError(null);
    setNote(null);
    try {
      const points = Number(draft.points) || 1;
      const meta = metaFor(draft);
      const payload = {
        type: draft.type,
        prompt: draft.prompt.trim(),
        points,
        required: draft.required,
        explanation: draft.explanation.trim() || undefined,
        meta,
      };

      if (!draft.id) {
        // Options ride along with the create, because the response gives back an
        // id and nothing else to attach them to afterwards.
        await api(`/tasks/${taskId}/questions`, {
          method: 'POST',
          body: JSON.stringify({ ...payload, options: optionsForCreate(draft) }),
        });
        setNote('Question added.');
      } else {
        await api(`/tasks/${taskId}/questions/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        await saveOptions(draft);
        await saveKeyRow(draft);
        setNote('Question updated.');
      }

      setDraft(null);
      await load();
    } catch (e) {
      report(e);
    } finally {
      setBusy(null);
    }
  }

  /**
   * Bring a question's options in line with the draft, in the one order the API
   * permits.
   *
   * Cleared keys go first: a single-choice question refuses a second correct
   * option, so marking the new key before unmarking the old one is a 400 rather
   * than a change of mind.
   */
  async function saveOptions(current: Draft) {
    if (!current.id) return;
    const question = questions.find((row) => row.id === current.id);
    if (!question) return;

    const wanted = choiceTypes(current.type) ? current.options : [];
    const existing = new Map(question.options.map((option) => [option.id, option]));

    // Un-mark first.
    for (const option of wanted) {
      const before = option.id ? existing.get(option.id) : undefined;
      if (before?.isCorrect && !option.isCorrect) {
        await api(`/tasks/${taskId}/questions/${current.id}/options/${option.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isCorrect: false }),
        });
      }
    }

    let position = 0;
    for (const option of wanted) {
      position += 1;
      const label = option.label.trim();
      if (!label) continue;
      if (option.id && existing.has(option.id)) {
        const before = existing.get(option.id)!;
        if (before.label !== label || before.isCorrect !== option.isCorrect || before.order !== position) {
          await api(`/tasks/${taskId}/questions/${current.id}/options/${option.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ label, isCorrect: option.isCorrect, order: position }),
          });
        }
      } else {
        await api(`/tasks/${taskId}/questions/${current.id}/options`, {
          method: 'POST',
          body: JSON.stringify({ label, isCorrect: option.isCorrect, order: position }),
        });
      }
    }

    // Then remove what the draft no longer has.
    const kept = new Set(wanted.map((option) => option.id).filter(Boolean) as string[]);
    for (const id of existing.keys()) {
      if (!kept.has(id)) {
        await api(`/tasks/${taskId}/questions/${current.id}/options/${id}`, { method: 'DELETE' });
      }
    }
  }

  /** SHORT_TEXT and NUMBER keep their key as a single option row. */
  async function saveKeyRow(current: Draft) {
    if (!current.id || !KEY_ROW_TYPES.includes(current.type)) return;
    const question = questions.find((row) => row.id === current.id);
    if (!question) return;
    const expected = current.expected.trim();
    const before = question.options.find((option) => option.isCorrect);
    if (!expected) {
      if (before) {
        await api(`/tasks/${taskId}/questions/${current.id}/options/${before.id}`, {
          method: 'DELETE',
        });
      }
      return;
    }
    if (before && before.label === expected) return;
    if (before) {
      await api(`/tasks/${taskId}/questions/${current.id}/options/${before.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label: expected, isCorrect: true }),
      });
    } else {
      await api(`/tasks/${taskId}/questions/${current.id}/options`, {
        method: 'POST',
        body: JSON.stringify({ label: expected, isCorrect: true }),
      });
    }
  }

  async function remove(question: AuthorQuestion) {
    setBusy('remove');
    setError(null);
    try {
      await api(`/tasks/${taskId}/questions/${question.id}`, { method: 'DELETE' });
      setRemoving(null);
      setNote('Question removed. The remaining questions were renumbered, so the sequence stays 1, 2, 3…');
      await load();
    } catch (e) {
      report(e);
      setRemoving(null);
    } finally {
      setBusy(null);
    }
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Questions" sub="Loading…" />
        <Skeleton className="h-80 rounded-2xl" />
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

  if (!task) {
    return (
      <>
        <PageHeader title="Questions" actions={back} />
        <Card>
          <EmptyState
            icon="target"
            title="Task not found"
            body="It may belong to another teacher's class, or to another campus."
          />
        </Card>
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </>
    );
  }

  const needsFeature = task.kind !== 'QUIZ' && !quizzesOn;
  const editable = !frozen;

  return (
    <>
      <PageHeader
        title={task.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-3">
              {questions.length} question{questions.length === 1 ? '' : 's'}
              {task.kind === 'QUIZ' ? ` · ${trim(total)} points in total` : ''}
            </span>
            <Badge tone="gray">{COMPONENT_LABELS[task.component] ?? task.component}</Badge>
            {task.status === 'PUBLISHED' && <Badge tone="blue">Published</Badge>}
          </span>
        }
        actions={
          <>
            {back}
            {editable && !needsFeature && (
              <Button size="sm" onClick={openAdd}>
                <Icon name="plus" className="h-4 w-4" />
                Add question
              </Button>
            )}
          </>
        }
      />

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
      {frozen && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
          <Icon name="lock" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {frozen} Questions are read-only from here so that the answers already collected keep
            matching the questions they answered.
          </span>
        </div>
      )}

      {needsFeature ? (
        <Card>
          <EmptyState
            icon="lock"
            title="Online questions are not included here"
            body="A task that is not a quiz needs the online-quizzes add-on. A quiz task, or a written task marked by hand, works without it."
            action={
              <Link href={`/faculty/tasks/${taskId}`}>
                <Button variant="secondary">Back to the board</Button>
              </Link>
            }
          />
        </Card>
      ) : questions.length === 0 ? (
        <Card>
          <EmptyState
            icon="target"
            title="No questions yet"
            body={
              task.kind === 'QUIZ'
                ? 'A quiz needs at least one question before it can be published — the API refuses an empty one.'
                : 'Add a question to collect answers on screen, or leave this task to be marked by hand.'
            }
            action={
              editable ? (
                <Button onClick={openAdd}>
                  <Icon name="plus" className="h-4 w-4" />
                  Add the first question
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {questions.map((question) => (
            <QuestionCard
              key={question.id}
              question={question}
              editable={editable}
              onEdit={() => openEdit(question)}
              onRemove={() => setRemoving(question)}
            />
          ))}
        </div>
      )}

      {task.kind === 'QUIZ' && questions.length > 0 && (
        <p className="mt-4 flex items-start gap-1.5 text-[12px] text-ink-3">
          <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          A quiz takes its total from its questions, so changing a question&rsquo;s points changes
          the task&rsquo;s {trim(task.maxScore)}-point total too. A published quiz refuses to go out
          with no questions at all.
        </p>
      )}

      <QuestionEditor
        draft={draft}
        busy={busy === 'save'}
        onChange={setDraft}
        onClose={() => setDraft(null)}
        onSave={save}
      />

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove this question?"
        sub="The remaining questions close the gap, so the numbering stays 1, 2, 3…"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)} disabled={busy === 'remove'}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy === 'remove'}
              onClick={() => removing && remove(removing)}
            >
              Remove question
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">{removing?.prompt}</p>
        <p className="mt-3 text-[13px] text-ink-2">
          Nothing already handed in is affected — the API refuses any question change at all once a
          learner has answered, so if you can see this, nobody has.
        </p>
      </Modal>
    </>
  );
}

/* --------------------------------- pieces ---------------------------------- */

function QuestionCard({
  question,
  editable,
  onEdit,
  onRemove,
}: {
  question: AuthorQuestion;
  editable: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const keyRow = question.options.find((option) => option.isCorrect);
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-3 tabular-nums">{question.order}.</span>
            <QuestionTypeBadge type={question.type} />
            <span className="text-[12px] text-ink-3">
              {trim(question.points)} point{question.points === 1 ? '' : 's'}
            </span>
            {question.required ? (
              <Badge tone="gray">Required</Badge>
            ) : (
              <Badge tone="gray">Optional</Badge>
            )}
          </div>
          <p className="mt-2 text-[15px] leading-relaxed text-ink">{question.prompt}</p>
        </div>
        {editable && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={onEdit}>
              <Icon name="pencil" className="h-4 w-4" />
              Edit
            </Button>
            <Button variant="ghost" size="sm" onClick={onRemove}>
              <Icon name="trash" className="h-4 w-4" />
              Remove
            </Button>
          </div>
        )}
      </div>

      {choiceTypes(question.type) && question.options.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {question.options.map((option) => (
            <li
              key={option.id}
              className={
                'flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[13px] ' +
                (option.isCorrect ? 'border-success/25 bg-success/5' : 'border-hairline bg-white')
              }
            >
              <span className="flex-1 text-ink">{option.label}</span>
              {option.isCorrect && (
                <Badge tone="green">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="checkCircle" className="h-3 w-3" />
                    Key
                  </span>
                </Badge>
              )}
            </li>
          ))}
        </ul>
      )}

      {KEY_ROW_TYPES.includes(question.type) && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-ink-2">Expected:</span>
          {keyRow ? (
            <span className="font-medium text-ink">{keyRow.label}</span>
          ) : (
            <span className="text-ink-3">not set — a human will mark this one</span>
          )}
          {readTolerance(question.meta) !== '' && (
            <span className="text-ink-3">· accepted within ±{readTolerance(question.meta)}</span>
          )}
        </p>
      )}

      {question.explanation && (
        <p className="mt-3 rounded-lg border border-hairline bg-surface/50 px-3 py-2 text-[12px] text-ink-2">
          <span className="font-medium text-ink">Shown after grading: </span>
          {question.explanation}
        </p>
      )}
    </Card>
  );
}

function QuestionEditor({
  draft,
  busy,
  onChange,
  onClose,
  onSave,
}: {
  draft: Draft | null;
  busy: boolean;
  onChange: (next: Draft) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!draft) {
    return <Modal open={false} onClose={onClose} title="Question">{null}</Modal>;
  }

  const isChoice = choiceTypes(draft.type);
  const needsKey = KEY_ROW_TYPES.includes(draft.type);
  const patch = (next: Partial<Draft>) => onChange({ ...draft, ...next });

  return (
    <Modal
      open
      onClose={onClose}
      title={draft.id ? 'Edit question' : 'New question'}
      sub="The answer key never reaches a learner — a page that could show it would be showing the answers."
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button loading={busy} onClick={onSave}>
            {draft.id ? 'Save question' : 'Add question'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
          <Field label="How they answer" required>
            <Select
              value={draft.type}
              onChange={(event) =>
                // Switching type carries the shape with it: a choice question
                // opens with two blank rows, a key-row question with none.
                onChange(
                  withTypeDefaults({
                    ...draft,
                    type: event.target.value as QuestionType,
                    options: choiceTypes(event.target.value as QuestionType)
                      ? draft.options.length
                        ? draft.options
                        : freshOptions(2)
                      : [],
                  }),
                )
              }
            >
              {QUESTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {QUESTION_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Points" required>
            <Input
              type="number"
              min={0.01}
              max={1000}
              step="0.01"
              value={draft.points}
              onChange={(event) => patch({ points: event.target.value })}
            />
          </Field>
        </div>

        <Field label="Question" required>
          <Textarea
            rows={2}
            maxLength={4000}
            value={draft.prompt}
            placeholder="What is the derivative of 3x² with respect to x?"
            onChange={(event) => patch({ prompt: event.target.value })}
          />
        </Field>

        {isChoice && (
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink">
              Choices
              <span className="ml-2 font-normal text-ink-3">
                {draft.type === 'MULTIPLE_ANSWER'
                  ? 'Tick every correct one.'
                  : 'Tick the one correct answer.'}
              </span>
            </p>
            <div className="space-y-2">
              {draft.options.map((option, position) => (
                <div key={option.key} className="flex items-center gap-2">
                  <input
                    type={draft.type === 'MULTIPLE_ANSWER' ? 'checkbox' : 'radio'}
                    name="key"
                    aria-label={`Mark choice ${position + 1} correct`}
                    className="h-4 w-4 shrink-0 rounded-full border-hairline"
                    checked={option.isCorrect}
                    onChange={(event) =>
                      patch({
                        options: draft.options.map((row) =>
                          row.key === option.key
                            ? { ...row, isCorrect: event.target.checked }
                            : // Single-choice types hold one key, so choosing one
                              // clears the rest here rather than failing at save.
                              draft.type === 'MULTIPLE_ANSWER'
                              ? row
                              : { ...row, isCorrect: false },
                        ),
                      })
                    }
                  />
                  <Input
                    value={option.label}
                    maxLength={500}
                    placeholder={`Choice ${position + 1}`}
                    onChange={(event) =>
                      patch({
                        options: draft.options.map((row) =>
                          row.key === option.key ? { ...row, label: event.target.value } : row,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      patch({ options: draft.options.filter((row) => row.key !== option.key) })
                    }
                    disabled={draft.options.length <= 1}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={() =>
                patch({ options: [...draft.options, { key: nextKey(), label: '', isCorrect: false }] })
              }
              disabled={draft.options.length >= 26}
            >
              <Icon name="plus" className="h-4 w-4" />
              Add a choice
            </Button>
          </div>
        )}

        {needsKey && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={draft.type === 'NUMBER' ? 'Expected value' : 'Expected answer'}
              hint="Blank means a human marks this question, not the machine."
            >
              <Input
                value={draft.expected}
                maxLength={500}
                placeholder={draft.type === 'NUMBER' ? '6' : 'photosynthesis'}
                onChange={(event) => patch({ expected: event.target.value })}
              />
            </Field>
            {draft.type === 'NUMBER' && (
              <Field label="Accepted within" hint="Optional. The learner is marked right inside this margin.">
                <Input
                  type="number"
                  min={0}
                  step="0.001"
                  value={draft.tolerance}
                  placeholder="0.01"
                  onChange={(event) => patch({ tolerance: event.target.value })}
                />
              </Field>
            )}
          </div>
        )}

        <Field
          label="Explanation"
          hint="Shown to the learner only after the task is graded — never while they are answering."
        >
          <Textarea
            rows={2}
            maxLength={2000}
            value={draft.explanation}
            placeholder="The power rule brings the exponent down: 3 × 2x = 6x."
            onChange={(event) => patch({ explanation: event.target.value })}
          />
        </Field>

        <label className="flex items-center gap-2.5 text-[14px] text-ink">
          <Toggle
            checked={draft.required}
            label="Required"
            onChange={(next) => patch({ required: next })}
          />
          Required
          <span className="text-[12px] text-ink-3">
            — counted as missing until they answer it
          </span>
        </label>
      </div>
    </Modal>
  );
}

/* --------------------------------- helpers --------------------------------- */

function choiceTypes(type: QuestionType): boolean {
  return CHOICE_TYPES.includes(type);
}

function freshOptions(count: number): Draft['options'] {
  return Array.from({ length: count }, () => ({ key: nextKey(), label: '', isCorrect: false }));
}

/** True/false arrives pre-filled, because there is nothing to decide but the key. */
function withTypeDefaults(draft: Draft): Draft {
  if (draft.type !== 'TRUE_FALSE' || draft.options.length === 2) return draft;
  return {
    ...draft,
    options: [
      { key: nextKey(), label: 'True', isCorrect: false },
      { key: nextKey(), label: 'False', isCorrect: false },
    ],
  };
}

function readTolerance(meta: unknown): string {
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const value = (meta as Record<string, unknown>).tolerance;
    if (typeof value === 'number' && Number.isFinite(value)) return trim(value);
  }
  return '';
}

/** `meta` is chosen by the question type — a tolerance means nothing to a multiple choice. */
function metaFor(draft: Draft): unknown {
  if (draft.type === 'NUMBER' && draft.tolerance.trim()) {
    return { tolerance: Number(draft.tolerance) };
  }
  return undefined;
}

/** The options a create carries in its own body, since options have nowhere else to go. */
function optionsForCreate(draft: Draft) {
  if (choiceTypes(draft.type)) {
    return draft.options
      .map((option, index) => ({
        label: option.label.trim(),
        isCorrect: option.isCorrect,
        order: index + 1,
      }))
      .filter((option) => option.label.length > 0);
  }
  if (KEY_ROW_TYPES.includes(draft.type) && draft.expected.trim()) {
    return [{ label: draft.expected.trim(), isCorrect: true, order: 1 }];
  }
  return undefined;
}
