'use client';

import Link from 'next/link';
import { Icon } from '@/components/icons';
import { Button, Card, CardHeader, EmptyState, StatCard } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { useSession } from '@/lib/session';
import { Deadline, KindBadge } from '@/components/tasks/bits';
import type { LearnerTasksPayload, LearnerTaskRow } from '@/components/tasks/types';

/**
 * The "pending tasks" strip on the student dashboard.
 *
 * Deliberately a summary and a short list rather than a second copy of
 * `/student/tasks`: the dashboard's job is to say whether anything needs doing,
 * and the first few things if so. The counts are the server's own `toDo`
 * computation — the same numbers the Tasks page shows — so the two pages cannot
 * report different totals for the same term.
 *
 * The request is suspended (`path === null`) when the campus does not have the
 * module, so a campus without it never even sees a 403.
 */
export function PendingTasks() {
  const { hasFeature } = useSession();
  const enabled = hasFeature('tasks');
  const payload = useApi<LearnerTasksPayload>(enabled ? '/student/tasks' : null);

  // A strip that fails is not worth an error banner over the whole dashboard —
  // the Tasks page reports the same problem properly.
  if (!enabled || payload.error) return null;

  const toDo = payload.data?.toDo;
  const tasks = payload.data?.tasks ?? [];
  const attention = tasks
    .filter((task) => task.bucket === 'overdue' || task.bucket === 'dueSoon')
    .slice(0, 4);

  return (
    <section className="mt-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[17px] font-semibold tracking-tight text-ink">Tasks</h2>
        <Link href="/student/tasks">
          <Button variant="ghost" size="sm">
            All {tasks.length} task{tasks.length === 1 ? '' : 's'}
            <Icon name="chevronRight" className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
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
      </div>

      <Card className="mt-4">
        <CardHeader title="Needs doing" sub="Whatever is late, then whatever is next" />
        {payload.loading ? (
          <div className="px-5 pb-5 text-[13px] text-ink-3">Loading your tasks…</div>
        ) : attention.length === 0 ? (
          <EmptyState
            icon="checkCircle"
            title={tasks.length === 0 ? 'Nothing has been set yet' : 'You are up to date'}
            body={
              tasks.length === 0
                ? 'When a teacher publishes a task for one of your subjects, it appears here.'
                : 'Nothing is overdue and nothing is due in the next day.'
            }
          />
        ) : (
          <ul className="divide-y divide-hairline border-t border-hairline">
            {attention.map((task) => (
              <AttentionRow key={task.id} task={task} />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function AttentionRow({ task }: { task: LearnerTaskRow }) {
  return (
    <li>
      <Link
        href={`/student/tasks/${task.id}`}
        className="flex flex-wrap items-center gap-4 px-5 py-3.5 transition-colors duration-apple hover:bg-surface"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-ink">{task.title}</span>
            <KindBadge kind={task.kind} />
            {task.bucket === 'overdue' && (
              <span className="text-[12px] font-medium text-danger">Overdue</span>
            )}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
            <span>
              {task.subjectCode} · {task.sectionName}
            </span>
            <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
          </span>
        </span>
        <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
