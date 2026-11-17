/**
 * Pure arithmetic for the DepEd report forms (SF9 report card, SF5 promotion
 * report, SF6 promotion summary). No Prisma, no DI — the service hands these
 * plain rows and tests hand them seeded-shape fixtures.
 *
 * Transmutation is NEVER reimplemented here: the stored `Grade.transmuted`
 * value is already DO 8 s. 2015-correct (written by
 * modules/grading/grading.transmutation.ts via the grading service), so a
 * stored FINAL wins outright. The only computation this file ever does is the
 * sanctioned fallback — a Basic Ed subject whose FINAL row carries no stored
 * transmuted value yet whose WW/PT/QA components are all marked — and even
 * that routes through the one official transmute() table.
 */

import { AcademicLevelType, GradeComponent } from '@prisma/client';
import {
  PASSING_MARK,
  percentOf,
  roundTo,
  transmute,
  weightedInitial,
} from '../grading/grading.transmutation';

/* ------------------------------ promotion rule ----------------------------- */

export type PromotionDecision = 'Promoted' | 'Retained' | 'Incomplete';

/**
 * DepEd promotion decision for one learner over one term's learning areas.
 *
 * Rule (DepEd DO 8, s. 2015 — promotion at the end of the grading period for
 * Basic Ed): count the learning areas FAILED (quarterly grade below the 75
 * passing mark) among learning areas that HAVE a grade.
 *
 *   - any learning area still without a quarterly grade → 'Incomplete'
 *     (the learner cannot be judged on a partial record — this is also what
 *     a section with no loads at all in the term yields, honestly);
 *   - otherwise ≤ 2 failed learning areas  → 'Promoted';
 *   - otherwise (more than two failures)   → 'Retained'.
 *
 * Kept as ONE pure, swappable function — if DepEd semantics ever change or a
 * product call lands on a different cutoff, this is the single place to edit.
 */
export function promotionDecision(failedCount: number, hasIncomplete: boolean): PromotionDecision {
  if (hasIncomplete) return 'Incomplete';
  return failedCount > 2 ? 'Retained' : 'Promoted';
}

/**
 * DepEd repetition rate: the share of a section's enrolled learners that did
 * NOT get promoted. Null when nobody is enrolled (no rate to speak of).
 */
export function repetitionRate(retained: number, enrolled: number): number | null {
  if (enrolled <= 0) return null;
  return roundTo((retained / enrolled) * 100, 2);
}

/* ----------------------------- quarterly grade ----------------------------- */

/** The shape of a `Grade` row this module needs — plain data, no Prisma client. */
export interface GradeLikeRow {
  component: GradeComponent;
  rawScore: number | null;
  baseScore: number | null;
  transmuted: number | null;
  remarks: string | null;
}

export interface QuarterlyGrade {
  /** The report-card grade, or null while the learning area is incomplete. */
  quarterly: number | null;
  /** Stored remarks when present, else Passed/Failed vs the 75 passing mark. */
  remarks: string | null;
  /** Where the number came from — a stored FINAL or the sanctioned fallback. */
  source: 'FINAL' | 'COMPUTED' | null;
}

/** 'Passed'/'Failed' strictly against the DO 8 passing mark (75). */
export function remarkFor(value: number): 'Passed' | 'Failed' {
  return value >= PASSING_MARK ? 'Passed' : 'Failed';
}

/**
 * The SF9 quarterly grade of ONE learning area, from the learner's grade rows
 * for that subject + term.
 *
 * Basic Ed (JHS/SHS): the stored transmuted FINAL is the report-card grade.
 * Fallback (only when the FINAL carries no stored value and all three WW/PT/QA
 * components are marked): the weighted initial grade is transmuted through the
 * official table. A partially marked sheet has no quarterly grade at all.
 *
 * College (CHED): graded on the FINAL component only, reported as the
 * percentage of raw/base (the grading service mirrors that into `transmuted`).
 * Remarks stay the stored CHED equivalent ('1.50 — Very Good') when present.
 */
export function quarterlyGrade(levelType: AcademicLevelType, rows: GradeLikeRow[]): QuarterlyGrade {
  const final = rows.find((row) => row.component === GradeComponent.FINAL) ?? null;

  if (levelType !== AcademicLevelType.COLLEGE) {
    if (final && final.transmuted !== null) {
      return {
        quarterly: final.transmuted,
        remarks: final.remarks ?? remarkFor(final.transmuted),
        source: 'FINAL',
      };
    }
    const pick = (component: GradeComponent) => {
      const row = rows.find((candidate) => candidate.component === component) ?? null;
      return percentOf(row?.rawScore, row?.baseScore);
    };
    const weighted = weightedInitial({ WW: pick(GradeComponent.WW), PT: pick(GradeComponent.PT), QA: pick(GradeComponent.QA) });
    if (weighted.initial !== null) {
      const result = transmute(weighted.initial);
      return {
        quarterly: result.transmuted,
        remarks: final?.remarks ?? result.remark,
        source: 'COMPUTED',
      };
    }
    return { quarterly: null, remarks: null, source: null };
  }

  const percent = percentOf(final?.rawScore, final?.baseScore) ?? final?.transmuted ?? null;
  if (percent === null) return { quarterly: null, remarks: null, source: null };
  return {
    quarterly: percent,
    remarks: final?.remarks ?? remarkFor(percent),
    source: 'FINAL',
  };
}

/* --------------------------------- averages -------------------------------- */

/**
 * General weighted average (GWA) — the plain mean of the quarterly grades that
 * exist, rounded to 2 decimals exactly like the grading service's class
 * average (roundTo). Nulls are skipped; a learner with no grades has no GWA.
 */
export function gwaOf(values: Array<number | null | undefined>): number | null {
  const graded = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  if (!graded.length) return null;
  return roundTo(graded.reduce((sum, value) => sum + value, 0) / graded.length, 2);
}
