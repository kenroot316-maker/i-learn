'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/portal/shell';
import { ErrorNote, Skeleton, StatCard } from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { levelTypeLabel } from '@/components/student/status';
import { GradesView } from '@/components/grading/GradesView';
import { useSubjectGroups } from '@/components/grading/useSubjectGroups';
import { AttendancePanel } from '@/components/student/AttendancePanel';
import { FeeStatement } from '@/components/finance/FeeStatement';
import { ChildTasksPanel } from '@/components/parent/ChildTasks';
import { ExcuseLetterPanel } from '@/components/parent/ExcuseLetterPanel';
import { useSession } from '@/lib/session';
import type { ChildDetail } from '@/components/student/portal-types';
import type { StudentStatement } from '@/components/finance/types';

export default function ParentChildDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const detail = useApi<ChildDetail>(id ? `/portal/children/${id}` : null);
  // Per-fee statement (v2.1) — same read model as the finance desk; the API
  // enforces the guardian link, so this stays read-only and leak-proof.
  const statement = useApi<StudentStatement>(
    id ? `/finance/students/${id}/statement` : null,
  );
  const { hasFeature } = useSession();
  // MAPEH grouping map (best-effort) for the grades section — MAPEH shows as
  // one learning area with its four component grades underneath.
  const groups = useSubjectGroups();

  const student = detail.data?.student;
  const latestTerm = detail.data?.grades.terms[detail.data.grades.terms.length - 1] ?? null;
  const name = student ? `${student.firstName} ${student.lastName}` : 'Child';

  return (
    <div>
      <PageHeader
        title={name}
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
        actions={
          <Link
            href="/parent/children"
            className="text-[13px] font-medium text-accent hover:opacity-75"
          >
            ← Back to children
          </Link>
        }
      />

      {detail.error && (
        <div className="mb-6">
          <ErrorNote>{detail.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={detail.reload} loading={detail.loading} />
          </div>
        </div>
      )}

      {detail.loading ? (
        <div className="space-y-8">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : detail.data ? (
        <div className="space-y-8">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label="Outstanding balance"
              value={formatPeso(detail.data.finance.balance)}
              icon="wallet"
            />
            <StatCard
              label="General weighted average (GWA)"
              value={latestTerm?.gwa != null ? latestTerm.gwa.toFixed(2) : '—'}
              icon="chartBar"
              hint={latestTerm ? `${latestTerm.code} · ${latestTerm.academicYearCode}` : undefined}
            />
            <StatCard
              label="Attendance rate"
              value={
                detail.data.attendance.summary.rate != null
                  ? `${detail.data.attendance.summary.rate}%`
                  : '—'
              }
              icon="checkCircle"
              // Same basis as the student portal's card: PRESENT/total, so the
              // label + value + basis agree (late/excused are not "present").
              hint={
                detail.data.attendance.summary.total > 0
                  ? `${detail.data.attendance.summary.PRESENT} of ${detail.data.attendance.summary.total} present this month`
                  : undefined
              }
            />
          </div>

          <section>
            <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Grades</h2>
            <GradesView payload={detail.data.grades} groups={groups} />
          </section>

          {/* Below the grades, above attendance: what is owed comes before what was
              logged. Hidden entirely when the campus does not have the module. */}
          {hasFeature('tasks') && id && <ChildTasksPanel studentId={id} />}

          <section>
            <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">Attendance</h2>
            <AttendancePanel payload={detail.data.attendance} />
          </section>

          {/* H4 — right after attendance, because an approved excuse is what
              changes those numbers: file → adviser decides → day turns EXCUSED. */}
          {id && <ExcuseLetterPanel studentId={id} />}

          <section>
            <h2 className="mb-4 text-[17px] font-semibold tracking-tight text-ink">
              Fees & payments
            </h2>
            {statement.error ? (
              <div className="space-y-3">
                <ErrorNote>{statement.error}</ErrorNote>
                <RetryButton onClick={statement.reload} loading={statement.loading} />
              </div>
            ) : statement.loading ? (
              <Skeleton className="h-56 rounded-2xl" />
            ) : statement.data && name ? (
              <FeeStatement
                statement={statement.data}
                studentId={statement.data.student.id}
                studentName={name}
                onPaid={() => {
                  statement.reload();
                  detail.reload();
                }}
              />
            ) : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}
