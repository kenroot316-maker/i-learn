'use client';

import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
} from '@/components/ui';
import { formatDate, formatPeso } from '@/lib/format';
import { installmentLabel, installmentTone, methodLabel } from '@/components/finance/status';
import { paymentLabel, paymentTone } from '@/components/student/status';
import { PayAssessmentModal, type PayTarget } from '@/components/student/PayAssessmentModal';
import type {
  StudentStatement,
  StatementAssessmentBlock,
  StatementItem,
} from '@/components/finance/types';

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
 *
 * Track B §3 (G2): when the statement carries per-assessment schedule blocks,
 * each fee card also prints the installment schedule with its waterfall
 * status — the same view the finance desk sees, hidden entirely when the
 * assessment has no generated schedule.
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

/** The schedule block behind one fee group, from the API's per-assessment blocks. */
function blockFor(
  blocks: StatementAssessmentBlock[] | undefined,
  assessmentId: string,
): StatementAssessmentBlock | null {
  return blocks?.find((b) => b.assessmentId === assessmentId) ?? null;
}

export function FeeStatement({
  statement,
  studentName,
  onPaid,
}: {
  statement: StudentStatement;
  studentName: string;
  /** Called after a demo payment settles so the caller can reload the statement. */
  onPaid: () => void;
}) {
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
        groups.map((g) => {
          const block = blockFor(statement.assessments, g.assessmentId);
          return (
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

                {/* Installment schedule (Track B §3) — the same waterfall the
                    finance desk sees, hidden entirely when the assessment has
                    no generated schedule. */}
                {block && block.installments.length > 0 && (
                  <div className="mt-5">
                    <p className="mb-2 text-[13px] font-medium text-ink">
                      Installment schedule
                      {block.plan ? (
                        <span className="font-normal text-ink-2"> · {block.plan.name}</span>
                      ) : null}
                    </p>
                    <div className="overflow-hidden rounded-xl border border-hairline">
                      <Table>
                        <THead>
                          <TR>
                            <TH className="w-10">#</TH>
                            <TH>Installment</TH>
                            <TH align="right">Amount</TH>
                            <TH>Due date</TH>
                            <TH>Status</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {block.installments.map((i) => (
                            <TR key={`${i.seq}-${i.label}`}>
                              <TD className="tabular-nums text-ink-2">{i.seq}</TD>
                              <TD>{i.label}</TD>
                              <TD align="right" className="tabular-nums">
                                {formatPeso(i.amount)}
                              </TD>
                              <TD className="whitespace-nowrap text-ink-2">
                                {i.dueDate ? formatDate(i.dueDate) : '—'}
                              </TD>
                              <TD>
                                <Badge tone={installmentTone(i.status)}>
                                  {installmentLabel(i.status)}
                                </Badge>
                              </TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </div>
                  </div>
                )}
              </div>
            </Card>
          );
        })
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
          {statement.payments.length ? (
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
                  {statement.payments.map((p) => {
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
