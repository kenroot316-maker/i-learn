import { AttendanceStatus, ScanKind } from '@prisma/client';
import {
  ScheduleEntry,
  instantAt,
  matchesDay,
  minutesOfDay,
} from '../academic/academic.util';

/**
 * The decision half of the scan algorithm, as pure functions.
 *
 * Everything here is deliberately free of Prisma and DI so the parts that are
 * easy to get subtly wrong — the class window, what counts as late, what makes
 * two scans the same scan — can be unit-tested without a database. The service
 * (`attendance-scans.service.ts`) is left holding only lookup and write.
 */

/** How long before the bell a scan is still accepted rather than refused. */
export const DEFAULT_EARLY_MINUTES = 60;
/** How late a scan may be and still read PRESENT rather than LATE. */
export const DEFAULT_GRACE_MINUTES = 15;

/** The window a session's scans are judged against. */
export interface ScanWindow {
  startsAt: Date | null;
  endsAt: Date | null;
}

/**
 * The window for one date, taken from the timetable rows that actually meet
 * that weekday. A day with several meetings (a twice-weekly class) resolves to
 * the earliest start and the latest end, so a scan between them is never
 * refused for being "between classes".
 *
 * Returns nulls when the day has no schedule at all — a homeroom session with
 * no timetable is legitimate, and it simply means no window to judge against.
 */
export function windowFor(dateOnly: Date, schedule: ScheduleEntry[]): ScanWindow {
  const meetings = matchesDay(schedule, dateOnly);
  const starts = meetings
    .map((entry) => instantAt(dateOnly, entry.start))
    .filter((value): value is Date => value !== null);
  const ends = meetings
    .map((entry) => instantAt(dateOnly, entry.end))
    .filter((value): value is Date => value !== null);
  return {
    startsAt: starts.length ? new Date(Math.min(...starts.map((d) => d.getTime()))) : null,
    endsAt: ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null,
  };
}

/** `'HH:MM'` from a `{ start, end }` meeting pair — used when opening a session. */
export function meetingMinutes(entry: ScheduleEntry): { start: number | null; end: number | null } {
  return { start: minutesOfDay(entry.start), end: minutesOfDay(entry.end) };
}

export interface ScanJudgement {
  /** What the record should say, once the scan is applied. */
  status: AttendanceStatus;
  /** Whole minutes past the bell. Null when there is no window to measure from. */
  minutesLate: number | null;
  /** Scanned so far ahead of the window that it should be recorded, not applied. */
  tooEarly: boolean;
}

/**
 * Judge a scan instant against a session window.
 *
 * The rules, in the order a real station meets them:
 *  - No window (a homeroom with no timetable): PRESENT, nothing to be late for.
 *  - More than `earlyMinutes` before the bell: refuse. Recorded so the operator
 *    sees the ID was read, but it does not become a mark — a scan at 04:00 for
 *    a 07:30 class is far more likely to be a mis-scan than an eager arrival.
 *  - Past the bell by more than `graceMinutes`: LATE, with the lateness in
 *    whole minutes.
 *  - Otherwise: PRESENT.
 *
 * A scan after the window has ended is still accepted and still LATE — an
 * arriving learner is present for the record even if the class is over. Refusals
 * are reserved for the cases where the scan cannot mean what it appears to.
 */
export function judgeScan(
  scannedAt: Date,
  window: ScanWindow,
  options?: { graceMinutes?: number; earlyMinutes?: number },
): ScanJudgement {
  const grace = options?.graceMinutes ?? DEFAULT_GRACE_MINUTES;
  const early = options?.earlyMinutes ?? DEFAULT_EARLY_MINUTES;

  if (!window.startsAt) {
    return { status: AttendanceStatus.PRESENT, minutesLate: null, tooEarly: false };
  }

  const deltaMinutes = (scannedAt.getTime() - window.startsAt.getTime()) / 60_000;

  if (deltaMinutes < -early) {
    return { status: AttendanceStatus.PRESENT, minutesLate: null, tooEarly: true };
  }
  if (deltaMinutes > grace) {
    return {
      status: AttendanceStatus.LATE,
      minutesLate: Math.round(deltaMinutes),
      tooEarly: false,
    };
  }
  return { status: AttendanceStatus.PRESENT, minutesLate: 0, tooEarly: false };
}

/**
 * The identity of "this scan, once". Two scans sharing a key are the same
 * event scanned twice, so the second is a DUPLICATE.
 *
 * This exists as a computed string rather than a composite unique index because
 * the natural key spans two nullable columns (`sessionId` is null at a gate,
 * `studentId` is null for staff) — and Postgres treats NULLs as distinct, so a
 * composite unique would silently fail to deduplicate exactly the cases that
 * need it most. A single optional column has the semantics we want for free:
 * NULL keys are distinct, so a keyless ledger row is deliberately free-form,
 * and every row we DO deduplicate carries a key.
 */
export function dedupKeyFor(sessionId: string, personId: string, kind: ScanKind): string;
export function dedupKeyFor(
  sessionId: null,
  personId: string,
  kind: ScanKind,
  dateKey: string,
): string;
export function dedupKeyFor(
  sessionId: string | null,
  personId: string,
  kind: ScanKind,
  dateKey?: string,
): string {
  // A class scan is unique within its session. A gate scan has no session,
  // so its event identity must include the Manila calendar day; otherwise one
  // accepted scan would block that staff member's future attendance forever.
  const scope = sessionId ?? `gate:${dateKey}`;
  return `${scope}:${personId}:${kind}`;
}
