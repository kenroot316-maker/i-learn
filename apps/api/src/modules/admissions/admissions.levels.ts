import { BadRequestException } from '@nestjs/common';
import { AcademicLevelType, AdmissionRequirementMode, AdmissionStatus, ApplicantType } from '@prisma/client';
import { createHash } from 'node:crypto';

/**
 * Level-typing rules and the small derivations the admissions flow needs.
 *
 * The single most important rule here: **the server validates the shape of an
 * application against its level, independently of the client.** A JHS applicant
 * cannot carry an SHS track, an SHS applicant must carry one, and a College
 * applicant must carry a program, a department and a year. The public form
 * already branches on level, so a mismatch can only mean a hand-crafted request
 * — which is exactly the request worth rejecting. This is what keeps the string
 * columns from quietly taking on whatever the caller sends.
 */

export const LEVEL_TYPES = Object.values(AcademicLevelType) as string[];
export const APPLICANT_TYPES = Object.values(ApplicantType) as string[];
export const REQUIREMENT_MODES = Object.values(AdmissionRequirementMode) as string[];
export const APPLICATION_STATUSES = Object.values(AdmissionStatus) as string[];

/** Free-form in the schema (like `Section.gradeLevel`), bounded here. */
const JHS_GRADES = ['G7', 'G8', 'G9', 'G10'];
const SHS_GRADES = ['G11', 'G12'];

export interface LevelShapeInput {
  levelType?: string | null;
  gradeLevel?: string | null;
  program?: string | null;
  track?: string | null;
  alternateProgram?: string | null;
  department?: string | null;
  priorStrand?: string | null;
}

function present(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/** "1st Year", "2nd year", "4", "3rd" → true. Everything else at College is not. */
function isCollegeYear(gradeLevel: string): boolean {
  const value = gradeLevel.trim().toLowerCase();
  if (/^[1-4]$/.test(value)) return true;
  return /^(1st|2nd|3rd|4th)(\s+year)?$/.test(value);
}

/**
 * Rejects an application whose fields do not match its level.
 *
 * JHS must name a grade and NOTHING else level-specific; SHS must name a grade,
 * a track and a strand; College must name a year, a program and a department,
 * and is the only level allowed a prior strand. Every violation is a 400 with
 * the offending field named, because "invalid" alone is unactionable for the
 * one caller who can still fix it.
 */
export function assertLevelShape(input: LevelShapeInput): void {
  const level = (input.levelType ?? '').trim().toUpperCase();
  const grade = (input.gradeLevel ?? '').trim();

  if (!LEVEL_TYPES.includes(level)) {
    throw new BadRequestException('levelType must be one of JHS, SHS, COLLEGE.');
  }
  if (!grade) {
    throw new BadRequestException('gradeLevel is required.');
  }

  if (level === 'JHS') {
    if (!JHS_GRADES.includes(grade.toUpperCase())) {
      throw new BadRequestException('Junior High School applicants must be in G7–G10.');
    }
    const offending = (['track', 'program', 'department', 'priorStrand'] as const).find((field) =>
      present(input[field]),
    );
    if (offending) {
      throw new BadRequestException(
        `A Junior High School application must not carry ${offending}.`,
      );
    }
    return;
  }

  if (level === 'SHS') {
    if (!SHS_GRADES.includes(grade.toUpperCase())) {
      throw new BadRequestException('Senior High School applicants must be in G11 or G12.');
    }
    if (!present(input.track)) {
      throw new BadRequestException('Senior High School applications require a track.');
    }
    if (!present(input.program)) {
      throw new BadRequestException(
        'Senior High School applications require a strand (program).',
      );
    }
    if (present(input.department) || present(input.priorStrand)) {
      throw new BadRequestException(
        'A Senior High School application must not carry a department or a prior strand.',
      );
    }
    return;
  }

  // COLLEGE
  if (!isCollegeYear(grade)) {
    throw new BadRequestException('College applicants must be in 1st–4th Year.');
  }
  if (!present(input.program)) {
    throw new BadRequestException('College applications require a program.');
  }
  if (!present(input.department)) {
    throw new BadRequestException(
      'College applications require a department (derived from the program).',
    );
  }
  if (present(input.track)) {
    throw new BadRequestException('A College application must not carry an SHS track.');
  }
}

/**
 * Does a checklist line apply to this applicant?
 *
 * An EMPTY `levelTypes` or `applicantTypes` array means "all" — never a
 * wildcard sentinel string, which is what keeps this from repeating the
 * nullable-key mistake the elections module documents.
 */
export function requirementApplies(
  requirement: { levelTypes: string[]; applicantTypes: string[] },
  levelType: string,
  applicantType: string,
): boolean {
  const levelOk =
    requirement.levelTypes.length === 0 || requirement.levelTypes.includes(levelType);
  const typeOk =
    requirement.applicantTypes.length === 0 || requirement.applicantTypes.includes(applicantType);
  return levelOk && typeOk;
}

/**
 * The submit gate, in one place.
 *
 * Blocks ONLY when a required document is of mode UPLOAD and its status is
 * neither UPLOADED nor DEFERRED nor WAIVED. That is deliberate:
 *   - `SCHOOL_REQUESTS` (SF10 / Form 137) has no upload slot at all (DO 54,
 *     s. 2016 — the record moves school-to-school), so it can never gate.
 *   - `DECLARE` is ticked on the form and carries nothing, so it cannot gate.
 *   - DEFERRED is the conditional-enrolment path (docs/02 §process 1, lines
 *     74-75): the family promises to bring it, the school records a deficiency
 *     and a deadline, and enrolment proceeds. Blocking it would delete that
 *     legally-sanctioned option.
 */
export const SATISFIED_STATUSES = ['UPLOADED', 'DEFERRED', 'WAIVED'] as const;

export function isSubmitBlocker(doc: {
  mode: string;
  required: boolean;
  status: string;
}): boolean {
  return (
    doc.required &&
    doc.mode === 'UPLOAD' &&
    !SATISFIED_STATUSES.includes(doc.status as (typeof SATISFIED_STATUSES)[number])
  );
}

/**
 * The desk's per-document status setter (Grok H7) — the legal transitions,
 * in one pure map so the rule is testable without a database.
 *
 *   UPLOADED → REJECTED | WAIVED | EXPECTED
 *       The upload exists, so the registrar's three verdicts are open: reject
 *       it (unreadable / wrong document), waive it (the school accepts the
 *       deficiency), or reset it to EXPECTED (an accidental upload — the
 *       family re-uploads). These are exactly the transitions the rebuild
 *       brief names; everything below exists so the desk can reach them.
 *   EXPECTED / REQUESTED / DEFERRED / REJECTED / WAIVED → UPLOADED
 *       "Mark received": the office is handed the physical paper or a
 *       corrected file. This covers the `receivedAt` semantic for a deferred
 *       item produced on its promised day, and lets a rejected or waived
 *       document be re-accepted without touching the applicant's side.
 *   REJECTED / WAIVED → EXPECTED
 *       Undo of a mistaken verdict, back to the plain "not received" state.
 *
 * Everything else is refused — in particular the family-reachable states
 * (DEFERRED is the applicant's own act) can never be ENTERED from the desk,
 * only marked over. The setter applies to UPLOAD-mode rows only.
 */
export const DOCUMENT_STATUS_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  UPLOADED: ['REJECTED', 'WAIVED', 'EXPECTED'],
  EXPECTED: ['UPLOADED'],
  REQUESTED: ['UPLOADED'],
  DEFERRED: ['UPLOADED'],
  REJECTED: ['UPLOADED', 'EXPECTED'],
  WAIVED: ['UPLOADED', 'EXPECTED'],
};

export function canSetDocumentStatus(from: string, to: string): boolean {
  return (DOCUMENT_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

/** Lowercase, drop everything that is not a letter. "Dela Cruz" → "delacruz". */
export function normaliseName(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

/**
 * The duplicate flag. NOT a constraint — twins and repeated names are real.
 * It just turns "have we seen this child before?" into one indexed query, so a
 * registrar opening two near-identical applications sees that the other exists.
 */
export function duplicateKeyOf(input: {
  campusId: string;
  levelType: string;
  lastName: string;
  firstName: string;
  birthDate: Date | null;
}): string {
  const parts = [
    input.campusId,
    input.levelType,
    normaliseName(input.lastName),
    normaliseName(input.firstName),
    input.birthDate ? isoDay(input.birthDate) : 'no-dob',
  ];
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

/** `YYYY-MM-DD` in UTC. Local copy so this file has no cross-module import. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The one-line "what happens next" hint on the status page. Derived from the
 * status so the applicant is never left staring at a bare enum.
 */
export function nextActionFor(
  status: string,
  docs: Array<{ mode: string; required: boolean; status: string }>,
): string {
  const outstanding = docs.filter(isSubmitBlocker).length;
  switch (status) {
    case 'DRAFT':
      return outstanding > 0
        ? `Upload or defer ${outstanding} remaining document${outstanding === 1 ? '' : 's'}, then submit.`
        : 'Submit your application when you are ready.';
    case 'SUBMITTED':
      return 'Your application is with the registrar. No action needed right now.';
    case 'UNDER_REVIEW':
      return 'A registrar is reviewing your application.';
    case 'NEEDS_DOCUMENTS':
      return `Upload or defer ${outstanding} requested document${outstanding === 1 ? '' : 's'}.`;
    case 'EXAM_SCHEDULED':
      return 'Watch your email for your entrance exam schedule.';
    case 'WAITLISTED':
      return 'You are on the waitlist. The school will contact you if a slot opens.';
    case 'APPROVED':
      return 'Congratulations — your application is approved. Enrolment details follow.';
    case 'ENROLLED':
      return 'You are enrolled. Welcome!';
    case 'REJECTED':
      return 'This application was not accepted. See the note above for details.';
    case 'WITHDRAWN':
      return 'This application was withdrawn.';
    case 'EXPIRED':
      return 'This application expired. Please start a new one.';
    default:
      return 'Contact the registrar for an update.';
  }
}

/** Level types a window must accept at least one of — a window accepting none is a config error. */
export function assertWindowLevels(levelTypes: string[] | undefined): void {
  if (!levelTypes || levelTypes.length === 0) {
    throw new BadRequestException('A window must accept at least one level.');
  }
  const bad = levelTypes.find((level) => !LEVEL_TYPES.includes(level));
  if (bad) throw new BadRequestException(`Unknown level type: ${bad}`);
}
