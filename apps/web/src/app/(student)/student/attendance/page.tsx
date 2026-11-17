'use client';

import { PageHeader } from '@/components/portal/shell';
import { ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { AttendancePanel } from '@/components/student/AttendancePanel';
import type { AttendancePayload } from '@/components/student/portal-types';

export default function StudentAttendancePage() {
  const attendance = useApi<AttendancePayload>('/portal/me/attendance');

  return (
    <div>
      <PageHeader
        title="Attendance"
        sub="This month's summary and your most recent attendance marks"
      />

      {attendance.error && (
        <div className="mb-6">
          <ErrorNote>{attendance.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={attendance.reload} loading={attendance.loading} />
          </div>
        </div>
      )}

      {attendance.loading ? (
        <div className="space-y-8">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <AttendancePanel payload={attendance.data ?? { summary: { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0, total: 0, rate: null, month: '' }, recent: [] }} />
      )}
    </div>
  );
}
