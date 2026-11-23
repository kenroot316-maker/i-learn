'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
} from '@/components/ui';
import { formatDate, formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { methodLabel } from '@/components/finance/status';
import { RecordPaymentModal } from '@/components/finance/RecordPaymentModal';
import { ReceiptModal } from '@/components/finance/ReceiptModal';
import type { FinanceOverview, RecordedPayment, PaymentAllocationLine } from '@/components/finance/types';
import type { ReceiptPayment } from '@/components/finance/ReceiptModal';

export default function FinanceOverviewPage() {
  const overview = useApi<FinanceOverview>('/finance/overview');
  const [recordOpen, setRecordOpen] = useState(false);
  const [receipt, setReceipt] = useState<{
    payment: ReceiptPayment;
    studentName: string;
    allocations?: PaymentAllocationLine[] | null;
    unallocated?: number | null;
  } | null>(null);

  const data = overview.data;
  const methods = data ? Object.entries(data.month.netByMethod).sort((a, b) => b[1] - a[1]) : [];

  return (
    <div>
      <PageHeader
        title="Overview"
        sub="Collections and receivables for the active campus"
        actions={
          <Button onClick={() => setRecordOpen(true)}>Record payment</Button>
        }
      />

      {overview.error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{overview.error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={overview.reload}>
            <Icon name="refresh" className="h-4 w-4" />
            Retry
          </Button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Net collected today"
          value={overview.loading || overview.error ? '—' : formatPeso(data?.day.netCollected ?? 0)}
          icon="banknote"
          hint={data ? `${data.day.count} receipt${data.day.count === 1 ? '' : 's'} · ${formatPeso(data.day.refunded)} refunded · ${formatDate(data.day.date)}` : undefined}
        />
        <StatCard
          label="Net collected this month"
          value={overview.loading || overview.error ? '—' : formatPeso(data?.month.netCollected ?? 0)}
          icon="wallet"
          hint={data ? `${data.month.label} · ${formatPeso(data.month.collected)} gross · ${formatPeso(data.month.refunded)} refunded` : undefined}
        />
        <StatCard
          label="Receivables"
          value={overview.loading || overview.error ? '—' : formatPeso(data?.receivables ?? 0)}
          icon="docText"
          hint="Unpaid fee lines after confirmed payments and credits"
        />
        <StatCard
          label="Pending confirmations"
          value={overview.loading || overview.error ? '—' : (data?.pendingConfirmations ?? 0)}
          icon="clock"
          hint="Awaiting confirmation"
        />
      </div>

      <div className="mt-8">
        <Card>
          <CardHeader
            title="Net collection by method"
            sub={data ? `Receipts less refunds · ${data.month.label}` : 'This month'}
          />
          <div className="px-5 pb-5">
            {overview.loading ? (
              <Skeleton className="h-32 rounded-2xl" />
            ) : overview.error ? null : methods.length ? (
              <TableWrap className="rounded-none border-x-0 border-b-0">
                <Table>
                  <THead>
                    <TR>
                      <TH>Method</TH>
                      <TH align="right">Amount</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {methods.map(([method, amount]) => (
                      <TR key={method}>
                        <TD>{methodLabel(method)}</TD>
                        <TD align="right">{formatPeso(amount)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            ) : (
              <EmptyState
                icon="banknote"
                title="No collections this month"
                body="Confirmed receipts less refunds recorded this month will be summarised here by method."
              />
            )}
          </div>
        </Card>
      </div>

      <RecordPaymentModal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        onRecorded={(payment: RecordedPayment, studentName: string) => {
          // The fresh OR prints its auto-allocation (v2.1) when present.
          setReceipt({
            payment,
            studentName,
            allocations: payment.allocations ?? null,
            unallocated: payment.unallocated ?? 0,
          });
          overview.reload();
        }}
      />
      <ReceiptModal
        open={!!receipt}
        onClose={() => setReceipt(null)}
        payment={receipt?.payment ?? null}
        studentName={receipt?.studentName}
        allocations={receipt?.allocations}
        unallocated={receipt?.unallocated}
      />
    </div>
  );
}
