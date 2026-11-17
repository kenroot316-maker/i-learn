import { requirementApplies } from '../_lib/levels';
import type {
  AcademicLevelType,
  ApplicantType,
  DocumentStatus,
  DocumentView,
  DraftInput,
  RequirementView,
} from '../_lib/types';

/** The props every wizard step receives: the whole draft, plus a patch setter. */
export interface StepProps {
  values: DraftInput;
  /** Merges a patch into the draft. Never replaces it — steps own one slice each. */
  set: (patch: Partial<DraftInput>) => void;
  /** Field name → message. Cleared for a field as soon as it changes. */
  errors: Record<string, string>;
}

export function err(errors: Record<string, string>, key: string): string | undefined {
  return errors[key];
}

/* ------------------------------- the steps -------------------------------- */

/**
 * Five steps, and the draft store's `step` bound is the same 5 — see
 * `readDraft` in `_lib/draft.ts`. Changing this count means changing that guard
 * too, or a resumed draft silently snaps back to step 1.
 *
 * The order matches the specification: personal data, then the level-specific
 * branch, then the guardian, then the checklist the level produced, then review.
 * The branch has to be settled before step 4, because step 4's questions are
 * generated from it.
 */
export const STEP_COUNT = 5;

export const STEP_TITLES = [
  'The learner',
  'Level and type',
  'Parent or guardian',
  'Documents',
  'Review and submit',
] as const;

export const STEP_BLURBS = [
  'The learner’s own details, exactly as they appear on the birth certificate.',
  'What is being applied for. The rest of the form changes shape to match.',
  'The parent or guardian who is enrolling the learner — and who gives consent.',
  'What this level needs. You can defer anything you do not have yet.',
  'Check everything, then submit. Nothing is sent until you press the last button.',
] as const;

/* ------------------------------ validation -------------------------------- */

function present(value: string): boolean {
  return value.trim().length > 0;
}

/** Today as `YYYY-MM-DD`, for a date input's `max`. */
export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate one step, client-side.
 *
 * This is a courtesy, not the boundary: the server validates the level shape
 * independently on submit (`assertLevelShape`), and re-validates the fields it
 * requires. Nothing here may be the *only* thing enforcing a rule — the reason
 * the branch rules below are written twice is that the client copy can be
 * edited, and the server's cannot be skipped.
 */
export function validateStep(step: number, values: DraftInput): Record<string, string> {
  const errors: Record<string, string> = {};

  if (step === 1) {
    if (!present(values.firstName)) errors.firstName = 'Enter the learner’s first name.';
    if (!present(values.lastName)) errors.lastName = 'Enter the learner’s last name.';
    if (!present(values.sex)) errors.sex = 'Choose one.';
    if (!present(values.birthDate)) {
      errors.birthDate = 'Enter the date of birth from the birth certificate.';
    } else if (values.birthDate > todayISO()) {
      errors.birthDate = 'That date is in the future — check the year.';
    }
    if (!present(values.nationality)) errors.nationality = 'Enter a nationality.';
  }

  if (step === 2) {
    if (!present(values.applicantType)) errors.applicantType = 'Choose one.';
    if (!present(values.levelType)) errors.levelType = 'Choose the level being applied for.';

    if (values.levelType === 'JHS') {
      if (!present(values.gradeLevel)) errors.gradeLevel = 'Choose a grade level.';
    } else if (values.levelType === 'SHS') {
      if (!present(values.gradeLevel)) errors.gradeLevel = 'Choose a grade level.';
      if (!present(values.track)) errors.track = 'Choose a track.';
      if (!present(values.program)) errors.program = 'Choose a strand.';
    } else if (values.levelType === 'COLLEGE') {
      if (!present(values.gradeLevel)) errors.gradeLevel = 'Choose a year level.';
      if (!present(values.program)) errors.program = 'Choose a program.';
    }

    // Prior school is a real question only for a transferee or a returning learner.
    if (values.applicantType === 'TRANSFEREE' || values.applicantType === 'RETURNING') {
      if (!present(values.previousSchool)) {
        errors.previousSchool = 'Enter the name of the previous school.';
      }
    }
  }

  if (step === 3) {
    if (!present(values.guardianName)) {
      errors.guardianName = 'Enter the full name of the parent or guardian.';
    }
    if (!present(values.guardianRelation)) errors.guardianRelation = 'Choose the relationship.';
    if (!present(values.guardianPhone)) {
      errors.guardianPhone = 'Enter a phone number — this is how the school reaches you.';
    } else if (values.guardianPhone.replace(/\D/g, '').length < 7) {
      errors.guardianPhone = 'That does not look like a complete phone number.';
    }
    if (present(values.guardianEmail) && !EMAIL.test(values.guardianEmail.trim())) {
      errors.guardianEmail = 'Check the email address — it is missing an @ or a domain.';
    }
  }

  // Step 4 (documents) has no field to validate: the gate is the server's, and
  // the review step surfaces any outstanding required item as a blocker rather
  // than refusing to advance. Step 5's consent name is page state, not a draft
  // field, so it is checked there.

  return errors;
}

/** The learner's display name, from whatever has been typed so far. */
export function learnerName(values: Pick<DraftInput, 'firstName' | 'lastName' | 'middleName'>): string {
  const parts = [values.firstName, values.middleName, values.lastName]
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.join(' ');
}

/* ------------------------------ the checklist ------------------------------ */

/**
 * Requirements that apply to this applicant, as `DocumentView`s with no server
 * state yet. The wizard renders this before a document row exists; the API's
 * own `preMaterialStatus` decides what each default state is, and this mirrors
 * it so the draft screen and the status screen show the same list.
 */
export function toDocumentViews(
  requirements: RequirementView[],
  levelType: AcademicLevelType | '',
  applicantType: ApplicantType | '',
): DocumentView[] {
  return requirements
    .filter((requirement) => requirementApplies(requirement, levelType, applicantType))
    .sort((a, b) => a.order - b.order)
    .map((requirement) => ({
      code: requirement.code,
      label: requirement.label,
      description: requirement.description ?? null,
      guidance: requirement.guidance ?? null,
      mode: requirement.mode,
      required: requirement.required,
      status: defaultStatusFor(requirement.mode),
    }));
}

/** Mirrors the server's `preMaterialStatus` (admissions.public.service.ts:99). */
export function defaultStatusFor(mode: RequirementView['mode']): DocumentStatus {
  if (mode === 'DECLARE') return 'WAIVED';
  if (mode === 'SCHOOL_REQUESTS') return 'REQUESTED';
  return 'EXPECTED';
}

/**
 * The documents that would block submit — the client's copy of the server's
 * gate (`isSubmitBlocker`). Only a required `UPLOAD` item that is neither
 * uploaded nor deferred counts: a `SCHOOL_REQUESTS` item has no upload slot and
 * can never block, a `DECLARE` item is ticked on site, and `DEFERRED` is the
 * conditional-enrolment path the Affidavit of Undertaking sanctions.
 */
export function blockingDocuments(items: DocumentView[]): DocumentView[] {
  return items.filter(
    (item) =>
      item.required &&
      item.mode === 'UPLOAD' &&
      !['UPLOADED', 'DEFERRED', 'WAIVED'].includes(item.status),
  );
}
