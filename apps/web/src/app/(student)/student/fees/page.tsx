'use client';

import { PageHeader } from '@/components/portal/shell';
import { ErrorNote, Skeleton, StatCard } from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { FeeStatement } from '@/components/finance/FeeStatement';
import type { StudentStatement } from '@/components/finance/types';
import type { StudentProfile } from '@/components/student/portal-types';

/**
 * Fees & payments (v2.1) — the student's per-fee statement. Read-only here:
 * each fee line shows the amount assessed, how much confirmed money was
 * auto-allocated to it, and what is still outstanding. One read model as the
 * finance desk's statement view, so the numbers a family sees are the numbers
 * the office sees.
 */
export default function StudentFeesPage() {
  const profile = useApi<StudentProfile>('/portal/me');
  const studentId = profile.data?.student.id ?? null;
  const statement = useApi<StudentStatement>(
    studentId ? `/finance/students/${studentId}/statement` : null,
  );

  const student = profile.data?.student;
  const studentName = student ? `${student.firstName} ${student.lastName}` : undefined;
  const totals = statement.data?.totals;

  return (
    <div>
      <PageHeader
        title="Fees & payments"
        sub="Your fee statement, line by line, and your payment history"
        actions={
          <span className="inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-2">
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            Demo payment gateway
          </span>
        }
      />

      {profile.error && (
        <div className="mb-6">
          <ErrorNote>{profile.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={profile.reload} loading={profile.loading} />
          </div>
        </div>
      )}

      {statement.error && (
        <div className="mb-6">
          <ErrorNote>{statement.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={statement.reload} loading={statement.loading} />
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Total fees"
          value={statement.loading || !totals ? '—' : formatPeso(totals.totalAssessed)}
          icon="docText"
        />
        <StatCard
          label="Amount paid"
          value={statement.loading || !totals ? '—' : formatPeso(totals.totalPaidConfirmed)}
          icon="checkCircle"
          hint={totals && totals.creditAdvance > 0.005 ? `Credit on account: ${formatPeso(totals.creditAdvance)}` : undefined}
        />
        <StatCard
          label="Outstanding balance"
          value={statement.loading || !totals ? '—' : formatPeso(totals.totalOutstanding)}
          icon="wallet"
        />
      </div>

      <div className="mt-8">
        {statement.loading || profile.loading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : statement.data && studentName ? (
          <FeeStatement statement={statement.data} studentId={statement.data.student.id} studentName={studentName} onPaid={statement.reload} />
        ) : null}
      </div>
    </div>
  );
}
