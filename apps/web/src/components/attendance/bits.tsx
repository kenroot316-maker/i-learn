'use client';

import { Icon } from '@/components/icons';
import { Badge, ProgressBar, cn, type BadgeTone } from '@/components/ui';
import { ATTENDANCE_LABELS } from '@/components/faculty/types';
import {
  RESULT_LABELS,
  clockOf,
  durationBetween,
  resultTone,
  type ScanKind,
  type ScanResult,
  type SessionStatus,
} from '@/components/attendance/types';

/**
 * Presentational pieces shared by the kiosk, the faculty live board and the
 * admin oversight page.
 *
 * One file, for the same reason `tasks/bits.tsx` is one file: the station and
 * the board behind it must agree on what a refusal looks like. A learner sent
 * away by a station showing amber must not read as red in the office an hour
 * later.
 */

/* --------------------------------- badges --------------------------------- */

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  return status === 'OPEN' ? (
    <Badge tone="green">
      <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-success align-middle" />
      Open
    </Badge>
  ) : (
    <Badge tone="gray">Closed</Badge>
  );
}

/**
 * A read result. `ACCEPTED` is the only state that changed a record, so it is
 * the only one that gets the success tone; everything else is a refusal the
 * operator has to act on, and the tones rank by how recoverable they are.
 */
export function ScanResultBadge({ result }: { result: ScanResult }) {
  return <Badge tone={resultTone(result)}>{RESULT_LABELS[result] ?? result}</Badge>;
}

export function ScanKindBadge({ kind }: { kind: ScanKind }) {
  return kind === 'IN' ? (
    <Badge tone="blue">
      <Icon name="arrowRight" className="mr-1 h-3 w-3" />
      In
    </Badge>
  ) : (
    <Badge tone="purple">
      <Icon name="arrowLeft" className="mr-1 h-3 w-3" />
      Out
    </Badge>
  );
}

/** One learner's mark. `null` is meaningful — it is "not yet scanned". */
export function AttendanceStatusBadge({ status }: { status: string | null }) {
  if (!status) {
    return (
      <span className="text-[13px] text-ink-3" title="No scan or mark yet">
        Unmarked
      </span>
    );
  }
  const tone: BadgeTone =
    status === 'PRESENT'
      ? 'green'
      : status === 'LATE'
        ? 'amber'
        : status === 'EXCUSED'
          ? 'purple'
          : 'red';
  return <Badge tone={tone}>{ATTENDANCE_LABELS[status] ?? status}</Badge>;
}

/** A staff OUT scan without a matching IN is recorded, but needs review. */
export function StaffAttendanceStatusBadge({
  status,
  timeIn,
  timeOut,
}: {
  status: string | null;
  timeIn: string | null;
  timeOut: string | null;
}) {
  const outOnly = !timeIn && !!timeOut;
  return (
    <span className="flex flex-col items-start gap-1">
      <AttendanceStatusBadge status={status} />
      {outOnly && <Badge tone="amber">OUT only · review</Badge>}
    </span>
  );
}

/* ---------------------------------- times ---------------------------------- */

/**
 * Time in and time out as one cell.
 *
 * The duration only appears once there are two ends to subtract, so a learner
 * who has scanned in but not out shows a single clock rather than a misleading
 * `0m`.
 */
export function TimeCell({
  timeIn,
  timeOut,
  minutesLate,
}: {
  timeIn: string | null;
  timeOut: string | null;
  minutesLate?: number | null;
}) {
  if (!timeIn && !timeOut) {
    return <span className="text-[13px] text-ink-3">—</span>;
  }
  return (
    <span className="flex flex-col tabular-nums">
      <span className="text-[14px] text-ink">
        {clockOf(timeIn)}
        {timeOut && <span className="text-ink-3"> → {clockOf(timeOut)}</span>}
      </span>
      <span className="text-[12px] text-ink-3">
        {timeOut
          ? durationBetween(timeIn, timeOut)
          : timeIn
            ? 'still in'
            : ''}
        {minutesLate ? ` · ${minutesLate} min late` : ''}
      </span>
    </span>
  );
}

/* -------------------------------- progress --------------------------------- */

/**
 * How much of the roster is accounted for.
 *
 * Deliberately counts *marks*, not accepted scans: a teacher who marked three
 * learners by hand before opening the station should see 3, not 0.
 */
export function RosterProgress({
  marked,
  total,
  rate,
  coverageRate,
}: {
  marked: number;
  total: number;
  rate?: number | null;
  coverageRate?: number | null;
}) {
  const percent = total > 0 ? Math.round((marked / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <ProgressBar value={percent} className="w-28" />
      <span className="text-[12px] text-ink-2 tabular-nums">
        {marked}/{total}
        {coverageRate !== null && coverageRate !== undefined ? ` · ${coverageRate}% coverage` : ''}
        {rate !== null && rate !== undefined ? ` · ${rate}% present or late` : ''}
      </span>
    </div>
  );
}

/* --------------------------------- counts ---------------------------------- */

/** The board's six numbers, in one consistent row. */
export function AttendanceCountStrip({
  counts,
}: {
  counts: {
    total: number;
    marked: number;
    unmarked: number;
    present: number;
    late: number;
    absent?: number;
    excused?: number;
  };
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
      <Count label="Enrolled" value={counts.total} />
      <Count label="Marked" value={counts.marked} tone="green" />
      <Count
        label="Outstanding"
        value={counts.unmarked}
        tone={counts.unmarked > 0 ? 'amber' : 'muted'}
      />
      <Count label="Present" value={counts.present} tone="muted" />
      <Count label="Late" value={counts.late} tone={counts.late > 0 ? 'amber' : 'muted'} />
      {counts.absent !== undefined && counts.absent > 0 && (
        <Count label="Absent" value={counts.absent} tone="red" />
      )}
      {counts.excused !== undefined && counts.excused > 0 && (
        <Count label="Excused" value={counts.excused} tone="muted" />
      )}
    </div>
  );
}

function Count({
  label,
  value,
  tone = 'muted',
}: {
  label: string;
  value: number;
  tone?: 'muted' | 'green' | 'red' | 'amber';
}) {
  const colour =
    tone === 'green'
      ? 'text-success'
      : tone === 'red'
        ? 'text-danger'
        : tone === 'amber'
          ? 'text-warning'
          : 'text-ink-3';
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className={cn('text-[15px] font-semibold tabular-nums', colour)}>{value}</span>
      <span className="text-ink-2">{label}</span>
    </span>
  );
}
