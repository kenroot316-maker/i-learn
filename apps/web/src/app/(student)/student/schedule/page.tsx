'use client';

import { PageHeader } from '@/components/portal/shell';
import { Card, CardHeader, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { ScheduleTable } from '@/components/student/ScheduleTable';
import { termLabel } from '@/components/student/status';
import type { SchedulePayload } from '@/components/student/portal-types';

export default function StudentSchedulePage() {
  const schedule = useApi<SchedulePayload>('/portal/me/schedule');

  return (
    <div>
      <PageHeader
        title="Schedule"
        sub={
          schedule.data?.term
            ? `${termLabel(schedule.data.term.code, schedule.data.term.type)}${
                schedule.data.section ? ` · ${schedule.data.section.name}` : ''
              }`
            : 'Your weekly class load'
        }
      />

      {schedule.error && (
        <div className="mb-6">
          <ErrorNote>{schedule.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={schedule.reload} loading={schedule.loading} />
          </div>
        </div>
      )}

      <Card>
        <CardHeader title="Weekly schedule" sub="All meetings for the active term" />
        <div className="px-5 pb-5">
          {schedule.loading ? (
            <Skeleton className="h-56 rounded-2xl" />
          ) : schedule.error ? null : schedule.data && schedule.data.rows.length ? (
            <ScheduleTable payload={schedule.data} />
          ) : (
            <EmptyState
              icon="calendar"
              title="No schedule published"
              body="Your class schedule appears once the Registrar assigns your section's subject loads for the term."
            />
          )}
        </div>
      </Card>
    </div>
  );
}
