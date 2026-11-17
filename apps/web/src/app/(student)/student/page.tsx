'use client';

import { PageHeader } from '@/components/portal/shell';
import { Card, CardHeader, EmptyState, ErrorNote, Skeleton, StatCard } from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { levelTypeLabel } from '@/components/student/status';
import { RetryButton } from '@/components/portal/retry';
import { TodaysClasses } from '@/components/student/ScheduleTable';
import { SubjectGradesTable } from '@/components/student/GradesTable';
import { AnnouncementFeed } from '@/components/student/AnnouncementFeed';
import { PendingTasks } from '@/components/student/PendingTasks';
import type {
  AttendancePayload,
  FinancePayload,
  GradesPayload,
  SchedulePayload,
  StudentProfile,
} from '@/components/student/portal-types';

export default function StudentOverviewPage() {
  const profile = useApi<StudentProfile>('/portal/me');
  const schedule = useApi<SchedulePayload>('/portal/me/schedule');
  const grades = useApi<GradesPayload>('/portal/me/grades');
  const attendance = useApi<AttendancePayload>('/portal/me/attendance');
  const finance = useApi<FinancePayload>('/portal/me/finance');

  const student = profile.data?.student;
  const latestTerm = grades.data?.terms[grades.data.terms.length - 1] ?? null;
  const error = profile.error ?? schedule.error ?? grades.error ?? attendance.error ?? finance.error;

  return (
    <div>
      <PageHeader
        title={student ? `${student.firstName} ${student.lastName}` : 'Student'}
        sub={
          student
            ? [
                student.enrollment
                  ? `${student.enrollment.section.name} · ${student.enrollment.section.gradeLevel}`
                  : 'No active enrollment',
                student.enrollment ? levelTypeLabel(student.enrollment.section.levelType) : null,
                student.lrn ? `LRN ${student.lrn}` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
          <div className="mt-3 flex flex-wrap gap-2">
            <RetryButton onClick={() => { profile.reload(); schedule.reload(); grades.reload(); attendance.reload(); finance.reload(); }} />
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Outstanding balance"
          value={finance.loading ? '—' : formatPeso(finance.data?.balance ?? 0)}
          icon="wallet"
          hint={
            finance.data
              ? `${formatPeso(finance.data.paid)} of ${formatPeso(finance.data.assessmentTotal)} paid`
              : undefined
          }
        />
        <StatCard
          label="General weighted average (GWA)"
          value={
            grades.loading
              ? '—'
              : latestTerm?.gwa != null
                ? latestTerm.gwa.toFixed(2)
                : '—'
          }
          icon="chartBar"
          hint={latestTerm ? `${latestTerm.code} · ${latestTerm.academicYearCode}` : undefined}
        />
        <StatCard
          label="Attendance rate"
          value={
            attendance.loading
              ? '—'
              : attendance.data?.summary.rate != null
                ? `${attendance.data.summary.rate}%`
                : '—'
          }
          icon="checkCircle"
          // State the basis so the number can't be misread as the faculty
          // sheet's (present+late)/marked rate — this one counts PRESENT only.
          hint={
            attendance.data && attendance.data.summary.total > 0
              ? `${attendance.data.summary.PRESENT} of ${attendance.data.summary.total} present this month`
              : undefined
          }
        />
        <StatCard
          label="Current term"
          value={schedule.loading ? '—' : (schedule.data?.term?.code ?? '—')}
          icon="calendar"
          hint={schedule.data?.section ? schedule.data.section.name : undefined}
        />
      </div>

      <PendingTasks />

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {schedule.loading ? <Skeleton className="h-72 rounded-2xl" /> : <TodaysClasses payload={schedule.data} />}
        <Card>
          <CardHeader title="Announcements" sub="Campus and network notices" />
          <div className="px-5 pb-5">
            <AnnouncementFeed limit={4} />
          </div>
        </Card>
      </div>

      <div className="mt-8">
        <Card>
          <CardHeader
            title="Grades snapshot"
            sub={latestTerm ? `${latestTerm.code} · ${latestTerm.academicYearCode}` : 'Latest term'}
          />
          <div className="px-5 pb-5">
            {grades.loading ? (
              <Skeleton className="h-40 rounded-2xl" />
            ) : latestTerm ? (
              <SubjectGradesTable term={latestTerm} />
            ) : (
              <EmptyState
                icon="chartBar"
                title="No grades posted yet"
                body="Grades appear here once your teacher posts and finalizes them for the quarter."
              />
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
