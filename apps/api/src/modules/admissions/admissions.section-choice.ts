/**
 * Wave 6 — the pure half of the accept-time section choice (work plan #4).
 *
 * When a registrar names a section on ACCEPT, the choice is validated against
 * three walls before an Enrollment may be created: the section belongs to
 * this campus, it teaches the applicant's grade, and it belongs to the
 * application window's school year. Capacity is checked against the ENROLLED
 * headcount — the same count every capacity guard in this repo uses.
 *
 * Kept pure and separate so the walls are unit-testable without a database:
 * the service reads the rows, then hands them here. The full-section result
 * is a distinct outcome (not an exception) so the caller decides the HTTP
 * shape — the legacy contract makes it the WAITLIST tripwire, surfaced as a
 * 409 whose message the desk understands.
 */

export interface SectionChoiceCandidate {
  id: string;
  campusId: string;
  name: string;
  gradeLevel: string;
  academicYearId: string;
  capacity: number;
}

export interface SectionChoiceRequest {
  sectionId: string;
  campusId: string;
  /** The applicant's grade level, exactly as the application recorded it. */
  gradeLevel: string;
  /** The application window's school year — null when the window carries none. */
  windowAcademicYearId: string | null;
  /** ENROLLED rows already seated in the chosen section. */
  enrolledCount: number;
}

export type SectionChoiceResult =
  | { ok: true }
  /** The section does not exist on this campus (a cross-campus id, most likely). */
  | { ok: false; reason: 'NOT_ON_CAMPUS' }
  /** The section teaches a different grade than the applicant's. */
  | { ok: false; reason: 'GRADE_MISMATCH'; sectionGrade: string }
  /** The section belongs to a different school year than the window's. */
  | { ok: false; reason: 'YEAR_MISMATCH'; sectionYearId: string; windowYearId: string }
  /** The section is at capacity — the desk's WAITLIST tripwire. */
  | { ok: false; reason: 'SECTION_FULL'; capacity: number };

/** The 409 message the desk matches on to offer the waitlist instead. */
export const SECTION_FULL_MESSAGE = 'SECTION_FULL';

/**
 * Human sentences for the non-full rejections — the desk shows these
 * verbatim, so they must name the mismatch, not a code.
 */
export function sectionChoiceRejectionMessage(
  result: Extract<SectionChoiceResult, { ok: false }>,
): string {
  switch (result.reason) {
    case 'NOT_ON_CAMPUS':
      return 'That section does not exist on this campus.';
    case 'GRADE_MISMATCH':
      return `That section is for ${result.sectionGrade}, not the applicant's grade.`;
    case 'YEAR_MISMATCH':
      return 'That section belongs to a different school year than the application window.';
    case 'SECTION_FULL':
      return SECTION_FULL_MESSAGE;
  }
}

export function validateSectionChoice(
  candidate: SectionChoiceCandidate,
  request: SectionChoiceRequest,
): SectionChoiceResult {
  if (candidate.campusId !== request.campusId) return { ok: false, reason: 'NOT_ON_CAMPUS' };
  if (candidate.gradeLevel !== request.gradeLevel) {
    return { ok: false, reason: 'GRADE_MISMATCH', sectionGrade: candidate.gradeLevel };
  }
  if (
    request.windowAcademicYearId &&
    candidate.academicYearId !== request.windowAcademicYearId
  ) {
    return {
      ok: false,
      reason: 'YEAR_MISMATCH',
      sectionYearId: candidate.academicYearId,
      windowYearId: request.windowAcademicYearId,
    };
  }
  if (request.enrolledCount >= candidate.capacity) {
    return { ok: false, reason: 'SECTION_FULL', capacity: candidate.capacity };
  }
  return { ok: true };
}
