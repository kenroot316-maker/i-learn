'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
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
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { feeCategoryLabel } from '@/components/finance/status';
import { FeeItemModal } from '@/components/finance/FeeItemModal';
import type { FeeItem } from '@/components/finance/types';

export default function FinanceFeesPage() {
  const fees = useApi<FeeItem[]>('/finance/fee-items');
  const [activeFilter, setActiveFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FeeItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = fees.data ?? [];
    if (activeFilter === 'active') return list.filter((f) => f.active);
    if (activeFilter === 'inactive') return list.filter((f) => !f.active);
    return list;
  }, [fees.data, activeFilter]);

  async function toggleActive(item: FeeItem) {
    setBusyId(item.id);
    setError(null);
    try {
      await api(`/finance/fee-items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !item.active }),
      });
      fees.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Fee structure"
        sub="Fee items available when charging students"
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            New fee item
          </Button>
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {fees.error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{fees.error}</ErrorNote>
          <RetryButton onClick={fees.reload} loading={fees.loading} />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value)}
          className="max-w-[180px]"
        >
          <option value="all">All items</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </Select>
      </div>

      {fees.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : fees.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Category</TH>
                <TH>Grade level</TH>
                <TH align="right">Amount</TH>
                <TH>Status</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((f) => (
                <TR key={f.id}>
                  <TD className="font-medium text-ink">{f.name}</TD>
                  <TD className="text-ink-2">{feeCategoryLabel(f.category)}</TD>
                  <TD className="text-ink-2">{f.gradeLevel ?? 'All levels'}</TD>
                  <TD align="right">{formatPeso(f.amount)}</TD>
                  <TD>
                    {f.active ? <Badge tone="green">Active</Badge> : <Badge tone="gray">Inactive</Badge>}
                  </TD>
                  <TD align="right" className="w-12">
                    <Menu
                      items={[
                        {
                          label: 'Edit',
                          icon: 'pencil',
                          onSelect: () => {
                            setEditing(f);
                            setModalOpen(true);
                          },
                        },
                        {
                          label: f.active ? 'Deactivate' : 'Reactivate',
                          icon: f.active ? 'x' : 'check',
                          danger: f.active,
                          onSelect: () => toggleActive(f),
                        },
                      ]}
                    >
                      <IconButton icon="ellipsis" label="Fee item actions" disabled={busyId === f.id} />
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
            icon="list"
            title="No fee items"
            body="Add fee items to build the campus fee structure used to bill students."
            action={
              <Button
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                New fee item
              </Button>
            }
          />
        </Card>
      )}

      <FeeItemModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        item={editing}
        onSaved={fees.reload}
      />
    </div>
  );
}
