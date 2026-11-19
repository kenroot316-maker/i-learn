'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Input,
  Select,
  Menu,
  Modal,
  ProgressBar,
  Skeleton,
  StatCard,
  Table,
  TableWrap,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  KIND_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  type AdminElectionDetail,
  type AdminElectionRow,
} from '@/components/vote/types';
import { RetryButton } from '@/components/portal/retry';
import { ElectionFormModal } from './ElectionForm';

/** Roles that may create and administer any election on their campus. */
const MANAGER_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

function turnoutPercent(row: AdminElectionRow): number {
  if (!row.eligible) return 0;
  return Math.round((row.voted / row.eligible) * 100);
}

/**
 * `/admin/elections` — the election committee's home.
 *
 * The list is deliberately operational rather than decorative: every row already
 * answers "is it open, is the ballot built, how many have voted", so a committee
 * can see the state of the whole campus without opening each election.
 */
export function AdminElections() {
  const router = useRouter();
  const { user, hasFeature, loading: sessionLoading } = useSession();
  const canManage = MANAGER_ROLES.includes(user?.role ?? '');
  const moduleOn = hasFeature('elections');

  const [rows, setRows] = useState<AdminElectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminElectionDetail | null>(null);
  const [loadingEditFor, setLoadingEditFor] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AdminElectionRow | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const listRequestRef = useRef(0);
  // An editor detail request belongs to the row the user clicked. Ignore it
  // if another row is opened or the modal is dismissed before it completes.
  const editRequestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const payload = await api<AdminElectionRow[]>('/elections/admin');
      if (requestId === listRequestRef.current) setRows(payload);
    } catch (e) {
      if (requestId === listRequestRef.current) setError((e as Error).message);
    } finally {
      if (requestId === listRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionLoading || !moduleOn) {
      if (!sessionLoading && !moduleOn) setLoading(false);
      return;
    }
    void load();
  }, [load, moduleOn, sessionLoading]);

  function upsert(row: AdminElectionRow) {
    setRows((prev) => {
      const exists = prev.some((entry) => entry.id === row.id);
      return exists ? prev.map((entry) => (entry.id === row.id ? row : entry)) : [row, ...prev];
    });
  }

  // The list row carries counts, not the eligibility/window detail the edit form
  // needs, so editing opens the console's record first. One extra call only when
  // someone actually clicks Edit.
  async function openEditor(row: AdminElectionRow) {
    const requestId = ++editRequestRef.current;
    setLoadingEditFor(row.id);
    setActionError(null);
    try {
      const detail = await api<AdminElectionDetail>(`/elections/${row.id}/admin`);
      if (requestId !== editRequestRef.current) return;
      setEditing(detail);
      setFormOpen(true);
    } catch (e) {
      if (requestId === editRequestRef.current) setActionError((e as Error).message);
    } finally {
      if (requestId === editRequestRef.current) setLoadingEditFor(null);
    }
  }

  async function cancelElection(row: AdminElectionRow) {
    setCancelling(true);
    setActionError(null);
    try {
      await api(`/elections/${row.id}/cancel`, { method: 'POST' });
      upsert({ ...row, status: 'CANCELLED' });
      setCancelTarget(null);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setCancelling(false);
    }
  }

  if (!sessionLoading && !moduleOn) {
    return (
      <>
        <PageHeader title="Elections" sub="Campus elections and referenda." />
        <Card>
          <EmptyState
            icon="ballot"
            title="Elections are not enabled for this campus"
            body="Turn on Elections for this campus to create ballots, seal a roll, and publish results."
            action={
              canManage ? (
                <Link
                  href="/admin/campuses"
                  className="text-[13px] font-medium text-accent hover:underline"
                >
                  Open campus settings
                </Link>
              ) : undefined
            }
          />
        </Card>
      </>
    );
  }

  const filteredRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (!q) return true;
      return [row.title, row.kind, row.status]
        .some((value) => value.toLocaleLowerCase().includes(q));
    }).sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());
  }, [rows, query, statusFilter]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = useMemo(
    () => filteredRows.slice((page - 1) * pageSize, page * pageSize),
    [filteredRows, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [query, statusFilter, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const open = rows.filter((row) => row.status === 'OPEN').length;
  const ballots = rows.reduce((sum, row) => sum + row.ballotsCast, 0);

  return (
    <>
      <PageHeader
        title="Elections"
        sub="Ballots, the eligibility roll, and results for this campus."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                editRequestRef.current += 1;
                setLoadingEditFor(null);
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Icon name="plus" className="h-4 w-4" />
              New election
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={() => void load()} loading={loading} />
          </div>
        </div>
      )}
      {actionError && (
        <div className="mb-6">
          <ErrorNote>{actionError}</ErrorNote>
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard label="Elections" value={rows.length} icon="ballot" />
          <StatCard label="Voting open now" value={open} icon="radio" />
          <StatCard label="Ballots cast" value={ballots} icon="trophy" />
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1 sm:max-w-sm">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search elections by title or type" aria-label="Search elections" />
          </div>
          <div className="w-48">
            <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter elections by status">
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </div>
          <span className="text-[12px] text-ink-3">{filteredRows.length} matching elections</span>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : rows.length === 0 && error ? null : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon="ballot"
            title="No elections yet"
            body="Create one to build a ballot. It stays a draft — invisible to voters — until you open it."
            action={
              canManage ? (
                <Button
                  onClick={() => {
                    setEditing(null);
                    setFormOpen(true);
                  }}
                >
                  <Icon name="plus" className="h-4 w-4" />
                  New election
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : filteredRows.length === 0 ? (
        <Card><EmptyState icon="search" title="No matching elections" body="Try another title or status filter." action={<Button variant="secondary" onClick={() => { setQuery(''); setStatusFilter(''); }}>Clear filters</Button>} /></Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Election</TH>
                <TH>Status</TH>
                <TH>Window</TH>
                <TH>Ballot</TH>
                <TH>Turnout</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {visibleRows.map((row) => {
                const percent = turnoutPercent(row);
                return (
                  <TR key={row.id}>
                    <TD>
                      <Link href={`/admin/elections/${row.id}`} className="group block min-w-0">
                        <p className="truncate font-medium text-ink group-hover:text-accent">
                          {row.title}
                        </p>
                        <p className="truncate text-[12px] text-ink-3">
                          {KIND_LABEL[row.kind] ?? row.kind}
                          {row.resultsVisibility === 'LIVE' ? ' · live results' : ''}
                        </p>
                      </Link>
                    </TD>
                    <TD>
                      <Badge tone={STATUS_TONE[row.status]}>
                        {STATUS_LABEL[row.status] ?? row.status}
                      </Badge>
                    </TD>
                    <TD className="whitespace-nowrap text-[13px] text-ink-2">
                      {formatDateTime(row.startsAt)}
                      <span className="text-ink-3"> → </span>
                      {formatDateTime(row.endsAt)}
                    </TD>
                    <TD className="whitespace-nowrap text-[13px] text-ink-2">
                      {row.positions} position{row.positions === 1 ? '' : 's'}
                      <span className="text-ink-3"> · </span>
                      {row.candidates} candidate{row.candidates === 1 ? '' : 's'}
                    </TD>
                    <TD className="w-44">
                      <div className="flex items-center justify-between gap-3 text-[13px]">
                        <span className="tabular-nums text-ink">
                          {row.voted}/{row.eligible}
                        </span>
                        <span className="tabular-nums text-ink-3">{percent}%</span>
                      </div>
                      <ProgressBar value={percent} className="mt-2" />
                    </TD>
                    <TD align="right">
                      <div className="flex justify-end">
                        <Menu
                          items={[
                            {
                              label: 'Open election',
                              icon: 'gear',
                              onSelect: () => router.push(`/admin/elections/${row.id}`),
                            },
                            {
                              label: 'View public page',
                              icon: 'externalLink',
                              onSelect: () => {
                                window.open(`/vote/${row.id}`, '_blank', 'noopener');
                              },
                            },
                            ...(canManage
                              ? [
                                  {
                                    label: 'Edit details',
                                    icon: 'pencil' as const,
                                    onSelect: () => void openEditor(row),
                                  },
                                  ...(row.status === 'PUBLISHED'
                                    ? []
                                    : [
                                        {
                                          label: 'Cancel election',
                                          icon: 'trash' as const,
                                          danger: true,
                                          onSelect: () => setCancelTarget(row),
                                        },
                                      ]),
                                ]
                              : []),
                          ]}
                        >
                          <IconButton
                            icon="ellipsis"
                            label="Election actions"
                            disabled={loadingEditFor === row.id}
                          />
                        </Menu>
                      </div>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </TableWrap>
      )}

      {!loading && filteredRows.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-ink-3" aria-live="polite">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filteredRows.length)} of {filteredRows.length} elections
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-28">
              <Select aria-label="Elections per page" value={String(pageSize)} onChange={(event) => setPageSize(Number(event.target.value))}>
                <option value="10">10 rows</option><option value="20">20 rows</option><option value="50">50 rows</option>
              </Select>
            </div>
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
            <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">Page {page} of {pageCount}</span>
            <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</Button>
          </div>
        </div>
      )}

      <ElectionFormModal
        open={formOpen}
        onClose={() => {
          editRequestRef.current += 1;
          setLoadingEditFor(null);
          setFormOpen(false);
        }}
        election={editing}
        onSaved={(saved) => {
          // The form answers with the admin detail; the list wants the row shape,
          // so refresh rather than hand-map between two views of one record.
          void load();
          setEditing(saved);
        }}
      />

      <Modal
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        title="Cancel this election?"
        sub={cancelTarget?.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={cancelling}
              onClick={() => cancelTarget && cancelElection(cancelTarget)}
            >
              Cancel election
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed text-ink-2">
          Cancelling stops the election and is recorded in the audit trail. Ballots already cast
          are kept — they are still part of the chain — but no further votes are accepted and the
          results cannot be published.
        </p>
      </Modal>
    </>
  );
}
