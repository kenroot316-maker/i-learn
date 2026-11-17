'use client';

import { Badge, EmptyState, TBody, TD, TH, THead, Table, TR, TableWrap } from '@/components/ui';
import { formatDate, formatPeso } from '@/lib/format';
import { paymentLabel, paymentTone } from '@/components/student/status';
import { methodLabel } from '@/components/finance/status';
import type { FinancePayment } from '@/components/student/portal-types';

export function PaymentHistoryTable({
  payments,
  emptyHint,
}: {
  payments: FinancePayment[];
  emptyHint?: string;
}) {
  if (!payments.length) {
    return (
      <EmptyState
        icon="wallet"
        title="No payments recorded"
        body={emptyHint ?? 'Payments made at the Finance Office or through the demo gateway appear here with their OR number.'}
      />
    );
  }
  return (
    <TableWrap>
      <Table>
        <THead>
          <TR>
            <TH>OR number</TH>
            <TH>Date</TH>
            <TH>Method</TH>
            <TH>Reference</TH>
            <TH align="right">Amount</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {payments.map((p) => (
            <TR key={p.id}>
              <TD className="font-medium tabular-nums">{p.orNumber}</TD>
              <TD className="whitespace-nowrap tabular-nums">{formatDate(p.paidAt)}</TD>
              <TD className="text-ink-2">{methodLabel(p.method)}</TD>
              <TD className="tabular-nums text-ink-2">{p.reference ?? '—'}</TD>
              <TD align="right">{formatPeso(p.amount)}</TD>
              <TD>
                <Badge tone={paymentTone(p.status)}>{paymentLabel(p.status)}</Badge>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </TableWrap>
  );
}
