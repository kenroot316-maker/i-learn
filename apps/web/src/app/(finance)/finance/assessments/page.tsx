'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Input,
  Modal,
  Skeleton,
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
import { paymentTone, paymentLabel } from '@/components/student/status';
import { methodLabel } from '@/components/finance/status';
import { AssessmentModal } from '@/components/finance/AssessmentModal';
import type { AdminAssessment, StudentStatement, StatementPayment } from '@/components/finance/types';

function paidOf(a: AdminAssessment): number {
  return Math.round(
    a.payments.filter((p) => p.status === 'CONFIRMED').reduce((s, p) => s + p.amount, 0) * 100,
  ) / 100;
}

/** "Tuition ₱3,000 · Misc ₱2,000 · Credit ₱100" — a payment's applied lines. */
function appliedSummary(p: StatementPayment): string | null {
  if (!p.allocations.length && p.unallocated <= 0.005) return null;
  const parts = p.allocations.map((a) => `${a.itemName} ${formatPeso(a.amount)}`);
  if (p.unallocated > 0.005) parts.push(`Credit ${formatPeso(p.unallocated)}`);
  return parts.join(' · ');
}

export default function FinanceAssessmentsPage() {
  const assessments = useApi<AdminAssessment[]>('/finance/assessments');
  const [createOpen, setCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [viewing, setViewing] = useState<AdminAssessment | null>(null);
  // The per-fee statement (v2.1) behind the statement modal — fetched for the
  // student of the charge being viewed, so the desk sees how confirmed money
  // was applied line by line, not just the per-charge totals.
  const statement = useApi<StudentStatement>(
    viewing ? `/finance/students/${viewing.student.id}/statement` : null,
  );

  const rows = useMemo(() => {
    const list = assessments.data ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) =>
      `${a.student.person.firstName} ${a.student.person.lastName} ${a.student.lrn ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [assessments.data, query]);

  return (
    <div>
      <PageHeader
        title="Fee charges"
        sub="Student fee charges for the active academic year"
        actions={<Button onClick={() => setCreateOpen(true)}>New fee charge</Button>}
      />

      {assessments.error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{assessments.error}</ErrorNote>
          <RetryButton onClick={assessments.reload} loading={assessments.loading} />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or LRN"
          className="max-w-xs"
        />
      </div>

      {assessments.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : assessments.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Student</TH>
                <TH>LRN</TH>
                <TH>School year</TH>
                <TH align="right">Items</TH>
                <TH align="right">Total</TH>
                <TH align="right">Paid</TH>
                <TH align="right">Balance</TH>
                <TH>Created</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((a) => {
                const paid = paidOf(a);
                const balance = Math.round((a.total - paid) * 100) / 100;
                return (
                  <TR key={a.id} onClick={() => setViewing(a)}>
                    <TD>
                      {a.student.person.lastName}, {a.student.person.firstName}
                    </TD>
                    <TD className="tabular-nums text-ink-2">{a.student.lrn ?? '—'}</TD>
                    <TD className="text-ink-2">{a.academicYearCode ?? '—'}</TD>
                    <TD align="right">{a.items.length}</TD>
                    <TD align="right">{formatPeso(a.total)}</TD>
                    <TD align="right">{formatPeso(paid)}</TD>
                    <TD align="right">
                      {balance > 0 ? (
                        formatPeso(balance)
                      ) : (
                        <Badge tone="green">Paid</Badge>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap text-ink-2">{formatDate(a.createdAt)}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </TableWrap>
      ) : (
        <Card>
          <EmptyState
            icon="clipboard"
            title={query ? 'No matching fee charges' : 'No fee charges yet'}
            body={
              query
                ? 'No fee charge matches that name or LRN.'
                : 'Create a fee charge to bill a student from the campus fee structure.'
            }
            action={
              !query ? <Button onClick={() => setCreateOpen(true)}>New fee charge</Button> : undefined
            }
          />
        </Card>
      )}

      <AssessmentModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={assessments.reload}
      />

      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing ? `${viewing.student.person.firstName} ${viewing.student.person.lastName}` : ''}
        sub={
          viewing?.academicYearCode
            ? `Fee charge breakdown · SY ${viewing.academicYearCode}`
            : 'Fee charge breakdown'
        }
        width="max-w-2xl"
        footer={<Button onClick={() => setViewing(null)}>Close</Button>}
      >
        {viewing && (
          <div className="space-y-5">
            {statement.error && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ErrorNote>{statement.error}</ErrorNote>
                <Button variant="secondary" size="sm" onClick={statement.reload}>
                  Retry statement
                </Button>
              </div>
            )}
            {/* Per-fee statement (v2.1): each line shows how much confirmed
                money auto-allocated to it and what is still outstanding. */}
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
                {viewing.items.map((i) => {
                  const s = statement.data?.items.find((x) => x.assessmentItemId === i.id);
                  return (
                    <TR key={i.id}>
                      <TD>{i.name}</TD>
                      <TD align="right">{formatPeso(i.amount)}</TD>
                      <TD align="right" className="text-ink-2">
                        {statement.loading ? '—' : formatPeso(s?.allocatedConfirmed ?? 0)}
                      </TD>
                      <TD align="right" className="font-medium">
                        {statement.loading ? '—' : formatPeso(s?.outstanding ?? i.amount)}
                      </TD>
                    </TR>
                  );
                })}
                <TR>
                  <TD className="font-medium">Total</TD>
                  <TD align="right" className="font-medium">
                    {formatPeso(viewing.total)}
                  </TD>
                  <TD align="right" className="font-medium">
                    {statement.loading
                      ? '—'
                      : formatPeso(
                          statement.data?.items
                            .filter((x) => x.assessmentId === viewing.id)
                            .reduce((s, x) => s + x.allocatedConfirmed, 0) ?? 0,
                        )}
                  </TD>
                  <TD align="right" className="font-medium">
                    {statement.loading
                      ? '—'
                      : formatPeso(
                          statement.data?.items
                            .filter((x) => x.assessmentId === viewing.id)
                            .reduce((s, x) => s + x.outstanding, 0) ?? 0,
                        )}
                  </TD>
                </TR>
              </TBody>
            </Table>

            {/* Account-level context for this student's money (v2.1). */}
            {statement.data && statement.data.totals.creditAdvance > 0.005 && (
              <p className="rounded-xl border border-success/20 bg-success/5 px-4 py-2.5 text-[13px] text-success">
                Credit / advance on account: {formatPeso(statement.data.totals.creditAdvance)}
                <span className="ml-1 text-ink-2">
                  — confirmed money not yet applied to any fee line.
                </span>
              </p>
            )}

            <div>
              <CardHeader title="Payments" className="px-0 pt-0" />
              {viewing.payments.length ? (
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>OR</TH>
                        <TH align="right">Amount</TH>
                        <TH>Status</TH>
                        <TH>Applied to</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {viewing.payments.map((p) => {
                        // Allocation detail comes from the statement's payment
                        // list (same OR number); pre-allocation legacy rows and
                        // pending ones simply show —
                        const sp = statement.data?.payments.find((x) => x.id === p.id);
                        const summary = sp ? appliedSummary(sp) : null;
                        return (
                          <TR key={p.id}>
                            <TD className="tabular-nums">{p.orNumber}</TD>
                            <TD align="right">{formatPeso(p.amount)}</TD>
                            <TD>
                              <Badge tone={paymentTone(p.status)}>{paymentLabel(p.status)}</Badge>
                            </TD>
                            <TD className="text-ink-2">{statement.loading ? '—' : (summary ?? '—')}</TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </TableWrap>
              ) : (
                <p className="text-[13px] text-ink-3">No payments linked to this fee charge.</p>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
