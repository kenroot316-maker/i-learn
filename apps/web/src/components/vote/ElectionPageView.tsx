'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Card, CardHeader, EmptyState, ErrorNote } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  BackLink,
  CandidateCard,
  ElectionBanner,
  LinkButton,
  Notice,
  PanelSkeleton,
  ReactionBar,
  TurnoutPanel,
} from './bits';
import { usePoll } from './use-poll';
import { scopeSuffix, type ElectionPage, type LivePayload, type ReactionCount } from './types';

/**
 * `/vote/[id]` — the branded election page.
 *
 * Read-only by design: the only writes reachable from here are a reaction (an
 * engagement signal, not a vote) and the link onward to the ballot. Nothing on
 * this page reveals a tally before results are public — the page it fetches
 * (`GET /elections/:id`) does not carry results at all, which is a stronger
 * guarantee than hiding them in the UI.
 */
export function ElectionPageView({ electionId }: { electionId: string }) {
  const { hasFeature } = useSession();
  const advanced = hasFeature('elections.advanced');

  const [page, setPage] = useState<ElectionPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reactions, setReactions] = useState<ReactionCount[]>([]);
  const [reactError, setReactError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<ElectionPage>(`/elections/${electionId}`);
        if (!cancelled) setPage(payload);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [electionId]);

  // One poller feeds both the turnout panel and the reaction counts, instead of
  // two independent requests competing for the same screen.
  const live = usePoll<LivePayload>(page ? `/elections/${electionId}/live` : null);

  useEffect(() => {
    if (live.data) setReactions(live.data.reactions);
  }, [live.data]);

  const react = useCallback(
    async (emoji: string) => {
      setReactError(null);
      try {
        const result = await api<{ reactions: ReactionCount[] }>(
          `/elections/${electionId}/reactions`,
          { method: 'POST', body: JSON.stringify({ emoji }) },
        );
        setReactions(result.reactions);
      } catch (e) {
        setReactError((e as Error).message);
      }
    },
    [electionId],
  );

  if (error) {
    const missing = /not found/i.test(error);
    return (
      <>
        <BackLink href="/vote">All elections</BackLink>
        <div className="mt-4">
          {missing ? (
            <Card>
              <EmptyState
                icon="ballot"
                title="This election is not available to you"
                body="Either it is not open to your role, or it belongs to another campus. Elections you are eligible for are listed under Elections."
                action={<LinkButton href="/vote">Back to elections</LinkButton>}
              />
            </Card>
          ) : (
            <ErrorNote>{error}</ErrorNote>
          )}
        </div>
      </>
    );
  }

  if (!page) {
    return (
      <>
        <PageHeader title="Election" sub="Loading…" />
        <PanelSkeleton className="mb-6 h-72" />
        <PanelSkeleton className="h-96" />
      </>
    );
  }

  const openNow = page.status === 'OPEN';
  const voted = !!page.myBallot?.hasVoted;
  const onRoll = page.myBallot !== null;
  const decided = page.status === 'PUBLISHED';
  const totalCandidates = page.positions.reduce((sum, p) => sum + p.candidates.length, 0);

  return (
    <>
      <BackLink href="/vote">All elections</BackLink>

      <div className="mt-4">
        <ElectionBanner
          title={page.title}
          description={page.description}
          bannerAssetId={page.bannerAssetId}
          status={page.status}
          kind={page.kind}
          startsAt={page.startsAt}
          endsAt={page.endsAt}
          meta={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <Icon name="ballot" className="h-3.5 w-3.5" />
                {page.positions.length} position{page.positions.length === 1 ? '' : 's'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Icon name="users" className="h-3.5 w-3.5" />
                {totalCandidates} candidate{totalCandidates === 1 ? '' : 's'}
              </span>
              {onRoll && (
                <span className="inline-flex items-center gap-1.5">
                  <Icon name="userCheck" className="h-3.5 w-3.5" />
                  You are on the roll as {page.myBallot!.role.toLowerCase()}
                </span>
              )}
            </div>
          }
          actions={
            <>
              {openNow && onRoll && !voted && (
                <LinkButton href={`/vote/${page.id}/ballot`}>
                  <Icon name="ballot" className="h-4 w-4" />
                  Cast your vote
                </LinkButton>
              )}
              {voted && (
                <LinkButton href={`/vote/${page.id}/verify`} variant="secondary">
                  <Icon name="shield" className="h-4 w-4" />
                  Verify my receipt
                </LinkButton>
              )}
              {page.resultsPublic && (
                <LinkButton href={`/vote/${page.id}/results`} variant={voted ? 'ghost' : 'secondary'}>
                  <Icon name="chartBar" className="h-4 w-4" />
                  Results
                </LinkButton>
              )}
              {page.canManage && (
                <LinkButton href={`/admin/elections/${page.id}`} variant="ghost">
                  <Icon name="gear" className="h-4 w-4" />
                  Manage
                </LinkButton>
              )}
            </>
          }
        />
      </div>

      {openNow && onRoll && !voted && (
        <div className="mb-6">
          <Notice tone="info">
            Your vote is secret and final. When you are done you will get a one-time
            receipt code — that code is the only way to confirm your ballot later, so
            keep it somewhere you can find it.
          </Notice>
        </div>
      )}

      {voted && page.myBallot?.votedAt && (
        <div className="mb-6">
          <Notice tone="success">
            Your ballot was recorded on {formatDate(page.myBallot.votedAt)} and is in the
            count. A vote cannot be changed or withdrawn.
          </Notice>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {page.positions.length === 0 ? (
            <Card>
              <EmptyState
                icon="clipboard"
                title="No positions have been configured yet"
                body="The election committee has not published the positions for this election."
              />
            </Card>
          ) : (
            page.positions.map((position) => (
              <Card key={position.id}>
                <CardHeader
                  title={position.title}
                  sub={
                    <>
                      {position.maxSelections > 1
                        ? `Voters pick up to ${position.maxSelections}`
                        : 'Voters pick one'}
                      {scopeSuffix(position) ? ` · ${scopeSuffix(position)}` : ''}
                    </>
                  }
                  action={<Badge tone="gray">{position.candidates.length} running</Badge>}
                />
                {position.description && (
                  <p className="px-5 pb-4 text-[13px] leading-relaxed text-ink-2">
                    {position.description}
                  </p>
                )}
                {position.candidates.length === 0 ? (
                  <p className="border-t border-hairline px-5 py-6 text-[13px] text-ink-3">
                    No candidates have filed for this position.
                  </p>
                ) : (
                  <div className="grid gap-4 border-t border-hairline p-5 sm:grid-cols-2">
                    {position.candidates.map((candidate) => (
                      <CandidateCard key={candidate.id} candidate={candidate} />
                    ))}
                  </div>
                )}
              </Card>
            ))
          )}

          <HowItIsProtected />
        </div>

        <div className="min-w-0 space-y-6">
          <YourStatusCard page={page} />

          {/* Live turnout is one of the four Advanced surfaces named in
              FEATURE_DESCRIPTIONS['elections.advanced']. The poller keeps
              running either way — the reaction bar on this page reads from it. */}
          {advanced &&
            (live.data ? (
              <TurnoutPanel live={live.data} title={openNow ? 'Live turnout' : 'Turnout'} />
            ) : (
              <PanelSkeleton className="h-64" />
            ))}

          <Card>
            <CardHeader
              title="Reactions"
              sub="An open-show-of-support board — reactions are not votes"
            />
            <div className="px-5 pb-5">
              {reactError && (
                <div className="mb-3">
                  <ErrorNote>{reactError}</ErrorNote>
                </div>
              )}
              <ReactionBar
                reactions={reactions}
                onReact={(emoji) => void react(emoji)}
                disabled={!onRoll && !page.canManage && !decided}
              />
              <p className="mt-3 text-[12px] leading-relaxed text-ink-3">
                Reactions are public and reversible. Nothing here is counted in the
                tally — opening your ballot is the only thing that casts a vote.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Turnout and eligibility, from the caller's own point of view. */
function YourStatusCard({ page }: { page: ElectionPage }) {
  if (!page.myBallot) {
    return (
      <Card>
        <CardHeader title="Your eligibility" />
        <p className="px-5 pb-5 text-[13px] leading-relaxed text-ink-2">
          {page.status === 'PUBLISHED'
            ? 'This election has been published. Your campus did not place you on the roll for it, but the results are public.'
            : 'You are not on the roll for this election, so there is no ballot for you here.'}
        </p>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader title="Your ballot" />
      <div className="space-y-3 px-5 pb-5">
        <Row label="On the roll as" value={page.myBallot.role.toLowerCase()} />
        <Row
          label="Status"
          value={
            page.myBallot.hasVoted ? (
              <Badge tone="green">Voted</Badge>
            ) : page.status === 'OPEN' ? (
              <Badge tone="blue">Not yet voted</Badge>
            ) : (
              <Badge tone="gray">Did not vote</Badge>
            )
          }
        />
        {page.myBallot.votedAt && (
          <Row label="Recorded" value={formatDate(page.myBallot.votedAt)} />
        )}
      </div>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-ink-2">{label}</span>
      <span className="text-[13px] font-medium text-ink">{value}</span>
    </div>
  );
}

/**
 * The integrity explanation, in the product rather than only in the docs.
 *
 * A voter who is told *why* the result can be trusted is the strongest defence
 * an election has, so this is written for them and it is honest about the one
 * limitation (timestamp correlation by someone with raw database access).
 */
function HowItIsProtected() {
  const points: Array<{ icon: Parameters<typeof Icon>[0]['name']; title: string; body: string }> = [
    {
      icon: 'userCheck',
      title: 'One person, one ballot',
      body: 'The roll is sealed when voting opens, and the database itself refuses a second ballot from the same voter. Nothing on the ballot links it back to you.',
    },
    {
      icon: 'lock',
      title: 'The roll cannot change mid-vote',
      body: 'While an election is open, positions, candidates and eligibility are frozen. Nobody can be added after voting has started.',
    },
    {
      icon: 'shield',
      title: 'Tampering is detectable',
      body: 'Every ballot is chained to the one before it with a hash. At close, the head of the chain is sealed and published — so any later edit to a stored ballot breaks the chain and is visible.',
    },
    {
      icon: 'signature',
      title: 'Your receipt',
      body: 'You get a one-time code that confirms your ballot is in the count, without revealing your choices to anyone else.',
    },
  ];

  return (
    <Card>
      <CardHeader
        title="How this election is protected"
        sub="Written for voters, not auditors — the numbers behind it are in the committee's audit view"
      />
      <ul className="divide-y divide-hairline border-t border-hairline">
        {points.map((point) => (
          <li key={point.title} className="flex items-start gap-3.5 px-5 py-4">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
              <Icon name={point.icon} className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-ink">{point.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{point.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="border-t border-hairline px-5 py-3.5 text-[12px] leading-relaxed text-ink-3">
        Known limit, stated plainly: someone with direct access to the election
        database could compare the moment a ballot was stored against sign-in
        records. The design minimises this — no endpoint returns a ballot's
        timestamp, and only the calendar day enters the public chain — but it
        cannot be eliminated while also preventing a second vote.
      </p>
    </Card>
  );
}
