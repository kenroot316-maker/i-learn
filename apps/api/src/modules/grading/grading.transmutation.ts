/**
 * DepEd grading arithmetic — pure functions, no Prisma, no DI.
 *
 * Transmutation is the official table of DepEd Order No. 8, s. 2015
 * (Policy Guidelines on Classroom Assessment for the K to 12 Basic Education
 * Program): the weighted initial grade in the quarters is transmuted onto the
 * 60–100 report-card scale before it is recorded on the SF9 / report card.
 *
 * Bands are 1.60 wide and step one grade at a time from 99 down to 75; an
 * initial grade of exactly 100 is the only way to score 100, and anything
 * below 60.00 is Did Not Meet Expectations (transmuted floor 74, Failed).
 */

import { AcademicLevelType, SubjectWeightGroup } from '@prisma/client';

export type BasicEdComponent = 'WW' | 'PT' | 'QA';

/**
 * DO 8 s. 2015 §6 — the three official weight families, keyed by the subject's
 * weight group (`Subject.weightGroup`). One subject, one family:
 *
 *   Languages / AP / EsP  → WW 30 · PT 50 · QA 20
 *   Science & Math        → WW 40 · PT 40 · QA 20
 *   MAPEH / EPP / TLE     → WW 20 · PT 60 · QA 20
 *
 * The mixes differ by design — DepEd weights hands-on performance heavier in
 * MAPEH/EPP/TLE and written work heavier in the language subjects — so every
 * consumer of component weights must resolve them per subject through
 * `resolveWeightGroup()` instead of reaching for one global constant.
 */
export const WEIGHT_GROUPS: Readonly<
  Record<SubjectWeightGroup, Readonly<Record<BasicEdComponent, number>>>
> = {
  [SubjectWeightGroup.LANG_AP_ESP]: { WW: 0.3, PT: 0.5, QA: 0.2 },
  [SubjectWeightGroup.SCI_MATH]: { WW: 0.4, PT: 0.4, QA: 0.2 },
  [SubjectWeightGroup.MAPEH_EPP_TLE]: { WW: 0.2, PT: 0.6, QA: 0.2 },
};

/**
 * Rows seeded before `Subject.weightGroup` existed carry null — they grade on
 * the default Languages/AP/EsP mix, which is also the fallback DepEd schools
 * apply when a subject is not classified.
 */
export function resolveWeightGroup(
  group: SubjectWeightGroup | null | undefined,
): SubjectWeightGroup {
  return group ?? SubjectWeightGroup.LANG_AP_ESP;
}

/**
 * Basic Ed (JHS/SHS) component weights — DO 8 s. 2015, DepEd Order 8 §6.
 * Kept as the Languages/AP/EsP mix (the historical default) for the callers
 * and specs that predate the per-subject weight groups; new code should use
 * `WEIGHT_GROUPS` through `weightedInitialGrouped()`.
 */
export const BASIC_ED_WEIGHTS: Readonly<Record<BasicEdComponent, number>> =
  WEIGHT_GROUPS[SubjectWeightGroup.LANG_AP_ESP];

/** The official transmutation table, lowest band first. `min` is inclusive. */
export const TRANSMUTATION_TABLE: ReadonlyArray<{ min: number; transmuted: number }> = [
  { min: 60.0, transmuted: 75 },
  { min: 61.6, transmuted: 76 },
  { min: 63.2, transmuted: 77 },
  { min: 64.8, transmuted: 78 },
  { min: 66.4, transmuted: 79 },
  { min: 68.0, transmuted: 80 },
  { min: 69.6, transmuted: 81 },
  { min: 71.2, transmuted: 82 },
  { min: 72.8, transmuted: 83 },
  { min: 74.4, transmuted: 84 },
  { min: 76.0, transmuted: 85 },
  { min: 77.6, transmuted: 86 },
  { min: 79.2, transmuted: 87 },
  { min: 80.8, transmuted: 88 },
  { min: 82.4, transmuted: 89 },
  { min: 84.0, transmuted: 90 },
  { min: 85.6, transmuted: 91 },
  { min: 87.2, transmuted: 92 },
  { min: 88.8, transmuted: 93 },
  { min: 90.4, transmuted: 94 },
  { min: 92.0, transmuted: 95 },
  { min: 93.6, transmuted: 96 },
  { min: 95.2, transmuted: 97 },
  { min: 96.8, transmuted: 98 },
  { min: 98.4, transmuted: 99 },
];

/** The lowest transmuted grade on the report card. */
export const TRANSMUTED_FLOOR = 74;
/** Passing mark for Basic Ed — a transmuted grade below this is Failed. */
export const PASSING_MARK = 75;

export interface TransmutationResult {
  /** Initial grade as returned by the weighted components, 2 decimals. */
  initial: number;
  /** Report-card grade: 75–100, or 74 when the learner is below 60.00. */
  transmuted: number;
  passed: boolean;
  remark: 'Passed' | 'Failed';
  /** DepEd descriptor for the transmuted grade. */
  descriptor: string;
}

/** Round half-up to `digits` decimals, guarding binary-float drift. */
export function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Pure DepEd transmutation: initial percentage → report-card grade.
 *
 *   transmute(100) === 100 (transmuted)
 *   transmute(88)  === 92  (band 87.20–88.79)
 *   transmute(60)  === 75
 *   transmute(59.9).transmuted === 74, .remark === 'Failed'
 *
 * The comparison is done in hundredths so band edges (61.6, 98.4, …) never
 * miss because of floating-point representation.
 */
export function transmute(percent: number): TransmutationResult {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    throw new TypeError('transmute() expects a finite percentage');
  }
  const initial = roundTo(Math.min(100, Math.max(0, percent)), 2);
  if (initial >= 100) {
    return {
      initial,
      transmuted: 100,
      passed: true,
      remark: 'Passed',
      descriptor: descriptorFor(100),
    };
  }
  const hundredths = Math.round(initial * 100);
  if (hundredths < 6000) {
    return {
      initial,
      transmuted: TRANSMUTED_FLOOR,
      passed: false,
      remark: 'Failed',
      descriptor: descriptorFor(TRANSMUTED_FLOOR),
    };
  }
  let band = TRANSMUTATION_TABLE[0];
  for (const row of TRANSMUTATION_TABLE) {
    if (hundredths >= Math.round(row.min * 100)) band = row;
  }
  return {
    initial,
    transmuted: band.transmuted,
    passed: band.transmuted >= PASSING_MARK,
    remark: band.transmuted >= PASSING_MARK ? 'Passed' : 'Failed',
    descriptor: descriptorFor(band.transmuted),
  };
}

/** DepEd descriptor of a transmuted grade (DO 8 s. 2015 §5). */
export function descriptorFor(transmuted: number): string {
  if (transmuted >= 90) return 'Outstanding';
  if (transmuted >= 85) return 'Very Satisfactory';
  if (transmuted >= 80) return 'Satisfactory';
  if (transmuted >= 75) return 'Fairly Satisfactory';
  return 'Did Not Meet Expectations';
}

export interface WeightedInitial {
  /** Weighted initial grade (WW 30% + PT 50% + QA 20%), 2 decimals. */
  initial: number | null;
  /** Components with no score yet — the initial grade needs all three. */
  missing: BasicEdComponent[];
  /** Per-component percentage, or null when that component has no score. */
  parts: Record<BasicEdComponent, number | null>;
}

/**
 * Basic Ed weighted initial grade from the WW/PT/QA percentages, mixed with
 * the subject's DO 8 weight family. Every component is required by DO 8, so a
 * partial sheet has no initial grade yet — regardless of the family.
 */
export function weightedInitialGrouped(
  parts: {
    WW?: number | null;
    PT?: number | null;
    QA?: number | null;
  },
  group: SubjectWeightGroup | null | undefined,
): WeightedInitial {
  const normalized: Record<BasicEdComponent, number | null> = {
    WW: numberOrNull(parts.WW),
    PT: numberOrNull(parts.PT),
    QA: numberOrNull(parts.QA),
  };
  const missing = (['WW', 'PT', 'QA'] as BasicEdComponent[]).filter(
    (component) => normalized[component] === null,
  );
  if (missing.length) return { initial: null, missing, parts: normalized };
  const weights = WEIGHT_GROUPS[resolveWeightGroup(group)];
  const initial = roundTo(
    normalized.WW! * weights.WW +
      normalized.PT! * weights.PT +
      normalized.QA! * weights.QA,
    2,
  );
  return { initial, missing, parts: normalized };
}

/**
 * The historical entry point — the Languages/AP/EsP mix (the DO 8 default
 * family). Kept as an alias so existing specs and the report-form fallback
 * keep their exact behaviour; gradebook/finalize code uses the grouped form.
 */
export function weightedInitial(parts: {
  WW?: number | null;
  PT?: number | null;
  QA?: number | null;
}): WeightedInitial {
  return weightedInitialGrouped(parts, SubjectWeightGroup.LANG_AP_ESP);
}

export interface MapehAverage {
  /** Mean of the component transmuted grades (2 dp, half-up) — null until EVERY component is present. */
  average: number | null;
  /** Zero-based positions of the components still missing ('1' = second entry) — callers zip them to names. */
  missing: string[];
}

/**
 * The MAPEH learning-area grade (DO 8 s. 2015): MAPEH is one learning area on
 * the report card but is taught and graded as Music / Arts / PE / Health, so
 * its report-card grade is the plain average of the components' TRANSMUTED
 * quarterly grades — averaged on the report-card scale, never re-transmuted.
 * A single missing component leaves the whole area ungraded (null), exactly
 * like a missing WW/PT/QA leaves a subject without an initial grade.
 */
export function mapehAverage(transmutedPerComponent: (number | null)[]): MapehAverage {
  const values = transmutedPerComponent.map((value) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null,
  );
  const missing = values
    .map((value, index) => (value === null ? String(index) : null))
    .filter((entry): entry is string => entry !== null);
  if (values.length === 0 || missing.length) return { average: null, missing };
  const average = roundTo(
    values.reduce<number>((sum, value) => sum + (value ?? 0), 0) / values.length,
    2,
  );
  return { average, missing };
}

/** raw / base as a percentage, or null when either side is missing. */
export function percentOf(raw: number | null | undefined, base: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (typeof base !== 'number' || !Number.isFinite(base) || base <= 0) return null;
  return roundTo((raw / base) * 100, 2);
}

/**
 * College (CHED) equivalents for a final percentage. College is graded on the
 * FINAL component only — no DepEd transmutation — and reported on the
 * 1.00–5.00 scale with its descriptive equivalent.
 */
export const COLLEGE_EQUIVALENTS: ReadonlyArray<{
  min: number;
  max: number;
  code: string;
  label: string;
}> = [
  { min: 97, max: 100, code: '1.00', label: 'Excellent' },
  { min: 94, max: 96.99, code: '1.25', label: 'Excellent' },
  { min: 91, max: 93.99, code: '1.50', label: 'Very Good' },
  { min: 88, max: 90.99, code: '1.75', label: 'Very Good' },
  { min: 85, max: 87.99, code: '2.00', label: 'Good' },
  { min: 82, max: 84.99, code: '2.25', label: 'Satisfactory' },
  { min: 79, max: 81.99, code: '2.50', label: 'Satisfactory' },
  { min: 76, max: 78.99, code: '2.75', label: 'Fair' },
  { min: 75, max: 75.99, code: '3.00', label: 'Passing' },
  { min: 70, max: 74.99, code: '4.00', label: 'Conditional' },
  { min: 0, max: 69.99, code: '5.00', label: 'Failed' },
];

export interface CollegeEquivalent {
  percent: number;
  code: string;
  label: string;
  passed: boolean;
  /** '1.50 — Very Good' — the remark stored on the FINAL grade row. */
  remark: string;
}

export function collegeEquivalent(percent: number): CollegeEquivalent {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    throw new TypeError('collegeEquivalent() expects a finite percentage');
  }
  const value = roundTo(Math.min(100, Math.max(0, percent)), 2);
  const row =
    COLLEGE_EQUIVALENTS.find((band) => value >= band.min && value <= band.max) ??
    COLLEGE_EQUIVALENTS[COLLEGE_EQUIVALENTS.length - 1];
  return {
    percent: value,
    code: row.code,
    label: row.label,
    passed: Number(row.code) <= 3,
    remark: `${row.code} — ${row.label}`,
  };
}

/** Basic Ed (JHS/SHS) transmutes on WW/PT/QA; College grades on FINAL. */
export function usesTransmutation(levelType: AcademicLevelType): boolean {
  return levelType !== AcademicLevelType.COLLEGE;
}

function numberOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
