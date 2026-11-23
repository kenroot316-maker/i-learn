'use client';

import { useEffect, useMemo, useState } from 'react';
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
  Skeleton,
  StatCard,
  Tabs,
  Input,
  Select,
} from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { Deadline, KindBadge, ModeBadge, ScoreLine, TaskMeta, trim } from '@/components/tasks/bits';
import type { LearnerTaskRow, LearnerTasksPayload, ToDoBucket } from '@/components/tasks/types';

/**
 * /student/tasks — the learner's to-do list.
 *
 * The buckets are the server's, not the page's: `summarise` decides whether a
 * task is overdue, due soon, upcoming, submitted or excused, folding in any
 * per-learner extension as it goes. So the counts here and the counts on the
 * dashboard strip come from one computation and cannot drift apart.
 */

type View = ToDoBucket | 'all';

const BUCKET_LABELS: Record<ToDoBucket, string> = {
  overdue: 'Overdue',
  dueSoon: 'Due soon',
  upcoming: 'Upcoming',
  submitted: 'Handed in',
  excused: 'Excused',
};

/** The order a learner should meet them in: what is late, then what is next. */
const BUCKET_ORDER: ToDoBucket[] = ['overdue', 'dueSoon', 'upcoming', 'submitted', 'excused'];

export function StudentTasks() {
  const payload = useApi<LearnerTasksPayload>('/student/tasks');
  const [view, setView] = useState<View>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const tasks = payload.data?.tasks ?? [];
  const toDo = payload.data?.toDo;

  /** Every bucket that has anything in it, plus All — nothing empty to click on. */
  const tabs = useMemo(() => {
    const counts = new Map<ToDoBucket, number>();
    for (const task of tasks) counts.set(task.bucket, (counts.get(task.bucket) ?? 0) + 1);
    return [
      { value: 'all' as View, label: `All ${tasks.length}` },
      ...BUCKET_ORDER.filter((bucket) => (counts.get(bucket) ?? 0) > 0).map((bucket) => ({
        value: bucket as View,
        label: `${BUCKET_LABELS[bucket]} ${counts.get(bucket)}`,
      })),
    ];
  }, [tasks]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return tasks.filter((task) => {
      if (view !== 'all' && task.bucket !== view) return false;
      if (!q) return true;
      return [task.title, task.subjectCode, task.sectionName, task.termCode]
        .some((value) => value.toLocaleLowerCase().includes(q));
    });
  }, [tasks, view, query]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const pageTasks = useMemo(
    () => visible.slice((page - 1) * pageSize, page * pageSize),
    [visible, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [query, view, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  return (
    <>
      <PageHeader
        title="Tasks"
        sub={
          payload.data
            ? `${payload.data.student.sectionName ?? 'No section'} · ${payload.data.student.name}`
            : 'Assignments, activities, projects and quizzes'
        }
      />

      {payload.error && (
        <div className="mb-6">
          <ErrorNote>{payload.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={payload.reload} loading={payload.loading} />
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Overdue"
          value={payload.loading ? '—' : (toDo?.overdue ?? 0)}
          icon="alertCircle"
          hint={toDo?.overdue ? 'Hand these in as soon as you can' : 'Nothing late'}
        />
        <StatCard
          label="Due within a day"
          value={payload.loading ? '—' : (toDo?.dueSoon ?? 0)}
          icon="clock"
          hint="In the next 24 hours"
        />
        <StatCard
          label="Upcoming"
          value={payload.loading ? '—' : (toDo?.upcoming ?? 0)}
          icon="calendar"
          hint="Further out, or with no deadline"
        />
        <StatCard
          label="Handed in"
          value={payload.loading ? '—' : (toDo?.submitted ?? 0)}
          icon="checkCircle"
          hint="Waiting on your teacher, or already marked"
        />
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Your work"
          sub="Newest deadlines first — a task with no deadline sits at the bottom."
          action={
            tasks.length > 0 ? (
              <Tabs<View> value={view} onChange={setView} tabs={tabs} />
            ) : undefined
          }
        />

        <div className="flex flex-wrap items-center gap-3 border-t border-hairline px-5 py-3">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title, subject or term"
              aria-label="Search your tasks"
              className="pl-9"
            />
          </div>
          <span className="text-[12px] text-ink-3">{visible.length} matching tasks</span>
        </div>

        <div className="px-5 pb-5">
          {payload.loading ? (
            <div className="space-y-3">
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-20 rounded-2xl" />
            </div>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon="checkCircle"
              title="Nothing has been set yet"
              body="When a teacher publishes a task for one of your subjects, it appears here — with its deadline, and with nothing to chase."
            />
          ) : visible.length === 0 ? (
            <EmptyState
              icon="search"
              title={view === 'all' ? 'No matching tasks' : `Nothing ${BUCKET_LABELS[view].toLowerCase()}`}
              body={
                view === 'all'
                  ? 'Try another task title, subject, section or term.'
                  : 'Switch back to All to see everything you have been set.'
              }
              action={
                view !== 'all' ? (
                  <Button variant="secondary" onClick={() => setView('all')}>
                    Show all
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="divide-y divide-hairline">
              {pageTasks.map((task) => (
                <TaskRow key={task.id} task={task} />
              ))}
            </ul>
          )}
          {!payload.loading && visible.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
              <p className="text-[12px] text-ink-3" aria-live="polite">
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, visible.length)} of {visible.length} tasks
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-28">
                  <Select aria-label="Tasks per page" value={String(pageSize)} onChange={(event) => setPageSize(Number(event.target.value))}>
                    <option value="10">10 rows</option>
                    <option value="20">20 rows</option>
                    <option value="50">50 rows</option>
                  </Select>
                </div>
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
                <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">Page {page} of {pageCount}</span>
                <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</Button>
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

function TaskRow({ task }: { task: LearnerTaskRow }) {
  const done = task.bucket === 'submitted';
  return (
    <li>
      <Link
        href={`/student/tasks/${task.id}`}
        className="-mx-2 flex flex-wrap items-center gap-4 rounded-xl px-2 py-3.5 transition-colors duration-apple hover:bg-surface"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-ink">{task.title}</span>
            <KindBadge kind={task.kind} />
            <ModeBadge mode={task.submissionMode} />
            {task.isLate && <Badge tone="amber">Late</Badge>}
            {task.bucket === 'overdue' && <Badge tone="red">Overdue</Badge>}
            {task.bucket === 'excused' && <Badge tone="gray">Excused</Badge>}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <TaskMeta
              subjectCode={task.subjectCode}
              sectionName={task.sectionName}
              termCode={task.termCode}
            />
            <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
            {task.questionCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                <Icon name="target" className="h-3.5 w-3.5" />
                {task.questionCount} question{task.questionCount === 1 ? '' : 's'}
              </span>
            )}
            {task.timeLimitMinutes && (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                <Icon name="timer" className="h-3.5 w-3.5" />
                {task.timeLimitMinutes} min
              </span>
            )}
          </span>
        </span>

        <span className="shrink-0 text-right">
          {done || task.status === 'GRADED' || task.status === 'RETURNED' ? (
            <ScoreLine score={task.score} maxScore={task.maxScore} autoScore={task.autoScore} />
          ) : task.open ? (
            <Badge tone="blue">In progress</Badge>
          ) : (
            <span className="text-[13px] text-ink-3">{trim(task.maxScore)} pts</span>
          )}
        </span>

        <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
