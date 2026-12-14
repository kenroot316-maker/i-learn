/**
 * Honors engine — DepEd Order No. 36, s. 2016 (Academic Excellence Award)
 * with the DO 15 s. 2026 single award riding along.
 *
 * Pure rules, no Prisma, no DI — the reports service hands this the learner's
 * whole-number final grades (one per learning area, MAPEH collapsed to its
 * single learning-area grade) and gets the award decision back.
 *
 * DO 36 s. 2016, in force for Basic Ed through SY 2025-2026 (DO 15 s. 2026
 * replaces the three-tier ladder from SY 2026-2027):
 *
 *   - the award requires a General Average of at least 90 AND a passing final
 *     grade (>= 75) in ALL learning areas — the official floor is passing,
 *     not "no grade below 85" (that is a school-level embellishment);
 *   - the GA is reported as a whole number (DO 8 s. 2015), so the bands apply
 *     to the ROUNDED average: With Honors 90-94, With High Honors 95-97,
 *     With Highest Honors 98-100;
 *   - no top-10 ranking and no per-band quota — every qualifying learner is
 *     named, and ties share the honor.
 *
 * DO 15 s. 2026 (effective SY 2026-27): ONE Academic Excellence Award,
 * GA >= 90 AND no final grade below 80, listed alphabetically. Both rules are
 * computed for every Basic Ed row, so the sheet always shows the comparison;
 * the year's ACTIVE scheme decides which one `award` carries.
 *
 * The conduct/character gate ("good moral character, no disciplinary action
 * within the school year"), the transferee enrolment cutoff and the Grade-12
 * G11+G12 average are school-process rules outside this arithmetic — the
 * endpoint marks the record-complete rows and the school committee applies
 * those gates before printing names.
 *
 * SCHEME RESOLUTION: this build stores no per-year gradingScheme column, so
 * the year's CODE decides — a school year starting 2026 or later runs DO 15
 * (the order's effective date), every earlier year runs DO 8/DO 36. Both
 * rules are computed either way, so a future per-year switch is a one-line
 * change here and nothing else.
 */

import { AcademicLevelType } from '@prisma/client';
import { roundTo } from '../grading/grading.transmutation';

/** Whole-number half-up rounding to the grade scale (2dp inputs stay safe). */
function roundWhole(value: number): number {
  return Math.round((value + Number.EPSILON) * 1) / 1;
}

export type HonorsAward = 'HIGHEST_HONORS' | 'HIGH_HONORS' | 'WITH_HONORS' | null;

/** The two supported DepEd honors regimes. */
export type GradingSchemeId = 'DO8' | 'DO15';

/** The first school year DO 15 s. 2026 governs. */
export const DO15_EFFECTIVE_YEAR = 2026;

/**
 * The honors scheme a school year runs on. The schema carries no gradingScheme
 * column, so the year itself decides: DO 15 s. 2026 replaces the DO 36
 * three-band ladder from SY 2026-2027, so a year starting 2026 or later runs
 * DO 15 and every earlier year runs DO 8.
 */
export function honorsSchemeForYear(code: string, startsAt: Date): GradingSchemeId {
  const match = /(\d{4})/.exec(code ?? '');
  const startYear = match ? Number(match[1]) : startsAt.getUTCFullYear();
  return startYear >= DO15_EFFECTIVE_YEAR ? 'DO15' : 'DO8';
}

/**
 * DO 8 s. 2015 report-boundary rounding: "the Final Grade in each learning
 * area and the General Average are reported as whole numbers". Basic Ed
 * (JHS/SHS) report output rounds half-up to the nearest whole number; stored
 * grades are NEVER touched — this is applied only where a form emits a final
 * grade or GWA. College (CHED) reports keep their arithmetic and pass through
 * unchanged.
 */
export function roundForReport(
  value: number | null | undefined,
  levelType: AcademicLevelType,
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (levelType === AcademicLevelType.COLLEGE) return value;
  return roundTo(value, 0);
}

/* ------------------------------ DO 15 s. 2026 ------------------------------ */

/** DO 15 award key — one Academic Excellence Award, no bands. */
export type Do15Award = 'ACADEMIC_EXCELLENCE' | null;

export interface Do15HonorsOutcome {
  gwa: number;
  award: Do15Award;
  eligible: boolean;
  reasons: string[];
}

/** DO 15 single-award thresholds. */
export const DO15_HONORS_GWA_MINIMUM = 90;
export const DO15_HONORS_FG_FLOOR = 80;

/**
 * The DO 15 s. 2026 Academic Excellence Award decision (Grades 4-12): GA >= 90
 * AND no final grade below 80. The "no derogatory/disciplinary record" leg
 * and the alphabetical listing are school-process rules — the caller marks
 * the record complete and the awards committee applies the conduct gate.
 * A partial record cannot carry the award.
 */
export function computeDo15Honors(finals: number[]): Do15HonorsOutcome {
  const graded = finals.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (!graded.length) {
    return { gwa: 0, award: null, eligible: false, reasons: ['No finalized grades on record'] };
  }
  const gwa = Math.round(
    graded.reduce((sum, value) => sum + value, 0) / graded.length + Number.EPSILON,
  );
  const belowFloor = graded.filter((value) => value < DO15_HONORS_FG_FLOOR);
  const reasons: string[] = [];
  if (gwa < DO15_HONORS_GWA_MINIMUM) reasons.push('GWA below 90');
  if (belowFloor.length) {
    reasons.push(`Final grade(s) below 80: ${belowFloor.map((value) => String(value)).join(', ')}`);
  }
  const eligible = reasons.length === 0;
  return { gwa, award: eligible ? 'ACADEMIC_EXCELLENCE' : null, eligible, reasons };
}

/** 'With Honors' / 'Academic Excellence Award' / '—' — the print label. */
export function honorsAwardLabel(award: string | null): string {
  switch (award) {
    case 'HIGHEST_HONORS':
      return 'With Highest Honors';
    case 'HIGH_HONORS':
      return 'With High Honors';
    case 'WITH_HONORS':
      return 'With Honors';
    case 'ACADEMIC_EXCELLENCE':
      return 'Academic Excellence Award';
    default:
      return '—';
  }
}

/* ------------------------------ DO 36 s. 2016 ------------------------------ */

export interface HonorsOutcome {
  /** General Average as a whole number (DO 8 report form). 0 when nothing is graded. */
  gwa: number;
  /** The DO 36 band of the GWA — null when the learner does not qualify. */
  award: HonorsAward;
  /** True only when the GWA qualifies AND every learning area passed. */
  eligible: boolean;
  /** Why the learner did not qualify — empty exactly when eligible. */
  reasons: string[];
}

/** The passing mark honours build on — the DO 8 transmuted passing grade. */
export const HONORS_PASSING_MARK = 75;
/** GWA at which the Academic Excellence Award begins. */
export const HONORS_GWA_MINIMUM = 90;

/**
 * The DO 36 band of a whole-number General Average, or null below 90:
 * 98-100 With Highest Honors, 95-97 With High Honors, 90-94 With Honors.
 */
export function honorsBand(gwa: number): HonorsAward {
  if (gwa >= 98 && gwa <= 100) return 'HIGHEST_HONORS';
  if (gwa >= 95 && gwa <= 97) return 'HIGH_HONORS';
  if (gwa >= HONORS_GWA_MINIMUM && gwa <= 100) return 'WITH_HONORS';
  return null;
}

/**
 * The DO 36 Academic Excellence Award decision for one learner.
 *
 *   computeHonors([92, 94, 90])  → gwa 92, WITH_HONORS, eligible
 *   computeHonors([98, 99, 97])  → gwa 98, HIGHEST_HONORS, eligible
 *   computeHonors([95, 96, 70])  → gwa 87, ineligible — GWA below 90 AND the
 *                                  failed learning area is named
 *   computeHonors([94, 96, 92])  → gwa 94, WITH_HONORS, eligible (94.67 → 94)
 *
 * The equal-weight mean of the finals is rounded to a whole number FIRST and
 * the bands read off the rounded GA — a 94.5 average is a 95 (With High
 * Honors), matching what the form prints.
 */
export function computeHonors(finals: number[]): HonorsOutcome {
  const graded = finals.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (!graded.length) {
    return { gwa: 0, award: null, eligible: false, reasons: ['No finalized grades on record'] };
  }

  const gwa = roundWhole(graded.reduce((sum, value) => sum + value, 0) / graded.length);
  const award = honorsBand(gwa);

  const failed = graded.filter((value) => value < HONORS_PASSING_MARK);
  const reasons: string[] = [];
  if (gwa < HONORS_GWA_MINIMUM) reasons.push('GWA below 90');
  if (failed.length) {
    reasons.push(`Failed learning areas: ${failed.map((value) => String(value)).join(', ')}`);
  }

  return { gwa, award, eligible: award !== null && failed.length === 0, reasons };
}
