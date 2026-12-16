'use client';

import { PageHeader } from '@/components/portal/shell';
import { Card, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { FeeStatement } from '@/components/finance/FeeStatement';
import type { ChildrenPayload } from '@/components/student/portal-types';
import type { StudentStatement } from '@/components/finance/types';

/**
 * The dedicated parent fees page (workplan item #4, G5) — one statement of
 * account per linked child: every fee line with what was assessed, how much
 * CONFIRMED money settled it, and what is still outstanding, plus payment
 * history with each receipt's allocation breakdown and the printable SOA
 * header. The same read-only view the student portal shows; the API pins
 * PARENT callers to linked children (assertStatementAccess), so a tampered
 * id cannot leak another family's balances.
 *
 * The payments-focused view lives on /parent/payments (per-child assessment
 * summary + payment history + demo settlement); the per-child dashboard also
 * carries this statement — one read model, three honest surfaces, so a
 * balance can never disagree with itself across screens.
 */
function ChildStatementSection({ childId, childName }: { childId: string; childName: string }) {
  const statement = useApi<StudentStatement>(`/finance/students/${childId}/statement`);

  return (
    <section>
      <h2 className="mb-3 text-[17px] font-semibold tracking-tight text-ink">{childName}</h2>
      {statement.error ? (
        <ErrorNote>{statement.error}</ErrorNote>
      ) : statement.loading ? (
        <Skeleton className="h-56 rounded-2xl" />
      ) : statement.data ? (
        <FeeStatement
          statement={statement.data}
          studentName={childName}
          onPaid={statement.reload}
        />
      ) : null}
    </section>
  );
}

export default function ParentFeesPage() {
  const children = useApi<ChildrenPayload>('/portal/children');

  return (
    <div>
      <PageHeader
        title="Fees"
        sub="Statements of account for your children — assessed, settled, outstanding"
        actions={
          <span className="inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-2">
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            Demo payment gateway
          </span>
        }
      />

      {children.error && (
        <div className="mb-6">
          <ErrorNote>{children.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={children.reload} loading={children.loading} />
          </div>
        </div>
      )}

      {children.loading ? (
        <div className="space-y-8">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-56 rounded-2xl" />
        </div>
      ) : children.data && children.data.children.length ? (
        <div className="space-y-10">
          {children.data.children.map((c) => (
            <ChildStatementSection
              key={c.id}
              childId={c.id}
              childName={`${c.firstName} ${c.lastName}`}
            />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon="wallet"
            title="No children linked"
            body="No student records are linked to your guardian account. Contact the Registrar to link your children."
          />
        </Card>
      )}
    </div>
  );
}
