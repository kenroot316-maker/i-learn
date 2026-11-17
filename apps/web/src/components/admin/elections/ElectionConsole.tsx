'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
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
  Menu,
  Modal,
  ProgressBar,
  Select,
  Spinner,
  Tabs,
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
import { useDebounced, shortRole, type UserRow } from '@/components/admin/shared';
import {
  BackLink,
  LinkButton,
  Notice,
  PanelSkeleton,
  StatusBadge,
  TurnoutPanel,
} from '@/components/vote/bits';
import { usePoll } from '@/components/vote/use-poll';
import {
  KIND_LABEL,
  STATUS_LABEL,
  scopeSuffix,
  type AdminElectionDetail,
  type AuditPayload,
  type LivePayload,
  type RollPreview,
} from '@/components/vote/types';
import { ElectionFormModal } from './ElectionForm';
import { PositionEditor } from './PositionEditor';
import {
  downloadCsv,
  eligibilitySummary,
  fileStem,
  isConfigurable,
  isDecided,
} from './helpers';

const MANAGER_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

type Tab = 'overview' | 'ballot' | 'roll' | 'audit';
type Lifecycle = 'open' | 'close' | 'publish' | 'cancel';

interface ChainPayload {
  electionId: string;
  recipe: string;
  sealedHead: string | null;
  matchesSealedHead: boolean | null;
  valid: boolean;
  head: string;
  ballotCount: number;
}

/**
 * What each transition does, in the words the person clicking it needs.
 *
 * These are not interchangeable and two of them are irreversible in a way the
 * data cannot undo — sealing the roll and sealing the tally — so each says so
 * plainly rather than sharing a generic "are you sure".
 */
const LIFECYCLE: Record<
  Lifecycle,
  { label: string; title: string; body: string; cta: string; danger?: boolean }
> = {
  open: {
    label: 'Open voting',
    title: 'Open voting and seal the roll?',
    body: 'The eligibility roll is built from the criteria on this election and frozen. Nobody can be added or removed from it afterwards, and positions and candidates can no longer be edited. Voters can cast a ballot as soon as the window opens.',
    cta: 'Open voting',
  },
  close: {
    label: 'Close voting',
    title: 'Close voting and seal the count?',
    body: 'No further ballots are accepted, and the head of the ballot chain is sealed. Any later change to a stored ballot would make the chain stop matching this seal — which is what makes tampering detectable rather than merely forbidden.',
    cta: 'Close voting',
  },
  publish: {
    label: 'Publish results',
    title: 'Publish the results?',
    body: 'The tally becomes visible to everyone eligible. Publish only once the commission has reviewed the count — there is no unpublish that erases the fact that it was shown.',
    cta: 'Publish results',
  },
  cancel: {
    label: 'Cancel election',
    title: 'Cancel this election?',
    body: 'The election stops. Ballots already cast are kept — they are still part of the chain — but no further votes are accepted and the results can never be published.',
    cta: 'Cancel election',
    danger: true,
  },
};

/**
 * `/admin/elections/[id]` — the election committee's console.
 *
 * One screen for the whole lifecycle: build the ballot, see who the roll will
 * contain, open, watch the count, close, publish, and audit. The turnout figures
 * are polled rather than pushed, because the request path already re-enters the
 * tenant guard on every tick and a live view must never disagree with the API
 * about who is allowed to see what.
 */
export function ElectionConsole({ electionId }: { electionId: string }) {
  const { user, hasFeature } = useSession();
  const canManage = MANAGER_ROLES.includes(user?.role ?? '');
  const advanced = hasFeature('elections.advanced');

  const [detail, setDetail] = useState<AdminElectionDetail | null>(null);
  const [roll, setRoll] = useState<RollPreview | null>(null);
  const [rollError, setRollError] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditPayload | null>(null);
  const [chain, setChain] = useState<ChainPayload | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Lifecycle | null>(null);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const live = usePoll<LivePayload>(`/elections/${electionId}/live`, 5000);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api<AdminElectionDetail>(`/elections/${electionId}/admin`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [electionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The roll and the audit are heavier reads and neither changes while a tab is
  // closed, so each is fetched when its tab is first opened.
  useEffect(() => {
    if (tab !== 'roll' || roll) return;
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<RollPreview>(`/elections/${electionId}/roll`);
        if (!cancelled) setRoll(payload);
      } catch (e) {
        if (!cancelled) setRollError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, electionId]);

  useEffect(() => {
    if (tab !== 'audit' || audit) return;
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<AuditPayload>(`/elections/${electionId}/audit`);
        if (!cancelled) setAudit(payload);
      } catch {
        /* the panel simply does not render */
      }
      try {
        const payload = await api<ChainPayload>(`/elections/${electionId}/chain`);
        if (!cancelled) setChain(payload);
      } catch {
        /* likewise */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, electionId]);

  /** Fires a transition, then re-reads the record rather than patching it locally. */
  async function transition(action: Lifecycle) {
    setBusy(true);
    setActionError(null);
    try {
      const updated = await api<AdminElectionDetail>(`/elections/${electionId}/${action}`, {
        method: 'POST',
      });
      setDetail(updated);
      // The roll changes shape with the lifecycle (preview → sealed), so it is
      // refetched rather than trusted from before the transition.
      setRoll(null);
      setAudit(null);
      setChain(null);
      setConfirm(null);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const status = detail?.status ?? 'DRAFT';
  const configurable = isConfigurable(status);
  const emptyPositions = useMemo(
    () => (detail?.positions ?? []).filter((position) => position.candidates.length === 0),
    [detail],
  );

  /** Everything the API checks before it will open — surfaced before the click. */
  const openBlockers: string[] = [];
  if (!detail?.positions.length) openBlockers.push('Add at least one position.');
  if (emptyPositions.length)
    openBlockers.push(
      `Add a candidate to ${emptyPositions.map((position) => `“${position.title}”`).join(', ')}.`,
    );
  if (detail && detail.turnout.eligible === 0)
    openBlockers.push('The eligibility criteria match nobody — widen them.');

  const canOpen = status === 'DRAFT' || status === 'SCHEDULED';
  const canClose = status === 'OPEN';
  const canPublish = status === 'CLOSED';
  const canCancel = status !== 'CANCELLED' && status !== 'PUBLISHED';

  function exportTally() {
    const tally = live.data?.results;
    if (!tally) return;
    downloadCsv(
      `${fileStem(detail?.title, 'results')}.csv`,
      ['Position', 'Scope', 'Rank', 'Candidate', 'Party', 'Status', 'Votes', 'Percent'],
      tally.positions.flatMap((position) =>
        position.candidates.map((candidate) => [
          position.title,
          scopeSuffix(position) ?? 'Campus-wide',
          candidate.rank,
          candidate.displayName,
          candidate.party ?? '',
          candidate.status,
          candidate.votes,
          candidate.percent,
        ]),
      ),
    );
  }

  function exportTurnout() {
    if (!live.data) return;
    downloadCsv(
      `${fileStem(detail?.title, 'turnout')}.csv`,
      ['Group', 'Eligible', 'Voted', 'Percent'],
      [
        ['All', live.data.turnout.eligible, live.data.turnout.voted, live.data.turnout.percent],
        ...live.data.byRole.map((row) => [row.role, row.eligible, row.voted, row.percent]),
        ...live.data.byLevel.map((row) => [row.levelType ?? 'Unspecified', row.eligible, row.voted, '']),
      ],
    );
  }

  if (loading) {
    return (
      <>
        <BackLink href="/admin/elections">All elections</BackLink>
        <div className="mt-4">
          <PageHeader title="Election" sub="Loading…" />
        </div>
        <PanelSkeleton className="mb-6 h-24" />
        <PanelSkeleton className="h-96" />
      </>
    );
  }

  if (error || !detail) {
    return (
      <>
        <BackLink href="/admin/elections">All elections</BackLink>
        <div className="mt-4">
          <ErrorNote>{error ?? 'That election is not available.'}</ErrorNote>
        </div>
      </>
    );
  }

  const turnoutPercent = detail.turnout.eligible
    ? Math.round((detail.turnout.voted / detail.turnout.eligible) * 100)
    : 0;

  return (
    <>
      <BackLink href="/admin/elections">All elections</BackLink>

      <div className="mt-4">
        <PageHeader
          title={detail.title}
          sub={
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge status={detail.status} />
              <span className="text-[13px] text-ink-2">
                {KIND_LABEL[detail.kind] ?? detail.kind} · {formatDateTime(detail.startsAt)} →{' '}
                {formatDateTime(detail.endsAt)}
              </span>
            </span>
          }
          actions={
            <>
              <LinkButton href={`/vote/${detail.id}`} variant="secondary" size="sm">
                <Icon name="externalLink" className="h-3.5 w-3.5" />
                Public page
              </LinkButton>
              {canManage && (
                <Menu
                  items={[
                    {
                      label: 'Edit details',
                      icon: 'pencil',
                      onSelect: () => setFormOpen(true),
                    },
                    ...(canOpen
                      ? [{ label: LIFECYCLE.open.label, icon: 'unlock' as const, onSelect: () => setConfirm('open') }]
                      : []),
                    ...(canClose
                      ? [{ label: LIFECYCLE.close.label, icon: 'lock' as const, onSelect: () => setConfirm('close') }]
                      : []),
                    ...(canPublish
                      ? [
                          {
                            label: LIFECYCLE.publish.label,
                            icon: 'checkCircle' as const,
                            onSelect: () => setConfirm('publish'),
                          },
                        ]
                      : []),
                    ...(canCancel
                      ? [
                          {
                            label: LIFECYCLE.cancel.label,
                            icon: 'trash' as const,
                            danger: true,
                            onSelect: () => setConfirm('cancel'),
                          },
                        ]
                      : []),
                  ]}
                >
                  <Button variant="secondary" size="sm">
                    <Icon name="gear" className="h-3.5 w-3.5" />
                    Manage
                  </Button>
                </Menu>
              )}
            </>
          }
        />
      </div>

      {actionError && (
        <div className="mb-5">
          <ErrorNote>{actionError}</ErrorNote>
        </div>
      )}

      {status === 'CANCELLED' && (
        <div className="mb-5">
          <Notice tone="warning">
            This election was cancelled. Ballots already cast are preserved in the chain, but no
            further votes are accepted and the results cannot be published.
          </Notice>
        </div>
      )}

      {canOpen && openBlockers.length > 0 && (
        <div className="mb-5 rounded-xl border border-hairline bg-surface/60 px-4 py-3.5">
          <p className="text-[13px] font-medium text-ink">Before this can open</p>
          <ul className="mt-2 space-y-1.5">
            {openBlockers.map((blocker) => (
              <li key={blocker} className="flex items-start gap-2 text-[13px] text-ink-2">
                <Icon name="alertCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                {blocker}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="On the roll" value={detail.turnout.eligible} hint="People eligible to vote" />
        <Stat label="Voted" value={detail.turnout.voted} hint={`${turnoutPercent}% turnout`} />
        <Stat label="Ballots cast" value={detail.turnout.ballotsCast} hint="Recorded on the chain" />
        <Stat
          label="Positions"
          value={detail.positions.length}
          hint={`${detail.positions.reduce((sum, position) => sum + position.candidates.length, 0)} candidates`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <Tabs
            className="mb-5"
            tabs={[
              { value: 'overview', label: 'Overview' },
              { value: 'ballot', label: 'Ballot' },
              { value: 'roll', label: 'Roll' },
              { value: 'audit', label: 'Audit' },
            ]}
            value={tab}
            onChange={setTab}
          />

          {tab === 'overview' && (
            <OverviewTab
              detail={detail}
              canManage={canManage}
              advanced={advanced}
              onEditEligibility={() => setFormOpen(true)}
              onChanged={() => {
                setRoll(null);
                void load();
              }}
            />
          )}

          {tab === 'ballot' && (
            <PositionEditor
              electionId={detail.id}
              positions={detail.positions}
              configurable={configurable}
              onChanged={() => void load()}
            />
          )}

          {tab === 'roll' && (
            <RollTab
              roll={roll}
              error={rollError}
              status={status}
              advanced={advanced}
              onExport={() => {
                if (roll) {
                  downloadCsv(
                    `${fileStem(detail.title, 'roll')}.csv`,
                    ['Group', 'Type', 'Count'],
                    [
                      ...roll.byRole.map((row) => [row.role, 'role', row.count]),
                      ...roll.byLevel.map((row) => [row.levelType ?? 'Unspecified', 'level', row.count]),
                    ],
                  );
                }
              }}
            />
          )}

          {tab === 'audit' && <AuditTab audit={audit} chain={chain} />}
        </div>

        <div className="min-w-0 space-y-6">
          {live.data ? (
            <TurnoutPanel
              live={live.data}
              title={status === 'OPEN' ? 'Live turnout' : 'Turnout'}
            />
          ) : (
            <PanelSkeleton className="h-64" />
          )}

          <Card>
            <CardHeader title="Lifecycle" />
            <dl className="divide-y divide-hairline border-t border-hairline">
              <Row label="Created" value={formatDateTime(detail.createdAt)} />
              <Row label="Roll sealed" value={formatDateTime(detail.lifecycle.rollSealedAt)} />
              <Row label="Opened" value={formatDateTime(detail.lifecycle.openedAt)} />
              <Row label="Closed" value={formatDateTime(detail.lifecycle.closedAt)} />
              <Row label="Published" value={formatDateTime(detail.lifecycle.publishedAt)} />
              <Row
                label="Results"
                value={detail.resultsVisibility === 'LIVE' ? 'Running count' : 'After close'}
              />
            </dl>
          </Card>

          <Card>
            <CardHeader title="Export" />
            <div className="space-y-2 px-5 pb-5">
              {advanced ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={!live.data?.results}
                    onClick={exportTally}
                  >
                    <Icon name="download" className="h-3.5 w-3.5" />
                    Results (CSV)
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={!live.data}
                    onClick={exportTurnout}
                  >
                    <Icon name="download" className="h-3.5 w-3.5" />
                    Turnout (CSV)
                  </Button>
                  <p className="pt-1 text-[12px] leading-relaxed text-ink-3">
                    Results export once the tally is visible to you — a running count while the
                    election is open, or the final count afterwards.
                  </p>
                </>
              ) : (
                <p className="text-[12px] leading-relaxed text-ink-3">
                  CSV export is part of Advanced Elections. Every figure on this page is still
                  visible on screen.
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>

      <ElectionFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        election={detail}
        onSaved={(saved) => {
          setDetail(saved);
          setRoll(null);
        }}
      />

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm ? LIFECYCLE[confirm].title : ''}
        sub={detail.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant={confirm && LIFECYCLE[confirm].danger ? 'danger' : 'primary'}
              loading={busy}
              onClick={() => confirm && transition(confirm)}
            >
              {confirm ? LIFECYCLE[confirm].cta : ''}
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed text-ink-2">
          {confirm ? LIFECYCLE[confirm].body : ''}
        </p>
        {confirm === 'open' && openBlockers.length > 0 && (
          <div className="mt-4">
            <ErrorNote>
              This election is not ready to open yet: {openBlockers.join(' ')}
            </ErrorNote>
          </div>
        )}
      </Modal>
    </>
  );
}

/* -------------------------------- fragments ------------------------------- */

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card className="p-5">
      <p className="text-[13px] text-ink-2">{label}</p>
      <p className="mt-1.5 text-[28px] leading-none font-semibold tracking-tight text-ink tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-2 text-[12px] text-ink-3">{hint}</p>}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-3">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="text-right text-[13px] text-ink">{value}</dd>
    </div>
  );
}

function OverviewTab({
  detail,
  canManage,
  advanced,
  onEditEligibility,
  onChanged,
}: {
  detail: AdminElectionDetail;
  canManage: boolean;
  advanced: boolean;
  onEditEligibility: () => void;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-6">
      {detail.description && (
        <Card>
          <CardHeader title="Description" />
          <p className="px-5 pb-5 text-[14px] leading-relaxed whitespace-pre-line text-ink-2">
            {detail.description}
          </p>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Who may vote"
          sub={eligibilitySummary(detail.eligibility)}
          action={
            canManage ? (
              <Button variant="ghost" size="sm" onClick={onEditEligibility}>
                <Icon name="pencil" className="h-3.5 w-3.5" />
                Edit
              </Button>
            ) : undefined
          }
        />
        <div className="px-5 pb-5">
          {detail.lifecycle.rollSealedAt ? (
            <p className="text-[13px] leading-relaxed text-ink-2">
              The roll was sealed when this election opened, so these criteria are now fixed. The
              people they selected are recorded on the Roll tab and cannot be changed — that is what
              stops anyone being added after voting has started.
            </p>
          ) : (
            <p className="text-[13px] leading-relaxed text-ink-2">
              This is the criteria a roll will be built from when the election opens. Nobody has
              been enrolled yet, so it can still change freely.
            </p>
          )}
        </div>
      </Card>

      <OfficersCard detail={detail} canManage={canManage} onChanged={onChanged} />

      <Card>
        <CardHeader title="How this ballot is protected" />
        <ul className="space-y-3 px-5 pb-5">
          {[
            'A person can vote once — the roll row is flipped inside the same transaction that stores the ballot, and the database refuses a second one.',
            'Ballots carry no voter column. The stored ballot cannot be traced back to a person through the API.',
            'Each ballot is hashed with the one before it, so a later edit or deletion breaks every link after it.',
            'The head of that chain is sealed when voting closes and recomputed on demand, so tampering is detectable rather than merely forbidden.',
          ].map((line) => (
            <li key={line} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-2">
              <Icon name="shield" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              {line}
            </li>
          ))}
        </ul>
        {!advanced && (
          <p className="border-t border-hairline px-5 py-3.5 text-[12px] leading-relaxed text-ink-3">
            These protections are part of the election itself, not of any tier — every campus that
            runs an election gets all of them.
          </p>
        )}
      </Card>
    </div>
  );
}

function OfficersCard({
  detail,
  canManage,
  onChanged,
}: {
  detail: AdminElectionDetail;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 250);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [selected, setSelected] = useState<UserRow | null>(null);
  const [role, setRole] = useState('MEMBER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!adding || selected) return;
    let cancelled = false;
    (async () => {
      try {
        const qs = debounced.trim() ? `?q=${encodeURIComponent(debounced.trim())}` : '';
        const rows = await api<UserRow[]>(`/users${qs}`);
        if (!cancelled) {
          setUsers(rows.filter((row) => !detail.officers.some((o) => o.userId === row.id)));
          setUsersError(null);
        }
      } catch (e) {
        if (!cancelled) setUsersError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adding, debounced, selected, detail.officers]);

  async function add() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/elections/${detail.id}/officers`, {
        method: 'POST',
        body: JSON.stringify({ userId: selected.id, role }),
      });
      setSelected(null);
      setQuery('');
      setAdding(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removeTarget) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/elections/${detail.id}/officers/${removeTarget.id}`, { method: 'DELETE' });
      setRemoveTarget(null);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Election committee"
        sub="Officers can run this election without being made a campus administrator."
        action={
          canManage ? (
            <Button variant="secondary" size="sm" onClick={() => setAdding((open) => !open)}>
              <Icon name="plus" className="h-3.5 w-3.5" />
              Add officer
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="px-5 pb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {adding && canManage && (
        <div className="border-t border-hairline px-5 py-4">
          {selected ? (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-ink">{selected.name}</p>
                <p className="truncate text-[12px] text-ink-3">{selected.email}</p>
              </div>
              <div className="w-32">
                <Select value={role} onChange={(event) => setRole(event.target.value)}>
                  <option value="MEMBER">Member</option>
                  <option value="CHAIR">Chair</option>
                </Select>
              </div>
              <Button size="sm" loading={busy} onClick={add}>
                Add
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search for an account by name or email"
                autoFocus
              />
              <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-hairline">
                {usersError ? (
                  <p className="px-4 py-3 text-[13px] text-ink-2">
                    The account directory is not readable by your role.
                  </p>
                ) : users.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-ink-3">No matching account.</p>
                ) : (
                  users.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setSelected(row)}
                      className="flex w-full items-center justify-between gap-3 border-b border-hairline px-4 py-2.5 text-left last:border-b-0 hover:bg-surface"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] text-ink">{row.name}</span>
                        <span className="block truncate text-[12px] text-ink-3">{row.email}</span>
                      </span>
                      <Badge tone="gray">{shortRole(row.role)}</Badge>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      )}

      {detail.officers.length === 0 ? (
        <p className="border-t border-hairline px-5 py-4 text-[13px] text-ink-3">
          No officers. Campus administrators and the registrar can already run any election on this
          campus; officers are how someone else is given that power for this one election only.
        </p>
      ) : (
        <ul className="divide-y divide-hairline border-t border-hairline">
          {detail.officers.map((officer) => (
            <li key={officer.id} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-ink">{officer.name}</p>
                <p className="truncate text-[12px] text-ink-3">{officer.email}</p>
              </div>
              <Badge tone={officer.role === 'CHAIR' ? 'blue' : 'gray'}>
                {officer.role === 'CHAIR' ? 'Chair' : 'Member'}
              </Badge>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setRemoveTarget({ id: officer.id, name: officer.name })}
                  className="text-[13px] text-ink-3 hover:text-danger"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={!!removeTarget}
        onClose={() => setRemoveTarget(null)}
        title="Remove this officer?"
        sub={removeTarget?.name}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveTarget(null)}>
              Keep them
            </Button>
            <Button variant="danger" loading={busy} onClick={remove}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed text-ink-2">
          They lose the ability to administer this election. If they are a campus administrator or
          the registrar, they keep that access through their own role.
        </p>
      </Modal>
    </Card>
  );
}

function RollTab({
  roll,
  error,
  status,
  advanced,
  onExport,
}: {
  roll: RollPreview | null;
  error: string | null;
  status: string;
  advanced: boolean;
  onExport: () => void;
}) {
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!roll) return <PanelSkeleton className="h-72" />;

  const votable = roll.total - roll.withoutLogin;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title={roll.sealed ? 'The sealed roll' : 'Who the roll will contain'}
          sub={
            roll.sealed
              ? 'Frozen when the election opened. These are the people who may vote.'
              : 'A preview. This becomes the roll the moment the election opens.'
          }
          action={
            <Badge tone={roll.sealed ? 'green' : 'gray'}>
              {roll.sealed ? 'Sealed' : 'Preview'}
            </Badge>
          }
        />

        <div className="grid gap-4 border-t border-hairline px-5 py-5 sm:grid-cols-3">
          <Figure label="On the roll" value={roll.total} />
          <Figure label="Can actually vote" value={votable} hint="Have a portal login" />
          <Figure label={roll.sealed ? 'Have voted' : 'Without a login'} value={roll.sealed ? roll.voted : roll.withoutLogin} />
        </div>

        {roll.withoutLogin > 0 && !roll.sealed && (
          <div className="px-5 pb-5">
            <Notice tone="warning">
              {roll.withoutLogin} eligible {roll.withoutLogin === 1 ? 'person has' : 'people have'} no
              portal login, so they cannot cast a ballot even once the election opens. An election
              needs at least one votable person to open at all.
            </Notice>
          </div>
        )}

        {advanced && roll.total > 0 && (
          <div className="px-5 pb-5">
            <Button variant="secondary" size="sm" onClick={onExport}>
              <Icon name="download" className="h-3.5 w-3.5" />
              Export roll summary (CSV)
            </Button>
          </div>
        )}
      </Card>

      <div className="grid gap-6 sm:grid-cols-2">
        <Card>
          <CardHeader title="By role" />
          <div className="border-t border-hairline">
            {roll.byRole.length === 0 ? (
              <p className="px-5 py-4 text-[13px] text-ink-3">Nobody matches.</p>
            ) : (
              roll.byRole.map((row) => (
                <div
                  key={row.role}
                  className="flex items-center justify-between border-b border-hairline px-5 py-3 text-[13px] last:border-b-0"
                >
                  <span className="text-ink-2">{row.role.toLowerCase()}</span>
                  <span className="tabular-nums text-ink">{row.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="By level" />
          <div className="border-t border-hairline">
            {roll.byLevel.length === 0 ? (
              <p className="px-5 py-4 text-[13px] text-ink-3">Nobody matches.</p>
            ) : (
              roll.byLevel.map((row) => (
                <div
                  key={row.levelType ?? 'none'}
                  className="flex items-center justify-between border-b border-hairline px-5 py-3 text-[13px] last:border-b-0"
                >
                  <span className="text-ink-2">{row.levelType ?? 'Unspecified'}</span>
                  <span className="tabular-nums text-ink">{row.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {!roll.sealed && status !== 'CANCELLED' && (
        <p className="text-[12px] leading-relaxed text-ink-3">
          This preview changes whenever the eligibility criteria change. It is a prediction, not a
          list — the roll that matters is built and sealed at the moment the election opens, which
          is what stops anyone being added while voting is under way.
        </p>
      )}
    </div>
  );
}

function AuditTab({ audit, chain }: { audit: AuditPayload | null; chain: ChainPayload | null }) {
  if (!audit) return <PanelSkeleton className="h-72" />;

  const { consistency, privacy } = audit;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Consistency"
          sub="The stored ballots, measured against the counter the election carries."
          action={
            <Badge tone={consistency.agrees ? 'green' : 'red'}>
              {consistency.agrees ? 'Agrees' : 'Mismatch'}
            </Badge>
          }
        />
        <TableWrap className="border-t border-hairline">
          <Table>
            <TBody>
              <TR>
                <TD className="text-ink-2">Ballots the election says were cast</TD>
                <TD align="right" className="tabular-nums">{consistency.ballotsCast}</TD>
              </TR>
              <TR>
                <TD className="text-ink-2">Ballots actually stored</TD>
                <TD align="right" className="tabular-nums">{consistency.ballotsStored}</TD>
              </TR>
              <TR>
                <TD className="text-ink-2">Voters marked as having voted</TD>
                <TD align="right" className="tabular-nums">{consistency.votedMarked}</TD>
              </TR>
              <TR>
                <TD className="text-ink-2">On the roll</TD>
                <TD align="right" className="tabular-nums">{consistency.eligible}</TD>
              </TR>
            </TBody>
          </Table>
        </TableWrap>
        {!consistency.agrees && (
          <div className="px-5 pb-5">
            <ErrorNote>
              The counter and the stored ballots disagree. Do not publish until the commission has
              reviewed this — it usually means a ballot was removed or edited outside the API.
            </ErrorNote>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="The count recipe" sub="Exactly what goes into a ballot hash." />
        <p className="px-5 pb-5 font-mono text-[12px] leading-relaxed break-words text-ink-2">
          {audit.recipe}
        </p>
      </Card>

      {chain && (
        <Card>
          <CardHeader
            title="Ballot chain"
            sub={`${chain.ballotCount} ballot${chain.ballotCount === 1 ? '' : 's'}`}
            action={
              <Badge tone={chain.valid && chain.matchesSealedHead !== false ? 'green' : 'red'}>
                {chain.valid && chain.matchesSealedHead !== false ? 'Verified' : 'Check'}
              </Badge>
            }
          />
          <div className="grid gap-4 border-t border-hairline px-5 py-5 sm:grid-cols-2">
            <Hash label="Recomputed head" value={chain.head} />
            <Hash label="Sealed at close" value={chain.sealedHead} />
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="What this design does and does not hide" />
        <ul className="space-y-3 px-5 pb-5">
          <li className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-2">
            <Icon
              name={privacy.ballotHasVoterColumn ? 'alertCircle' : 'checkCircle'}
              className={`mt-0.5 h-4 w-4 shrink-0 ${privacy.ballotHasVoterColumn ? 'text-danger' : 'text-success'}`}
            />
            A stored ballot {privacy.ballotHasVoterColumn ? 'does' : 'does not'} carry a voter
            column. {privacy.publicChainExposes}
          </li>
          <li className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-2">
            <Icon name="infoCircle" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
            {privacy.residualRisk}
          </li>
        </ul>
      </Card>
    </div>
  );
}

function Figure({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div>
      <p className="text-[11px] tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <p className="mt-1 text-[24px] leading-none font-semibold tracking-tight text-ink tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-1.5 text-[12px] text-ink-3">{hint}</p>}
    </div>
  );
}

function Hash({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <p className="mt-1 font-mono text-[12px] break-all text-ink-2">{value ?? '—'}</p>
    </div>
  );
}
