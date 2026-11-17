import type { AcademicLevelType, ApplicantType } from './types';

/**
 * The level branch's option catalog.
 *
 * Strands, programs and departments are **not models** in this product —
 * `Section.program` is a free-form nullable string and grade levels are
 * free-form strings ("G7", "1st Year"). The API derives `department` from the
 * chosen program server-side, so the table below is the one place the client and
 * the server must agree; it is deliberately a plain data structure with no
 * behaviour, so it can be compared by eye against the server's copy.
 *
 * The client uses it to render options and to show the derived department as a
 * read-only fact before anything is submitted. It never sends a value that
 * disagrees with the level branch it came from — that is what the conditional
 * rendering in `LevelFields` exists to guarantee.
 */

export const LEVELS: Record<AcademicLevelType, { label: string; blurb: string }> = {
  JHS: {
    label: 'Junior High School',
    blurb: 'Grades 7 to 10.',
  },
  SHS: {
    label: 'Senior High School',
    blurb: 'Grades 11 and 12. You will choose a track and a strand.',
  },
  COLLEGE: {
    label: 'College',
    blurb: 'First year to fourth year, by program.',
  },
};

export const LEVEL_ORDER: AcademicLevelType[] = ['JHS', 'SHS', 'COLLEGE'];

export const GRADES: Record<AcademicLevelType, string[]> = {
  JHS: ['G7', 'G8', 'G9', 'G10'],
  SHS: ['G11', 'G12'],
  // Exactly the strings `Section.gradeLevel` uses for College in the seed.
  COLLEGE: ['1st Year', '2nd Year', '3rd Year', '4th Year'],
};

const GRADE_LABELS: Record<string, string> = {
  G7: 'Grade 7',
  G8: 'Grade 8',
  G9: 'Grade 9',
  G10: 'Grade 10',
  G11: 'Grade 11',
  G12: 'Grade 12',
};

export function gradeLabel(grade: string): string {
  return GRADE_LABELS[grade] ?? grade;
}

export const APPLICANT_TYPES: Array<{
  value: ApplicantType;
  label: string;
  blurb: string;
}> = [
  {
    value: 'NEW_STUDENT',
    label: 'A new learner',
    blurb: 'Starting school here for the first time.',
  },
  {
    value: 'TRANSFEREE',
    label: 'A transferee',
    blurb: 'Moving here from another school.',
  },
  {
    value: 'RETURNING',
    label: 'A returning learner',
    blurb: 'Studied here before, and is coming back.',
  },
];

export function applicantTypeLabel(value: ApplicantType | ''): string {
  return APPLICANT_TYPES.find((t) => t.value === value)?.label ?? '—';
}

export const SHS_TRACKS: Array<{ value: string; label: string }> = [
  { value: 'Academic', label: 'Academic' },
  {
    value: 'Technical-Vocational-Livelihood',
    label: 'Technical-Vocational-Livelihood (TVL)',
  },
  { value: 'Sports', label: 'Sports' },
  { value: 'Arts and Design', label: 'Arts and Design' },
];

/** The strand options are a FUNCTION of the track — never one flat list. */
export const SHS_STRANDS: Record<string, string[]> = {
  Academic: ['STEM', 'ABM', 'HUMSS', 'GAS'],
  'Technical-Vocational-Livelihood': [
    'ICT',
    'Home Economics',
    'Agri-Fishery Arts',
    'Industrial Arts',
  ],
  Sports: ['Sports'],
  'Arts and Design': ['Arts and Design'],
};

export const SHS_STRAND_LABELS: Record<string, string> = {
  STEM: 'STEM — Science, Technology, Engineering and Mathematics',
  ABM: 'ABM — Accountancy, Business and Management',
  HUMSS: 'HUMSS — Humanities and Social Sciences',
  GAS: 'GAS — General Academic Strand',
  ICT: 'ICT — Information and Communications Technology',
  'Home Economics': 'Home Economics',
  'Agri-Fishery Arts': 'Agri-Fishery Arts',
  'Industrial Arts': 'Industrial Arts',
  Sports: 'Sports',
  'Arts and Design': 'Arts and Design',
};

export function strandsFor(track: string): string[] {
  return SHS_STRANDS[track] ?? [];
}

export function strandLabel(strand: string): string {
  return SHS_STRAND_LABELS[strand] ?? strand;
}

export function trackLabel(track: string): string {
  return SHS_TRACKS.find((t) => t.value === track)?.label ?? track;
}

/**
 * College programs and the department each belongs to.
 *
 * `BSIT` is the one the seed actually enrolls a learner into
 * (`Section.program = 'BSIT'`), so it is the program to hand-verify against.
 */
export const COLLEGE_PROGRAMS: Array<{
  program: string;
  label: string;
  department: string;
}> = [
  {
    program: 'BSIT',
    label: 'BS Information Technology',
    department: 'College of Computer Studies',
  },
  {
    program: 'BSCS',
    label: 'BS Computer Science',
    department: 'College of Computer Studies',
  },
  {
    program: 'BSBA',
    label: 'BS Business Administration',
    department: 'College of Business Administration',
  },
  {
    program: 'BSA',
    label: 'BS Accountancy',
    department: 'College of Business Administration',
  },
  {
    program: 'BSEd',
    label: 'Bachelor of Secondary Education',
    department: 'College of Education',
  },
  {
    program: 'BEEd',
    label: 'Bachelor of Elementary Education',
    department: 'College of Education',
  },
  {
    program: 'BSN',
    label: 'BS Nursing',
    department: 'College of Nursing',
  },
  {
    program: 'BSHM',
    label: 'BS Hospitality Management',
    department: 'College of Hospitality Management',
  },
];

export function programLabel(program: string): string {
  return COLLEGE_PROGRAMS.find((p) => p.program === program)?.label ?? program;
}

/** The read-only department shown beside the program — never a second question. */
export function departmentFor(program: string): string | null {
  return COLLEGE_PROGRAMS.find((p) => p.program === program)?.department ?? null;
}

/** A strand finished in Senior High, offered as the College prior-strand list. */
export const PRIOR_STRANDS: string[] = [
  'STEM',
  'ABM',
  'HUMSS',
  'GAS',
  'ICT',
  'Home Economics',
  'Agri-Fishery Arts',
  'Industrial Arts',
  'Sports',
  'Arts and Design',
];

export const SEX_OPTIONS = ['Female', 'Male'];

/**
 * Does a requirement apply to this applicant?
 *
 * An empty array means "all" on both axes — the API's own rule, so the client
 * filters with the same predicate rather than a second interpretation of it.
 */
export function requirementApplies(
  requirement: { levelTypes: AcademicLevelType[]; applicantTypes: ApplicantType[] },
  levelType: AcademicLevelType | '',
  applicantType: ApplicantType | '',
): boolean {
  if (!levelType || !applicantType) return false;
  const levelOk =
    requirement.levelTypes.length === 0 || requirement.levelTypes.includes(levelType);
  const typeOk =
    requirement.applicantTypes.length === 0 ||
    requirement.applicantTypes.includes(applicantType);
  return levelOk && typeOk;
}
