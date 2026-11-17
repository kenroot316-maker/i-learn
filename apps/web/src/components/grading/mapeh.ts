/**
 * MAPEH grouping + DO 8 weight-family helpers for the web (task 1-a).
 *
 * The API owns the DepEd arithmetic (`apps/api/src/modules/grading/
 * grading.transmutation.ts`): weights are applied server-side at finalize and
 * the parent MAPEH FINAL is written there. Everything here is presentational —
 * it folds the four MAPEH component rows into one learning-area row whose
 * grade is the parent FINAL, and labels the active weight mix. Pure functions
 * only; the one fetch helper is best-effort by design (a failed map fetch
 * degrades the views to flat rows, never to an error screen).
 */

export type WeightGroup = 'LANG_AP_ESP' | 'SCI_MATH' | 'MAPEH_EPP_TLE';

/** One entry of GET /grading/subject-groups (subject metadata, never grades). */
export interface SubjectGroup {
  subjectId: string;
  code: string;
  name: string;
  weightGroup: WeightGroup | null;
  parentSubjectId: string | null;
  /** Component subjects of a MAPEH parent (empty for everything else). */
  components: Array<{ subjectId: string; code: string; name: string }>;
}

export interface SubjectGroupsPayload {
  groups: SubjectGroup[];
}

export type SubjectGroupMap = Map<string, SubjectGroup>;

export function toSubjectGroupMap(
  payload: SubjectGroupsPayload | null | undefined,
): SubjectGroupMap | null {
  if (!payload || !Array.isArray(payload.groups)) return null;
  return new Map(payload.groups.map((group) => [group.subjectId, group]));
}

/** DO 8 s. 2015 §6 mixes in whole percent — display mirror of the API's WEIGHT_GROUPS. */
export const WEIGHT_GROUP_MIX: Record<WeightGroup, { WW: number; PT: number; QA: number }> = {
  LANG_AP_ESP: { WW: 30, PT: 50, QA: 20 },
  SCI_MATH: { WW: 40, PT: 40, QA: 20 },
  MAPEH_EPP_TLE: { WW: 20, PT: 60, QA: 20 },
};

/** Human name of a weight family; unknown/null values fall back to the default family. */
export function weightGroupLabel(group: string | null | undefined): string {
  switch (group) {
    case 'SCI_MATH':
      return 'Science & Math';
    case 'MAPEH_EPP_TLE':
      return 'MAPEH/EPP/TLE';
    default:
      return 'Languages/AP/EsP';
  }
}

/** 'WW 40 · PT 40 · QA 20' — the compact mix the gradebook badge prints. */
export function weightMixLabel(weights: { WW: number; PT: number; QA: number }): string {
  return `WW ${weights.WW} · PT ${weights.PT} · QA ${weights.QA}`;
}

/** A payload row folded into its displayed form. */
export interface GroupedRow<T> {
  subject: T;
  /** The MAPEH components under this parent, or null for a plain subject row. */
  components: T[] | null;
}

/**
 * Fold MAPEH component rows into their parent learning area. Rows whose parent
 * is also present collapse underneath it (the parent carries the grade); a
 * component whose parent row is NOT in the list stays a plain row — there is
 * no parent FINAL to show yet, and inventing an empty line would print a grade
 * the record does not carry.
 */
export function groupMapehRows<T extends { subjectId: string }>(
  rows: T[],
  groups: SubjectGroupMap | null | undefined,
): Array<GroupedRow<T>> {
  if (!groups) return rows.map((subject) => ({ subject, components: null }));
  const byId = new Map(rows.map((row) => [row.subjectId, row]));
  const out: Array<GroupedRow<T>> = [];
  for (const subject of rows) {
    const info = groups.get(subject.subjectId);
    if (info && info.components.length > 0) {
      const components = info.components
        .map((component) => byId.get(component.subjectId))
        .filter((row): row is T => Boolean(row));
      out.push({ subject, components });
      continue;
    }
    const foldedUnderParent =
      info?.parentSubjectId != null &&
      byId.has(info.parentSubjectId) &&
      (groups.get(info.parentSubjectId)?.components.length ?? 0) > 0;
    if (!foldedUnderParent) out.push({ subject, components: null });
  }
  return out;
}

/** True when at least one row actually collapsed — only then do averages get recomputed. */
export function hasMergedGroups<T>(grouped: Array<GroupedRow<T>>): boolean {
  return grouped.some((row) => row.components !== null);
}

/**
 * Plain mean rounded to 2 decimals — display mirror of the API's `gwaOf`
 * (reports.promotion.ts). Used to recompute form averages over the GROUPED
 * learning areas, so MAPEH counts once per DepEd form instead of five times.
 */
export function plainAverage(values: Array<number | null | undefined>): number | null {
  const graded = values.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  );
  if (!graded.length) return null;
  return (
    Math.round((graded.reduce((sum, value) => sum + value, 0) / graded.length + Number.EPSILON) * 100) /
    100
  );
}

/** Report-card grade text: whole when whole, 2 decimals otherwise, '—' when ungraded. */
export function gradeText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** 'Music 92 · Arts 88 · PE 90 · Health 85' — the small component line under a MAPEH row. */
export function mapehComponentSummary(
  components: Array<{ name: string; grade: number | null }>,
): string {
  return components
    .map((component) => `${component.name} ${gradeText(component.grade)}`)
    .join(' · ');
}

/** Best-effort fetch of the subject-group map — null on any failure. */
export async function fetchSubjectGroups(): Promise<SubjectGroupMap | null> {
  try {
    const { api } = await import('@/lib/api');
    const payload = await api<SubjectGroupsPayload>('/grading/subject-groups');
    return toSubjectGroupMap(payload);
  } catch {
    return null;
  }
}
