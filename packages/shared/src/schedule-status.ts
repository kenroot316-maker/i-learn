/**
 * Live schedule status (P38) — the one clock every portal agrees on.
 *
 * Schedule rows are naive wall-clock strings ('07:30') on DepEd-style day
 * codes ('MWF', 'TTH', 'SA'), and the school's wall is Asia/Manila (UTC+8,
 * no DST — ever). A device in any timezone must see the same "ongoing now"
 * red dot, so the status is always computed against Manila wall time, never
 * the device clock. The API uses the same arithmetic (academic.util.ts
 * instantAt/clockInManila); this module is the web-shared mirror so both
 * sides can never drift.
 */

export type DayCode = 'M' | 'T' | 'W' | 'TH' | 'F' | 'SA' | 'SU';

export const WEEKDAY_CODES: DayCode[] = ['M', 'T', 'W', 'TH', 'F', 'SA', 'SU'];

const DAY_CODES_BY_GETDAY: DayCode[] = ['SU', 'M', 'T', 'W', 'TH', 'F', 'SA'];

/** Asia/Manila is UTC+8 year-round — the Philippines has never observed DST. */
export const MANILA_OFFSET_MINUTES = 8 * 60;

export interface ScheduleTime {
  day: string;
  start: string;
  end: string;
}

/** 'MTH' → ['M','TH'], 'MWF' → ['M','W','F'], 'SAT' → ['SA']. */
export function dayTokensOf(day: string): DayCode[] {
  const out: DayCode[] = [];
  const source = (day || '').toUpperCase();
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

/** Manila wall-clock parts of an instant: weekday code + minutes past midnight. */
export function manilaNowParts(now: Date = new Date()): { dayCode: DayCode; minutes: number } {
  const shifted = new Date(now.getTime() + MANILA_OFFSET_MINUTES * 60_000);
  return {
    dayCode: DAY_CODES_BY_GETDAY[shifted.getUTCDay()],
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** 'HH:MM' (tolerates '7:30') → minutes past midnight, or null when not a time. */
export function minutesOfHhmm(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export type LiveClassStatus = 'ONGOING' | 'UPCOMING' | 'DONE';

/**
 * The live state of one schedule row against Manila-now:
 *   'ONGOING' — the class is meeting right now (the red pulsing dot).
 *   'UPCOMING' — meets today, has not started yet.
 *   'DONE'    — met earlier today (the already-met state).
 *   null      — does not meet today (or unparseable time → no claim made).
 */
export function classStatus(
  entry: ScheduleTime,
  now: Date = new Date(),
): LiveClassStatus | null {
  const { dayCode, minutes } = manilaNowParts(now);
  if (!dayTokensOf(entry.day).includes(dayCode)) return null;
  const start = minutesOfHhmm(entry.start);
  const end = minutesOfHhmm(entry.end);
  if (start === null || end === null) return null;
  if (minutes >= start && minutes < end) return 'ONGOING';
  if (minutes < start) return 'UPCOMING';
  return 'DONE';
}

/** Minutes from Manila-now until the row starts (only meaningful when UPCOMING). */
export function minutesUntilStart(entry: ScheduleTime, now: Date = new Date()): number | null {
  const { dayCode, minutes } = manilaNowParts(now);
  if (!dayTokensOf(entry.day).includes(dayCode)) return null;
  const start = minutesOfHhmm(entry.start);
  if (start === null) return null;
  return start - minutes;
}

/** '07:30' → '7:30 AM' — the friendly 12-hour rendering every label uses. */
export function formatHhmm12(hhmm: string): string {
  const minutes = minutesOfHhmm(hhmm);
  if (minutes === null) return hhmm;
  const hours24 = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${period}`;
}

/** The five weekday codes a Mon–Sat school schedules on, in display order. */
export const SCHOOL_WEEK_ORDER: DayCode[] = ['M', 'T', 'W', 'TH', 'F', 'SA'];

export const DAY_CODE_LABELS: Record<DayCode, string> = {
  M: 'Monday',
  T: 'Tuesday',
  W: 'Wednesday',
  TH: 'Thursday',
  F: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};
