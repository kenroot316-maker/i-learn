'use client';

import { PageHeader } from '@/components/portal/shell';
import { Card, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { ChildFinanceSection } from '@/components/parent/ChildFinance';
import type { ChildrenPayload } from '@/components/student/portal-types';

/**
 * Payment activity across the family (workplan item #4, G5) — the legacy
 * /parent/payments view: per child, the assessment breakdown with balances,
 * the payment history (OR number, method, status), and the demo settlement
 * modal. The statement-of-account view with per-fee allocations lives on
 * /parent/fees; both read the same ledger, so a balance can never disagree
 * with itself across screens.
 */
export default function ParentPaymentsPage() {
  const children = useApi<ChildrenPayload>('/portal/children');

  return (
    <div>
      <PageHeader
        title="Payments"
        sub="Payment activity across your children — receipts, balances, demo settlement"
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
            <ChildFinanceSection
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
