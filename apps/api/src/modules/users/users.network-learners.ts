import { EnrollmentStatus } from '@prisma/client';

/**
 * Cross-campus learner directory + campus transfer (SFC-CSR parity, item #9)
 * — the pure logic behind UsersController's GET /users/network/learners and
 * POST /users/network/learners/:id/transfer. Function-only like the rest of
 * this module's pure files so the row shaping and the transfer guards stay
 * unit-testable without a database.
 *
 * SCOPE: SUPER_ADMIN only (both endpoints carry @Roles(SUPER_ADMIN)) — moving
 * a learner between campuses rewrites tenant identity on an RLS-scoped table,
 * the exact power the staff /users flows reserve for the network office.
 *
 * PORT NOTE (SFC-CSR parity): the legacy refusal vocabulary also carried
 * 'campus_archived' — backed by a Campus.status column this repo's schema does
 * not have. Dropped here alongside the same drop in the SQL transfer function
 * and the controller; every other refusal code survives unchanged.
 */

/** Hard ceiling on one directory response — a search page, not a warehouse dump. */
export const NETWORK_LEARNER_LIMIT = 600;

/** Per-campus slice cap inside the directory loop (see controller for why). */
export const NETWORK_LEARNER_PER_CAMPUS_LIMIT = 300;

/**
 * Enrollments that count as "active" for transfer purposes: a learner seated in
 * a section of their current campus. The transfer closes them (marks
 * TRANSFERRED_OUT) before the campus move, so the old campus's roster does not
 * keep counting a learner who has left.
 */
export const ACTIVE_ENROLLMENT_STATUSES: readonly EnrollmentStatus[] = [
  EnrollmentStatus.ENROLLED,
];

export function isActiveEnrollmentStatus(status: string): boolean {
  return (ACTIVE_ENROLLMENT_STATUSES as readonly string[]).includes(status);
}

/** One learner row as the directory returns it. */
export interface NetworkLearnerRow {
  id: string;
  name: string;
  lrn: string | null;
  campusId: string;
  campusName: string | null;
  /** Latest enrollment's section grade level (e.g. "G7", "1st Year"). */
  gradeLevel: string | null;
  levelType: string | null;
  sectionName: string | null;
  /** Latest enrollment status — the "where are they now" of this year. */
  enrollmentStatus: string | null;
  /** Student.status — the record-level ACTIVE/INACTIVE flag. */
  studentStatus: string;
  academicYearCode: string | null;
  /** The learner's portal login, when one is linked (moves with the transfer). */
  userId: string | null;
}

/** Result of POST /users/network/learners/:id/transfer. */
export interface LearnerTransferResult {
  learner: NetworkLearnerRow;
  /** Active enrollments that were closed (marked TRANSFERRED_OUT) by the move. */
  closedEnrollments: number;
}

/** Why a transfer request was refused — mapped to HTTP status by the controller. */
export type LearnerTransferRefusalCode =
  | 'learner_not_found'
  | 'same_campus'
  | 'campus_not_found'
  | 'cross_organization'
  | 'transfer_failed';

const REFUSAL_MESSAGES: Record<LearnerTransferRefusalCode, string> = {
  learner_not_found: 'Learner not found.',
  same_campus: 'The learner is already on that campus.',
  campus_not_found: 'Target campus not found.',
  cross_organization: 'Target campus belongs to a different organization.',
  transfer_failed: 'The transfer could not be completed.',
};

export function learnerRefusalMessage(code: LearnerTransferRefusalCode): string {
  return REFUSAL_MESSAGES[code];
}

/**
 * Maps the DB-level refusal codes the aass_network_transfer_student SQL
 * function raises (see scripts/db/003-network-learner-transfer.sql) to the
 * API's refusal codes, so the controller can answer 400/403/404 precisely.
 * Unknown codes fall back to transfer_failed rather than leaking SQL text.
 */
export function learnerRefusalFromDbCode(dbCode: string): LearnerTransferRefusalCode {
  switch (dbCode) {
    case 'student_not_found':
    case 'learner_not_found':
      return 'learner_not_found';
    case 'same_campus':
      return 'same_campus';
    case 'campus_not_found':
      return 'campus_not_found';
    case 'cross_organization':
      return 'cross_organization';
    default:
      return 'transfer_failed';
  }
}

/** The person projection the row shaper reads. */
export interface LearnerPersonParts {
  firstName: string;
  middleName?: string | null;
  lastName: string;
}

/**
 * Folds a Student row (with its enrollments, newest-first) into a
 * NetworkLearnerRow. Mirrors the enrollment service's "latest enrollment wins"
 * convention: the newest academic year's enrollment supplies grade/section/
 * status, exactly like /enrollment/students.
 */
export function toNetworkLearnerRow(
  row: {
    id: string;
    lrn: string | null;
    status: string;
    userId: string | null;
    campusId: string;
    campusName: string | null;
    person: LearnerPersonParts | null;
    enrollments: Array<{
      status: string;
      section: { name: string; gradeLevel: string; levelType: string } | null;
      academicYear: { code: string; startsAt: Date } | null;
    }>;
  },
): NetworkLearnerRow {
  const latest = row.enrollments[0] ?? null;
  return {
    id: row.id,
    name: learnerNameFromParts(row.person),
    lrn: row.lrn,
    campusId: row.campusId,
    campusName: row.campusName,
    gradeLevel: latest?.section?.gradeLevel ?? null,
    levelType: latest?.section?.levelType ?? null,
    sectionName: latest?.section?.name ?? null,
    enrollmentStatus: latest?.status ?? null,
    studentStatus: row.status,
    academicYearCode: latest?.academicYear?.code ?? null,
    userId: row.userId,
  };
}

/** "First Middle Last" from the Person columns; skips blank parts. */
function learnerNameFromParts(person: LearnerPersonParts | null): string {
  if (!person) return '—';
  return [person.firstName, person.middleName, person.lastName]
    .filter((part) => !!part && part.trim().length > 0)
    .map((part) => part!.trim())
    .join(' ');
}
