/**
 * Vocabulary for the public enrollment pages.
 *
 * Deliberately local: `(apply)/_lib/levels.ts` carries the applicant wizard's
 * level list, and `components/registrar/types.ts` the registrar's whole DepEd
 * vocabulary. A public marketing page needs three tiny label maps — carrying
 * either of those imports here would drag portal code into the one bundle that
 * must stay small and anonymous.
 */

export const LEVEL_ORDER = ['JHS', 'SHS', 'COLLEGE'] as const;

export const LEVEL_LABELS: Record<string, string> = {
  JHS: 'Junior High School',
  SHS: 'Senior High School',
  COLLEGE: 'College',
};

export function levelLabel(levelType: string): string {
  return LEVEL_LABELS[levelType] ?? levelType;
}

/** Requirement modes (AdmissionRequirementMode) → the chip a family can act on. */
export const MODE_LABELS: Record<string, string> = {
  UPLOAD: 'Upload',
  DECLARE: 'Declare',
  SCHOOL_REQUESTS: 'School requests',
};

export function modeLabel(mode: string): string {
  return MODE_LABELS[mode] ?? mode;
}

/** Applicant types, in the order the checklist groups them. */
export const APPLICANT_TYPE_ORDER = ['NEW_STUDENT', 'TRANSFEREE', 'RETURNING'] as const;

export const APPLICANT_TYPE_LABELS: Record<string, string> = {
  NEW_STUDENT: 'New students',
  TRANSFEREE: 'Transferees',
  RETURNING: 'Returning students',
};

export function applicantTypeLabel(applicantType: string): string {
  return APPLICANT_TYPE_LABELS[applicantType] ?? applicantType;
}

/** FeeCategory → the chip next to a fee row. */
export function feeCategoryLabel(category: string | null): string {
  switch (category) {
    case 'TUITION':
      return 'Tuition';
    case 'MISC':
      return 'Miscellaneous';
    case 'LAB':
      return 'Laboratory';
    case 'OTHER':
      return 'Other';
    default:
      return category ?? '—';
  }
}
