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
import {
  discountAppliesToLabel,
  discountKindLabel,
  discountValueLabel,
} from '@/components/finance/status';
import { DiscountModal } from '@/components/finance/DiscountModal';
import type { Discount } from '@/components/finance/types';

/**
 * /finance/discounts — the campus discount definitions (Track B §3, G3).
 * Assessments snapshot name + amount at issue time, so these definitions feed
 * NEW assessments only. PERCENT comes off tuition first; FIXED amounts are how
 * DepEd subsidies (ESC grant, SHS voucher) enter the system as a discount.
 */
export default function FinanceDiscountsPage() {
  const discounts = useApi<Discount[]>('/finance/discounts');
  const [activeFilter, setActiveFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Discount | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = discounts.data ?? [];
    if (activeFilter === 'active') return list.filter((d) => d.active);
    if (activeFilter === 'inactive') return list.filter((d) => !d.active);
    return list;
  }, [discounts.data, activeFilter]);

  async function toggleActive(discount: Discount) {
    setBusyId(discount.id);
    setError(null);
    try {
      await api(`/finance/discounts/${discount.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !discount.active }),
      });
      discounts.reload();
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
        title="Discounts"
        sub="Percent and peso deductions assessments snapshot at issue time"
        actions={<Button onClick={openNew}>New discount</Button>}
      />

      {/* A failed GET must never read as "No discounts" — the honest error
          stands alone and the empty state below stays off while it does. */}
      {discounts.error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{discounts.error}</ErrorNote>
          <RetryButton onClick={discounts.reload} loading={discounts.loading} />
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
          aria-label="Filter discounts by status"
        >
          <option value="all">All discounts</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </Select>
      </div>

      {discounts.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : discounts.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Kind</TH>
                <TH align="right">Value</TH>
                <TH>Applies to</TH>
                <TH>Status</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((d) => (
                <TR key={d.id}>
                  <TD className="font-medium text-ink">{d.name}</TD>
                  <TD className="text-ink-2">{discountKindLabel(d.kind)}</TD>
                  <TD align="right" className="tabular-nums">
                    {discountValueLabel(d.kind, d.value)}
                  </TD>
                  <TD className="text-ink-2">{discountAppliesToLabel(d.appliesTo)}</TD>
                  <TD>
                    {d.active ? (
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
                            setEditing(d);
                            setModalOpen(true);
                          },
                        },
                        {
                          label: d.active ? 'Deactivate' : 'Reactivate',
                          icon: d.active ? 'x' : 'check',
                          danger: d.active,
                          onSelect: () => toggleActive(d),
                        },
                      ]}
                    >
                      <IconButton
                        icon="ellipsis"
                        label="Discount actions"
                        disabled={busyId === d.id}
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
            icon="banknote"
            title="No discounts"
            body="Add sibling, academic, employee and DepEd subsidy (ESC grant, SHS voucher) discounts so they can be applied when a fee charge is created."
            action={<Button onClick={openNew}>New discount</Button>}
          />
        </Card>
      )}

      <p className="mt-4 text-[12px] text-ink-3">
        PERCENT deductions come off tuition fee lines first; FIXED amounts suit vouchers and ESC
        grants (a peso amount off). Editing a definition never changes assessments already issued —
        each one keeps the snapshot taken when it was created.
      </p>

      <DiscountModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        discount={editing}
        onSaved={discounts.reload}
      />
    </div>
  );
}
