import { isoDay, manilaDayOf } from '../academic/academic.util';

/**
 * Class-suspension (typhoon) notices — the #1 PH-relevant emergency channel.
 *
 * SCHEMA FROZEN: a suspension notice is an ordinary pinned Announcement whose
 * `title` starts with the literal prefix below. Everything else (the day it
 * covers, whether it is still current) is derived from the title by these pure
 * helpers, so no `emergency` column, enum or table is needed and any portal or
 * module can classify a row with a single function call.
 *
 * Canonical title (built by `suspensionTitle()`, parsed by `suspensionDayOf()`):
 *
 *   [SUSPENSION] Classes suspended — Oct 16, 2026 (Manila)
 *
 * The human date sits at a deterministic spot (right after the em dash). The
 * parser is deliberately lenient — it also accepts an ISO `YYYY-MM-DD` and
 * full/abbreviated English month names in any case — because staff may hand-type
 * the prefix through the regular composer; an unparseable title classifies as
 * "not current" rather than guessing.
 *
 * Delivery honesty: AASS has no SMS/email channel. These notices appear in all
 * school portals — nothing here may claim an SMS was sent.
 */

/** Literal title prefix that marks an Announcement as a suspension notice. */
export const SUSPENSION_PREFIX = '[SUSPENSION] ';

/**
 * The standardized closing line appended to every suspension body. The "Posted
 * via AASS" signature keeps the delivery claim honest (portals only).
 */
export const SUSPENSION_CLOSING_LINE =
  'Classes resume as announced by the school office. — Posted via AASS';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

/** True when y/m/d form a real calendar day in a sane year range. */
function buildIsoDay(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return null;
  // Day 0 of the next month = the last day of `month`.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) return null;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * The canonical title for a suspension covering `dateISO` ('YYYY-MM-DD').
 * Deterministic by construction — the duplicate check in the controller matches
 * on this exact string for the same campus + day.
 */
export function suspensionTitle(dateISO: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO.trim());
  if (!match) {
    throw new TypeError('Invalid date — expected YYYY-MM-DD');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // JS Date rolls '2026-02-30' over to March — reject instead of silently
  // naming a day that does not exist.
  const asUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    asUtc.getUTCFullYear() !== year ||
    asUtc.getUTCMonth() !== month - 1 ||
    asUtc.getUTCDate() !== day
  ) {
    throw new TypeError('Invalid date — not a real calendar day');
  }
  const human = `${MONTHS[month - 1]} ${day}, ${match[1]}`;
  return `${SUSPENSION_PREFIX}Classes suspended — ${human} (Manila)`;
}

/** Body = reason (+ optional level line) + the standardized honest closing line. */
export function suspensionBody(reason: string, levels?: string[]): string {
  const parts = [reason.trim()];
  const clean = (levels ?? []).map((level) => level.trim()).filter(Boolean);
  if (clean.length) {
    parts.push(`Applies to: ${clean.join(', ')}.`);
  }
  parts.push(SUSPENSION_CLOSING_LINE);
  return parts.join('\n\n');
}

/** True when the Announcement is a suspension notice (title-prefix convention). */
export function isSuspensionAnnouncement(a: { title: string } | null | undefined): boolean {
  return typeof a?.title === 'string' && a.title.startsWith(SUSPENSION_PREFIX);
}

/**
 * The calendar day ('YYYY-MM-DD') a suspension notice covers, parsed leniently
 * from the title, or null when no credible date is present.
 *
 * Order of attempts, both over the whole remainder after the prefix:
 *  1. ISO `YYYY-MM-DD` (the deterministic spot our generated titles could use);
 *  2. English month name + day + year — "Oct 16, 2026", "October 16 2026",
 *     case-insensitive, optional ordinal/comma — the canonical builder's format.
 */
export function suspensionDayOf(a: { title: string } | null | undefined): string | null {
  if (!isSuspensionAnnouncement(a)) return null;
  const rest = (a as { title: string }).title.slice(SUSPENSION_PREFIX.length);

  const iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(rest);
  if (iso) {
    const candidate = buildIsoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (candidate) return candidate;
  }

  const human = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(rest);
  if (human) {
    const month = MONTH_INDEX[human[1].toLowerCase()];
    if (month) {
      const candidate = buildIsoDay(Number(human[3]), month, Number(human[2]));
      if (candidate) return candidate;
    }
  }
  return null;
}

/**
 * Is the suspension still in force "now" (Manila calendar)?
 *
 * A notice is active from the moment it is posted until the END of the Manila
 * day it covers — which is exactly the typhoon flow: posted the evening before,
 * bannered through the suspended day, gone the next morning. A title whose date
 * cannot be parsed is never active (fail quiet, never banner forever).
 * Lexicographic compare is safe on well-formed 'YYYY-MM-DD' strings.
 */
export function isSuspensionActive(a: { title: string }, now: Date = new Date()): boolean {
  const day = suspensionDayOf(a);
  if (!day) return false;
  return day >= isoDay(manilaDayOf(now));
}
