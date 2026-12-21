/**
 * Pure promote-flow logic (Wave 6 parity) — no DB, no NestJS. The service owns
 * the queries; this file owns the rules, so the grade ladder and the balanced
 * auto-assigner are unit-testable without a tenant.
 *
 * GRADE LADDER: only the DepEd ordinal grades participate — G1..G11 promote to
 * the next ordinal, G12 has no next (the learner graduated). College sections
 * use free-form labels ("1st Year".."4th Year") which this flow deliberately
 * does NOT interpret: promoting a college cohort by string manipulation would
 * invent policy the registrars never agreed to.
 */

export type PromoteSkipReason =
  | 'GRADUATED'
  | 'UNSUPPORTED_GRADE'
  | 'ALREADY_ENROLLED'
  | 'NO_SECTION'
  | 'SECTION_FULL'
  | 'SECTION_GRADE_MISMATCH'
  | 'TRANSFERRED_OUT'
  | 'DROPPED';

/** The statuses a returning learner can carry into the next school year. */
export const PROMOTABLE_STATUSES = ['ENROLLED'] as const;

export interface NextGradeOk {
  ok: true;
  toGrade: string;
}

export interface NextGradeError {
  ok: false;
  reason: 'GRADUATED' | 'UNSUPPORTED_GRADE';
}

export type NextGradeResult = NextGradeOk | NextGradeError;

/**
 * Type predicate for the failure member — the plain `!r.ok` guard does not
 * narrow under a strictNullChecks-off checker (Vercel's build type-check);
 * consumers narrow through this predicate instead (same runtime check).
 */
export function isNextGradeError(r: NextGradeResult): r is NextGradeError {
  return !r.ok;
}

/**
 * Next grade from the ordinal ladder. `gradeMap` (registrar override) wins
 * when it carries an entry for the grade.
 */
export function nextGradeLevel(
  fromGrade: string,
  gradeMap?: Record<string, string>,
): NextGradeResult {
  const override = gradeMap?.[fromGrade];
  if (override !== undefined && override !== null && String(override).trim() !== '') {
    return { ok: true, toGrade: String(override).trim() };
  }
  const match = /^G(\d{1,2})$/.exec(fromGrade);
  if (!match) return { ok: false, reason: 'UNSUPPORTED_GRADE' };
  const ordinal = Number(match[1]);
  if (ordinal < 1 || ordinal >= 12) return { ok: false, reason: 'GRADUATED' };
  return { ok: true, toGrade: `G${ordinal + 1}` };
}

/** Sort key that keeps G1..G12 in school order; non-ordinal grades go last. */
export function gradeOrder(gradeLevel: string): number {
  const match = /^G(\d{1,2})$/.exec(gradeLevel);
  return match ? Number(match[1]) : 1000;
}

/** A target-AY section the promote flow can seat a learner into. */
export interface PromoteSection {
  id: string;
  name: string;
  gradeLevel: string;
  capacity: number;
}

/**
 * The balanced seat picker: among sections of the target grade, fewest
 * currently-ENROLLED learners first; ties break on section name so a dry run
 * and its commit assign identically. `fills` maps sectionId → running fill
 * count — pass withPlannedPicks(fills, alreadyPlanned) so picks made earlier
 * in the SAME run count too; otherwise every learner piles into the
 * alphabetically-first section (the legacy bug this helper exists to prevent).
 * Returns null when the grade has no sections at all (caller → NO_SECTION) —
 * a full grade is the caller's SECTION_FULL skip.
 */
export function pickBalancedSection(
  sections: PromoteSection[],
  fills: Map<string, number>,
): PromoteSection | null {
  if (sections.length === 0) return null;
  return [...sections].sort((a, b) => {
    const fillA = fills.get(a.id) ?? 0;
    const fillB = fills.get(b.id) ?? 0;
    if (fillA !== fillB) return fillA - fillB;
    return a.name.localeCompare(b.name);
  })[0];
}

/**
 * Merge the DB-read fills with the picks this run has already planned, so the
 * picker balances ACROSS the run, not just against the database. Deterministic:
 * a dry run and its commit build the same merged map in the same order and
 * therefore assign identically.
 */
export function withPlannedPicks(
  fills: Map<string, number>,
  planned: Map<string, number>,
): Map<string, number> {
  const merged = new Map(fills);
  for (const [sectionId, count] of planned) {
    merged.set(sectionId, (merged.get(sectionId) ?? 0) + count);
  }
  return merged;
}

/**
 * Split a free-text guardian name ("Juan dela Cruz") into Person fields the
 * same way the rest of the codebase reads names: the last word is the family
 * name, everything before it is the given name(s). Single-word names fill the
 * last-name slot — Person.lastName is non-nullable.
 */
export function splitPersonName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '-', lastName: '-' };
  if (parts.length === 1) return { firstName: '-', lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}
