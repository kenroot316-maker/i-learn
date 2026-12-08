import type { PublicContact } from '@/lib/public-api';

/**
 * The applicant half's mirrored API shapes.
 *
 * Written as explicit `interface`s on purpose, the same way
 * `components/vote/types.ts` is: the web app ships separately from the API, so a
 * shape change should be a compile error here rather than a silent `undefined`
 * on a page a family is looking at. Nothing in this file is computed — it is the
 * contract, transcribed from `apps/api/prisma/schema.prisma` (the M4 admissions
 * slice) so the two cannot drift apart without the typecheck saying so.
 */

export type AcademicLevelType = 'JHS' | 'SHS' | 'COLLEGE';

export type ApplicantType = 'NEW_STUDENT' | 'TRANSFEREE' | 'RETURNING';

export type AdmissionStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'NEEDS_DOCUMENTS'
  | 'EXAM_SCHEDULED'
  | 'WAITLISTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'ENROLLED'
  | 'WITHDRAWN'
  | 'EXPIRED';

export type RequirementMode = 'UPLOAD' | 'DECLARE' | 'SCHOOL_REQUESTS';

export type DocumentStatus =
  | 'EXPECTED'
  | 'UPLOADED'
  | 'REJECTED'
  | 'DEFERRED'
  | 'REQUESTED'
  | 'WAIVED';

/**
 * The window's effective state, already evaluated server-side
 * (`status = OPEN` AND now inside `[opensAt, closesAt]`). The client never
 * re-derives it from the dates: the server's clock is the only one that counts,
 * and a phone with a wrong date must not see a form that will be refused.
 */
export type WindowState = 'OPEN' | 'NOT_YET_OPEN' | 'CLOSED';

export interface RequirementView {
  code: string;
  label: string;
  description?: string | null;
  /** The "lay the page flat in daylight" line shown under the label. */
  guidance?: string | null;
  mode: RequirementMode;
  required: boolean;
  order: number;
  /** Empty means "every level the window accepts". */
  levelTypes: AcademicLevelType[];
  /** Empty means "every applicant type". */
  applicantTypes: ApplicantType[];
}

export interface PublicWindow {
  id: string;
  name: string;
  state: WindowState;
  opensAt: string;
  closesAt: string;
  blurb?: string | null;
  /** Marketing art only. A signed media URL would need a token an applicant has not got. */
  bannerUrl?: string | null;
  levelTypes: AcademicLevelType[];
  privacyNoticeVersion: string;
  /** A stored commitment, so the status page's promise is checkable. */
  documentsDeleteAfterDays: number;
}

export interface PublicCampusPayload {
  campus: {
    name: string;
    code: string;
    slug?: string;
    intro?: string | null;
    levelTypes: AcademicLevelType[];
    contact: PublicContact;
    /**
     * Optional 16:6 marketing art for the landing card, resolved from the
     * open window. Signed and short-TTL when present; the card falls back to
     * a clean typographic treatment when null.
     */
    bannerUrl?: string | null;
  };
  window: PublicWindow | null;
  /** Emergency campus override; omitted by older API deployments. */
  intakePaused?: boolean;
  intakePauseMessage?: string | null;
  /** Only when there is a later window to point a family at. */
  nextWindow?: { name: string; opensAt: string } | null;
  /** Every requirement for the window; filtered per applicant on the client. */
  requirements: RequirementView[];
}

/** One requirement, for one application, with its own state. */
export interface DocumentView {
  code: string;
  label: string;
  description?: string | null;
  guidance?: string | null;
  mode: RequirementMode;
  required: boolean;
  status: DocumentStatus;
  /** The registrar's words. Shown to the family verbatim, wherever it appears. */
  reviewerNote?: string | null;
  deferredUntil?: string | null;
  fileName?: string | null;
  uploadedAt?: string | null;
}

/**
 * What the applicant types. Every field is optional here and the empty string
 * means "not answered yet" — the wizard holds one object, writes it to
 * `localStorage` whole, and PATCHes it whole.
 */
export interface DraftInput {
  applicantType: ApplicantType | '';
  levelType: AcademicLevelType | '';

  // The level branch. Which of these exist depends on `levelType`, and the
  // others must not be in the DOM at all — a JHS payload carrying a `strand` is
  // a data-integrity bug, not a harmless extra key.
  gradeLevel: string;
  program: string;
  track: string;
  alternateProgram: string;
  department: string;
  /** College only, and a different fact from `program`: the SHS strand already finished. */
  priorStrand: string;

  // The learner.
  firstName: string;
  lastName: string;
  middleName: string;
  sex: string;
  birthDate: string;
  birthPlace: string;
  nationality: string;
  religion: string;
  lrn: string;
  addressStreet: string;
  addressBarangay: string;
  addressCity: string;
  addressProvince: string;

  // Family and contact.
  guardianName: string;
  guardianRelation: string;
  guardianPhone: string;
  guardianEmail: string;

  // Prior school — transferee and returning only.
  previousSchool: string;
  previousSchoolAddress: string;
  lastGradeCompleted: string;
}

export interface ApplicationView {
  reference: string;
  status: AdmissionStatus;
  campus: { name: string; code: string; contact: PublicContact };
  window: {
    name: string;
    opensAt: string;
    closesAt: string;
    privacyNoticeVersion: string;
    documentsDeleteAfterDays: number;
  };
  values: Partial<DraftInput>;
  documents: DocumentView[];
  submittedAt?: string | null;
}

export interface CreateDraftResponse {
  reference: string;
  draftToken: string;
  status: AdmissionStatus;
}

export interface SubmitResponse {
  reference: string;
  /** Shown once. The API stores only its hash, so nothing can show it again. */
  trackingCode: string;
  status: AdmissionStatus;
  learnerName?: string;
}

export interface StatusClaim {
  reference: string;
  code: string;
}

export interface StatusPayload {
  reference: string;
  status: AdmissionStatus;
  learner: {
    fullName: string;
    levelType: AcademicLevelType;
    gradeLevel: string;
    program?: string | null;
    applicantType: ApplicantType;
  };
  campus: { name: string; code: string; contact: PublicContact };
  submittedAt?: string | null;
  /** Shown VERBATIM. Never paraphrased, never softened. */
  decisionNote?: string | null;
  documents: DocumentView[];
  documentsDeleteAfter?: string | null;
  exam?: { scheduledAt: string; venue?: string | null; notes?: string | null } | null;
}
