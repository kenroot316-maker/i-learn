'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
} from '@/components/ui';
import { formatDate, formatPeso } from '@/lib/format';
import { api } from '@/lib/api';
import { methodLabel } from '@/components/finance/status';
import { paymentLabel, paymentTone } from '@/components/student/status';
import { PayAssessmentModal, type PayTarget } from '@/components/student/PayAssessmentModal';
import type { StudentStatement, StatementItem, StatementPayment } from '@/components/finance/types';

/**
 * Read-only per-fee statement (v2.1) — the family-facing view of the same
 * read model the finance desk uses. Each fee line shows what was assessed,
 * how much CONFIRMED money auto-allocated to it, and what is still
 * outstanding; account totals and credit/advance ride on top, and the demo
 * gateway can settle an outstanding charge.
 *
 * Served from GET /finance/students/:studentId/statement, which enforces
 * self/linked-child access for STUDENT/PARENT callers — so this component
 * never has to guess what the caller may see.
 */

interface ItemGroup {
  assessmentId: string;
  academicYearCode: string;
  items: StatementItem[];
  outstanding: number;
}

function groupItems(items: StatementItem[]): ItemGroup[] {
  const groups: ItemGroup[] = [];
  const byId = new Map<string, ItemGroup>();
  for (const item of items) {
    let g = byId.get(item.assessmentId);
    if (!g) {
      g = {
        assessmentId: item.assessmentId,
        academicYearCode: item.academicYearCode,
        items: [],
        outstanding: 0,
      };
      byId.set(item.assessmentId, g);
      groups.push(g);
    }
    g.items.push(item);
    g.outstanding = Math.round((g.outstanding + item.outstanding) * 100) / 100;
  }
  return groups;
}

interface StatementPaymentPage {
  payments: StatementPayment[];
  page: { limit: number; hasMore: boolean; nextCursor: { paidAt: string; id: string } | null };
}

export function FeeStatement({
  statement,
  studentId,
  studentName,
  onPaid,
}: {
  statement: StudentStatement;
  studentId: string;
  studentName: string;
  /** Called after a demo payment settles so the caller can reload the statement. */
  onPaid: () => void;
}) {
  const [payments, setPayments] = useState(statement.payments);
  const [paymentCursor, setPaymentCursor] = useState<StatementPaymentPage['page']['nextCursor']>(null);
  const [paymentsHasMore, setPaymentsHasMore] = useState(false);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentsLoadingMore, setPaymentsLoadingMore] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [paymentsReload, setPaymentsReload] = useState(0);
  const historyRequestRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    historyRequestRef.current += 1;
    setPaymentsLoading(true);
    setPaymentsError(null);
    api<StatementPaymentPage>(`/finance/students/${studentId}/statement/payments?limit=50`)
      .then((result) => {
        if (cancelled) return;
        setPayments(result.payments);
        setPaymentCursor(result.page.nextCursor);
        setPaymentsHasMore(result.page.hasMore);
      })
      .catch((error) => {
        if (!cancelled) setPaymentsError((error as Error).message);
      })
      .finally(() => {
        if (!cancelled) setPaymentsLoading(false);
      });
    return () => { cancelled = true; };
  }, [studentId, statement, paymentsReload]);

  async function loadMorePayments() {
    if (!paymentCursor || paymentsLoadingMore) return;
    const requestGeneration = historyRequestRef.current;
    setPaymentsLoadingMore(true);
    setPaymentsError(null);
    const params = new URLSearchParams({
      limit: '50',
      cursorPaidAt: paymentCursor.paidAt,
      cursorId: paymentCursor.id,
    });
    try {
      const result = await api<StatementPaymentPage>(
        `/finance/students/${studentId}/statement/payments?${params.toString()}`,
      );
      if (requestGeneration !== historyRequestRef.current) return;
      setPayments((current) => [...current, ...result.payments]);
      setPaymentCursor(result.page.nextCursor);
      setPaymentsHasMore(result.page.hasMore);
    } catch (error) {
      setPaymentsError((error as Error).message);
    } finally {
      setPaymentsLoadingMore(false);
    }
  }

  const [payTarget, setPayTarget] = useState<PayTarget | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const groups = groupItems(statement.items);
  const { totals } = statement;

  return (
    <div className="space-y-6">
      {/* Totals — the same arithmetic the finance desk sees. */}
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div>
          <dt className="text-[13px] text-ink-2">Total fees</dt>
          <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{formatPeso(totals.totalAssessed)}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-ink-2">Paid (confirmed)</dt>
          <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{formatPeso(totals.totalPaidConfirmed)}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-ink-2">Outstanding</dt>
          <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{formatPeso(totals.totalOutstanding)}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-ink-2">Credit / advance</dt>
          <dd className="mt-0.5 text-[15px] font-medium tabular-nums">
            {totals.creditAdvance > 0.005 ? (
              <Badge tone="green">{formatPeso(totals.creditAdvance)}</Badge>
            ) : (
              <span className="text-ink-3">{formatPeso(0)}</span>
            )}
          </dd>
        </div>
      </dl>

      {groups.length ? (
        groups.map((g) => (
          <Card key={g.assessmentId}>
            <CardHeader
              title={`Fees · SY ${g.academicYearCode}`}
              sub={`${g.items.length} fee item${g.items.length === 1 ? '' : 's'}`}
              action={
                g.outstanding > 0.005 ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setPayTarget({
                        id: g.assessmentId,
                        label: `SY ${g.academicYearCode}`,
                        balance: g.outstanding,
                      });
                      setPayOpen(true);
                    }}
                  >
                    Pay (demo)
                  </Button>
                ) : (
                  <Badge tone="green">Fully paid</Badge>
                )
              }
            />
            <div className="px-5 pb-5">
              <div className="overflow-hidden rounded-xl border border-hairline">
                <Table>
                  <THead>
                    <TR>
                      <TH>Fee item</TH>
                      <TH align="right">Amount</TH>
                      <TH align="right">Allocated</TH>
                      <TH align="right">Outstanding</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {g.items.map((item) => (
                      <TR key={item.assessmentItemId}>
                        <TD>{item.name}</TD>
                        <TD align="right">{formatPeso(item.amount)}</TD>
                        <TD align="right" className="text-ink-2">
                          {formatPeso(item.allocatedConfirmed)}
                        </TD>
                        <TD align="right" className="font-medium">
                          {item.outstanding > 0.005 ? (
                            formatPeso(item.outstanding)
                          ) : (
                            <span className="text-success">Settled</span>
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          </Card>
        ))
      ) : (
        <Card>
          <EmptyState
            icon="docText"
            title="No fees on file"
            body="Your fees are created by the Finance Office from the campus fee structure. Contact them if this looks wrong."
          />
        </Card>
      )}

      <Card>
        <CardHeader title="Payment history" sub="Where each receipt's money was applied" />
        <div className="px-5 pb-5">
          {paymentsLoading ? (
            <div className="py-6 text-center text-[13px] text-ink-3">Loading payment history…</div>
          ) : paymentsError && !payments.length ? (
            <div className="space-y-3"><ErrorNote>{paymentsError}</ErrorNote><Button variant="secondary" onClick={() => setPaymentsReload((value) => value + 1)}>Retry</Button></div>
          ) : payments.length ? (
            <div className="overflow-hidden rounded-xl border border-hairline">
              <Table>
                <THead>
                  <TR>
                    <TH>OR number</TH>
                    <TH>Date</TH>
                    <TH>Method</TH>
                    <TH align="right">Amount</TH>
                    <TH>Status</TH>
                    <TH className="hidden md:table-cell">Applied to</TH>
                  </TR>
                </THead>
                <TBody>
                  {payments.map((p) => {
                    const applied = p.allocations.length
                      ? p.allocations.map((a) => `${a.itemName} ${formatPeso(a.amount)}`).join(' · ')
                      : null;
                    return (
                      <TR key={p.id}>
                        <TD className="font-medium tabular-nums">{p.orNumber}</TD>
                        <TD className="whitespace-nowrap tabular-nums text-ink-2">
                          {formatDate(p.paidAt)}
                        </TD>
                        <TD className="text-ink-2">{methodLabel(p.method)}</TD>
                        <TD align="right">{formatPeso(p.amount)}</TD>
                        <TD>
                          <Badge tone={paymentTone(p.status)}>{paymentLabel(p.status)}</Badge>
                        </TD>
                        <TD className="hidden text-[12px] text-ink-2 md:table-cell">
                          {p.status === 'CONFIRMED'
                            ? (applied ??
                              (p.unallocated > 0.005
                                ? `Credit ${formatPeso(p.unallocated)}`
                                : '—'))
                            : '—'}
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          ) : (
            <EmptyState
              icon="wallet"
              title="No payments recorded"
              body="Payments made at the Finance Office or through the demo gateway appear here with their OR number."
            />
          )}
          {paymentsError && payments.length > 0 && <div className="mt-3"><ErrorNote>{paymentsError}</ErrorNote></div>}
          {paymentsHasMore && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-[12px] text-ink-3">Showing {payments.length} receipts · more available</span>
              <Button size="sm" variant="secondary" onClick={loadMorePayments} loading={paymentsLoadingMore} disabled={paymentsLoadingMore}>Load more</Button>
            </div>
          )}
          {!paymentsHasMore && !paymentsLoading && payments.length > 0 && (
            <p className="mt-4 text-[12px] text-ink-3">All {payments.length} receipts loaded</p>
          )}
        </div>
      </Card>

      <PayAssessmentModal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        target={payTarget}
        studentName={studentName}
        onDone={onPaid}
      />
    </div>
  );
}
