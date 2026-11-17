'use client';

import Link from 'next/link';
import { Icon } from '@/components/icons';
import { Button, Card, CardHeader, EmptyState, StatCard } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { useSession } from '@/lib/session';
import { Deadline, KindBadge, TaskStatusBadge, trim } from '@/components/tasks/bits';
import type { TaskListPayload, TaskListRow } from '@/components/tasks/types';

/**
 * The "to grade / missing" strip on the faculty overview.
 *
 * The teacher's default screen has to answer one question without a second
 * click — *who hasn't submitted, and what still needs grading* — so the strip
 * leads with those two numbers and then lists only the tasks that have
 * something in either column. A class with nothing outstanding is not listed,
 * because a list of zeroes is noise, not information.
 *
 * Every number comes from the list endpoint's own per-task counts, which are
 * computed from `Enrollment` rather than inferred from the absence of
 * submission rows — so "missing" here means the same thing it means on the
 * board, and neither can drift.
 */
export function WorkloadStrip() {
  const { hasFeature } = useSession();
  const enabled = hasFeature('tasks');
  const payload = useApi<TaskListPayload>(enabled ? '/tasks' : null);

  // Silent on failure: the dashboard is not the place to explain a module that
  // is not loading, and the Tasks page says it properly.
  if (!enabled || payload.error) return null;

  const counts = payload.data?.counts;
  const tasks = payload.data?.tasks ?? [];
  const attention = tasks
    .filter((task) => task.toGrade > 0 || task.missing > 0)
    .sort((a, b) => b.toGrade + b.missing - (a.toGrade + a.missing))
    .slice(0, 5);

  return (
    <section className="mt-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[17px] font-semibold tracking-tight text-ink">Tasks</h2>
        <Link href="/faculty/tasks">
          <Button variant="ghost" size="sm">
            All {tasks.length} task{tasks.length === 1 ? '' : 's'}
            <Icon name="chevronRight" className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="To grade"
          value={payload.loading ? '—' : (counts?.awaitingGrading ?? 0)}
          icon="clipboardCheck"
          hint={counts?.awaitingGrading ? 'Handed in and waiting on you' : 'Nothing waiting'}
        />
        <StatCard
          label="Missing"
          value={payload.loading ? '—' : (counts?.missing ?? 0)}
          icon="alertCircle"
          hint={counts?.missing ? 'Enrolled, not excused, nothing in' : 'Nothing outstanding'}
        />
        <StatCard
          label="Overdue"
          value={payload.loading ? '—' : (counts?.overdue ?? 0)}
          icon="clock"
          hint={counts?.overdue ? 'Past their deadline' : 'Nothing past due'}
        />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Needs your attention"
          sub="Tasks with something to collect or something to mark"
        />
        {payload.loading ? (
          <div className="px-5 pb-5 text-[13px] text-ink-3">Loading your tasks…</div>
        ) : attention.length === 0 ? (
          <EmptyState
            icon="checkCircle"
            title={tasks.length === 0 ? 'No tasks yet' : 'Everything is in and marked'}
            body={
              tasks.length === 0
                ? 'Create an assignment, activity, project or quiz for one of your classes and it appears here.'
                : 'No class is waiting on you for a hand-in or a mark.'
            }
            action={
              <Link href="/faculty/tasks">
                <Button variant="secondary">
                  <Icon name="clipboardCheck" className="h-4 w-4" />
                  Go to Tasks
                </Button>
              </Link>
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

function AttentionRow({ task }: { task: TaskListRow }) {
  return (
    <li>
      <Link
        href={`/faculty/tasks/${task.id}`}
        className="flex flex-wrap items-center gap-4 px-5 py-3.5 transition-colors duration-apple hover:bg-surface"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-ink">{task.title}</span>
            <KindBadge kind={task.kind} />
            {task.status !== 'PUBLISHED' && <TaskStatusBadge status={task.status} />}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
            <span>
              {task.subjectCode} · {task.sectionName}
            </span>
            <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
            <span>
              {task.submitted} of {task.enrolled - task.excused} in
            </span>
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-4 text-[13px]">
          {task.toGrade > 0 && (
            <span className="font-medium text-accent tabular-nums">{task.toGrade} to grade</span>
          )}
          {task.missing > 0 && (
            <span className="font-medium text-danger tabular-nums">{task.missing} missing</span>
          )}
          <span className="text-ink-3 tabular-nums">{trim(task.maxScore)} pts</span>
        </span>

        <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
