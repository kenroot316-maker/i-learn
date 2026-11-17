'use client';

import { useCallback, useEffect, useState } from 'react';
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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await api<AdminElectionRow[]>('/elections/admin'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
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
    setLoadingEditFor(row.id);
    setActionError(null);
    try {
      const detail = await api<AdminElectionDetail>(`/elections/${row.id}/admin`);
      setEditing(detail);
      setFormOpen(true);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setLoadingEditFor(null);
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

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : rows.length === 0 ? (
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
              {rows.map((row) => {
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

      <ElectionFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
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
