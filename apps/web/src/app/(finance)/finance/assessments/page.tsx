'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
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
import { api } from '@/lib/api';
import { useApi } from '@/components/student/use-api';
import { paymentTone, paymentLabel } from '@/components/student/status';
import {
  discountValueLabel,
  installmentLabel,
  installmentTone,
  methodLabel,
  planCodeLabel,
} from '@/components/finance/status';
import { AssessmentModal } from '@/components/finance/AssessmentModal';
import type {
  AdminAssessment,
  PaymentPlan,
  StudentStatement,
  StatementPayment,
} from '@/components/finance/types';

function paidOf(a: AdminAssessment): number {
  return (
    Math.round(
      a.payments.filter((p) => p.status === 'CONFIRMED').reduce((s, p) => s + p.amount, 0) * 100,
    ) / 100
  );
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
  // Track B §3 (G2/G3): the full assessment — plan, discount snapshots and
  // the installment schedule ride on GET /finance/assessments/:id. On a
  // pre-plan backend the fetch fails and the list row below renders exactly
  // as before.
  const detail = useApi<AdminAssessment>(viewing ? `/finance/assessments/${viewing.id}` : null);
  const shown: AdminAssessment | null = detail.data ?? viewing;

  // Regenerate-schedule dialog state (Track B §3).
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPlanId, setRegenPlanId] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenDone, setRegenDone] = useState(false);
  // The dropdown must only ever offer ACTIVE plans — the regenerate endpoint
  // rejects deactivated ones with 400. Ask server-side (?active=true) and keep
  // the client-side cut so a backend that ignores the param can never
  // resurrect a dead option either.
  const regenPlans = useApi<PaymentPlan[]>(
    regenOpen ? '/finance/payment-plans?active=true' : null,
  );
  const regenPlanOptions = useMemo(
    () => (regenPlans.data ?? []).filter((p) => p.active),
    [regenPlans.data],
  );

  useEffect(() => {
    if (!viewing) {
      setRegenOpen(false);
      setRegenPlanId('');
      setRegenError(null);
      setRegenBusy(false);
      setRegenDone(false);
    }
  }, [viewing]);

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

  async function submitRegenerate() {
    if (!viewing) return;
    if (!regenPlanId) {
      setRegenError('Select a payment plan.');
      return;
    }
    setRegenBusy(true);
    setRegenError(null);
    try {
      await api(`/finance/assessments/${viewing.id}/regenerate-plan`, {
        method: 'POST',
        body: JSON.stringify({ paymentPlanId: regenPlanId }),
      });
      setRegenOpen(false);
      setRegenPlanId('');
      setRegenDone(true);
      detail.reload();
      assessments.reload();
    } catch (e) {
      setRegenError((e as Error).message);
    } finally {
      setRegenBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Fee charges"
        sub="Student fee charges for the active academic year"
        actions={<Button onClick={() => setCreateOpen(true)}>New fee charge</Button>}
      />

      {assessments.error && (
        <div className="mb-6">
          <ErrorNote>{assessments.error}</ErrorNote>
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
      ) : rows.length ? (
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

            {/* Track B §3 (G2/G3): the plan, discount snapshots and generated
                installment schedule. Renders only when the assessment has
                schedule data — a pre-plan backend (or plan-less charge) keeps
                the modal exactly as it was. */}
            {shown && (shown.paymentPlan || (shown.discounts?.length ?? 0) > 0) && (
              <div className="text-[13px] text-ink-2">
                {shown.paymentPlan && (
                  <p>
                    Payment plan:{' '}
                    <span className="font-medium text-ink">{shown.paymentPlan.name}</span>{' '}
                    <span className="text-ink-3">({planCodeLabel(shown.paymentPlan.code)})</span>
                  </p>
                )}
                {(shown.discounts?.length ?? 0) > 0 && (
                  <p className={shown.paymentPlan ? 'mt-1' : ''}>
                    Discounts:{' '}
                    {shown.discounts?.map((d, i) => (
                      <span key={d.id ?? d.name}>
                        {i > 0 && ', '}
                        <span className="font-medium text-ink">{d.name}</span>
                        {d.amount != null && ` ${formatPeso(d.amount)}`}
                        {d.kind && d.value != null && d.amount == null
                          ? ` (${discountValueLabel(d.kind, d.value)})`
                          : ''}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            )}

            {/* Inline confirmation for a regeneration — the refreshed schedule
                below is the real proof; this line just names what happened. */}
            {regenDone && (
              <p className="rounded-xl border border-success/20 bg-success/5 px-4 py-2.5 text-[13px] text-success">
                Installment schedule regenerated — payments already recorded stay applied.
              </p>
            )}

            {/* Track B §3 (G2): the generated installment schedule with its
                waterfall status. Renders only when the detail endpoint
                answered with a schedule — the plain list row never invents one. */}
            {shown && (shown.installments?.length ?? 0) > 0 && (
              <div>
                <CardHeader
                  title="Installment schedule"
                  sub="Status follows the money: cumulative confirmed payments against each due date"
                  className="px-0 pt-0"
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setRegenPlanId(shown.paymentPlan?.id ?? '');
                        setRegenError(null);
                        setRegenDone(false);
                        setRegenOpen(true);
                      }}
                    >
                      Regenerate schedule
                    </Button>
                  }
                />
                <TableWrap>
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
                      {shown.installments?.map((inst) => (
                        <TR key={inst.id}>
                          <TD className="tabular-nums text-ink-2">{inst.seq}</TD>
                          <TD>{inst.label}</TD>
                          <TD align="right" className="tabular-nums">
                            {formatPeso(inst.amount)}
                          </TD>
                          <TD className="whitespace-nowrap text-ink-2">
                            {inst.dueDate ? formatDate(inst.dueDate) : '—'}
                          </TD>
                          <TD>
                            <Badge tone={installmentTone(inst.status)}>
                              {installmentLabel(inst.status)}
                            </Badge>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableWrap>
              </div>
            )}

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

      {/* Regenerate schedule (Track B §3): pick a plan, confirm, and the API
          rebuilds the installment schedule from it. Payments already recorded
          keep their allocations — the waterfall simply re-derives each
          installment's status from the same money. */}
      <Modal
        open={regenOpen}
        onClose={() => {
          if (!regenBusy) setRegenOpen(false);
        }}
        title="Regenerate installment schedule"
        sub={
          viewing
            ? `${viewing.student.person.firstName} ${viewing.student.person.lastName} · SY ${viewing.academicYearCode ?? ''}`
            : undefined
        }
        width="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRegenOpen(false)} disabled={regenBusy}>
              Cancel
            </Button>
            <Button onClick={submitRegenerate} loading={regenBusy} disabled={!regenPlanId}>
              Regenerate
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Rebuilds the installment schedule from the selected payment plan. Payments already
            recorded stay applied — only the schedule and its due dates change.
          </p>
          {regenPlans.error ? (
            <ErrorNote>{regenPlans.error}</ErrorNote>
          ) : (
            <Field
              label="Payment plan"
              required
              hint={
                regenPlanOptions.length === 0
                  ? 'No active payment plans on this campus — add or reactivate one under Payment plans first.'
                  : 'Changing a plan here affects only this fee charge, never the plan definitions.'
              }
            >
              <Select
                value={regenPlanId}
                onChange={(e) => setRegenPlanId(e.target.value)}
                disabled={regenPlans.loading}
              >
                <option value="">Select a plan…</option>
                {regenPlanOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {planCodeLabel(p.code)} · {p.installmentCount} installment
                    {p.installmentCount === 1 ? '' : 's'}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {regenError && <ErrorNote>{regenError}</ErrorNote>}
        </div>
      </Modal>
    </div>
  );
}
