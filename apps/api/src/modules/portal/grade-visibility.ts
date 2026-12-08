/**
 * A student/guardian may see a class record only after the reviewer has signed
 * it off AND every grade component for that load/term is locked. A REVIEWED
 * record is not yet released: it is only eligible to be locked. Requiring all
 * rows to be locked also prevents partial component leakage during an
 * inconsistent or interrupted lock operation.
 */
export interface GradeVisibilityRow {
  sectionSubjectId: string | null;
  termId: string;
  lockedAt: Date | null;
}

export interface ClassRecordVisibilityRow {
  sectionSubjectId: string;
  termId: string;
  status: string;
  reviewedAt: Date | null;
}

export function gradeLoadKey(sectionSubjectId: string, termId: string): string {
  return `${sectionSubjectId}::${termId}`;
}

export function publishedGradeLoadKeys(
  grades: readonly GradeVisibilityRow[],
  reviews: readonly ClassRecordVisibilityRow[],
): Set<string> {
  const rowsByLoad = new Map<string, GradeVisibilityRow[]>();
  for (const grade of grades) {
    if (!grade.sectionSubjectId) continue;
    const key = gradeLoadKey(grade.sectionSubjectId, grade.termId);
    const rows = rowsByLoad.get(key) ?? [];
    rows.push(grade);
    rowsByLoad.set(key, rows);
  }

  const reviewedKeys = new Set(
    reviews
      .filter((review) => review.status === 'REVIEWED' && review.reviewedAt !== null)
      .map((review) => gradeLoadKey(review.sectionSubjectId, review.termId)),
  );

  const published = new Set<string>();
  for (const [key, rows] of rowsByLoad) {
    if (reviewedKeys.has(key) && rows.length > 0 && rows.every((row) => row.lockedAt !== null)) {
      published.add(key);
    }
  }
  return published;
}
