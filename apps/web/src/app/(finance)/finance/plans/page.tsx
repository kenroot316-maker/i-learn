'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Menu,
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
import { api } from '@/lib/api';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { planCodeLabel } from '@/components/finance/status';
import { PaymentPlanModal } from '@/components/finance/PaymentPlanModal';
import type { PaymentPlan } from '@/components/finance/types';

/**
 * /finance/plans — the campus scheme menu (Track B §3, G2). Families pick a
 * plan at assessment time; the plan generates the installment schedule. One
 * honest rule, stated on the page and in the editor: changing a plan only
 * affects NEW assessments — schedules already issued keep their due dates.
 */
export default function FinancePlansPage() {
  const plans = useApi<PaymentPlan[]>('/finance/payment-plans');
  const [activeFilter, setActiveFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentPlan | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = plans.data ?? [];
    if (activeFilter === 'active') return list.filter((p) => p.active);
    if (activeFilter === 'inactive') return list.filter((p) => !p.active);
    return list;
  }, [plans.data, activeFilter]);

  async function toggleActive(plan: PaymentPlan) {
    setBusyId(plan.id);
    setError(null);
    try {
      await api(`/finance/payment-plans/${plan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !plan.active }),
      });
      plans.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function openNew() {
    setEditing(null);
    setModalOpen(true);
  }

  return (
    <div>
      <PageHeader
        title="Payment plans"
        sub="Tuition schemes families pick at enrollment — changing a plan only affects NEW assessments"
        actions={<Button onClick={openNew}>New payment plan</Button>}
      />

      {/* A failed GET must never read as "No payment plans" — the honest error
          stands alone and the empty state below stays off while it does. */}
      {plans.error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{plans.error}</ErrorNote>
          <RetryButton onClick={plans.reload} loading={plans.loading} />
        </div>
      )}
      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value)}
          className="max-w-[180px]"
          aria-label="Filter payment plans by status"
        >
          <option value="all">All plans</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </Select>
      </div>

      {plans.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : plans.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Plan</TH>
                <TH>Code</TH>
                <TH align="right">Installments</TH>
                <TH align="right">Gap</TH>
                <TH align="right">Due day</TH>
                <TH>Status</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((p) => (
                <TR key={p.id}>
                  <TD>
                    <span className="font-medium text-ink">{p.name}</span>
                    {p.description && (
                      <span className="mt-0.5 block max-w-md text-[12px] text-ink-3">
                        {p.description}
                      </span>
                    )}
                  </TD>
                  <TD className="text-ink-2">{planCodeLabel(p.code)}</TD>
                  <TD align="right" className="tabular-nums">
                    {p.installmentCount}
                  </TD>
                  <TD align="right" className="tabular-nums text-ink-2">
                    {p.gapMonths} {p.gapMonths === 1 ? 'month' : 'months'}
                  </TD>
                  <TD align="right" className="tabular-nums">
                    Day {p.dueDay}
                  </TD>
                  <TD>
                    {p.active ? (
                      <Badge tone="green">Active</Badge>
                    ) : (
                      <Badge tone="gray">Inactive</Badge>
                    )}
                  </TD>
                  <TD align="right" className="w-12">
                    <Menu
                      items={[
                        {
                          label: 'Edit',
                          icon: 'pencil',
                          onSelect: () => {
                            setEditing(p);
                            setModalOpen(true);
                          },
                        },
                        {
                          label: p.active ? 'Deactivate' : 'Reactivate',
                          icon: p.active ? 'x' : 'check',
                          danger: p.active,
                          onSelect: () => toggleActive(p),
                        },
                      ]}
                    >
                      <IconButton
                        icon="ellipsis"
                        label="Payment plan actions"
                        disabled={busyId === p.id}
                      />
                    </Menu>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      ) : (
        <Card>
          <EmptyState
            icon="calendar"
            title="No payment plans"
            body="Add the tuition schemes your campus offers — full payment, semestral, quarterly, monthly — so families can pick one when a fee charge is created."
            action={<Button onClick={openNew}>New payment plan</Button>}
          />
        </Card>
      )}

      <p className="mt-4 text-[12px] text-ink-3">
        A plan generates an installment schedule (first due at assessment, then the due day of each
        gap month). Editing or deactivating a plan never rewrites schedules already issued — use
        Regenerate schedule on a fee charge to rebuild one deliberately.
      </p>

      <PaymentPlanModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        plan={editing}
        onSaved={plans.reload}
      />
    </div>
  );
}
