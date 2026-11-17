'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, ProgressBar, cn, type BadgeTone } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/format';
import {
  KIND_LABELS,
  MODE_SHORT,
  QUESTION_TYPE_LABELS,
  STATUS_LABELS,
  SUBMISSION_LABELS,
  isAutoGraded,
  type QuestionType,
  type SubmissionMode,
  type SubmissionStatus,
  type TaskKind,
  type TaskStatus,
  type ToDoBucket,
} from '@/components/tasks/types';

/**
 * Presentational pieces shared by both portals' task pages.
 *
 * They live in one file for the same reason `vote/bits.tsx` does: the faculty
 * board and the student to-do list must agree on what "Late" looks like, and
 * two copies of a status colour is how they stop agreeing.
 */

/* --------------------------------- badges --------------------------------- */

const KIND_TONES: Record<TaskKind, BadgeTone> = {
  ASSIGNMENT: 'blue',
  ACTIVITY: 'purple',
  PROJECT: 'amber',
  QUIZ: 'green',
};

export function KindBadge({ kind }: { kind: TaskKind }) {
  return <Badge tone={KIND_TONES[kind] ?? 'gray'}>{KIND_LABELS[kind] ?? kind}</Badge>;
}

const STATUS_TONES: Record<TaskStatus, BadgeTone> = {
  DRAFT: 'gray',
  PUBLISHED: 'green',
  ARCHIVED: 'amber',
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <Badge tone={STATUS_TONES[status] ?? 'gray'}>{STATUS_LABELS[status] ?? status}</Badge>;
}

/**
 * One learner's status.
 *
 * `EXCUSED` is not in the `SubmissionStatus` enum the API returns for a row —
 * the board reports it as a status so a teacher reading the table does not have
 * to cross-reference the override column. Both are accepted here.
 */
export function SubmissionBadge({ status }: { status: SubmissionStatus | 'EXCUSED' }) {
  const tone: BadgeTone =
    status === 'GRADED' || status === 'RETURNED'
      ? 'green'
      : status === 'SUBMITTED'
        ? 'blue'
        : status === 'LATE'
          ? 'amber'
          : status === 'IN_PROGRESS'
            ? 'purple'
            : status === 'EXCUSED'
              ? 'gray'
              : 'red';
  const label =
    status === 'EXCUSED' ? 'Excused' : (SUBMISSION_LABELS[status] ?? status);
  return <Badge tone={tone}>{label}</Badge>;
}

const BUCKET_TONES: Record<ToDoBucket, BadgeTone> = {
  overdue: 'red',
  dueSoon: 'amber',
  upcoming: 'blue',
  submitted: 'green',
  excused: 'gray',
};

const BUCKET_LABELS: Record<ToDoBucket, string> = {
  overdue: 'Overdue',
  dueSoon: 'Due soon',
  upcoming: 'Upcoming',
  submitted: 'Submitted',
  excused: 'Excused',
};

export function BucketBadge({ bucket }: { bucket: ToDoBucket }) {
  return <Badge tone={BUCKET_TONES[bucket] ?? 'gray'}>{BUCKET_LABELS[bucket] ?? bucket}</Badge>;
}

export function ModeBadge({ mode }: { mode: SubmissionMode }) {
  return <Badge tone="gray">{MODE_SHORT[mode] ?? mode}</Badge>;
}

export function QuestionTypeBadge({ type }: { type: QuestionType }) {
  return (
    <Badge tone={isAutoGraded(type) ? 'green' : 'amber'}>
      {QUESTION_TYPE_LABELS[type] ?? type}
    </Badge>
  );
}

/* ---------------------------------- dates ---------------------------------- */

/**
 * A deadline in the learner's own clock, plus how long is left.
 *
 * The countdown is a courtesy, exactly as the elections countdown is: the
 * server decides whether a submission is late, and `timing.open` is what the
 * page actually obeys. Nothing here is sent back.
 */
export function Deadline({ dueAt, closesAt }: { dueAt: string | null; closesAt: string | null }) {
  if (!dueAt && !closesAt) {
    return <span className="text-[13px] text-ink-3">No deadline</span>;
  }
  const remaining = useCountdown(dueAt);
  const past = remaining !== null && remaining <= 0;
  return (
    <span className="flex flex-col">
      <span className="text-[13px] text-ink">
        {dueAt ? formatDateTime(dueAt) : `Closes ${formatDateTime(closesAt)}`}
      </span>
      {dueAt && remaining !== null && (
        <span className={cn('text-[12px] tabular-nums', past ? 'text-danger' : 'text-ink-3')}>
          {past ? 'Deadline passed' : `${formatRemaining(remaining)} left`}
        </span>
      )}
    </span>
  );
}

/** Milliseconds until `iso`, refreshed each second. Null when there is none. */
function useCountdown(iso: string | null): number | null {
  const target = iso ? new Date(iso).getTime() : null;
  const [remaining, setRemaining] = useState<number | null>(() =>
    target === null ? null : target - Date.now(),
  );

  useEffect(() => {
    if (target === null) {
      setRemaining(null);
      return;
    }
    setRemaining(target - Date.now());
    const id = window.setInterval(() => setRemaining(target - Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [target]);

  return remaining;
}

export function formatRemaining(ms: number): string {
  if (ms <= 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/**
 * A countdown that *does* run out and then says so — used on a timed attempt,
 * where the page must show the attempt closing rather than sit at `0s`.
 * `useCountdown` above already does that; this is the labelled wrapper.
 */
export function AttemptClock({
  expiresAt,
  onExpired,
}: {
  expiresAt: string | null;
  onExpired?: () => void;
}) {
  const remaining = useCountdown(expiresAt);
  const fired = useRef(false);

  useEffect(() => {
    if (remaining === null || remaining > 0 || fired.current) return;
    fired.current = true;
    onExpired?.();
  }, [remaining, onExpired]);

  if (remaining === null) return null;
  const urgent = remaining <= 5 * 60_000;
  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 rounded-apple border px-3 py-1.5 text-[13px] tabular-nums',
        urgent ? 'border-danger/20 bg-danger/5 text-danger' : 'border-hairline bg-surface text-ink',
      )}
      role="timer"
      aria-live={urgent ? 'polite' : 'off'}
    >
      <Icon name="timer" className="h-4 w-4" />
      {remaining > 0 ? formatRemaining(remaining) : 'Time is up — submitting your saved answers'}
    </div>
  );
}

/* ---------------------------------- scores --------------------------------- */

export function ScoreLine({
  score,
  maxScore,
  autoScore,
}: {
  score: number | null;
  maxScore: number;
  autoScore?: number | null;
}) {
  if (score === null || score === undefined) {
    return <span className="text-[13px] text-ink-3">Not graded</span>;
  }
  return (
    <span className="text-[14px] font-medium tabular-nums text-ink">
      {trim(score)}
      <span className="font-normal text-ink-3"> / {trim(maxScore)}</span>
      {autoScore !== null && autoScore !== undefined && autoScore !== score && (
        <span className="ml-1.5 text-[12px] font-normal text-ink-3">
          (auto {trim(autoScore)})
        </span>
      )}
    </span>
  );
}

export function trim(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/* ---------------------------------- layout --------------------------------- */

/** The compact head every task card and row shares. */
export function TaskMeta({
  subjectCode,
  sectionName,
  termCode,
}: {
  subjectCode: string;
  sectionName: string;
  termCode: string;
}) {
  return (
    <span className="text-[12px] text-ink-3">
      {subjectCode} · {sectionName} · {termCode}
    </span>
  );
}

/**
 * Counts with their label, in one consistent row.
 *
 * Used on the board and on the faculty overview strip, so a teacher reads the
 * same six numbers the same way in both places.
 */
export function CountStrip({
  counts,
}: {
  counts: { total: number; submitted: number; missing: number; late: number; graded: number; ungraded: number; excused: number };
}) {
  // A <span>, not a <div>: this strip is passed as CardHeader `sub`, which
  // renders inside a <p>. A div inside a p is invalid HTML and React logs a
  // hydration error on every board render.
  return (
    <span className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
      <Count label="Enrolled" value={counts.total} />
      <Count label="Submitted" value={counts.submitted} tone="green" />
      <Count label="Missing" value={counts.missing} tone={counts.missing > 0 ? 'red' : 'muted'} />
      <Count label="Late" value={counts.late} tone="amber" />
      <Count label="To grade" value={counts.ungraded} tone={counts.ungraded > 0 ? 'blue' : 'muted'} />
      {counts.excused > 0 && <Count label="Excused" value={counts.excused} tone="muted" />}
    </span>
  );
}

function Count({
  label,
  value,
  tone = 'muted',
}: {
  label: string;
  value: number;
  tone?: 'muted' | 'green' | 'red' | 'amber' | 'blue';
}) {
  const colour =
    tone === 'green'
      ? 'text-success'
      : tone === 'red'
        ? 'text-danger'
        : tone === 'amber'
          ? 'text-warning'
          : tone === 'blue'
            ? 'text-accent'
            : 'text-ink-3';
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className={cn('text-[15px] font-semibold tabular-nums', colour)}>{value}</span>
      <span className="text-ink-2">{label}</span>
    </span>
  );
}

/** Submission progress, for a board summary or a learner's own progress. */
export function TurnoutBar({ counts }: { counts: { total: number; submitted: number; excused: number } }) {
  const graded = Math.max(0, counts.total - counts.excused);
  const percent = graded > 0 ? Math.round((counts.submitted / graded) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <ProgressBar value={percent} className="w-32" />
      <span className="text-[12px] text-ink-2 tabular-nums">{percent}% in</span>
    </div>
  );
}

/** `2026-10-09` for a date input, or empty. Dates are shown in the local zone. */
export function toDateInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `2026-10-09T17:00` for a datetime-local input, or empty. */
export function toDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${toDateInput(iso)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * A `datetime-local` value to an ISO instant.
 *
 * `new Date('2026-10-09T17:00')` is parsed as *local* time, which is what the
 * teacher picking 5pm meant. An empty string becomes null rather than the
 * epoch, so "no deadline" round-trips instead of becoming 1 January 1970.
 */
export function fromDateTimeInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export { formatDate, formatDateTime };
