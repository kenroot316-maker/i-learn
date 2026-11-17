'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Card,
  ProgressBar,
  Spinner,
  cn,
} from '@/components/ui';
import { formatDate, formatDateTime, initialsOf } from '@/lib/format';
import { useAssetUrl } from '@/lib/media';
import {
  KIND_LABEL,
  REACTION_GLYPH,
  REACTION_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  scopeSuffix,
  type ElectionStatus,
  type LivePayload,
  type ReactionCount,
  type Tally,
  type VoteCandidate,
} from './types';

/**
 * The shared election surfaces.
 *
 * Everything here obeys Lucerne as written, with one deliberate exception
 * recorded in docs/agents/DESIGN-SYSTEM.md §9.11: `ElectionBanner` is a branded
 * banner **card** (a 16:6 image with the title, description, countdown and
 * turnout beneath it, inside a standard `Card`) rather than a full-bleed hero.
 * Marketing treatment stops at the card's edge; the dense rhythm resumes below.
 */

/* ------------------------------- countdown ------------------------------- */

const UNIT_LABEL: Array<[keyof Remaining, string]> = [
  ['days', 'days'],
  ['hours', 'hours'],
  ['minutes', 'min'],
  ['seconds', 'sec'],
];

interface Remaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  total: number;
}

function remainingUntil(target: number, now: number): Remaining {
  const total = Math.max(0, target - now);
  const seconds = Math.floor(total / 1000);
  return {
    days: Math.floor(seconds / 86400),
    hours: Math.floor((seconds % 86400) / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
    total,
  };
}

/**
 * Ticks each second on the client. The server renders the placeholder, so the
 * first paint cannot disagree with hydration — and the value is cosmetic in any
 * case: the API refuses a cast outside the window regardless of what this shows.
 */
export function Countdown({
  to,
  label,
  className,
}: {
  to: string;
  label: string;
  className?: string;
}) {
  const target = new Date(to).getTime();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (now === null) {
    return (
      <div className={cn('flex items-end gap-4', className)} aria-hidden="true">
        {UNIT_LABEL.map(([unit, caption]) => (
          <div key={unit}>
            <p className="text-[28px] leading-none font-semibold tracking-tight tabular-nums text-ink-3">
              --
            </p>
            <p className="mt-1 text-[11px] tracking-[0.08em] text-ink-3 uppercase">{caption}</p>
          </div>
        ))}
      </div>
    );
  }

  const left = remainingUntil(target, now);

  if (left.total === 0) {
    return (
      <p className={cn('text-[15px] font-medium text-ink-2', className)}>{label} has passed.</p>
    );
  }

  return (
    <div className={className}>
      <div className="flex items-end gap-4" role="timer" aria-label={label}>
        {UNIT_LABEL.map(([unit, caption]) => (
          <div key={unit}>
            <p className="text-[28px] leading-none font-semibold tracking-tight tabular-nums text-ink">
              {String(left[unit]).padStart(2, '0')}
            </p>
            <p className="mt-1 text-[11px] tracking-[0.08em] text-ink-3 uppercase">{caption}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-ink-3">{label}</p>
    </div>
  );
}

/* ------------------------------ candidate -------------------------------- */

export function CandidatePhoto({
  name,
  assetId,
  size = 'md',
  className,
}: {
  name: string;
  assetId: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const url = useAssetUrl(assetId);
  const box = {
    sm: 'h-9 w-9 text-[12px]',
    md: 'h-14 w-14 text-[16px]',
    lg: 'h-20 w-20 text-[22px]',
  }[size];

  if (url) {
    return (
      // Signed, 15-minute URL — a plain <img> keeps caching and needs no
      // remote-pattern config in next.config.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        className={cn('shrink-0 rounded-full border border-hairline object-cover', box, className)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-surface font-medium text-ink-2',
        box,
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

export function CandidateCard({
  candidate,
  selected,
  disabled,
  onToggle,
}: {
  candidate: VoteCandidate;
  selected?: boolean;
  disabled?: boolean;
  onToggle?: () => void;
}) {
  const interactive = !!onToggle;
  const body = (
    <>
      <div className="flex items-start gap-3.5">
        <CandidatePhoto name={candidate.displayName} assetId={candidate.photoAssetId} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold tracking-tight text-ink">
            {candidate.displayName}
          </p>
          {candidate.party && <p className="mt-0.5 text-[13px] text-ink-2">{candidate.party}</p>}
          {candidate.slogan && (
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2 italic">
              “{candidate.slogan}”
            </p>
          )}
        </div>
        {interactive && (
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-apple ease-apple',
              selected ? 'border-ink bg-ink text-white' : 'border-hairline bg-white',
            )}
          >
            {selected && <Icon name="check" className="h-3 w-3" />}
          </span>
        )}
      </div>
      {candidate.bio && (
        <p className="mt-3 line-clamp-3 text-[13px] leading-relaxed text-ink-2">{candidate.bio}</p>
      )}
    </>
  );

  if (!interactive) {
    return <Card className="p-5">{body}</Card>;
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={!!selected}
      className={cn(
        'w-full rounded-2xl border bg-white p-5 text-left',
        'transition-all duration-apple ease-apple',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none',
        selected ? 'border-ink ring-1 ring-ink' : 'border-hairline hover:border-ink/25',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      {body}
    </button>
  );
}

/* -------------------------------- banner --------------------------------- */

/**
 * The branded banner card — the one named exception to §9.1. A 16:6 image, then
 * title, description, countdown and turnout, all inside a standard `Card`.
 */
export function ElectionBanner({
  title,
  description,
  bannerAssetId,
  status,
  kind,
  startsAt,
  endsAt,
  meta,
  actions,
}: {
  title: string;
  description: string | null;
  bannerAssetId: string | null;
  status: ElectionStatus;
  kind: string;
  startsAt: string;
  endsAt: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  const banner = useAssetUrl(bannerAssetId);

  return (
    <Card className="mb-6 overflow-hidden">
      <div className="relative aspect-[16/6] w-full bg-surface">
        {banner ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={banner} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-3">
            <Icon name="ballot" className="h-8 w-8" />
          </div>
        )}
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
          <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
          <Badge tone="gray">{KIND_LABEL[kind] ?? kind}</Badge>
        </div>
      </div>

      <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_260px] lg:p-6">
        <div className="min-w-0">
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-ink text-balance">
            {title}
          </h1>
          {description && (
            <p className="mt-3 max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">
              {description}
            </p>
          )}
          {meta && <div className="mt-4">{meta}</div>}
          {actions && <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>

        <div className="space-y-4 lg:border-l lg:border-hairline lg:pl-6">
          {status === 'OPEN' ? (
            <Countdown to={endsAt} label="Voting closes" />
          ) : status === 'PUBLISHED' || status === 'CLOSED' ? (
            <div>
              <p className="text-[11px] tracking-[0.08em] text-ink-3 uppercase">Voting closed</p>
              <p className="mt-1 text-[15px] text-ink">{formatDate(endsAt)}</p>
            </div>
          ) : (
            <Countdown to={startsAt} label="Voting opens" />
          )}
          <div className="border-t border-hairline pt-4">
            <p className="text-[11px] tracking-[0.08em] text-ink-3 uppercase">Window</p>
            <p className="mt-1 text-[13px] text-ink-2">
              {formatDateTime(startsAt)} → {formatDateTime(endsAt)}
            </p>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------- reactions ------------------------------- */

export function ReactionBar({
  reactions,
  onReact,
  disabled,
}: {
  reactions: ReactionCount[];
  onReact: (emoji: string) => void;
  disabled?: boolean;
}) {
  if (reactions.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {reactions.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          disabled={disabled}
          onClick={() => onReact(reaction.emoji)}
          aria-pressed={reaction.mine}
          title={REACTION_LABEL[reaction.emoji] ?? reaction.emoji}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px]',
            'transition-all duration-apple ease-apple',
            'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:outline-none',
            reaction.mine
              ? 'border-ink bg-ink text-white'
              : 'border-hairline bg-white text-ink-2 hover:border-ink/25 hover:text-ink',
            disabled && 'cursor-not-allowed opacity-50',
          )}
        >
          <span aria-hidden="true" className="text-[14px] leading-none">
            {REACTION_GLYPH[reaction.emoji] ?? '•'}
          </span>
          <span className="tabular-nums">{reaction.count}</span>
          <span className="sr-only">{REACTION_LABEL[reaction.emoji] ?? reaction.emoji}</span>
        </button>
      ))}
    </div>
  );
}

/* -------------------------------- turnout -------------------------------- */

export function TurnoutPanel({ live, title = 'Turnout' }: { live: LivePayload; title?: string }) {
  const { turnout, byRole, byLevel } = live;
  return (
    <Card>
      <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">{title}</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {turnout.voted} of {turnout.eligible} eligible voters ·{' '}
            {turnout.recentVotes} in the last {turnout.windowMinutes} min
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[28px] leading-none font-semibold tracking-tight tabular-nums text-ink">
            {turnout.percent}%
          </p>
          <p className="mt-1 text-[11px] tracking-[0.08em] text-ink-3 uppercase">Turnout</p>
        </div>
      </div>
      <div className="px-5 pb-5">
        <ProgressBar value={turnout.percent} />
        <div className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-[11px] tracking-[0.08em] text-ink-3 uppercase">By role</p>
            <ul className="space-y-2">
              {byRole.map((row) => (
                <li key={row.role} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="text-ink-2">{row.role.toLowerCase()}</span>
                  <span className="tabular-nums text-ink">
                    {row.voted}/{row.eligible}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {byLevel.length > 0 && (
            <div>
              <p className="mb-2 text-[11px] tracking-[0.08em] text-ink-3 uppercase">By level</p>
              <ul className="space-y-2">
                {byLevel.map((row) => (
                  <li
                    key={row.levelType ?? 'unknown'}
                    className="flex items-center justify-between gap-3 text-[13px]"
                  >
                    <span className="text-ink-2">{row.levelType ?? 'Unspecified'}</span>
                    <span className="tabular-nums text-ink">
                      {row.voted}/{row.eligible}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/* --------------------------------- tally --------------------------------- */

/**
 * Results as bars. No charting library — a ranked list with a `ProgressBar`
 * reads faster than a bar chart for this data, and it matches every other
 * numeric surface in the product.
 */
export function TallyBoard({
  tally,
  publishing = false,
}: {
  tally: Tally;
  /** True when the contest is decided, so the leading set reads as winners. */
  publishing?: boolean;
}) {
  return (
    <div className="space-y-4">
      {tally.chainMismatch && (
        <div className="flex items-start gap-2.5 rounded-xl border border-danger/20 bg-danger/5 px-4 py-3 text-[13px] text-danger">
          <Icon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            The ballot chain does not match the sealed tally. These figures are the
            ballots as stored and should be treated as disputed until the election
            committee completes an audit.
          </span>
        </div>
      )}

      <p className="text-[13px] text-ink-2">
        {tally.ballotsCounted} of {tally.ballotsCast} cast ballots counted
        {tally.ballotsCounted !== tally.ballotsCast ? ' — the rest were blank' : ''}.
      </p>

      {tally.positions.map((position) => (
        <Card key={position.positionId}>
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
            <div className="min-w-0">
              <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                {position.title}
              </h3>
              <p className="mt-0.5 text-[13px] text-ink-2">
                {position.maxSelections > 1
                  ? `Voters pick up to ${position.maxSelections}`
                  : 'Voters pick one'}
                {scopeSuffix(position) ? ` · ${scopeSuffix(position)}` : ''}
              </p>
            </div>
            <p className="text-[13px] whitespace-nowrap text-ink-3">
              {position.ballotsWithChoice} ballots · {position.abstentions} abstained
            </p>
          </div>

          <div className="divide-y divide-hairline border-t border-hairline">
            {position.candidates.map((candidate) => {
              const winner = publishing && candidate.rank <= position.maxSelections;
              return (
                <div key={candidate.candidateId} className="flex items-center gap-4 px-5 py-3.5">
                  <span className="w-6 shrink-0 text-[13px] tabular-nums text-ink-3">
                    {candidate.rank}
                  </span>
                  <CandidatePhoto
                    name={candidate.displayName}
                    assetId={candidate.photoAssetId}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-[14px] font-medium text-ink">
                        {candidate.displayName}
                      </p>
                      {winner && <Badge tone="green">Elected</Badge>}
                      {candidate.status !== 'ACTIVE' && (
                        <Badge tone="gray">{candidate.status.toLowerCase()}</Badge>
                      )}
                    </div>
                    {candidate.party && (
                      <p className="mt-0.5 truncate text-[12px] text-ink-3">{candidate.party}</p>
                    )}
                    <ProgressBar value={candidate.percent} className="mt-2" />
                  </div>
                  <div className="w-20 shrink-0 text-right">
                    <p className="text-[14px] tabular-nums text-ink">{candidate.votes}</p>
                    <p className="text-[12px] tabular-nums text-ink-3">{candidate.percent}%</p>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ))}
    </div>
  );
}

/* ------------------------------ small pieces ----------------------------- */

export function StatusBadge({ status }: { status: ElectionStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** Loading block that matches the final layout (§9.8: skeletons, not spinners). */
export function PanelSkeleton({ className = 'h-64' }: { className?: string }) {
  return (
    <div className={cn('animate-pulse rounded-2xl border border-hairline bg-surface', className)} />
  );
}

export function InlineSpinner({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-ink-3">
      <Spinner className="h-4 w-4" />
      {children}
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 transition-colors hover:text-ink"
    >
      <Icon name="arrowLeft" className="h-3.5 w-3.5" />
      {children}
    </Link>
  );
}

const LINK_BUTTON: Record<'primary' | 'secondary' | 'ghost', string> = {
  primary: 'bg-ink text-white hover:bg-black active:bg-black',
  secondary: 'bg-white text-ink border border-hairline shadow-apple-sm hover:bg-surface',
  ghost: 'text-ink-2 hover:bg-surface hover:text-ink',
};

/**
 * A link that looks like a `Button`.
 *
 * Not `<Link><Button/></Link>`: a `<button>` inside an `<a>` is invalid markup
 * and swallows the click on some browsers. Navigation is a link, so it is
 * rendered as one — with the same classes the Button primitive uses.
 */
export function LinkButton({
  href,
  variant = 'primary',
  size = 'md',
  children,
  className,
}: {
  href: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  className?: string;
}) {
  const sizes = {
    sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg',
    md: 'h-10 px-4 text-sm gap-2 rounded-apple',
    lg: 'h-12 px-6 text-[15px] gap-2 rounded-apple',
  }[size];

  return (
    <Link
      href={href}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-medium',
        'transition-all duration-apple ease-apple',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none',
        LINK_BUTTON[variant],
        sizes,
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function Notice({
  tone,
  children,
}: {
  tone: 'success' | 'info' | 'warning';
  children: ReactNode;
}) {
  const styles = {
    success: 'border-success/20 bg-success/5 text-success',
    info: 'border-hairline bg-surface/60 text-ink-2',
    warning: 'border-warning/20 bg-warning/5 text-warning',
  }[tone];
  const icon = tone === 'success' ? 'checkCircle' : tone === 'warning' ? 'alertCircle' : 'infoCircle';
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[13px]', styles)}>
      <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

/** The reassurance shown before a ballot is confirmed — verbatim, not paraphrasable. */
export const BALLOT_WARNING =
  'Once you confirm, your vote is recorded permanently and cannot be changed, withdrawn, or cast again.';

export function isPositionRoutable(status: ElectionStatus): boolean {
  return status === 'OPEN' || status === 'PUBLISHED' || status === 'CLOSED';
}
