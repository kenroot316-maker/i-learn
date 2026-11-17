/**
 * I4 remarks assistant — the deterministic SF9 adviser-remarks generator.
 *
 * Pure template rules in the DepEd tone, no Prisma, no DI, no randomness and
 * no clock: the same learner state always yields the same suggestion, so a
 * registrar can re-generate and diff. Banding is NEVER duplicated here — the
 * descriptors come from the one transmutation module
 * (modules/grading/grading.transmutation.ts: descriptorFor / collegeEquivalent),
 * the same table the stored grades themselves were transmuted through.
 *
 * Tone contract (I4):
 *   - descriptive, third person, encouraging — grades are facts on the card,
 *     never judgements about the learner; a weak subject is a support need,
 *     not a failure label;
 *   - attendance (absences/tardies) is always mentioned factually;
 *   - every subject below the passing mark is named as an area needing
 *     support (capped at two names plus "among others" so the sentence stays
 *     inside the length budget);
 *   - ≤ 320 characters, English, ends with a period.
 */

import { AcademicLevelType } from '@prisma/client';
import { collegeEquivalent, descriptorFor, PASSING_MARK } from '../grading/grading.transmutation';

/** The shape of one learning-area final the builder reads. */
export interface Sf9RemarksSubject {
  subject: string;
  /** Transmuted quarterly grade, or null while the area is ungraded. */
  final: number | null;
}

export interface Sf9RemarksInput {
  /** First name is enough — 'Maria delivers…' reads like an adviser wrote it. */
  learnerName?: string;
  /** General weighted average of the quarterly grades, or null when none exist. */
  gwa: number | null;
  subjectFinals: Sf9RemarksSubject[];
  absences: number;
  tardies: number;
  levelType: AcademicLevelType;
}

/** Hard ceiling from the I4 work order (adviser remarks fit one card line). */
export const REMARKS_MAX_CHARS = 320;

/**
 * The suggested adviser remark for one learner's term, assembled from the
 * SF9 facts. Parts are joined in priority order and dropped (never truncated
 * mid-sentence) when the budget runs out:
 *
 *   1. performance band sentence (Outstanding → needs improvement, DepEd
 *      descriptors for Basic Ed, CHED equivalents for College) — or an
 *      honest "no graded work yet" line when nothing is graded;
 *   2. the below-passing learning areas named as support needs;
 *   3. the attendance line (absences / tardies, or consistency);
 *   4. a closing encouragement (first part dropped when space is tight).
 */
export function buildSf9Remarks(input: Sf9RemarksInput): string {
  const who = subjectOf(input.learnerName);
  const parts: string[] = [];

  const graded = input.subjectFinals.filter(
    (row) => typeof row.final === 'number' && Number.isFinite(row.final),
  );
  const hasGwa = typeof input.gwa === 'number' && Number.isFinite(input.gwa);

  parts.push(bandSentence(input, who, hasGwa, graded));
  const support = supportSentence(graded);
  if (support) parts.push(support);
  parts.push(attendanceSentence(input.absences, input.tardies));
  parts.push(closingSentence(hasGwa ? (input.gwa as number) : null, input.levelType));

  return joinWithinBudget(parts, REMARKS_MAX_CHARS);
}

/* ------------------------------- sentences -------------------------------- */

/** 'Maria' → 'Maria', '' → 'The learner'. */
function subjectOf(learnerName?: string): string {
  const name = (learnerName ?? '').trim();
  return name || 'The learner';
}

function bandSentence(
  input: Sf9RemarksInput,
  who: string,
  hasGwa: boolean,
  graded: Sf9RemarksSubject[],
): string {
  if (!hasGwa && graded.length === 0) {
    return `${who} has no finalized grades recorded for this quarter yet; remarks will follow once the class record is complete.`;
  }

  if (input.levelType === AcademicLevelType.COLLEGE) {
    // College grades on the CHED 1.00–5.00 equivalents, not DepEd descriptors.
    const value = hasGwa ? (input.gwa as number) : averageOf(graded);
    const equivalent = collegeEquivalent(value ?? 0);
    const label = equivalent.passed ? equivalent.label.toLowerCase() : null;
    if (label) return `${who} performs at a ${label} level this term.`;
    return `${who} is working toward the passing standard this term and is encouraged to keep practising.`;
  }

  const value = hasGwa ? (input.gwa as number) : averageOf(graded);
  if (value === null) {
    // Some areas graded but no average exists — speak of the general picture.
    return `${who} shows steady engagement across the learning areas this quarter.`;
  }
  if (value < PASSING_MARK) {
    return `${who} is working toward the passing standard this quarter and is encouraged to keep practising.`;
  }
  // DepEd descriptor of the transmuted grade — the one banding table.
  const descriptor = descriptorFor(value);
  return `${who} demonstrates ${descriptor.toLowerCase()} performance this quarter.`;
}

function supportSentence(graded: Sf9RemarksSubject[]): string | null {
  const needing = graded
    .filter((row) => (row.final as number) < PASSING_MARK)
    .map((row) => row.subject.trim())
    .filter(Boolean);
  if (!needing.length) return null;
  const named = needing.slice(0, 2).join(' and ');
  return `Needs support in ${named}${needing.length > 2 ? ', among others' : ''}.`;
}

function attendanceSentence(absences: number, tardies: number): string {
  const absencesCount = Math.max(0, Math.trunc(absences));
  const tardiesCount = Math.max(0, Math.trunc(tardies));
  if (absencesCount === 0 && tardiesCount === 0) {
    return 'Attendance has been consistent, with no absences or tardies recorded.';
  }
  if (absencesCount > 0 && tardiesCount === 0) {
    return `Attendance: ${absencesCount} ${absencesCount === 1 ? 'absence' : 'absences'} recorded this term.`;
  }
  if (absencesCount === 0 && tardiesCount > 0) {
    return `Attendance: ${tardiesCount} ${tardiesCount === 1 ? 'tardy' : 'tardies'} recorded this term.`;
  }
  return `Attendance: ${absencesCount} ${absencesCount === 1 ? 'absence' : 'absences'} and ${tardiesCount} ${
    tardiesCount === 1 ? 'tardy' : 'tardies'
  } recorded this term.`;
}

function closingSentence(gwa: number | null, levelType: AcademicLevelType): string {
  if (gwa === null) {
    return 'With the grades finalized, this remark can be refined before printing.';
  }
  if (gwa < PASSING_MARK && levelType !== AcademicLevelType.COLLEGE) {
    return 'With regular study time and support at home, steady progress is within reach.';
  }
  if (gwa >= 90) {
    return 'Keep up the excellent work.';
  }
  return 'Sustained effort will lead to further growth.';
}

/* -------------------------------- helpers --------------------------------- */

function averageOf(graded: Sf9RemarksSubject[]): number | null {
  if (!graded.length) return null;
  const values = graded
    .map((row) => row.final)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (!values.length) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return sum / values.length;
}

/**
 * Greedy budget joiner: parts in priority order, the LAST parts dropped whole
 * when the joined text would exceed the cap. A trailing '…' would eat into the
 * sentence budget and read like an ellipsis in an official remark, so whole
 * sentences win instead.
 */
function joinWithinBudget(parts: string[], maxChars: number): string {
  const kept: string[] = [];
  let length = 0;
  for (const part of parts) {
    const addition = length === 0 ? part.length : part.length + 1;
    if (length + addition > maxChars) break;
    kept.push(part);
    length += addition;
  }
  if (!kept.length) {
    // The band sentence alone overflowed (impossible with real names, but the
    // contract is absolute): hard-cut to the budget.
    return parts[0].slice(0, maxChars).trimEnd();
  }
  return kept.join(' ');
}
