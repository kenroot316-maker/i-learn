'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Modal, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { stashReceipt } from '@/lib/vote-receipt';
import { BackLink, BALLOT_WARNING, CandidateCard, LinkButton, Notice, PanelSkeleton } from './bits';
import { scopeSuffix, type BallotPayload, type CastPayload } from './types';

/**
 * `/vote/[id]/ballot` — the ballot itself.
 *
 * Three steps in one page (`mark` → `review` → confirm) because a wizard with
 * real routes would let a half-marked ballot be linked to, bookmarked, or
 * restored from history. Nothing is submitted until the final, explicit
 * confirmation, and no draft leaves the browser.
 *
 * The client enforces `maxSelections` for the sake of the interface. The server
 * validates the same thing against the live ballot inside the transaction, and
 * that is the check that counts — this one only stops a mis-click.
 */
export function BallotView({ electionId }: { electionId: string }) {
  const router = useRouter();
  const [ballot, setBallot] = useState<BallotPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [step, setStep] = useState<'mark' | 'review'>('mark');
  const [confirming, setConfirming] = useState(false);
  const [casting, setCasting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<BallotPayload>(`/elections/${electionId}/ballot`);
        if (cancelled) return;
        setBallot(payload);
        setChoices(Object.fromEntries(payload.positions.map((p) => [p.id, []])));
      } catch (e) {
        if (!cancelled) setLoadError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [electionId]);

  // Annotated rather than inferred: the `!ballot` branch returns an empty list,
  // and letting that widen the return type would make `missed` a union of two
  // array types downstream.
  const decisions = useMemo<{ chosen: number; missed: BallotPayload['positions'] }>(() => {
    if (!ballot) return { chosen: 0, missed: [] };
    let chosen = 0;
    const missed: BallotPayload['positions'] = [];
    for (const position of ballot.positions) {
      if ((choices[position.id] ?? []).length > 0) chosen += 1;
      else missed.push(position);
    }
    return { chosen, missed };
  }, [ballot, choices]);

  function toggle(positionId: string, candidateId: string, max: number) {
    setChoices((current) => {
      const picked = current[positionId] ?? [];
      if (max === 1) {
        return { ...current, [positionId]: picked[0] === candidateId ? [] : [candidateId] };
      }
      if (picked.includes(candidateId)) {
        return { ...current, [positionId]: picked.filter((id) => id !== candidateId) };
      }
      if (picked.length >= max) return current; // The interface refuses; the server would too.
      return { ...current, [positionId]: [...picked, candidateId] };
    });
  }

  async function cast() {
    if (!ballot) return;
    setCasting(true);
    setError(null);
    try {
      const result = await api<CastPayload>(`/elections/${electionId}/vote`, {
        method: 'POST',
        body: JSON.stringify({
          selections: ballot.positions.map((position) => ({
            positionId: position.id,
            candidateIds: choices[position.id] ?? [],
          })),
        }),
      });
      // Hand the receipt to the next page through sessionStorage, then replace
      // rather than push: the browser Back button must not re-open a ballot that
      // has already been cast.
      stashReceipt({
        electionId,
        electionTitle: ballot.election.title,
        receipt: result.receipt,
        seq: result.seq,
        castDay: result.castDay,
      });
      router.replace(`/vote/${electionId}/receipt`);
    } catch (e) {
      setError((e as Error).message);
      setCasting(false);
      setConfirming(false);
    }
  }

  if (loadError) {
    return (
      <>
        <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>
        <div className="mt-4">
          <ErrorNote>{loadError}</ErrorNote>
        </div>
      </>
    );
  }

  if (!ballot) {
    return (
      <>
        <PageHeader title="Ballot" sub="Loading…" />
        <PanelSkeleton className="h-96" />
      </>
    );
  }

  if (ballot.hasVoted) {
    return (
      <>
        <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>
        <div className="mt-4">
          <Card>
            <EmptyState
              icon="checkCircle"
              title="You have already voted in this election"
              body="A ballot can only be cast once, and it cannot be changed or withdrawn. Your receipt code confirms it is in the count."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <LinkButton href={`/vote/${electionId}/verify`}>
                    <Icon name="shield" className="h-4 w-4" />
                    Verify my receipt
                  </LinkButton>
                  <LinkButton href={`/vote/${electionId}`} variant="secondary">
                    Back to the election
                  </LinkButton>
                </div>
              }
            />
          </Card>
        </div>
      </>
    );
  }

  if (!ballot.open) {
    return (
      <>
        <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>
        <div className="mt-4">
          <Card>
            <EmptyState
              icon="clock"
              title="Voting is closed for this election"
              body="The window set by the election committee has passed or has not opened yet. The countdown on the election page shows the window."
              action={<LinkButton href={`/vote/${electionId}`}>Back to the election</LinkButton>}
            />
          </Card>
        </div>
      </>
    );
  }

  if (ballot.positions.length === 0) {
    return (
      <>
        <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>
        <div className="mt-4">
          <Card>
            <EmptyState
              icon="clipboard"
              title="There is nothing on this ballot"
              body="No position has been configured with candidates. Contact the election committee."
            />
          </Card>
        </div>
      </>
    );
  }

  const reviewing = step === 'review';

  return (
    <>
      <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>

      <div className="mt-4">
        <PageHeader
          title={reviewing ? 'Review your ballot' : 'Your ballot'}
          sub={
            reviewing
              ? 'Check every choice. Nothing has been submitted yet.'
              : `${ballot.election.title} · you are voting as ${ballot.voterRole.toLowerCase()}`
          }
        />
      </div>

      {error && (
        <div className="mb-5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {reviewing ? (
        <Card className="mb-4">
          <CardHeader
            title="Your selections"
            sub="A position you left empty is recorded as an abstention — it is not an error."
          />
          <ul className="divide-y divide-hairline border-t border-hairline">
            {ballot.positions.map((position) => {
              const picked = choices[position.id] ?? [];
              const names = picked
                .map((id) => position.candidates.find((c) => c.id === id)?.displayName)
                .filter(Boolean);
              return (
                <li key={position.id} className="flex items-start gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-ink">{position.title}</p>
                    <p className="mt-0.5 text-[13px] text-ink-2">
                      {names.length ? names.join(', ') : 'Abstained'}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setStep('mark')}>
                    Change
                  </Button>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <div className="space-y-5">
          {ballot.positions.map((position) => {
            const picked = choices[position.id] ?? [];
            const full = picked.length >= position.maxSelections;
            return (
              <Card key={position.id}>
                <CardHeader
                  title={position.title}
                  sub={
                    <>
                      {position.maxSelections > 1
                        ? `Choose up to ${position.maxSelections}`
                        : 'Choose one'}
                      {scopeSuffix(position) ? ` · ${scopeSuffix(position)}` : ''}
                    </>
                  }
                  action={
                    <Badge tone={picked.length ? 'blue' : 'gray'}>
                      {picked.length
                        ? `${picked.length} of ${position.maxSelections} chosen`
                        : 'Not chosen'}
                    </Badge>
                  }
                />
                <div className="grid gap-4 border-t border-hairline p-5 sm:grid-cols-2">
                  {position.candidates.map((candidate) => {
                    const selected = picked.includes(candidate.id);
                    return (
                      <CandidateCard
                        key={candidate.id}
                        candidate={candidate}
                        selected={selected}
                        // Only lock the *unselected* cards once the position is
                        // full; a mis-click must always be undoable.
                        disabled={!selected && full && position.maxSelections > 1}
                        onToggle={() => toggle(position.id, candidate.id, position.maxSelections)}
                      />
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {reviewing && decisions.missed.length > 0 && (
        <div className="mt-4">
          <Notice tone="warning">
            You have not chosen for{' '}
            {decisions.missed.map((p) => p.title).join(', ')}. Those will be recorded as
            abstentions. You can go back and choose, or continue and cast the ballot as it is.
          </Notice>
        </div>
      )}

      {/* Sticky action bar, bled to the edge of the content column. */}
      <div className="sticky bottom-0 z-30 -mx-4 mt-6 border-t border-hairline bg-white px-4 py-3 sm:-mx-8 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-ink-2">
            {decisions.chosen} of {ballot.positions.length} position
            {ballot.positions.length === 1 ? '' : 's'} chosen
            {!reviewing && decisions.chosen < ballot.positions.length
              ? ' · you may abstain'
              : ''}
          </p>
          <div className="flex items-center gap-2">
            {reviewing ? (
              <>
                <Button variant="secondary" onClick={() => setStep('mark')}>
                  Back to marking
                </Button>
                <Button variant="primary" onClick={() => setConfirming(true)}>
                  <Icon name="ballot" className="h-4 w-4" />
                  Cast my vote
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                disabled={ballot.positions.length === 0}
                onClick={() => setStep('review')}
              >
                Review ballot
                <Icon name="arrowRight" className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={confirming}
        onClose={() => (casting ? undefined : setConfirming(false))}
        title="Cast your vote now?"
        sub={ballot.election.title}
        footer={
          <>
            <Button variant="secondary" disabled={casting} onClick={() => setConfirming(false)}>
              Not yet
            </Button>
            <Button variant="primary" loading={casting} onClick={() => void cast()}>
              Yes, cast my vote
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
            <Icon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{BALLOT_WARNING}</span>
          </div>
          <ul className="divide-y divide-hairline rounded-xl border border-hairline">
            {ballot.positions.map((position) => {
              const picked = choices[position.id] ?? [];
              const names = picked
                .map((id) => position.candidates.find((c) => c.id === id)?.displayName)
                .filter(Boolean);
              return (
                <li
                  key={position.id}
                  className="flex items-start justify-between gap-4 px-4 py-2.5 text-[13px]"
                >
                  <span className="text-ink-2">{position.title}</span>
                  <span className={cn('text-right font-medium', names.length ? 'text-ink' : 'text-ink-3')}>
                    {names.length ? names.join(', ') : 'Abstain'}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[12px] leading-relaxed text-ink-3">
            After this, you will be shown a one-time receipt code. Save it — it is the
            only way to confirm your ballot later, and it cannot be shown again.
          </p>
        </div>
      </Modal>
    </>
  );
}
