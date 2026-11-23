'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Tabs,
  Textarea,
  ProgressBar,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  Deadline,
  KindBadge,
  ModeBadge,
  TaskMeta,
  TaskStatusBadge,
  fromDateTimeInput,
  trim,
  toDateTimeInput,
} from '@/components/tasks/bits';
import {
  KIND_LABELS,
  MODE_LABELS,
  SUBMISSION_MODES,
  TASK_KINDS,
  type TaskKind,
  type TaskListPayload,
  type TaskListRow,
  type TaskLoad,
  type SubmissionMode,
} from '@/components/tasks/types';
import { COMPONENT_LABELS, type GradeComponent } from '@/components/faculty/types';

/**
 * /faculty/tasks — the teacher's coursework desk.
 *
 * The default screen answers the two questions a teacher actually has, in this
 * order: what is overdue or due next, and what still needs marking. Both are
 * columns, not a second click, because that is the whole reason this module
 * exists rather than a shared spreadsheet.
 *
 * A component may only be authored for a level that uses it — Basic Ed weighs
 * WW/PT/QA and College carries a single FINAL. The form enforces it from the
 * load the teacher picked, so the 400 the API would return is never reached.
 */

type StatusFilter = 'ALL' | 'PUBLISHED' | 'DRAFT' | 'ARCHIVED';

interface Draft {
  loadId: string;
  kind: TaskKind;
  title: string;
  instructions: string;
  component: GradeComponent | '';
  submissionMode: SubmissionMode;
  availableFrom: string;
  dueAt: string;
  closesAt: string;
  timeLimitMinutes: string;
  allowLate: boolean;
  latePenaltyPercent: string;
  closesHard: boolean;
  maxAttempts: string;
  allowResubmit: boolean;
  randomizeOptions: boolean;
  maxScore: string;
}

const BLANK: Draft = {
  loadId: '',
  kind: 'ASSIGNMENT',
  title: '',
  instructions: '',
  component: '',
  submissionMode: 'TEXT',
  availableFrom: '',
  dueAt: '',
  closesAt: '',
  timeLimitMinutes: '',
  allowLate: true,
  latePenaltyPercent: '10',
  closesHard: false,
  maxAttempts: '1',
  allowResubmit: false,
  randomizeOptions: true,
  maxScore: '100',
};

/** A quiz answers on screen; everything else defaults to what fits its kind. */
const DEFAULT_MODE: Record<TaskKind, SubmissionMode> = {
  QUIZ: 'ONLINE',
  ASSIGNMENT: 'TEXT',
  ACTIVITY: 'FILE',
  PROJECT: 'FILE',
};

export function Tasks() {
  const router = useRouter();
  const { hasFeature } = useSession();
  const quizzes = hasFeature('tasks.onlineQuizzes');

  const [loads, setLoads] = useState<TaskLoad[]>([]);
  const [loadId, setLoadId] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [taskQuery, setTaskQuery] = useState('');
  const [taskSort, setTaskSort] = useState<'due' | 'title' | 'grading' | 'missing'>('due');
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(20);
  const [payload, setPayload] = useState<TaskListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taskListRequestRef = useRef(0);
  const taskCreateInFlightRef = useRef(false);

  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  /* --------------------------------- loading -------------------------------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<TaskLoad[]>('/tasks/loads');
        if (cancelled) return;
        setLoads(rows);
        const requested =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('load')
            : null;
        const initial =
          requested && rows.some((row) => row.id === requested) ? requested : '';
        setLoadId(initial);
        setDraft((current) => ({
          ...current,
          loadId: initial || (rows[0]?.id ?? ''),
        }));
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    async (filterLoadId: string, filterStatus: StatusFilter) => {
      const requestId = ++taskListRequestRef.current;
      setListLoading(true);
      setError(null);
      setPayload(null);
      try {
        const query = new URLSearchParams();
        if (filterLoadId) query.set('loadId', filterLoadId);
        if (filterStatus !== 'ALL') query.set('status', filterStatus);
        const suffix = query.toString();
        const result = await api<TaskListPayload>(`/tasks${suffix ? `?${suffix}` : ''}`);
        if (requestId === taskListRequestRef.current) setPayload(result);
      } catch (e) {
        if (requestId === taskListRequestRef.current) {
          setError((e as Error).message);
          setPayload(null);
        }
      } finally {
        if (requestId === taskListRequestRef.current) setListLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (loading) return;
    void load(loadId, status);
  }, [loadId, status, loading, load]);

  /* -------------------------------- authoring ------------------------------- */

  const selectedLoad = useMemo(
    () => loads.find((row) => row.id === draft.loadId) ?? null,
    [loads, draft.loadId],
  );

  /**
   * Basic Ed weighs WW/PT/QA; College carries one FINAL column. Kept in step
   * with `assertComponentForLevel` on the server, so the form never offers a
   * combination the API would reject.
   */
  const componentOptions = useMemo<GradeComponent[]>(
    () => (selectedLoad?.isBasicEd ? ['WW', 'PT', 'QA'] : ['FINAL']),
    [selectedLoad],
  );

  useEffect(() => {
    if (!creating) return;
    setDraft((current) => {
      if (componentOptions.includes(current.component as GradeComponent)) return current;
      return { ...current, component: componentOptions[0] ?? '' };
    });
  }, [creating, componentOptions]);

  function openCreate() {
    setFormError(null);
    setDraft({
      ...BLANK,
      loadId: loadId || (loads[0]?.id ?? ''),
      kind: 'ASSIGNMENT',
      submissionMode: DEFAULT_MODE.ASSIGNMENT,
      component: (loads.find((row) => row.id === (loadId || loads[0]?.id))?.isBasicEd
        ? 'PT'
        : 'FINAL') as GradeComponent,
    });
    setCreating(true);
  }

  async function create() {
    if (taskCreateInFlightRef.current) return;
    if (!draft.title.trim()) {
      setFormError('Give the task a title — it is what learners see first.');
      return;
    }
    if (!draft.loadId) {
      setFormError('Pick the class this task belongs to.');
      return;
    }
    if (!draft.component) {
      setFormError('Pick the grade component this task counts toward.');
      return;
    }
    const maxScore = Number(draft.maxScore);
    if (!Number.isFinite(maxScore) || maxScore <= 0) {
      setFormError('The total points must be a number above zero.');
      return;
    }
    const availableFrom = fromDateTimeInput(draft.availableFrom);
    const dueAt = fromDateTimeInput(draft.dueAt);
    const closesAt = fromDateTimeInput(draft.closesAt);
    if (availableFrom && dueAt && new Date(dueAt) <= new Date(availableFrom)) {
      setFormError('The deadline has to come after the task opens.');
      return;
    }
    if (dueAt && closesAt && new Date(closesAt) < new Date(dueAt)) {
      setFormError('The hard close cannot be before the deadline.');
      return;
    }

    taskCreateInFlightRef.current = true;
    const submittedDraft = { ...draft };
    setSaving(true);
    setFormError(null);
    try {
      const created = await api<{ id: string }>('/tasks', {
        method: 'POST',
        body: JSON.stringify({
          loadId: submittedDraft.loadId,
          kind: submittedDraft.kind,
          title: submittedDraft.title.trim(),
          instructions: submittedDraft.instructions.trim() || undefined,
          component: submittedDraft.component,
          submissionMode: submittedDraft.submissionMode,
          availableFrom,
          dueAt,
          closesAt,
          timeLimitMinutes: submittedDraft.timeLimitMinutes ? Number(submittedDraft.timeLimitMinutes) : null,
          allowLate: submittedDraft.allowLate,
          latePenaltyPercent: submittedDraft.allowLate ? Number(submittedDraft.latePenaltyPercent) : null,
          closesHard: submittedDraft.closesHard,
          maxAttempts: Number(submittedDraft.maxAttempts) || 1,
          allowResubmit: submittedDraft.allowResubmit,
          randomizeOptions: submittedDraft.randomizeOptions,
          maxScore,
        }),
      });
      setCreating(false);
      // Straight into the new draft: it is not visible to anyone yet, so the
      // next step is always to add questions or publish it.
      router.push(`/faculty/tasks/${created.id}`);
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      taskCreateInFlightRef.current = false;
      setSaving(false);
    }
  }

  const tasks = payload?.tasks ?? [];
  const counts = payload?.counts;
  const filteredTasks = useMemo(() => {
    const q = taskQuery.trim().toLocaleLowerCase();
    const rows = tasks.filter((task) => {
      if (!q) return true;
      return [task.title, task.subjectCode, task.subjectName, task.sectionName, task.kind]
        .some((value) => value.toLocaleLowerCase().includes(q));
    });
    return rows.sort((a, b) => {
      if (taskSort === 'title') return a.title.localeCompare(b.title);
      if (taskSort === 'grading') return b.toGrade - a.toGrade || a.title.localeCompare(b.title);
      if (taskSort === 'missing') return b.missing - a.missing || a.title.localeCompare(b.title);
      const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY;
      const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY;
      return aDue - bDue || a.title.localeCompare(b.title);
    });
  }, [tasks, taskQuery, taskSort]);
  const taskPageCount = Math.max(1, Math.ceil(filteredTasks.length / taskPageSize));
  const visibleTasks = useMemo(
    () => filteredTasks.slice((taskPage - 1) * taskPageSize, taskPage * taskPageSize),
    [filteredTasks, taskPage, taskPageSize],
  );

  useEffect(() => {
    setTaskPage(1);
  }, [taskQuery, taskSort, loadId, status, taskPageSize]);

  useEffect(() => {
    if (taskPage > taskPageCount) setTaskPage(taskPageCount);
  }, [taskPage, taskPageCount]);

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Tasks" sub="Loading your classes…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (loads.length === 0) {
    return (
      <>
        <PageHeader title="Tasks" />
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="No class to set work for"
            body="Tasks hang off the subjects the registrar loads to you. Once a class is assigned, you can create assignments, activities, projects and quizzes here."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Tasks"
        sub="Assignments, activities, projects and online quizzes for the classes you handle."
        actions={
          <Button onClick={openCreate}>
            <Icon name="plus" className="h-4 w-4" />
            New task
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="To grade"
          value={counts?.awaitingGrading ?? 0}
          icon="inbox"
          hint="Handed in, nobody has marked it yet"
        />
        <StatCard
          label="Missing work"
          value={counts?.missing ?? 0}
          icon="alertCircle"
          hint="Published tasks, nothing handed in"
        />
        <StatCard
          label="Overdue"
          value={counts?.overdue ?? 0}
          icon="clock"
          hint="Published and past the deadline"
        />
        <StatCard
          label="Drafts"
          value={counts?.draft ?? 0}
          icon="pencil"
          hint="Only you can see these"
        />
      </div>

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <Field label="Class" className="w-[320px]">
          <Select value={loadId} onChange={(event) => setLoadId(event.target.value)}>
            <option value="">All my classes</option>
            {loads.map((row) => (
              <option key={row.id} value={row.id}>
                {row.subjectCode} — {row.sectionName} · {row.termCode}
              </option>
            ))}
          </Select>
        </Field>
        <Tabs<StatusFilter>
          value={status}
          onChange={setStatus}
          tabs={[
            { value: 'ALL', label: 'All' },
            { value: 'PUBLISHED', label: 'Published' },
            { value: 'DRAFT', label: 'Drafts' },
            { value: 'ARCHIVED', label: 'Archived' },
          ]}
        />
        <Field label="Search tasks" className="min-w-[220px] flex-1 sm:max-w-xs">
          <Input
            value={taskQuery}
            onChange={(event) => setTaskQuery(event.target.value)}
            placeholder="Title, subject or section"
            aria-label="Search tasks by title, subject or section"
          />
        </Field>
        <Field label="Sort by" className="w-44">
          <Select value={taskSort} onChange={(event) => setTaskSort(event.target.value as typeof taskSort)}>
            <option value="due">Nearest deadline</option>
            <option value="grading">Needs grading</option>
            <option value="missing">Missing work</option>
            <option value="title">Task title</option>
          </Select>
        </Field>
        <Button
          variant="secondary"
          onClick={() => load(loadId, status)}
          disabled={listLoading}
          className="ml-auto"
        >
          <Icon name="refresh" className="h-4 w-4" />
          Reload
        </Button>
      </div>

      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {listLoading && !payload ? (
        <Skeleton className="mt-5 h-80 rounded-2xl" />
      ) : filteredTasks.length === 0 ? (
        <Card className="mt-5">
          <EmptyState
            icon="clipboardCheck"
            title={tasks.length === 0 ? (status === 'ALL' ? 'No tasks yet' : 'Nothing in this view') : 'No matching tasks'}
            body={
              status === 'ALL'
                ? 'Create an assignment, activity, project or quiz and it will appear here with its submission board.'
                : 'Try a different filter, or create a new task.'
            }
            action={
              <Button onClick={openCreate}>
                <Icon name="plus" className="h-4 w-4" />
                New task
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="mt-5">
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Task</TH>
                  <TH>Due</TH>
                  <TH className="w-[190px]">Handed in</TH>
                  <TH align="center">To grade</TH>
                  <TH align="right">Points</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {visibleTasks.map((task) => (
                  <TaskRow key={task.id} task={task} />
                ))}
              </TBody>
            </Table>
          </TableWrap>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12px] text-ink-3" aria-live="polite">
              {filteredTasks.length === 0
                ? 'No tasks match this search'
                : `Showing ${(taskPage - 1) * taskPageSize + 1}–${Math.min(taskPage * taskPageSize, filteredTasks.length)} of ${filteredTasks.length} tasks`}
              {counts ? ` · ${counts.published} published · ${counts.draft} draft` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-28">
                <Select
                  aria-label="Tasks per page"
                  value={String(taskPageSize)}
                  onChange={(event) => setTaskPageSize(Number(event.target.value))}
                >
                  <option value="10">10 rows</option>
                  <option value="20">20 rows</option>
                  <option value="50">50 rows</option>
                </Select>
              </div>
              <Button variant="secondary" size="sm" disabled={taskPage <= 1} onClick={() => setTaskPage((value) => Math.max(1, value - 1))}>
                Previous
              </Button>
              <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">Page {taskPage} of {taskPageCount}</span>
              <Button variant="secondary" size="sm" disabled={taskPage >= taskPageCount} onClick={() => setTaskPage((value) => Math.min(taskPageCount, value + 1))}>
                Next
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------ create modal ----------------------------- */}

      <Modal
        open={creating}
        onClose={() => {
          if (!taskCreateInFlightRef.current) setCreating(false);
        }}
        title="New task"
        sub="It starts as a draft — nobody sees it until you publish."
        width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)} disabled={saving}>
              Cancel
            </Button>
            <Button loading={saving} onClick={create}>
              Create draft
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <ErrorNote>{formError}</ErrorNote>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Class" required>
              <Select
                value={draft.loadId}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, loadId: event.target.value }))
                }
              >
                {loads.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.subjectCode} — {row.sectionName} · {row.termCode}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Kind" required>
              <Select
                value={draft.kind}
                onChange={(event) => {
                  const kind = event.target.value as TaskKind;
                  setDraft((current) => ({
                    ...current,
                    kind,
                    submissionMode: DEFAULT_MODE[kind],
                    timeLimitMinutes: kind === 'QUIZ' ? current.timeLimitMinutes || '30' : '',
                  }));
                }}
              >
                {TASK_KINDS.filter((kind) => kind !== 'QUIZ' || quizzes).map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_LABELS[kind]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {!quizzes && (
            <p className="rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
              Online quizzes are not part of this campus&rsquo;s plan. Assignments, activities and
              projects — including file and paper submissions — are all available.
            </p>
          )}

          <Field label="Title" required hint="What the learner sees first, in their to-do list.">
            <Input
              value={draft.title}
              maxLength={200}
              placeholder="Problem Set 4 — Quadratic Equations"
              onChange={(event) =>
                setDraft((current) => ({ ...current, title: event.target.value }))
              }
            />
          </Field>

          <Field label="Instructions" hint="Optional. Shown above the questions or the upload box.">
            <Textarea
              value={draft.instructions}
              maxLength={8000}
              placeholder="Show your complete solution. Box your final answer."
              onChange={(event) =>
                setDraft((current) => ({ ...current, instructions: event.target.value }))
              }
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="Counts toward"
              required
              hint={
                selectedLoad?.isBasicEd
                  ? 'Basic Ed weights — written work 30% · performance task 50% · quarterly assessment 20%.'
                  : 'College carries a single final grade.'
              }
            >
              <Select
                value={draft.component}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    component: event.target.value as GradeComponent,
                  }))
                }
              >
                {componentOptions.map((component) => (
                  <option key={component} value={component}>
                    {COMPONENT_LABELS[component] ?? component}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Total points" required>
              <Input
                type="number"
                min={1}
                max={10000}
                step="0.5"
                value={draft.maxScore}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, maxScore: event.target.value }))
                }
              />
            </Field>
            <Field label="How they answer" required>
              <Select
                value={draft.submissionMode}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    submissionMode: event.target.value as SubmissionMode,
                  }))
                }
              >
                {SUBMISSION_MODES.filter(
                  // Questions and a typed response only make sense online.
                  (mode) => mode !== 'ONLINE' || draft.kind === 'QUIZ',
                ).map((mode) => (
                  <option key={mode} value={mode}>
                    {MODE_LABELS[mode]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Opens" hint="Leave blank to open as soon as you publish.">
              <Input
                type="datetime-local"
                value={draft.availableFrom}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, availableFrom: event.target.value }))
                }
              />
            </Field>
            <Field label="Deadline" hint="After this a submission is late.">
              <Input
                type="datetime-local"
                value={draft.dueAt}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, dueAt: event.target.value }))
                }
              />
            </Field>
            <Field label="Hard close" hint="Optional. Nothing is accepted after this.">
              <Input
                type="datetime-local"
                value={draft.closesAt}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, closesAt: event.target.value }))
                }
              />
            </Field>
          </div>

          {draft.kind === 'QUIZ' && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Time limit (minutes)" hint="Measured by the server from the moment they start.">
                <Input
                  type="number"
                  min={1}
                  max={600}
                  value={draft.timeLimitMinutes}
                  placeholder="30"
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, timeLimitMinutes: event.target.value }))
                  }
                />
              </Field>
              <Field label="Attempts allowed">
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={draft.maxAttempts}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, maxAttempts: event.target.value }))
                  }
                />
              </Field>
              <Field label="Skip the hardest first?"
                hint={draft.randomizeOptions ? 'Choice order is shuffled per learner.' : 'Everyone sees the same order.'}
              >
                <label className="flex h-10 items-center gap-2.5 text-[14px] text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-hairline accent-[color:var(--accent,#0071e3)]"
                    checked={draft.randomizeOptions}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, randomizeOptions: event.target.checked }))
                    }
                  />
                  Shuffle the choices
                </label>
              </Field>
            </div>
          )}

          <div className="rounded-xl border border-hairline bg-surface/50 p-4">
            <p className="mb-3 text-[13px] font-medium text-ink">Deadline policy</p>
            <div className="space-y-3">
              <label className="flex items-start gap-2.5 text-[14px] text-ink">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-hairline"
                  checked={draft.allowLate}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, allowLate: event.target.checked }))
                  }
                />
                <span>
                  Accept late work
                  <span className="mt-0.5 block text-[12px] text-ink-3">
                    Decided here once, so you are not making the same judgement call at grading time.
                  </span>
                </span>
              </label>
              {draft.allowLate && (
                <Field label="Late penalty (%)" className="max-w-[200px]">
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.latePenaltyPercent}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        latePenaltyPercent: event.target.value,
                      }))
                    }
                  />
                </Field>
              )}
              <label className="flex items-start gap-2.5 text-[14px] text-ink">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-hairline"
                  checked={draft.closesHard}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, closesHard: event.target.checked }))
                  }
                />
                <span>
                  Close hard at the deadline
                  <span className="mt-0.5 block text-[12px] text-ink-3">
                    Overrides the late policy — the deadline becomes an absolute cut-off.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-[14px] text-ink">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-hairline"
                  checked={draft.allowResubmit}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, allowResubmit: event.target.checked }))
                  }
                />
                <span>
                  Let learners hand in again
                  <span className="mt-0.5 block text-[12px] text-ink-3">
                    Each attempt is kept — nothing is overwritten.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}

/* ----------------------------------- row ----------------------------------- */

function TaskRow({ task }: { task: TaskListRow }) {
  const marked = Math.max(0, task.enrolled - task.excused);
  const percent = marked > 0 ? Math.round((task.submitted / marked) * 100) : 0;
  const visible = task.status === 'PUBLISHED';

  return (
    <TR>
      <TD>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/faculty/tasks/${task.id}`}
            className="font-medium text-ink hover:text-accent"
          >
            {task.title}
          </Link>
          <KindBadge kind={task.kind} />
          {task.status !== 'PUBLISHED' && <TaskStatusBadge status={task.status} />}
          {task.questionCount > 0 && (
            <Badge tone="gray">
              {task.questionCount} question{task.questionCount === 1 ? '' : 's'}
            </Badge>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <TaskMeta
            subjectCode={task.subjectCode}
            sectionName={task.sectionName}
            termCode={task.termCode}
          />
          <ModeBadge mode={task.submissionMode} />
          {task.timeLimitMinutes ? (
            <Badge tone="purple">{task.timeLimitMinutes} min</Badge>
          ) : null}
        </div>
      </TD>
      <TD>
        <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
      </TD>
      <TD>
        {visible ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <ProgressBar value={percent} className="w-20" />
              <span className="text-[13px] tabular-nums text-ink-2">
                {task.submitted}/{marked}
              </span>
            </div>
            {task.missing > 0 && (
              <span className="text-[12px] text-danger">
                {task.missing} not in
              </span>
            )}
          </div>
        ) : (
          <span className="text-[13px] text-ink-3">
            {task.status === 'DRAFT' ? 'Not published' : 'Archived'}
          </span>
        )}
      </TD>
      <TD align="center">
        {visible && task.toGrade > 0 ? (
          <Link
            href={`/faculty/tasks/${task.id}/grading`}
            className="font-semibold text-accent tabular-nums hover:underline"
          >
            {task.toGrade}
          </Link>
        ) : (
          <span className="text-ink-3 tabular-nums">—</span>
        )}
      </TD>
      <TD align="right">
        {trim(task.maxScore)}
        <span className="ml-1 text-[12px] text-ink-3">{COMPONENT_LABELS[task.component] ?? task.component}</span>
      </TD>
      <TD align="right">
        <Link href={`/faculty/tasks/${task.id}`} aria-label={`Open ${task.title}`}>
          <Icon name="chevronRight" className="h-4 w-4 text-ink-3" />
        </Link>
      </TD>
    </TR>
  );
}

/** Re-exported for the overview strip, which reuses the same formatting. */
export { formatDateTime };
