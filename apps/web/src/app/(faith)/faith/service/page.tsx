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
  Modal,
  Select,
  Skeleton,
  StatCard,
  TBody,
  TD,
  Textarea,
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
import { serviceLogLabel, serviceLogTone } from '@/components/faith/status';
import type { ServiceLog } from '@/components/faith/types';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export default function FaithServicePage() {
  const { faithEnabled, activeCampus } = useSession();
  const logs = useApi<ServiceLog[]>(faithEnabled ? '/faith/service-logs' : null);

  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [rejecting, setRejecting] = useState<ServiceLog | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const list = logs.data ?? [];
    return statusFilter ? list.filter((l) => l.status === statusFilter) : list;
  }, [logs.data, statusFilter]);

  const totals = useMemo(() => {
    const list = logs.data ?? [];
    const sum = (status: string) =>
      list.filter((l) => l.status === status).reduce((s, l) => s + l.hours, 0);
    return {
      pending: list.filter((l) => l.status === 'PENDING').length,
      approvedHours: Math.round(sum('APPROVED') * 100) / 100,
      pendingHours: Math.round(sum('PENDING') * 100) / 100,
      rejected: list.filter((l) => l.status === 'REJECTED').length,
    };
  }, [logs.data]);

  async function approve(log: ServiceLog) {
    setBusyId(log.id);
    setError(null);
    try {
      await api(`/faith/service-logs/${log.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status: 'APPROVED' }),
      });
      logs.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function confirmReject() {
    if (!rejecting) return;
    if (!rejectNote.trim()) {
      setError('A reason is required to reject a service log.');
      return;
    }
    setBusyId(rejecting.id);
    setError(null);
    try {
      await api(`/faith/service-logs/${rejecting.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status: 'REJECTED', reviewNote: rejectNote.trim() }),
      });
      setRejecting(null);
      setRejectNote('');
      logs.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  if (!faithEnabled) {
    return (
      <div>
        <PageHeader title="Service hours" sub="Community service logs" />
        <M11Off campusName={activeCampus?.name} />
      </div>
    );
  }

  const studentName = (l: ServiceLog) =>
    `${l.student.person.lastName}, ${l.student.person.firstName}`;

  return (
    <div>
      <PageHeader
        title="Service hours"
        sub="Review and approve community service logs"
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <LoadError message={logs.error} onRetry={logs.reload} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Pending review"
          value={logs.loading || logs.error ? '—' : totals.pending}
          icon="clock"
          hint="Awaiting a decision"
        />
        <StatCard
          label="Pending hours"
          value={logs.loading || logs.error ? '—' : totals.pendingHours}
          icon="clipboard"
        />
        <StatCard
          label="Approved hours"
          value={logs.loading || logs.error ? '—' : totals.approvedHours}
          icon="checkCircle"
        />
        <StatCard
          label="Rejected logs"
          value={logs.loading || logs.error ? '—' : totals.rejected}
          icon="x"
        />
      </div>

      <div className="mt-8 mb-4 flex flex-wrap items-center gap-3">
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="max-w-[200px]"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {serviceLogLabel(s)}
            </option>
          ))}
        </Select>
      </div>

      {logs.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : logs.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Student</TH>
                <TH>Date</TH>
                <TH>Activity</TH>
                <TH align="right">Hours</TH>
                <TH>Status</TH>
                <TH>Reviewed</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((l) => (
                <TR key={l.id}>
                  <TD>
                    <div className="font-medium text-ink">{studentName(l)}</div>
                    <div className="tabular-nums text-[12px] text-ink-3">{l.student.lrn ?? '—'}</div>
                  </TD>
                  <TD className="whitespace-nowrap tabular-nums text-ink-2">{formatDate(l.date)}</TD>
                  <TD className="max-w-[280px] text-ink-2">
                    <span className="line-clamp-2">{l.description}</span>
                  </TD>
                  <TD align="right">{l.hours}</TD>
                  <TD>
                    <Badge tone={serviceLogTone(l.status)}>{serviceLogLabel(l.status)}</Badge>
                  </TD>
                  <TD className="max-w-[220px] text-[13px] text-ink-2">
                    {l.reviewedBy ? (
                      <>
                        <span className="text-ink">{l.reviewedBy.name}</span>
                        {l.reviewNote ? ` — ${l.reviewNote}` : ''}
                      </>
                    ) : (
                      '—'
                    )}
                  </TD>
                  <TD align="right" className="w-12">
                    {l.status === 'PENDING' ? (
                      <Menu
                        items={[
                          {
                            label: 'Approve',
                            icon: 'checkCircle',
                            onSelect: () => approve(l),
                          },
                          {
                            label: 'Reject',
                            icon: 'x',
                            danger: true,
                            onSelect: () => {
                              setRejecting(l);
                              setRejectNote('');
                            },
                          },
                        ]}
                      >
                        <IconButton icon="ellipsis" label="Review actions" disabled={busyId === l.id} />
                      </Menu>
                    ) : (
                      <span className="text-[13px] text-ink-3">Reviewed</span>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      ) : (
        <Card>
          <EmptyState
            icon={statusFilter === 'PENDING' ? 'checkCircle' : 'inbox'}
            title={
              statusFilter === 'PENDING'
                ? 'Nothing waiting for review'
                : 'No service logs'
            }
            body={
              statusFilter === 'PENDING'
                ? 'All submitted service hours have been reviewed. Check another status to see the history.'
                : 'Service hours submitted by students and advisers appear here for review.'
            }
            action={
              statusFilter === 'PENDING' ? (
                <Button variant="secondary" onClick={() => setStatusFilter('')}>
                  View all logs
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}

      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title="Reject service log"
        sub={rejecting ? `${studentName(rejecting)} · ${rejecting.hours} hours` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejecting(null)} disabled={busyId === rejecting?.id}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmReject} loading={busyId === rejecting?.id}>
              Reject log
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            The student will see this reason on their service record. Be specific so they can correct
            and resubmit.
          </p>
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink">
              Reason <span className="text-danger">*</span>
            </label>
            <Textarea
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="e.g. Activity not part of an approved community service programme"
              required
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
