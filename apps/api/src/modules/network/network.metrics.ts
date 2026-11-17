import { AcademicLevelType } from '@prisma/client';

/**
 * Network-dashboard metric arithmetic — pure functions, no Prisma, no DI, so
 * the math a super admin reads across campuses can be unit-tested in
 * isolation (network.metrics.spec.ts).
 *
 * FORMULAS (documented once, here, because every consumer repeats them):
 *   fillPct           = capacity > 0 ? round(enrolled / capacity * 100) : 0
 *   collectionRatePct = assessedTotal > 0 ? round(collectedTotal / assessedTotal * 100) : 0
 *   attendanceRatePct = marks > 0 ? round((present + late) / marks * 100) : null
 *                       (mirrors the registrar OverviewPanel card: present-or-late
 *                       over all marks taken; EXCUSED and ABSENT both count in
 *                       the denominator, and null — not zero — when nothing
 *                       was recorded)
 *   at-risk student   = a student with ≥1 FINAL grade whose transmuted value is
 *                       below 75 in the active academic year, OR whose last-30-
 *                       day attendance rate is below 75% over at least
 *                       MIN_ATTENDANCE_MARKS marks (fewer marks than that is
 *                       noise: one missed day cannot condemn a learner).
 *                       College rows are graded on the 1.00–5.00 scale and
 *                       carry no transmuted percentage, so the grade leg
 *                       effectively scans Basic Ed — documented, not accidental.
 */

/** How many percent of a whole a part is, rounded to an integer. Empty whole → 0. */
export function pct(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((part / total) * 100);
}

/** Attendance rate as a percentage, or null when no marks exist yet. */
export function attendanceRatePct(presentish: number, marks: number): number | null {
  if (!Number.isFinite(presentish) || !Number.isFinite(marks) || marks <= 0) return null;
  return Math.round((presentish / marks) * 100);
}

/** Below this 30-day rate a student counts as attendance-at-risk. */
export const AT_RISK_ATTENDANCE_PCT = 75;
/** Minimum marks before a student's rate is judged at all (noise guard). */
export const MIN_ATTENDANCE_MARKS = 3;

/**
 * The union that makes the at-risk count: grade-flagged student ids plus
 * attendance-flagged ones. Set semantics — a student failing both counts once.
 */
export function atRiskStudentIds(
  gradeFlagged: Iterable<string>,
  attendanceFlagged: Iterable<string>,
): Set<string> {
  const union = new Set<string>(gradeFlagged);
  for (const id of attendanceFlagged) union.add(id);
  return union;
}

/**
 * Which students' 30-day attendance is at-risk, from per-enrollment counts.
 * Enrollments under the noise floor are skipped entirely, not counted as safe.
 */
export function attendanceAtRisk(
  marksPerEnrollment: Map<string, number>,
  presentishPerEnrollment: Map<string, number>,
  enrollmentStudent: Map<string, string>,
): Set<string> {
  const flagged = new Set<string>();
  for (const [enrollmentId, marks] of marksPerEnrollment) {
    if (marks < MIN_ATTENDANCE_MARKS) continue;
    const rate = attendanceRatePct(presentishPerEnrollment.get(enrollmentId) ?? 0, marks);
    if (rate !== null && rate < AT_RISK_ATTENDANCE_PCT) {
      const studentId = enrollmentStudent.get(enrollmentId);
      if (studentId) flagged.add(studentId);
    }
  }
  return flagged;
}

/** The pieces of an academic year the active-year picker reads. */
export interface YearCandidate {
  id: string;
  code: string;
  startsAt: Date;
  endsAt: Date;
}

/**
 * The campus's active academic year: the one containing `now`, else the
 * latest by start date, else null when the campus has none configured. The
 * same rule academic.service uses for its overview, extracted so the network
 * page and the campus page can never disagree about "current".
 */
export function resolveActiveYear<T extends YearCandidate>(years: T[], now: Date): T | null {
  if (years.length === 0) return null;
  const containing = years.find((y) => now >= y.startsAt && now <= y.endsAt);
  if (containing) return containing;
  return [...years].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
}

/** One campus's metric row, as the API returns it and the UI renders it. */
export interface CampusMetrics {
  id: string;
  name: string;
  slug: string;
  levelTypes: AcademicLevelType[];
  academicYear: { id: string; code: string } | null;
  enrolled: number;
  capacity: number;
  fillPct: number;
  assessedTotal: number;
  collectedTotal: number;
  collectionRatePct: number;
  attendanceMarks: number;
  attendanceRatePct: number | null;
  atRiskCount: number;
}

/** Money rounding: two decimals, the way the finance module stores amounts. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The org-level totals row: enrolment and money add, rates recompute from the
 * totals (an average of percentages would misreport a tiny campus equally with
 * a large one), and the attendance rate is the weighted mark-level rate across
 * campuses or null when no campus has marked anything.
 */
export function networkTotals(campuses: CampusMetrics[]): CampusMetrics {
  const enrolled = campuses.reduce((s, c) => s + c.enrolled, 0);
  const capacity = campuses.reduce((s, c) => s + c.capacity, 0);
  const assessedTotal = round2(campuses.reduce((s, c) => s + c.assessedTotal, 0));
  const collectedTotal = round2(campuses.reduce((s, c) => s + c.collectedTotal, 0));
  const marks = campuses.reduce((s, c) => s + c.attendanceMarks, 0);
  const presentish = campuses.reduce(
    (s, c) => s + Math.round(((c.attendanceRatePct ?? 0) / 100) * c.attendanceMarks),
    0,
  );
  return {
    id: '',
    name: 'Network total',
    slug: '',
    levelTypes: [],
    academicYear: null,
    enrolled,
    capacity,
    fillPct: pct(enrolled, capacity),
    assessedTotal,
    collectedTotal,
    collectionRatePct: pct(collectedTotal, assessedTotal),
    attendanceMarks: marks,
    attendanceRatePct: attendanceRatePct(presentish, marks),
    atRiskCount: campuses.reduce((s, c) => s + c.atRiskCount, 0),
  };
}

/** Sort keys the network page exposes: seat fill or collection rate, best first. */
export type CampusSortKey = 'fillPct' | 'collectionRatePct';

export function sortCampuses(campuses: CampusMetrics[], key: CampusSortKey): CampusMetrics[] {
  return [...campuses].sort(
    (a, b) => b[key] - a[key] || a.name.localeCompare(b.name),
  );
}
