'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Skeleton, Input, Select, Tabs } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { Deadline, KindBadge, ScoreLine, TaskMeta, trim } from '@/components/tasks/bits';
import type { LearnerTasksViewPayload, ToDoBucket } from '@/components/tasks/types';

/**
 * A parent's read-only view of one child's coursework.
 *
 * Read-only is a fact about the API, not a styling choice: `GET
 * /tasks/learner/:studentId` has no matching write route a parent could reach,
 * and the API restricts the read to the caller's own children — answering 404,
 * never 403, so a parent cannot even learn that another child exists.
 *
 * The buckets come from the same server computation the student's own to-do
 * list uses, so a parent and their child can never disagree about what is
 * overdue.
 */

const BUCKET_ORDER: ToDoBucket[] = ['overdue', 'dueSoon', 'upcoming', 'submitted', 'excused'];

const BUCKET_TONES: Record<ToDoBucket, 'red' | 'amber' | 'blue' | 'green' | 'gray'> = {
  overdue: 'red',
  dueSoon: 'amber',
  upcoming: 'blue',
  submitted: 'green',
  excused: 'gray',
};

const BUCKET_LABELS: Record<ToDoBucket, string> = {
  overdue: 'Overdue',
  dueSoon: 'Due soon',
  upcoming: 'Upcoming',
  submitted: 'Handed in',
  excused: 'Excused',
};

export function ChildTasksPanel({ studentId }: { studentId: string }) {
  const [query, setQuery] = useState('');
  const [bucket, setBucket] = useState<ToDoBucket | 'all'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const payload = useApi<LearnerTasksViewPayload>(`/tasks/learner/${studentId}`);

  const tasks = useMemo(() => {
    const rows = [...(payload.data?.tasks ?? [])];
    // What is late first, then what is next — the order a parent scans in.
    // A task with no deadline sorts last within its bucket rather than first.
    return rows.sort((a, b) => {
      const byBucket = BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket);
      if (byBucket !== 0) return byBucket;
      if (a.dueAt === b.dueAt) return 0;
      if (a.dueAt === null) return 1;
      if (b.dueAt === null) return -1;
      return a.dueAt < b.dueAt ? -1 : 1;
    });
  }, [payload.data]);

  const counts = useMemo(() => {
    const tally = { overdue: 0, dueSoon: 0, upcoming: 0, submitted: 0, excused: 0 };
    for (const task of tasks) tally[task.bucket] += 1;
    return tally;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return tasks.filter((task) => {
      if (bucket !== 'all' && task.bucket !== bucket) return false;
      if (!q) return true;
      return [task.title, task.subjectCode, task.sectionName, task.termCode]
        .some((value) => value.toLocaleLowerCase().includes(q));
    });
  }, [tasks, query, bucket]);

  const pageCount = Math.max(1, Math.ceil(visibleTasks.length / pageSize));
  const pageTasks = useMemo(
    () => visibleTasks.slice((page - 1) * pageSize, page * pageSize),
    [visibleTasks, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [query, bucket, pageSize, studentId]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  if (payload.loading) {
    return (
      <section>
        <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Tasks</h2>
        <Skeleton className="h-48 rounded-2xl" />
      </section>
    );
  }

  if (payload.error) {
    return (
      <section>
        <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Tasks</h2>
        <ErrorNote>{payload.error}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={payload.reload} loading={payload.loading} />
        </div>
      </section>
    );
  }

  return (
    <section>
      <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Tasks</h2>
      <Card>
        <CardHeader
          title="Assignments, activities, projects and quizzes"
          sub="Set by your child's teachers. Nothing here can be changed from this page."
        />

        {tasks.length === 0 ? (
          <EmptyState
            icon="clipboardCheck"
            title="Nothing has been set yet"
            body="When a teacher publishes a task for one of your child's subjects, it appears here with its deadline."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-hairline px-5 py-3 text-[13px]">
              {BUCKET_ORDER.map((bucket) => (
                <span key={bucket} className="inline-flex items-baseline gap-1.5">
                  <span
                    className={
                      'text-[15px] font-semibold tabular-nums ' +
                      (counts[bucket] === 0
                        ? 'text-ink-3'
                        : bucket === 'overdue'
                          ? 'text-danger'
                          : bucket === 'dueSoon'
                            ? 'text-warning'
                            : 'text-ink')
                    }
                  >
                    {counts[bucket]}
                  </span>
                  <span className="text-ink-2">{BUCKET_LABELS[bucket]}</span>
                </span>
              ))}
            </div>

            <div className="border-t border-hairline px-5 py-3">
              <Tabs<ToDoBucket | 'all'>
                value={bucket}
                onChange={setBucket}
                tabs={[
                  { value: 'all', label: `All ${tasks.length}` },
                  ...BUCKET_ORDER.filter((item) => counts[item] > 0).map((item) => ({
                    value: item,
                    label: `${BUCKET_LABELS[item]} ${counts[item]}`,
                  })),
                ]}
              />
              <div className="mt-3">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search title, subject or term"
                aria-label="Search child's tasks"
              />
              <p className="mt-2 text-[12px] text-ink-3">{visibleTasks.length} matching tasks</p>
              </div>
            </div>
            {visibleTasks.length === 0 ? (
              <EmptyState icon="search" title="No matching tasks" body="Try another task title, subject or term." />
            ) : (
            <ul className="divide-y divide-hairline border-t border-hairline">
              {pageTasks.map((task) => (
                <li key={task.id} className="flex flex-wrap items-start gap-4 px-5 py-3.5">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium text-ink">{task.title}</span>
                      <KindBadge kind={task.kind} />
                      <Badge tone={BUCKET_TONES[task.bucket]}>
                        {BUCKET_LABELS[task.bucket]}
                      </Badge>
                      {task.isLate && <Badge tone="amber">Late</Badge>}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <TaskMeta
                        subjectCode={task.subjectCode}
                        sectionName={task.sectionName}
                        termCode={task.termCode}
                      />
                      <Deadline dueAt={task.dueAt} closesAt={task.closesAt} />
                      {task.submittedAt && (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                          <Icon name="checkCircle" className="h-3.5 w-3.5" />
                          Handed in
                        </span>
                      )}
                      {task.questionCount > 0 && (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-3">
                          <Icon name="target" className="h-3.5 w-3.5" />
                          {task.questionCount} question{task.questionCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>
                    {task.feedback && (
                      <span className="mt-2 block rounded-lg border border-hairline bg-surface/50 px-3 py-2 text-[12px] text-ink-2">
                        <span className="font-medium text-ink">Teacher&rsquo;s feedback: </span>
                        {task.feedback}
                      </span>
                    )}
                  </span>

                  <span className="shrink-0 pt-0.5 text-right">
                    {task.score !== null ? (
                      <ScoreLine
                        score={task.score}
                        maxScore={task.maxScore}
                        autoScore={task.autoScore}
                      />
                    ) : (
                      <span className="text-[13px] text-ink-3">{trim(task.maxScore)} pts</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            )}
            {visibleTasks.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-5 py-3">
                <p className="text-[12px] text-ink-3" aria-live="polite">
                  Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, visibleTasks.length)} of {visibleTasks.length} tasks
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
          </>
        )}
      </Card>
    </section>
  );
}
