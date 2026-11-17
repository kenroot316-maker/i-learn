'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Avatar,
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
  Toggle,
} from '@/components/ui';
import { api, apiText, downloadText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  CountStrip,
  Deadline,
  KindBadge,
  ModeBadge,
  SubmissionBadge,
  TaskMeta,
  TaskStatusBadge,
  fromDateTimeInput,
  toDateTimeInput,
  trim,
} from '@/components/tasks/bits';
import {
  AUTO_GRADED_TYPES,
  QUESTION_TYPE_LABELS,
  SUBMISSION_MODES,
  type AnalyticsPayload,
  type BoardCounts,
  type BoardPayload,
  type BoardRow,
  type BulkRemindContact,
  type BulkResult,
  type PushPreviewPayload,
  type TaskDetail,
  type TaskDetailPayload,
} from '@/components/tasks/types';
import { COMPONENT_LABELS, type GradeComponent } from '@/components/faculty/types';

/**
 * /faculty/tasks/[id] — the submission board.
 *
 * This is the screen the module exists for. Everything a teacher needs about one
 * task is on it without a second click: the counts, the roster with who is in and
 * who is not, the deadline policy, and the one button that sends the scores to
 * the gradebook.
 *
 * The roster is the *section's enrolment*, not the submission rows — so a learner
 * who has never opened the task is listed and counted, rather than silently
 * absent from the arithmetic. The API builds it that way; this page must not
 * undo it by filtering.
 */

/**
 * The filters the API accepts — `BOARD_FILTERS` in the controller is exactly
 * these five. "Excused" is deliberately not one of them, because being excused
 * is a property of a row rather than a view of the class; it is offered below as
 * a client-side pass over the full board.
 */
type BoardFilter = 'all' | 'submitted' | 'missing' | 'late' | 'ungraded';
type BoardView = BoardFilter | 'excused';

interface SettingsDraft {
  title: string;
  instructions: string;
  component: GradeComponent;
  submissionMode: string;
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

const EMPTY_COUNTS: BoardCounts = {
  total: 0,
  submitted: 0,
  missing: 0,
  late: 0,
  graded: 0,
  ungraded: 0,
  excused: 0,
};

export function TaskBoard({ taskId }: { taskId: string }) {
  const router = useRouter();
  const { hasFeature } = useSession();
  const analyticsOn = hasFeature('tasks.analytics');

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [view, setView] = useState<BoardView>('all');
  const [loading, setLoading] = useState(true);
  const [boardLoading, setBoardLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState<SettingsDraft | null>(null);
  const [confirming, setConfirming] = useState<'publish' | 'archive' | null>(null);
  const [pushing, setPushing] = useState<PushPreviewPayload | null>(null);
  const [pushDrop, setPushDrop] = useState(false);
  const [overrideFor, setOverrideFor] = useState<BoardRow | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendDate, setExtendDate] = useState('');
  const [reminders, setReminders] = useState<BulkRemindContact[] | null>(null);
  const [reminderPosted, setReminderPosted] = useState(false);
  const [remindNotify, setRemindNotify] = useState(false);

  /* --------------------------------- loading -------------------------------- */

  const loadBoard = useCallback(async (id: string, which: BoardView) => {
    setBoardLoading(true);
    try {
      // "excused" is not a server filter, so it reads the full board and the
      // narrowing happens below. Everything else the server filters, which is
      // where the section roster already is.
      const query = which === 'all' || which === 'excused' ? '' : `?status=${which}`;
      setBoard(await api<BoardPayload>(`/tasks/${id}/board${query}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBoardLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<TaskDetailPayload>(`/tasks/${taskId}`);
        if (!cancelled) setTask(payload.task);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  useEffect(() => {
    void loadBoard(taskId, view);
    setSelected(new Set());
  }, [taskId, view, loadBoard]);

  /** The task and the board together — a transition changes both. */
  const refresh = useCallback(async () => {
    const [detail] = await Promise.all([
      api<TaskDetailPayload>(`/tasks/${taskId}`),
      loadBoard(taskId, view),
    ]);
    setTask(detail.task);
  }, [taskId, view, loadBoard]);

  const rows = board?.rows ?? [];
  const visibleRows = view === 'excused' ? rows.filter((row) => row.excused) : rows;
  const counts = board?.counts ?? EMPTY_COUNTS;

  /* --------------------------------- actions -------------------------------- */

  async function transition(kind: 'publish' | 'archive' | 'unarchive') {
    setBusy(kind);
    setError(null);
    setNote(null);
    try {
      await api(`/tasks/${taskId}/${kind}`, { method: 'POST' });
      setConfirming(null);
      await refresh();
      setNote(
        kind === 'publish'
          ? 'Published. Learners in this section can see it from its opening time.'
          : kind === 'archive'
            ? 'Archived. It is out of the way, but its submissions and scores are kept.'
            : 'Unarchived — it is back to being a draft.',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function duplicate() {
    setBusy('duplicate');
    setError(null);
    try {
      // Answers with the copy's id and status only, so the new draft is opened
      // by id rather than by guessing where it landed in the list.
      const copy = await api<{ id: string; status: string }>(`/tasks/${taskId}/duplicate`, {
        method: 'POST',
      });
      router.push(`/faculty/tasks/${copy.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  function openSettings() {
    if (!task) return;
    setSettings({
      title: task.title,
      instructions: task.instructions ?? '',
      component: task.component,
      submissionMode: task.submissionMode,
      availableFrom: toDateTimeInput(task.availableFrom),
      dueAt: toDateTimeInput(task.dueAt),
      closesAt: toDateTimeInput(task.closesAt),
      timeLimitMinutes: task.timeLimitMinutes ? String(task.timeLimitMinutes) : '',
      allowLate: task.allowLate,
      latePenaltyPercent:
        task.latePenaltyPercent === null ? '10' : String(task.latePenaltyPercent),
      closesHard: task.closesHard,
      maxAttempts: String(task.maxAttempts),
      allowResubmit: task.allowResubmit,
      randomizeOptions: task.randomizeOptions,
      maxScore: String(task.maxScore),
    });
    setEditing(true);
  }

  async function saveSettings() {
    if (!settings) return;
    setBusy('settings');
    setError(null);
    try {
      await api(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: settings.title.trim(),
          instructions: settings.instructions.trim(),
          component: settings.component,
          submissionMode: settings.submissionMode,
          availableFrom: fromDateTimeInput(settings.availableFrom),
          dueAt: fromDateTimeInput(settings.dueAt),
          closesAt: fromDateTimeInput(settings.closesAt),
          timeLimitMinutes: settings.timeLimitMinutes ? Number(settings.timeLimitMinutes) : null,
          allowLate: settings.allowLate,
          latePenaltyPercent: settings.allowLate ? Number(settings.latePenaltyPercent) : null,
          closesHard: settings.closesHard,
          maxAttempts: Number(settings.maxAttempts) || 1,
          allowResubmit: settings.allowResubmit,
          randomizeOptions: settings.randomizeOptions,
          maxScore: Number(settings.maxScore),
        }),
      });
      setEditing(false);
      await refresh();
      setNote('Settings saved.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function bulk(
    action: 'extend' | 'excuse' | 'record-paper' | 'remind',
    extra: { extendedDueAt?: string | null; notifyCampus?: boolean } = {},
  ) {
    const studentIds = [...selected];
    setBusy(action);
    setError(null);
    setNote(null);
    try {
      const result = await api<BulkResult>(`/tasks/${taskId}/bulk`, {
        method: 'POST',
        body: JSON.stringify({ action, studentIds, ...extra }),
      });
      // `remind` is the odd one out: it changes nothing and answers with the
      // people to contact, so it opens a list rather than reporting a count.
      if (result.action === 'remind') {
        setReminders(result.contact);
        setReminderPosted(Boolean(result.announcementId));
        return;
      }
      await loadBoard(taskId, view);
      setSelected(new Set());
      setExtendOpen(false);
      setNote(
        result.action === 'extend'
          ? `Deadline extended for ${result.applied} learner${result.applied === 1 ? '' : 's'}.`
          : result.action === 'excuse'
            ? `${result.applied} learner${result.applied === 1 ? '' : 's'} excused — they leave the denominator.`
            : `Recorded a paper submission for ${result.applied} learner${
                result.applied === 1 ? '' : 's'
              }${result.skipped ? `, ${result.skipped} already in` : ''}.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function saveOverride(due: string, extra: string, excused: boolean, noteText: string) {
    if (!overrideFor) return;
    setBusy('override');
    setError(null);
    try {
      await api(`/tasks/${taskId}/students/${overrideFor.studentId}/override`, {
        method: 'POST',
        body: JSON.stringify({
          extendedDueAt: fromDateTimeInput(due),
          extraMinutes: extra ? Number(extra) : null,
          excused,
          note: noteText.trim() || null,
        }),
      });
      setOverrideFor(null);
      await refresh();
      setNote('Accommodation saved.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function clearOverride() {
    if (!overrideFor) return;
    setBusy('override');
    try {
      await api(`/tasks/${taskId}/students/${overrideFor.studentId}/override`, {
        method: 'DELETE',
      });
      setOverrideFor(null);
      await refresh();
      setNote('Accommodation removed — the task default applies again.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadPush(dropLowest: boolean) {
    setBusy('preview');
    setError(null);
    try {
      setPushing(
        await api<PushPreviewPayload>(`/tasks/${taskId}/push-preview?dropLowest=${dropLowest}`),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function confirmPush() {
    setBusy('push');
    setError(null);
    try {
      const result = await api<{ updated: number; component: string; skipped: number }>(
        `/tasks/${taskId}/push-to-gradebook`,
        { method: 'POST', body: JSON.stringify({ dropLowest: pushDrop }) },
      );
      setPushing(null);
      setNote(
        `Saved to the class record — ${result.updated} ${
          COMPONENT_LABELS[result.component] ?? result.component
        } row${result.updated === 1 ? '' : 's'} updated${
          result.skipped ? `, ${result.skipped} skipped` : ''
        }.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function exportCsv() {
    setBusy('csv');
    setError(null);
    try {
      const csv = await apiText(`/tasks/${taskId}/board.csv`);
      downloadText(`${task?.title ?? 'submissions'}.csv`, csv);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function openAnalytics() {
    setBusy('analytics');
    setError(null);
    try {
      setAnalytics(await api<AnalyticsPayload>(`/tasks/${taskId}/analytics`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Task" sub="Loading…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (!task) {
    return (
      <>
        <PageHeader title="Task" />
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="Task not found"
            body="It may belong to another teacher's class, or to another campus."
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
          </div>
        )}
      </>
    );
  }

  const manual = task.questions.filter(
    (question) => !AUTO_GRADED_TYPES.includes(question.type),
  ).length;
  const allSelected =
    visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.studentId));

  return (
    <>
      <PageHeader
        title={task.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <TaskMeta
              subjectCode={task.subjectCode}
              sectionName={task.sectionName}
              termCode={task.termCode ?? ''}
            />
            <KindBadge kind={task.kind} />
            <Badge tone="gray">{COMPONENT_LABELS[task.component] ?? task.component}</Badge>
            <ModeBadge mode={task.submissionMode} />
            <TaskStatusBadge status={task.status} />
          </span>
        }
        actions={
          <>
            <Link href="/faculty/tasks">
              <Button variant="ghost" size="sm">
                <Icon name="arrowLeft" className="h-4 w-4" />
                All tasks
              </Button>
            </Link>
            <Button variant="secondary" size="sm" onClick={exportCsv} loading={busy === 'csv'}>
              <Icon name="download" className="h-4 w-4" />
              CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={openSettings}>
              <Icon name="pencil" className="h-4 w-4" />
              Settings
            </Button>
            {task.status !== 'ARCHIVED' && (
              <Link href={`/faculty/tasks/${taskId}/questions`}>
                <Button variant="secondary" size="sm">
                  <Icon name="target" className="h-4 w-4" />
                  Questions
                  {task.questions.length > 0 && (
                    <span className="ml-1 text-ink-3">{task.questions.length}</span>
                  )}
                </Button>
              </Link>
            )}
            {counts.ungraded > 0 && (
              <Link href={`/faculty/tasks/${taskId}/grading`}>
                <Button size="sm">
                  <Icon name="inbox" className="h-4 w-4" />
                  Grade {counts.ungraded}
                </Button>
              </Link>
            )}
          </>
        }
      />

      {/* The status line: one action, and the reason for it. */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {task.status === 'DRAFT' && (
          <Button loading={busy === 'publish'} onClick={() => setConfirming('publish')}>
            <Icon name="send" className="h-4 w-4" />
            Publish to the class
          </Button>
        )}
        {task.status === 'PUBLISHED' && (
          <Button variant="secondary" onClick={() => setConfirming('archive')}>
            <Icon name="inbox" className="h-4 w-4" />
            Archive
          </Button>
        )}
        {task.status === 'ARCHIVED' && (
          <Button
            variant="secondary"
            loading={busy === 'unarchive'}
            onClick={() => transition('unarchive')}
          >
            <Icon name="refresh" className="h-4 w-4" />
            Unarchive
          </Button>
        )}
        <Button
          variant="ghost"
          loading={busy === 'duplicate'}
          onClick={duplicate}
          title="Copy this task's settings and questions into a new draft"
        >
          <Icon name="clipboard" className="h-4 w-4" />
          Duplicate
        </Button>
        {analyticsOn && task.questions.length > 0 && (
          <Button variant="ghost" loading={busy === 'analytics'} onClick={openAnalytics}>
            <Icon name="chartBar" className="h-4 w-4" />
            Question analysis
          </Button>
        )}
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Not submitted"
          value={counts.missing}
          icon="alertCircle"
          hint={counts.missing === 0 ? 'Everyone is in' : 'Listed below — chase or excuse them'}
        />
        <StatCard
          label="To grade"
          value={counts.ungraded}
          icon="inbox"
          hint={
            manual > 0
              ? `${manual} written question${manual === 1 ? '' : 's'} to read`
              : 'Nothing needs a human'
          }
        />
        <StatCard
          label="Late"
          value={counts.late}
          icon="clock"
          hint={task.allowLate ? `Penalty ${task.latePenaltyPercent ?? 0}%` : 'Late work refused'}
        />
        <StatCard
          label="Excused"
          value={counts.excused}
          icon="checkCircle"
          hint="Left out of the class average"
        />
      </div>

      <Card className="mt-5">
        <CardHeader
          title="Deadline and policy"
          sub={<Deadline dueAt={task.dueAt} closesAt={task.closesAt} />}
          action={
            <Button variant="ghost" size="sm" onClick={openSettings}>
              Edit
            </Button>
          }
        />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 pb-5 text-[13px] text-ink-2">
          <Policy
            on={task.allowLate}
            label={
              task.allowLate
                ? `Late accepted, ${task.latePenaltyPercent ?? 0}% off`
                : 'Late work refused'
            }
          />
          <Policy
            on={task.closesHard}
            label={task.closesHard ? 'Hard close at the deadline' : 'No hard close'}
          />
          <Policy
            on={task.allowResubmit}
            label={task.allowResubmit ? 'Resubmission allowed' : 'One submission'}
          />
          {task.timeLimitMinutes ? (
            <span className="inline-flex items-center gap-1.5">
              <Icon name="timer" className="h-4 w-4 text-ink-3" />
              {task.timeLimitMinutes} minute limit, {task.maxAttempts} attempt
              {task.maxAttempts === 1 ? '' : 's'}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5">
            <Icon name="target" className="h-4 w-4 text-ink-3" />
            {trim(task.maxScore)} points
          </span>
          {task.overrideCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Icon name="idCard" className="h-4 w-4 text-ink-3" />
              {task.overrideCount} accommodation{task.overrideCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </Card>

      {/* ------------------------------ the roster ------------------------------ */}

      <Card className="mt-5">
        <CardHeader
          title="Submission board"
          sub={<CountStrip counts={counts} />}
          action={
            <Button
              variant="secondary"
              size="sm"
              loading={busy === 'preview'}
              onClick={() => loadPush(pushDrop)}
            >
              <Icon name="chartBar" className="h-4 w-4" />
              Save to class record
            </Button>
          }
        />

        <div className="flex flex-wrap items-center gap-3 px-5 pb-4">
          <Tabs<BoardView>
            value={view}
            onChange={setView}
            tabs={[
              { value: 'all', label: `All ${counts.total}` },
              { value: 'submitted', label: `In ${counts.submitted}` },
              { value: 'missing', label: `Missing ${counts.missing}` },
              { value: 'late', label: `Late ${counts.late}` },
              { value: 'ungraded', label: `To grade ${counts.ungraded}` },
              ...(counts.excused > 0
                ? [{ value: 'excused' as BoardView, label: `Excused ${counts.excused}` }]
                : []),
            ]}
          />
          <span className="text-[12px] text-ink-3">
            {boardLoading ? 'Loading…' : `${visibleRows.length} shown`}
          </span>
        </div>

        {/* Bulk actions appear only with a selection, so the default screen is calm. */}
        {selected.size > 0 && (
          <div className="mx-5 mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3">
            <span className="text-[13px] font-medium text-ink">{selected.size} selected</span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'remind'}
                onClick={() => bulk('remind', { notifyCampus: remindNotify })}
              >
                <Icon name="bell" className="h-4 w-4" />
                Remind
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setExtendOpen(true)}>
                <Icon name="calendar" className="h-4 w-4" />
                Extend
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'record-paper'}
                disabled={task.submissionMode !== 'PAPER'}
                title={
                  task.submissionMode === 'PAPER'
                    ? undefined
                    : 'Only a paper task can be ticked off by hand'
                }
                onClick={() => bulk('record-paper')}
              >
                <Icon name="checkCircle" className="h-4 w-4" />
                Recorded on paper
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'excuse'}
                onClick={() => bulk('excuse')}
              >
                <Icon name="shield" className="h-4 w-4" />
                Excuse
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {visibleRows.length === 0 ? (
          <EmptyState
            icon={view === 'missing' ? 'checkCircle' : 'users'}
            title={view === 'missing' ? 'Everyone has submitted' : 'Nobody here'}
            body={
              view === 'missing'
                ? 'Nothing is outstanding on this task.'
                : 'Learners appear once the registrar enrols them in this section.'
            }
          />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH className="w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      className="h-4 w-4 rounded border-hairline"
                      checked={allSelected}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? new Set(visibleRows.map((row) => row.studentId))
                            : new Set(),
                        )
                      }
                    />
                  </TH>
                  <TH>Learner</TH>
                  <TH>Status</TH>
                  <TH>Handed in</TH>
                  <TH align="center">Answered</TH>
                  <TH align="right">Score</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {visibleRows.map((row) => (
                  <BoardRowView
                    key={row.studentId}
                    row={row}
                    questionCount={task.questions.length}
                    maxScore={task.maxScore}
                    submissionMode={task.submissionMode}
                    checked={selected.has(row.studentId)}
                    onToggle={() =>
                      setSelected((current) => {
                        const next = new Set(current);
                        if (next.has(row.studentId)) next.delete(row.studentId);
                        else next.add(row.studentId);
                        return next;
                      })
                    }
                    onOverride={() => setOverrideFor(row)}
                  />
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      {/* ------------------------------ edit modal ------------------------------ */}

      <Modal
        open={editing && settings !== null}
        onClose={() => setEditing(false)}
        title="Task settings"
        sub="Changing the deadline never rewrites a submission's stored lateness — that was decided when it was handed in."
        width="max-w-2xl"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setEditing(false)}
              disabled={busy === 'settings'}
            >
              Cancel
            </Button>
            <Button loading={busy === 'settings'} onClick={saveSettings}>
              Save changes
            </Button>
          </>
        }
      >
        {settings && (
          <div className="space-y-4">
            <Field label="Title" required>
              <Input
                value={settings.title}
                maxLength={200}
                onChange={(event) =>
                  setSettings((current) =>
                    current ? { ...current, title: event.target.value } : current,
                  )
                }
              />
            </Field>
            <Field label="Instructions">
              <Textarea
                value={settings.instructions}
                maxLength={8000}
                onChange={(event) =>
                  setSettings((current) =>
                    current ? { ...current, instructions: event.target.value } : current,
                  )
                }
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Total points"
                hint={
                  settings.submissionMode === 'ONLINE'
                    ? 'An online task takes its total from its questions.'
                    : undefined
                }
              >
                <Input
                  type="number"
                  min={1}
                  max={10000}
                  value={settings.maxScore}
                  disabled={settings.submissionMode === 'ONLINE'}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, maxScore: event.target.value } : current,
                    )
                  }
                />
              </Field>
              <Field label="Counts toward">
                <Select
                  value={settings.component}
                  onChange={(event) =>
                    setSettings((current) =>
                      current
                        ? { ...current, component: event.target.value as GradeComponent }
                        : current,
                    )
                  }
                >
                  {(['WW', 'PT', 'QA', 'FINAL'] as GradeComponent[]).map((component) => (
                    <option key={component} value={component}>
                      {COMPONENT_LABELS[component] ?? component}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="How they answer">
                <Select
                  value={settings.submissionMode}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, submissionMode: event.target.value } : current,
                    )
                  }
                >
                  {SUBMISSION_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Opens">
                <Input
                  type="datetime-local"
                  value={settings.availableFrom}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, availableFrom: event.target.value } : current,
                    )
                  }
                />
              </Field>
              <Field label="Deadline">
                <Input
                  type="datetime-local"
                  value={settings.dueAt}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, dueAt: event.target.value } : current,
                    )
                  }
                />
              </Field>
              <Field label="Hard close" hint="Blank means it never closes on its own.">
                <Input
                  type="datetime-local"
                  value={settings.closesAt}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, closesAt: event.target.value } : current,
                    )
                  }
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Time limit (minutes)">
                <Input
                  type="number"
                  min={1}
                  max={600}
                  value={settings.timeLimitMinutes}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, timeLimitMinutes: event.target.value } : current,
                    )
                  }
                />
              </Field>
              <Field label="Attempts">
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={settings.maxAttempts}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, maxAttempts: event.target.value } : current,
                    )
                  }
                />
              </Field>
              <Field label="Late penalty (%)">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.latePenaltyPercent}
                  disabled={!settings.allowLate}
                  onChange={(event) =>
                    setSettings((current) =>
                      current ? { ...current, latePenaltyPercent: event.target.value } : current,
                    )
                  }
                />
              </Field>
            </div>
            <div className="grid gap-3 rounded-xl border border-hairline bg-surface/50 p-4 sm:grid-cols-2">
              <Labelled
                label="Accept late work"
                checked={settings.allowLate}
                onChange={(next) =>
                  setSettings((current) => (current ? { ...current, allowLate: next } : current))
                }
              />
              <Labelled
                label="Hard close at the deadline"
                checked={settings.closesHard}
                onChange={(next) =>
                  setSettings((current) => (current ? { ...current, closesHard: next } : current))
                }
              />
              <Labelled
                label="Allow resubmission"
                checked={settings.allowResubmit}
                onChange={(next) =>
                  setSettings((current) =>
                    current ? { ...current, allowResubmit: next } : current,
                  )
                }
              />
              <Labelled
                label="Shuffle choices"
                checked={settings.randomizeOptions}
                onChange={(next) =>
                  setSettings((current) =>
                    current ? { ...current, randomizeOptions: next } : current,
                  )
                }
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ------------------------------ overrides ------------------------------- */}

      <OverrideModal
        row={overrideFor}
        busy={busy === 'override'}
        onClose={() => setOverrideFor(null)}
        onSave={saveOverride}
        onClear={clearOverride}
      />

      {/* -------------------------------- publish ------------------------------- */}

      <Modal
        open={confirming === 'publish'}
        onClose={() => setConfirming(null)}
        title="Publish this task?"
        sub="Learners see it from its opening time."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirming(null)}
              disabled={busy === 'publish'}
            >
              Cancel
            </Button>
            <Button loading={busy === 'publish'} onClick={() => transition('publish')}>
              Publish
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px] text-ink-2">
          <p>
            It appears in the to-do list of every learner enrolled in{' '}
            <strong className="font-medium text-ink">{task.sectionName}</strong>
            {task.availableFrom ? ` from ${formatDateTime(task.availableFrom)}` : ' straight away'}.
          </p>
          {task.maxScore <= 0 && (
            <p className="text-danger">
              This task is worth {trim(task.maxScore)} points — set a total before publishing.
            </p>
          )}
          {task.submissionMode === 'ONLINE' && task.questions.length === 0 && (
            <p className="text-danger">
              An online task needs at least one question, and the API will refuse this one. Add a
              question first.
            </p>
          )}
          {task.submissionMode !== 'ONLINE' && <p>{modeSentence(task.submissionMode)}</p>}
        </div>
      </Modal>

      {/* -------------------------------- archive ------------------------------- */}

      <Modal
        open={confirming === 'archive'}
        onClose={() => setConfirming(null)}
        title="Archive this task?"
        sub="It leaves the active workspace; nothing about it is destroyed."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirming(null)}
              disabled={busy === 'archive'}
            >
              Cancel
            </Button>
            <Button loading={busy === 'archive'} onClick={() => transition('archive')}>
              Archive
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          Every submission, mark and accommodation is kept, and each learner&rsquo;s record of their
          own work stays intact. An archived task cannot then be deleted: a task whose scores have
          reached the gradebook cannot be destroyed without invalidating a grade, so the API refuses
          it. Unarchiving puts it back to a draft.
        </p>
      </Modal>

      {/* -------------------------------- bulk extend --------------------------- */}

      <Modal
        open={extendOpen}
        onClose={() => setExtendOpen(false)}
        title="Extend the deadline"
        sub={`For ${selected.size} selected learner${selected.size === 1 ? '' : 's'}`}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setExtendOpen(false)}
              disabled={busy === 'extend'}
            >
              Cancel
            </Button>
            <Button
              loading={busy === 'extend'}
              disabled={!extendDate}
              onClick={() => bulk('extend', { extendedDueAt: fromDateTimeInput(extendDate) })}
            >
              Extend
            </Button>
          </>
        }
      >
        <Field
          label="New deadline"
          required
          hint="Only the selected learners get this date; everybody else keeps the task's own."
        >
          <Input
            type="datetime-local"
            value={extendDate}
            onChange={(event) => setExtendDate(event.target.value)}
          />
        </Field>
      </Modal>

      {/* ---------------------------- remind contact list ------------------------ */}

      <Modal
        open={reminders !== null}
        onClose={() => setReminders(null)}
        title="Who to remind"
        sub={
          reminders
            ? `${reminders.length} learner${reminders.length === 1 ? '' : 's'} still to hand this in`
            : undefined
        }
        width="max-w-xl"
        footer={
          <Button variant="secondary" onClick={() => setReminders(null)}>
            Done
          </Button>
        }
      >
        <div className="space-y-4">
          {/* Said plainly rather than implied: this product has no per-class
              message channel, so "remind" means "here is the list". */}
          <p className="text-[13px] text-ink-2">
            This portal has no per-class message channel, so the system has nothing to send on its
            own. These are the learners with work outstanding, and the guardian address on record.
          </p>
          {reminderPosted && (
            <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
              <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>A campus-wide announcement was posted for this task.</span>
            </div>
          )}
          {reminders && reminders.length > 0 ? (
            <ul className="divide-y divide-hairline rounded-xl border border-hairline">
              {reminders.map((contact) => (
                <li
                  key={contact.studentId}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="truncate text-[14px] text-ink">{contact.name}</span>
                  <span className="shrink-0 text-[12px] text-ink-3">
                    {contact.guardianEmail ?? 'No address on record'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-2">Nobody is outstanding — nothing to send.</p>
          )}
        </div>
      </Modal>

      {/* ---------------------------- gradebook preview -------------------------- */}

      <Modal
        open={pushing !== null}
        onClose={() => setPushing(null)}
        title="Save to the class record"
        sub={
          pushing
            ? `${COMPONENT_LABELS[pushing.component] ?? pushing.component} · ${pushing.subjectCode} · ${pushing.sectionName} · ${pushing.termCode}`
            : undefined
        }
        width="max-w-3xl"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setPushing(null)}
              disabled={busy === 'push'}
            >
              Cancel
            </Button>
            <Button
              loading={busy === 'push'}
              disabled={pushing?.locked.locked}
              onClick={confirmPush}
              title={
                pushing?.locked.locked
                  ? 'The term is locked — unlock it in the class record first'
                  : undefined
              }
            >
              Update class record
            </Button>
          </>
        }
      >
        {pushing && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-surface/50 px-4 py-3">
              <Toggle
                checked={pushDrop}
                label="Drop the lowest score"
                onChange={(next) => {
                  setPushDrop(next);
                  // The aggregate belongs to the server, so changing the option
                  // asks it again rather than recomputing here — which means the
                  // dialog closes for the round trip. That is honest about there
                  // being one.
                  setPushing(null);
                  void loadPush(next);
                }}
              />
              <span className="text-[13px] text-ink-2">Drop the lowest score</span>
              <span className="ml-auto text-[12px] text-ink-3">
                {pushing.includedTasks} task{pushing.includedTasks === 1 ? '' : 's'} counted from
                this class
              </span>
            </div>

            {pushing.locked.locked && (
              <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
                <Icon name="lock" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  This term is locked
                  {pushing.locked.lockedAt
                    ? ` — it was locked on ${formatDateTime(pushing.locked.lockedAt)}`
                    : ''}
                  . Unlock it in the class record first — saving is refused while the term is
                  locked.
                </span>
              </div>
            )}

            <p className="text-[13px] text-ink-2">
              Only marked work counts, on both sides of the fraction — a task nobody has graded
              contributes neither its score nor its points, so learners can have different
              denominators. This writes the combined score onto the class record row that already
              exists for each learner; it never creates a new one.
            </p>

            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Learner</TH>
                    <TH align="center">Counted</TH>
                    <TH align="right">Score</TH>
                    <TH align="right">Percent</TH>
                    <TH>Not counted</TH>
                  </TR>
                </THead>
                <TBody>
                  {pushing.students.map((student) => (
                    <TR key={student.studentId}>
                      <TD>{student.name}</TD>
                      <TD align="center">{student.counted.length}</TD>
                      <TD align="right">
                        {trim(student.rawScore)} / {trim(student.baseScore)}
                      </TD>
                      <TD align="right">
                        {student.percent === null ? '—' : `${trim(student.percent)}%`}
                      </TD>
                      <TD className="text-[12px] text-ink-3">
                        {student.excluded.length === 0
                          ? '—'
                          : student.excluded
                              .map((row) => `${row.title} (${row.reason})`)
                              .join(', ')}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          </div>
        )}
      </Modal>

      {/* -------------------------------- analytics ----------------------------- */}

      <Modal
        open={analytics !== null}
        onClose={() => setAnalytics(null)}
        title="Question analysis"
        sub={
          analytics
            ? `${analytics.graded} marked · average ${
                analytics.average === null ? '—' : trim(analytics.average)
              } of ${trim(analytics.task.maxScore)}`
            : undefined
        }
        width="max-w-3xl"
        footer={
          <Button variant="secondary" onClick={() => setAnalytics(null)}>
            Close
          </Button>
        }
      >
        {analytics && (
          <div className="space-y-5">
            {analytics.difficulty.length === 0 ? (
              <p className="text-[13px] text-ink-2">
                This task has no questions — its scores were marked by hand.
              </p>
            ) : (
              <div className="space-y-3">
                {analytics.difficulty.map((row) => (
                  <div key={row.questionId} className="rounded-xl border border-hairline p-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-[14px] text-ink">
                        <span className="mr-2 text-ink-3 tabular-nums">{row.order}.</span>
                        {row.prompt}
                      </p>
                      <Badge
                        tone={
                          row.correctRate === null
                            ? 'gray'
                            : row.correctRate >= 70
                              ? 'green'
                              : row.correctRate >= 40
                                ? 'amber'
                                : 'red'
                        }
                      >
                        {row.correctRate === null
                          ? 'Not marked yet'
                          : `${trim(row.correctRate)}% correct`}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
                      <span>{QUESTION_TYPE_LABELS[row.type]}</span>
                      <span>
                        {row.correct} of {row.answered} answered correctly
                      </span>
                      <span>
                        average {trim(row.averageAwarded)} of {trim(row.points)}
                      </span>
                    </div>
                    {row.flag && (
                      <p className="mt-2 flex items-start gap-1.5 text-[12px] text-ink-2">
                        <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {row.flag}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {analytics.graded > 0 && (
              <div>
                <p className="mb-2 text-[13px] font-medium text-ink">Score distribution</p>
                <div className="space-y-1.5">
                  {analytics.distribution.map((bucket) => (
                    <div key={bucket.label} className="flex items-center gap-3">
                      <span className="w-20 shrink-0 text-[12px] text-ink-3 tabular-nums">
                        {bucket.label}
                      </span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface">
                        <span
                          className="block h-full rounded-full bg-ink"
                          style={{
                            width: `${Math.round((bucket.count / analytics.graded) * 100)}%`,
                          }}
                        />
                      </span>
                      <span className="w-6 shrink-0 text-right text-[12px] text-ink-2 tabular-nums">
                        {bucket.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

/* --------------------------------- pieces ---------------------------------- */

/** The publish confirmation says what the learner will actually do. */
function modeSentence(mode: string): string {
  switch (mode) {
    case 'PAPER':
      return 'Learners hand this in on paper — tick them off from the board as you collect it.';
    case 'FILE':
      return 'Learners upload their work through the portal.';
    case 'TEXT':
      return 'Learners write their response on screen.';
    case 'NONE':
      return 'Nothing is collected through the portal — this is a note for the class.';
    default:
      return '';
  }
}

function Policy({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon
        name={on ? 'checkCircle' : 'x'}
        className={on ? 'h-4 w-4 text-success' : 'h-4 w-4 text-ink-3'}
      />
      {label}
    </span>
  );
}

function Labelled({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2.5 text-[14px] text-ink">
      <input
        type="checkbox"
        className="h-4 w-4 rounded border-hairline"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

function BoardRowView({
  row,
  questionCount,
  maxScore,
  submissionMode,
  checked,
  onToggle,
  onOverride,
}: {
  row: BoardRow;
  questionCount: number;
  maxScore: number;
  submissionMode: string;
  checked: boolean;
  onToggle: () => void;
  onOverride: () => void;
}) {
  // The API reports what is *unanswered*, so the answered count is the
  // complement — shown as "3/5" so a half-finished attempt is legible at a
  // glance. A paper task has no questions to count, and says so instead.
  const answered =
    questionCount > 0 ? (
      `${questionCount - row.unanswered}/${questionCount}`
    ) : submissionMode === 'PAPER' ? (
      <span className="text-ink-3">paper</span>
    ) : (
      <span className="text-ink-3">—</span>
    );

  return (
    <TR>
      <TD>
        <input
          type="checkbox"
          aria-label={`Select ${row.name}`}
          className="h-4 w-4 rounded border-hairline"
          checked={checked}
          onChange={onToggle}
        />
      </TD>
      <TD>
        <div className="flex items-center gap-2.5">
          <Avatar name={row.firstName} size="sm" />
          <div className="min-w-0">
            <span className="block truncate font-medium text-ink">{row.name}</span>
            <span className="block text-[12px] text-ink-3 tabular-nums">
              {row.lrn ?? 'No LRN on record'}
            </span>
          </div>
        </div>
      </TD>
      <TD>
        <div className="flex flex-wrap items-center gap-1.5">
          <SubmissionBadge status={row.status} />
          {row.hasOverride && <Badge tone="purple">{row.excused ? 'Excused' : 'Extended'}</Badge>}
        </div>
        {row.extendedDueAt && !row.excused && (
          <span className="mt-1 block text-[11px] text-ink-3">
            due {formatDateTime(row.extendedDueAt)}
          </span>
        )}
      </TD>
      <TD className="text-[13px] text-ink-2">
        {row.submittedAt ? (
          <>
            {formatDateTime(row.submittedAt)}
            {row.attempt !== null && row.attempt > 1 && (
              <span className="ml-1.5 text-[11px] text-ink-3">attempt {row.attempt}</span>
            )}
          </>
        ) : (
          <span className="text-ink-3">—</span>
        )}
      </TD>
      <TD align="center" className="text-[13px] text-ink-2">
        {answered}
      </TD>
      <TD align="right">
        <span className="text-[14px]">
          {row.score === null ? (
            <span className="text-ink-3">{row.needsGrading ? 'to mark' : '—'}</span>
          ) : (
            <>
              {trim(row.score)}
              <span className="text-ink-3"> / {trim(maxScore)}</span>
            </>
          )}
        </span>
        {row.penaltyApplied ? (
          <span className="mt-0.5 block text-[11px] text-warning">
            −{trim(row.penaltyApplied)}% late
          </span>
        ) : null}
      </TD>
      <TD align="right">
        <Button variant="ghost" size="sm" onClick={onOverride}>
          {row.hasOverride ? 'Edit' : 'Accommodate'}
        </Button>
      </TD>
    </TR>
  );
}

function OverrideModal({
  row,
  busy,
  onClose,
  onSave,
  onClear,
}: {
  row: BoardRow | null;
  busy: boolean;
  onClose: () => void;
  onSave: (due: string, extra: string, excused: boolean, note: string) => void;
  onClear: () => void;
}) {
  const [due, setDue] = useState('');
  const [extra, setExtra] = useState('');
  const [excused, setExcused] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!row) return;
    setDue(toDateTimeInput(row.extendedDueAt));
    setExcused(row.excused);
    setExtra('');
    setNote('');
  }, [row]);

  return (
    <Modal
      open={row !== null}
      onClose={onClose}
      title={row ? `Accommodate ${row.name}` : 'Accommodate'}
      sub="An accommodation is a data change, so it is recorded against the learner rather than argued at grading time."
      footer={
        <>
          {row?.hasOverride && (
            <Button variant="ghost" onClick={onClear} disabled={busy}>
              Remove
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button loading={busy} onClick={() => onSave(due, extra, excused, note)}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Extended deadline" hint="Leave blank to keep the task's own deadline.">
          <Input
            type="datetime-local"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        </Field>
        <Field label="Extra minutes" hint="Added to a timed attempt's own limit.">
          <Input
            type="number"
            min={0}
            max={600}
            value={extra}
            placeholder="0"
            onChange={(event) => setExtra(event.target.value)}
          />
        </Field>
        <label className="flex items-start gap-2.5 text-[14px] text-ink">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-hairline"
            checked={excused}
            onChange={(event) => setExcused(event.target.checked)}
          />
          <span>
            Excuse this learner
            <span className="mt-0.5 block text-[12px] text-ink-3">
              They leave the denominator entirely — the task neither helps nor hurts their component
              average.
            </span>
          </span>
        </label>
        <Field label="Note" hint="For the record. The learner is not shown this.">
          <Input
            value={note}
            maxLength={500}
            placeholder="Away for the school retreat"
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}
