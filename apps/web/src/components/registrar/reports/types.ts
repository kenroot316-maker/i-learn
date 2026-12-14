/**
 * Payload types + small helpers for the DepEd report forms
 * (Report card SF9 single + class set, Permanent record SF10, Promotion report
 * SF5, Promotion summary SF6). Mirrors
 * apps/api/src/modules/academic/reports.service.ts — scope:
 * components/registrar/ReportsPanel + registrar/reports/** (11-c).
 */

export interface Sf9Payload {
  school: { name: string; code: string };
  learner: {
    studentId: string;
    lrn: string | null;
    /** Roster form — 'LastName, FirstName MiddleName'. */
    name: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    birthDate: string | null;
  };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
  };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string; startsAt: string; endsAt: string };
  adviser: string | null;
  subjects: Array<{
    subjectId: string;
    code: string;
    name: string;
    units: number | null;
    quarterly: number | null;
    remarks: string | null;
    source: 'FINAL' | 'COMPUTED' | null;
  }>;
  gwa: number | null;
  attendance: { present: number; late: number; absent: number; excused: number; marked: number };
}

export interface Sf5Payload {
  school: { name: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
  };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string };
  subjects: Array<{ subjectId: string; code: string; name: string }>;
  rows: Array<{
    no: number;
    enrollmentId: string;
    studentId: string;
    lrn: string | null;
    name: string;
    sex: string | null;
    grades: Array<{ subjectId: string; quarterly: number | null; remarks: string | null }>;
    gwa: number | null;
    failedCount: number;
    decision: 'Promoted' | 'Retained' | 'Incomplete';
  }>;
  summary: { enrolled: number; promoted: number; retained: number; incomplete: number };
}

/* ---------------------------------- SF10 ---------------------------------- */

/** One quarter/semester column on a SF10 school-year table. */
export interface Sf10TermEntry {
  termId: string;
  code: string;
  type: string;
  /** One cell per subject of the year, same order as `subjects`. */
  subjects: Array<{ subjectId: string; quarterly: number | null }>;
  gwa: number | null;
}

export interface Sf10FinalRow {
  subjectId: string;
  code: string;
  name: string;
  /** Final grade for the school year — the mean of the quarter grades. */
  final: number | null;
  /** Passed/Failed against the 75 passing mark (null while ungraded). */
  remark: string | null;
}

/** One school year of the permanent record — one enrollment, one section. */
export interface Sf10YearEntry {
  enrollmentId: string;
  enrollmentStatus: string;
  academicYear: { id: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
  };
  /** Row order: the year's subjects, name-sorted (deduplicated across terms). */
  subjects: Array<{ subjectId: string; code: string; name: string }>;
  /** Column set — the AY's terms that actually carry loads/grades, in order. */
  terms: Sf10TermEntry[];
  finals: Sf10FinalRow[];
  generalAverage: number | null;
  attendance: { present: number; late: number; absent: number; excused: number; marked: number };
  /** SF5-style decision from the year's finals — null when nothing is judged. */
  eligibility: 'Promoted' | 'Retained' | 'Incomplete' | null;
}

export interface Sf10Payload {
  school: { name: string; code: string };
  learner: {
    studentId: string;
    lrn: string | null;
    /** Roster form — 'LastName, FirstName MiddleName'. */
    name: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    birthDate: string | null;
  };
  /** Ordered by school-year start — the permanent record reads chronologically. */
  years: Sf10YearEntry[];
}

export interface Sf6Payload {
  school: { name: string; code: string };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string };
  gradeLevel: string;
  sections: Array<{
    sectionId: string;
    name: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
    enrolled: number;
    promoted: number;
    retained: number;
    incomplete: number;
    repetitionRate: number | null;
  }>;
  totals: {
    enrolled: number;
    promoted: number;
    retained: number;
    incomplete: number;
    repetitionRate: number | null;
  };
}

/* --------------------------------- honors --------------------------------- */

/** The DO 36 s. 2016 Academic Excellence Award band of a learner. */
export type HonorsAward = 'HIGHEST_HONORS' | 'HIGH_HONORS' | 'WITH_HONORS' | null;

/** One learner row of the honors sheet — whole-number finals, GWA and award. */
export interface HonorsRow {
  studentId: string;
  enrollmentId: string;
  lrn: string | null;
  /** Roster form — 'LastName, FirstName MiddleName'. */
  name: string;
  /** One final per entry of `subjects`, same order — null while ungraded. */
  finalBySubject: Array<{ subjectId: string; final: number | null }>;
  /** General Average as a whole number — null when nothing is graded. */
  gwa: number | null;
  /** Award under the section's ACTIVE grading scheme (DO 36 bands or DO 15 single award). */
  award: HonorsAward | 'ACADEMIC_EXCELLENCE';
  /** Print label of `award`. */
  awardLabel: string;
  /** DO 36 s. 2016 band — computed for every Basic Ed row (the comparison column). */
  do36Award: HonorsAward;
  /** DO 15 s. 2026 single award (GA ≥ 90, no FG < 80) — computed for every Basic Ed row. */
  do15Award: 'ACADEMIC_EXCELLENCE' | null;
  eligible: boolean;
  /** Why the learner does not qualify — empty exactly when eligible. */
  reasons: string[];
}

/** GET /academic/reports/honors — the Academic Excellence Award sheet. */
export interface HonorsPayload {
  school: { name: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
  };
  academicYear: { id: string; code: string };
  /** The grading scheme the section's school year runs on. */
  scheme: 'DO8' | 'DO15';
  /** Collapsed learning-area columns (MAPEH once), name-sorted. */
  subjects: Array<{ subjectId: string; code: string; name: string }>;
  /** Sorted GWA descending, ties alphabetical; ungraded learners last. */
  rows: HonorsRow[];
  summary: {
    learners: number;
    eligible: number;
    highestHonors: number;
    highHonors: number;
    withHonors: number;
    /** DO 15 single-award qualifiers (always computed for Basic Ed). */
    do15Eligible: number;
  };
}

/** 'Santos, Maria' → 'Santos-Maria' — matches the API's CSV filename sanitizer. */
export function fileSafe(text: string): string {
  return text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'learner';
}

/** Report-card grades print whole when whole, 2 decimals otherwise. */
export function gradeDisplay(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** A learner row of GET /enrollment?sectionId=… (the SF9 learner picker). */
export interface EnrollmentOption {
  id: string;
  student: {
    id: string;
    lrn: string | null;
    firstName: string;
    lastName: string;
    middleName: string | null;
    name: string;
  };
}
