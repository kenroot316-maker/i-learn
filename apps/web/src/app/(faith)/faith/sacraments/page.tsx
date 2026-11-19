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
  Input,
  Menu,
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
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useApi } from '@/components/student/use-api';
import { M11Off } from '@/components/faith/M11Off';
import { LoadError } from '@/components/faith/LoadError';
import { SacramentModal } from '@/components/faith/SacramentModal';
import { sacramentLabel, SACRAMENT_TYPES } from '@/components/faith/status';
import type { SacramentRecord } from '@/components/faith/types';

export default function FaithSacramentsPage() {
  const { faithEnabled, activeCampus } = useSession();
  const sacraments = useApi<SacramentRecord[]>(faithEnabled ? '/faith/sacraments' : null);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SacramentRecord | null>(null);
  const [deleting, setDeleting] = useState<SacramentRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    let list = sacraments.data ?? [];
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        `${s.student.person.firstName} ${s.student.person.lastName} ${s.student.lrn ?? ''} ${
          s.churchName ?? ''
        }`
          .toLowerCase()
          .includes(q),
      );
    }
    if (typeFilter) list = list.filter((s) => s.type === typeFilter);
    return list;
  }, [sacraments.data, query, typeFilter]);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/faith/sacraments/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      sacraments.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!faithEnabled) {
    return (
      <div>
        <PageHeader title="Sacraments" sub="Sacramental records for enrolled students" />
        <M11Off campusName={activeCampus?.name} />
      </div>
    );
  }

  const studentName = (s: SacramentRecord) =>
    `${s.student.person.lastName}, ${s.student.person.firstName}`;

  return (
    <div>
      <PageHeader
        title="Sacraments"
        sub="Sacramental records for enrolled students"
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            Record sacrament
          </Button>
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <LoadError message={sacraments.error} onRetry={sacraments.reload} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, LRN or church"
          className="max-w-xs"
        />
        <Select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="max-w-[200px]"
        >
          <option value="">All sacraments</option>
          {SACRAMENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {sacramentLabel(t)}
            </option>
          ))}
        </Select>
      </div>

      {sacraments.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : sacraments.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Student</TH>
                <TH>LRN</TH>
                <TH>Sacrament</TH>
                <TH>Date</TH>
                <TH>Church</TH>
                <TH>Officiant</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((s) => (
                <TR key={s.id}>
                  <TD>{studentName(s)}</TD>
                  <TD className="tabular-nums text-ink-2">{s.student.lrn ?? '—'}</TD>
                  <TD>
                    <Badge tone="purple">{sacramentLabel(s.type)}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap tabular-nums text-ink-2">
                    {s.date ? formatDate(s.date) : '—'}
                  </TD>
                  <TD className="text-ink-2">{s.churchName ?? '—'}</TD>
                  <TD className="text-ink-2">{s.officiant ?? '—'}</TD>
                  <TD align="right" className="w-12">
                    <Menu
                      items={[
                        {
                          label: 'Edit',
                          icon: 'pencil',
                          onSelect: () => {
                            setEditing(s);
                            setModalOpen(true);
                          },
                        },
                        {
                          label: 'Delete',
                          icon: 'trash',
                          danger: true,
                          onSelect: () => setDeleting(s),
                        },
                      ]}
                    >
                      <IconButton icon="ellipsis" label="Sacrament actions" />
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
            icon="cross"
            title={query || typeFilter ? 'No matching records' : 'No sacraments recorded'}
            body={
              query || typeFilter
                ? 'Try clearing the search or the sacrament filter.'
                : 'Record baptisms, confirmations and first communions to build each student’s sacramental record.'
            }
            action={
              !(query || typeFilter) ? (
                <Button
                  onClick={() => {
                    setEditing(null);
                    setModalOpen(true);
                  }}
                >
                  Record sacrament
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}

      <SacramentModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        record={editing}
        onSaved={sacraments.reload}
      />

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete sacramental record"
        sub={deleting ? `${studentName(deleting)} · ${sacramentLabel(deleting.type)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete} loading={busy}>
              Delete record
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          This permanently removes the record from the student’s sacramental history. Baptismal and
          confirmation records are often needed for graduation clearance, so confirm before
          deleting.
        </p>
      </Modal>
    </div>
  );
}
