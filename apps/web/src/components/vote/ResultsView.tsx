'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Card, CardHeader, ErrorNote } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { BackLink, ElectionBanner, LinkButton, Notice, PanelSkeleton, TallyBoard, TurnoutPanel } from './bits';
import { usePoll } from './use-poll';
import { KIND_LABEL, type ElectionPage, type LivePayload } from './types';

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
 * `/vote/[id]/results` — turnout while voting runs; the tally once it is public.
 *
 * The tally comes from the same polled payload as the turnout, so there is no
 * second, differently-timed source of truth on this page. When results are not
 * public the server sends `results: null` — the page does not hide numbers it
 * was given, because it was never given them.
 */
export function ResultsView({ electionId }: { electionId: string }) {
  const { hasFeature } = useSession();
  const advanced = hasFeature('elections.advanced');

  const [page, setPage] = useState<ElectionPage | null>(null);
  const [chain, setChain] = useState<ChainPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const live = usePoll<LivePayload>(`/elections/${electionId}/live`);
  const pollError = live.error;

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

  const resultsVisible = !!live.data?.results;

  // The chain is a heavier read and does not change while you watch it, so it is
  // fetched once, and only when there is a tally to check it against.
  useEffect(() => {
    if (!resultsVisible) return;
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<ChainPayload>(`/elections/${electionId}/chain`);
        if (!cancelled) setChain(payload);
      } catch {
        /* the chain card simply does not render */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [electionId, resultsVisible]);

  if (error) {
    return (
      <>
        <BackLink href="/vote">All elections</BackLink>
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      </>
    );
  }

  if (!page || !live.data) {
    return (
      <>
        <PageHeader title="Results" sub="Loading…" />
        <PanelSkeleton className="mb-6 h-40" />
        <PanelSkeleton className="h-96" />
      </>
    );
  }

  const status = live.data.election.status;
  const decided = status === 'PUBLISHED' || status === 'CLOSED';

  return (
    <>
      <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>

      <div className="mt-4">
        <ElectionBanner
          title={page.title}
          description={page.description}
          bannerAssetId={page.bannerAssetId}
          status={status}
          kind={page.kind}
          startsAt={page.startsAt}
          endsAt={page.endsAt}
          meta={
            <p className="text-[13px] text-ink-2">
              {KIND_LABEL[page.kind] ?? page.kind} · {live.data.turnout.voted} of{' '}
              {live.data.turnout.eligible} eligible voters have voted
            </p>
          }
          actions={
            <>
              <LinkButton href={`/vote/${electionId}`} variant="secondary">
                <Icon name="infoCircle" className="h-4 w-4" />
                About this election
              </LinkButton>
              <LinkButton href={`/vote/${electionId}/verify`} variant="ghost">
                <Icon name="shield" className="h-4 w-4" />
                Verify a receipt
              </LinkButton>
            </>
          }
        />
      </div>

      {pollError && (
        <div className="mb-5">
          <Notice tone="warning">
            Live figures could not be refreshed ({pollError}). What is shown is the last
            successful reading.
          </Notice>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {live.data.results ? (
            <TallyBoard tally={live.data.results} publishing={decided} />
          ) : (
            <Card>
              <CardHeader
                title="Results are not visible yet"
                sub="The election committee has set results to be published after voting closes."
              />
              <p className="px-5 pb-5 text-[13px] leading-relaxed text-ink-2">
                Turnout is public while voting runs, but the tally is not — publishing a
                running count can influence people who have not voted yet. The count itself
                is unaffected; it is computed from the stored ballots the moment results
                become visible.
              </p>
            </Card>
          )}

          {chain && <ChainCard chain={chain} />}
        </div>

        <div className="min-w-0 space-y-6">
          {/* Turnout is an Advanced surface; the tally above is not — the count
              itself is part of the election, at every tier. */}
          {advanced && (
            <>
              <TurnoutPanel
                live={live.data}
                title={status === 'OPEN' ? 'Live turnout' : 'Turnout'}
              />
              {page.resultsVisibility === 'LIVE' && status === 'OPEN' && (
                <Notice tone="info">
                  This election publishes a running count, so the figures above update as
                  ballots are cast.
                </Notice>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * The public proof of integrity: the head of the ballot chain, recomputed by the
 * server from the stored ballots, next to the hash sealed at close.
 */
function ChainCard({ chain }: { chain: ChainPayload }) {
  const sealed = chain.sealedHead !== null;
  const ok = sealed && chain.matchesSealedHead !== false && chain.valid;

  return (
    <Card>
      <CardHeader
        title="Ballot chain"
        sub={`${chain.ballotCount} ballot${chain.ballotCount === 1 ? '' : 's'} chained`}
        action={
          <Badge tone={ok ? 'green' : sealed ? 'red' : 'gray'}>
            {ok ? 'Verified' : sealed ? 'Mismatch' : 'Not sealed yet'}
          </Badge>
        }
      />
      <div className="space-y-4 px-5 pb-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Hash label="Recomputed head" value={chain.head} />
          <Hash label="Sealed at close" value={chain.sealedHead} />
        </div>
        <p className="text-[12px] leading-relaxed text-ink-3">
          Each ballot is hashed together with the hash of the ballot before it, so the
          stored ballots form a single chain. The server recomputes that chain on demand —
          if any stored ballot had been edited or removed, the recomputed head would no
          longer match the head sealed when voting closed. That is what makes tampering
          detectable rather than merely forbidden.
        </p>
      </div>
    </Card>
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
