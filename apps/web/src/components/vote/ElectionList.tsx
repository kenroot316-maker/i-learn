'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Card, EmptyState, ErrorNote, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { LinkButton } from './bits';
import { KIND_LABEL, STATUS_LABEL, STATUS_TONE, type MyElection } from './types';

/**
 * `/vote` — every election this person is on the roll for.
 *
 * `GET /elections/mine` is the only source: it is built from the sealed roll, so
 * an election this person cannot vote in simply is not in the list. There is no
 * client-side eligibility reasoning anywhere on this page, and that is on
 * purpose — eligibility derived in the browser is eligibility that can be
 * wrong.
 */
export function ElectionList() {
  const { hasFeature, loading: sessionLoading } = useSession();
  const [elections, setElections] = useState<MyElection[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (sessionLoading) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await api<MyElection[]>('/elections/mine');
        if (cancelled) return;
        setElections(list);
        // Best effort: the endpoint answers `[]` rather than 403 for a voter, so
        // a failure here must not take the page down.
        try {
          const managed = await api<unknown[]>('/elections/admin');
          if (!cancelled) setCanManage(Array.isArray(managed) && managed.length > 0);
        } catch {
          /* ignore */
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionLoading]);

  if (!sessionLoading && !hasFeature('elections')) {
    return (
      <>
        <PageHeader title="Elections" />
        <Card>
          <EmptyState
            icon="ballot"
            title="Elections are not enabled for this campus"
            body="A campus administrator can turn the Elections module on in the campus settings."
          />
        </Card>
      </>
    );
  }

  const open = elections?.filter((e) => e.status === 'OPEN') ?? [];
  const upcoming = elections?.filter((e) => e.status === 'SCHEDULED') ?? [];
  const past =
    elections?.filter((e) => ['CLOSED', 'PUBLISHED', 'CANCELLED'].includes(e.status)) ?? [];
  const awaiting = open.filter((e) => !e.hasVoted);

  return (
    <>
      <PageHeader
        title="Elections"
        sub="Elections your campus has put you on the roll for"
        actions={
          canManage ? (
            <LinkButton href="/admin/elections" variant="secondary">
              <Icon name="gear" className="h-4 w-4" />
              Manage elections
            </LinkButton>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {elections === null ? (
        <PanelListSkeleton />
      ) : elections.length === 0 ? (
        <Card>
          <EmptyState
            icon="ballot"
            title="Nothing to vote on right now"
            body="When your campus opens an election you are eligible for, it appears here with a countdown to the closing time."
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {awaiting.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3 text-[13px] text-accent">
              <Icon name="clock" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {awaiting.length === 1
                  ? 'One open election is waiting for your vote.'
                  : `${awaiting.length} open elections are waiting for your vote.`}
              </span>
            </div>
          )}

          <Section title="Open now" elections={open} />
          <Section title="Upcoming" elections={upcoming} />
          <Section title="Closed" elections={past} />
        </div>
      )}
    </>
  );
}

function Section({ title, elections }: { title: string; elections: MyElection[] }) {
  if (elections.length === 0) return null;
  return (
    <div>
      <h2 className="mb-2.5 text-[11px] font-medium tracking-[0.08em] text-ink-3 uppercase">
        {title}
      </h2>
      <Card className="divide-y divide-hairline">
        {elections.map((election) => (
          <ElectionRow key={election.id} election={election} />
        ))}
      </Card>
    </div>
  );
}

function ElectionRow({ election }: { election: MyElection }) {
  const openNow = election.status === 'OPEN';
  const decided = election.status === 'PUBLISHED' || election.status === 'CANCELLED';

  const href = openNow && !election.hasVoted ? `/vote/${election.id}/ballot` : `/vote/${election.id}`;

  return (
    <div className="flex flex-wrap items-center gap-4 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/vote/${election.id}`}
            className="truncate text-[15px] font-medium text-ink hover:underline"
          >
            {election.title}
          </Link>
          <Badge tone={STATUS_TONE[election.status]}>{STATUS_LABEL[election.status]}</Badge>
          {election.hasVoted && (
            <Badge tone="blue">
              <Icon name="check" className="mr-1 h-3 w-3" />
              You voted
            </Badge>
          )}
        </div>
        <p className="mt-1 text-[13px] text-ink-2">
          {KIND_LABEL[election.kind] ?? election.kind} · {formatDateTime(election.startsAt)} →{' '}
          {formatDateTime(election.endsAt)}
        </p>
        {election.hasVoted && election.votedAt && (
          <p className="mt-0.5 text-[12px] text-ink-3">
            Recorded {formatDate(election.votedAt)} · your role on the roll was{' '}
            {election.myRole.toLowerCase()}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {election.resultsPublic && decided && (
          <Link
            href={`/vote/${election.id}/results`}
            className="text-[13px] text-accent transition-opacity hover:opacity-80"
          >
            Results
          </Link>
        )}
        {election.hasVoted ? (
          <Link
            href={`/vote/${election.id}/verify`}
            className="text-[13px] text-ink-2 transition-colors hover:text-ink"
          >
            Verify receipt
          </Link>
        ) : null}
        <LinkButton
          href={href}
          variant={openNow && !election.hasVoted ? 'primary' : 'secondary'}
          size="sm"
        >
          {openNow && !election.hasVoted ? 'Cast your vote' : 'Open'}
        </LinkButton>
      </div>
    </div>
  );
}

function PanelListSkeleton() {
  return (
    <div className={cn('space-y-3')}>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[92px] animate-pulse rounded-2xl border border-hairline bg-surface" />
      ))}
    </div>
  );
}
