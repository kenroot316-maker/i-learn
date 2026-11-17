import { ExcuseStatus } from '@prisma/client';
import { manilaDayOf } from '../academic/academic.util';

/**
 * The excuse-letter decision state machine, kept pure so the rules can be
 * unit-tested without a database (excuses.service.spec.ts).
 *
 * Rules:
 *  - Only a PENDING letter is decidable — a decision is final (no re-decide).
 *  - A REJECTION must carry a note: the parent deserves to know why.
 *  - An APPROVAL may carry a note, but does not need one.
 *  - A letter may only cover today or a past day (the PO backfill wave) — the
 *    whole point of an excuse is a day that was (or is being) missed.
 */
export type Decision = 'APPROVED' | 'REJECTED';

export interface DecisionValidationInput {
  currentStatus: ExcuseStatus;
  decision: Decision;
  note?: string | null;
}

export interface DecisionValidationOk {
  ok: true;
}

export interface DecisionValidationError {
  ok: false;
  /** HTTP status the caller should map this to (409 already-decided, 400 bad body). */
  status: 400 | 409;
  message: string;
}

export type DecisionValidationResult = DecisionValidationOk | DecisionValidationError;

/** Human-readable text appended server-side when an approval finds no attendance row. */
export const NO_ATTENDANCE_HINT = 'no attendance record on file for that date';

/** The trimmed decision note, or null when blank. Blank and undefined are the same thing. */
export function normalizeNote(note?: string | null): string | null {
  const trimmed = (note ?? '').trim();
  return trimmed.length ? trimmed : null;
}

export function validateDecision(input: DecisionValidationInput): DecisionValidationResult {
  if (input.currentStatus !== ExcuseStatus.PENDING) {
    return {
      ok: false,
      status: 409,
      message: `This excuse letter was already ${input.currentStatus.toLowerCase()} and can no longer be decided.`,
    };
  }
  if (input.decision === 'REJECTED' && !normalizeNote(input.note)) {
    return {
      ok: false,
      status: 400,
      message: 'A decision note is required when rejecting an excuse letter.',
    };
  }
  return { ok: true };
}

/**
 * The note stored on the letter. An approval that flipped zero attendance rows
 * gets the "no record" hint appended so the parent (and the next reviewer)
 * can see why the attendance stayed untouched.
 */
export function storedDecisionNote(input: {
  decision: Decision;
  note?: string | null;
  attendanceUpdated?: number;
}): string | null {
  const note = normalizeNote(input.note);
  if (
    input.decision === 'APPROVED' &&
    input.attendanceUpdated != null &&
    input.attendanceUpdated === 0
  ) {
    return note ? `${note} — ${NO_ATTENDANCE_HINT}` : NO_ATTENDANCE_HINT;
  }
  return note;
}

/* ----------------------------- filing-date gate ---------------------------- */

export interface LetterDateCheckOk {
  ok: true;
  /** True when the letter covers a day STRICTLY BEFORE the day it is filed —
   * a retroactive (backfill) excuse. Same-day filings stay false. */
  backfilled: boolean;
}

export interface LetterDateCheckError {
  ok: false;
  message: string;
}

export type LetterDateCheck = LetterDateCheckOk | LetterDateCheckError;

/**
 * The backfill rule, pure so the boundary can be unit-tested: a letter may
 * cover today or any past day, never a future one, and a past-day letter is
 * flagged `backfilled` so the queue can show it was filed after the fact.
 *
 * "Today" is the school's Manila calendar day (manilaDayOf) — the same day
 * convention every `@db.Date` column and attendance bucket uses — so a parent
 * filing at 11 PM Manila for *today* is same-day, not backfill, even when the
 * server clock is already on tomorrow's UTC date. Both sides are date-only
 * UTC midnight values, so the comparison is day-exact.
 */
export function checkLetterDate(letterDate: Date, now: Date): LetterDateCheck {
  const today = manilaDayOf(now);
  if (letterDate.getTime() > today.getTime()) {
    return {
      ok: false,
      message:
        'Excuse letters can only cover today or a past date — you cannot file for a day that has not happened yet.',
    };
  }
  return { ok: true, backfilled: letterDate.getTime() < today.getTime() };
}
