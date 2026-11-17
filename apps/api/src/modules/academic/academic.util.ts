import { AcademicLevelType, Prisma, TermType } from '@prisma/client';

/**
 * Shared helpers for the AGENT-ACADEMIC modules (academic, enrollment,
 * attendance, grading). Pure functions only — no Prisma client, no DI — so
 * every module can import them without wiring.
 */

/* ------------------------------- date-only -------------------------------- */

/**
 * Parse 'YYYY-MM-DD' (or any ISO date) as a date-only value pinned to UTC
 * midnight. Every `@db.Date` column in the schema round-trips exactly this
 * way; parsing at *local* midnight would shift the stored calendar day by one
 * in any non-UTC timezone (Asia/Manila is UTC+8), so callers must never use
 * `new Date('2026-10-13T00:00:00')` for a date-only value.
 */
export function dayOf(value: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00.000Z`);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError('Invalid date — expected YYYY-MM-DD');
  }
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

/**
 * The school's calendar day for an instant, as a date-only UTC value.
 *
 * The Philippines observes Asia/Manila (UTC+8) year-round — no DST — so the
 * Manila calendar day of an instant is pure offset arithmetic (equivalent to
 * `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' })`, without the
 * locale-data dependency). Resolving the day HERE — never from the server's
 * local clock — is what keeps attendance sessions, scan judging and finance
 * day buckets on the Manila calendar day on any host (a UTC Vercel instance
 * between 16:00–24:00 UTC is already Manila 00:00–08:00 of the NEXT day).
 * The returned Date keeps the repo-wide date-only convention: pinned to UTC
 * midnight, round-trips through every `@db.Date` column unchanged.
 */
export function manilaDayOf(instant: Date): Date {
  const shifted = new Date(instant.getTime() + MANILA_UTC_OFFSET_MINUTES * 60_000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/** Today's calendar date in Asia/Manila, as a date-only UTC value. */
export function today(): Date {
  return manilaDayOf(new Date());
}

/**
 * The real instants bounding the Manila calendar day of a date-only value:
 * Manila 00:00 (UTC−8h) to the next Manila 00:00. Feeds finance day buckets —
 * payments are grouped by the Manila day their `paidAt` instant falls in.
 */
export function manilaDayWindow(dateOnly: Date): { start: Date; end: Date } {
  return {
    start: new Date(dateOnly.getTime() - MANILA_UTC_OFFSET_MINUTES * 60_000),
    end: new Date(dateOnly.getTime() + (24 * 60 - MANILA_UTC_OFFSET_MINUTES) * 60_000),
  };
}

/**
 * The real instants bounding the Manila calendar month containing a date-only
 * value: Manila 00:00 of the 1st to Manila 00:00 of the next month's 1st.
 * Feeds the finance overview's "this month" bucket.
 */
export function manilaMonthWindow(dateOnly: Date): { start: Date; end: Date } {
  const firstOfDay = Date.UTC(dateOnly.getUTCFullYear(), dateOnly.getUTCMonth(), 1);
  return {
    start: new Date(firstOfDay - MANILA_UTC_OFFSET_MINUTES * 60_000),
    end: new Date(
      Date.UTC(dateOnly.getUTCFullYear(), dateOnly.getUTCMonth() + 1, 1) -
        MANILA_UTC_OFFSET_MINUTES * 60_000,
    ),
  };
}

/** 'YYYY-MM-DD' rendering of a date-only value. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Inclusive-start / exclusive-end range for a 'YYYY-MM' month. */
export function monthRange(month: string): { start: Date; end: Date; days: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new TypeError('Invalid month — expected YYYY-MM');
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  const start = new Date(Date.UTC(year, index, 1));
  const end = new Date(Date.UTC(year, index + 1, 1));
  return { start, end, days: Math.round((end.getTime() - start.getTime()) / 86_400_000) };
}

/* -------------------------------- schedule -------------------------------- */

export interface ScheduleEntry {
  day: string;
  start: string;
  end: string;
  room: string | null;
}

/** Normalize the `SectionSubject.schedule` Json column into typed rows. */
export function scheduleEntries(value: Prisma.JsonValue | null | undefined): ScheduleEntry[] {
  if (!Array.isArray(value)) return [];
  const out: ScheduleEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const day = typeof row.day === 'string' ? row.day : null;
    const start = typeof row.start === 'string' ? row.start : null;
    const end = typeof row.end === 'string' ? row.end : null;
    if (!day || !start || !end) continue;
    out.push({ day, start, end, room: typeof row.room === 'string' ? row.room : null });
  }
  return out;
}

/** Plain weekday code for a date-only value ('M', 'T', 'W', 'TH', 'F', 'SA', 'SU'). */
export function weekdayCode(date: Date): string {
  const codes = ['SU', 'M', 'T', 'W', 'TH', 'F', 'SA'];
  return codes[date.getUTCDay()];
}

/**
 * Split a DepEd-style meeting-day code into weekday tokens: 'MTH' → ['M','TH'],
 * 'MWF' → ['M','W','F'], 'TF' → ['T','F'], 'SAT' → ['SA'].
 */
export function dayTokens(day: string): string[] {
  const out: string[] = [];
  const source = day.toUpperCase();
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (char === 'T' && next === 'H') {
      out.push('TH');
      i += 1;
    } else if (char === 'S' && next === 'A') {
      out.push('SA');
      i += 1;
    } else if (char === 'S' && next === 'U') {
      out.push('SU');
      i += 1;
    } else if (char === 'M' || char === 'T' || char === 'W' || char === 'F') {
      out.push(char);
    }
  }
  return out;
}

/** The schedule rows that meet on the given date. */
export function matchesDay(entries: ScheduleEntry[], date: Date): ScheduleEntry[] {
  const code = weekdayCode(date);
  return entries.filter((entry) => dayTokens(entry.day).includes(code));
}

/** 'MTH 07:30–08:30 · Rm 201' — one-line schedule label. */
export function scheduleLabel(entries: ScheduleEntry[]): string {
  if (!entries.length) return 'No schedule set';
  return entries
    .map((e) => `${e.day} ${e.start}–${e.end}${e.room ? ` · ${e.room}` : ''}`)
    .join('   |   ');
}

/* ------------------------------ clock instants ----------------------------- */

/** Asia/Manila is UTC+8 year-round — the Philippines has never observed DST. */
export const MANILA_UTC_OFFSET_MINUTES = 8 * 60;

/**
 * `'HH:MM'` → minutes past midnight, or null if it is not a time.
 * Tolerates the `'7:30'` spelling a hand-typed schedule may carry.
 */
export function minutesOfDay(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * The real INSTANT at which a wall-clock time occurs on a given date, in Manila.
 *
 * This conversion is not optional and getting it wrong is an eight-hour error.
 * `dayOf()` returns a calendar day as **UTC midnight**, which is not the instant
 * that day began in Manila — Manila's 00:00 is 16:00 UTC the previous day. So a
 * schedule entry reading `07:30` on 2026-10-13 happens at 2026-10-12T23:30Z, not
 * at 2026-10-13T07:30Z. Contrast with `today()`/`dayOf()`, which are *date-only*
 * values and must keep their UTC-midnight convention.
 *
 * Returns null for an unparseable time so a malformed schedule degrades to
 * "no window" rather than a silently wrong one.
 */
export function instantAt(dateOnly: Date, hhmm: string): Date | null {
  const minutes = minutesOfDay(hhmm);
  if (minutes === null) return null;
  return new Date(dateOnly.getTime() + (minutes - MANILA_UTC_OFFSET_MINUTES) * 60_000);
}

/** The inverse: an instant → its Manila wall-clock `'HH:MM'`. */
export function clockInManila(instant: Date): string {
  const shifted = new Date(instant.getTime() + MANILA_UTC_OFFSET_MINUTES * 60_000);
  const hours = String(shifted.getUTCHours()).padStart(2, '0');
  const minutes = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/* ---------------------------------- terms ---------------------------------- */

/** Active term = the one containing now, else the latest term to end. */
export function pickActiveTerm<T extends { startsAt: Date; endsAt: Date }>(
  terms: T[],
  now: Date = new Date(),
): T | null {
  if (!terms.length) return null;
  const containing = terms.filter((t) => now >= t.startsAt && now <= t.endsAt);
  const pool = containing.length ? containing : terms;
  return pool
    .slice()
    .sort(
      (a, b) => b.endsAt.getTime() - a.endsAt.getTime() || b.startsAt.getTime() - a.startsAt.getTime(),
    )[0];
}

export function termContains(term: { startsAt: Date; endsAt: Date }, date: Date): boolean {
  return date >= term.startsAt && date <= term.endsAt;
}

/* --------------------------------- labels --------------------------------- */

export const LEVEL_LABELS: Record<AcademicLevelType, string> = {
  JHS: 'Junior High School',
  SHS: 'Senior High School',
  COLLEGE: 'College',
};

export const TERM_TYPE_LABELS: Record<TermType, string> = {
  QUARTER: 'Quarter',
  SEMESTER: 'Semester',
  SUMMER: 'Summer',
};

/** College grades on FINAL; Basic Ed (JHS/SHS) on the WW/PT/QA sheet. */
export function isBasicEd(levelType: AcademicLevelType): boolean {
  return levelType !== AcademicLevelType.COLLEGE;
}
