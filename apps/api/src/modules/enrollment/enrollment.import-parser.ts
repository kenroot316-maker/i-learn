/**
 * Bulk student import — pure CSV parsing + row validation, no Prisma, no DI.
 *
 * Same discipline as grading.transmutation.ts / finance.allocations.ts: the
 * pure layer at the top is what the specs pin (enrollment.import-parser.spec.ts),
 * and what production runs. The DB-facing orchestration lives in
 * EnrollmentService.importStudents() and only decides sections, duplicates
 * against the register, and the transactional chunking.
 *
 * CSV contract (header row optional — detected and skipped):
 *
 *   last_name, first_name, middle_name?, sex, birthdate, grade_level, section_name?,
 *   guardian_name?, guardian_phone?, guardian_relationship?
 *
 *   · sex          — M / F / MALE / FEMALE (case-insensitive), normalized to M|F
 *   · birthdate    — YYYY-MM-DD (slashes tolerated), age 3–25 sanity
 *   · grade_level  — numeric (e.g. 7, 11)
 *   · section_name — matched case-insensitively within the target academic
 *                    year by the service; empty falls back to defaultSectionId
 *   · guardian_*   — Wave 6.2: optional family columns. A row with a non-empty
 *                    guardian_name gets a Guardian Person + GuardianStudent
 *                    link in the import transaction (NEVER a portal login —
 *                    logins are minted later, deliberately, via
 *                    POST /students/:id/guardians/:linkId/login). The
 *                    guardian columns are trailing: the positional (no-header)
 *                    order keeps the original seven columns first.
 *
 * Verbatim port from legacy enrollment.import-parser.ts (item #14, C13) — the
 * grammar is data, not UI: a file that imported cleanly into the legacy
 * system must import identically here.
 */

/** Canonical column order — also the positional order when no header is given. */
export const IMPORT_COLUMNS = [
  'last_name',
  'first_name',
  'middle_name',
  'sex',
  'birthdate',
  'grade_level',
  'section_name',
  'guardian_name',
  'guardian_phone',
  'guardian_relationship',
] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/** Columns a data row cannot do without. */
export const REQUIRED_IMPORT_COLUMNS: readonly ImportColumn[] = [
  'last_name',
  'first_name',
  'sex',
  'birthdate',
  'grade_level',
];

/** Spelling variants accepted in a header row (underscore/space-insensitive). */
const COLUMN_ALIASES: Record<ImportColumn, readonly string[]> = {
  last_name: ['last_name', 'lastname', 'last', 'surname'],
  first_name: ['first_name', 'firstname', 'first', 'given_name', 'givenname'],
  middle_name: ['middle_name', 'middlename', 'middle', 'mi'],
  sex: ['sex', 'gender'],
  birthdate: ['birthdate', 'birth_date', 'birthday', 'date_of_birth', 'dob', 'bday'],
  grade_level: ['grade_level', 'gradelevel', 'grade', 'year_level'],
  section_name: ['section_name', 'sectionname', 'section'],
  // Wave 6.2 — the family columns. "guardian" alone resolves to the name;
  // parent_* spellings are accepted because real spreadsheets use them.
  guardian_name: ['guardian_name', 'guardianname', 'guardian', 'parent_name', 'parentname'],
  guardian_phone: [
    'guardian_phone',
    'guardianphone',
    'guardian_contact',
    'guardian_mobile',
    'parent_phone',
    'parent_contact',
  ],
  guardian_relationship: [
    'guardian_relationship',
    'guardianrelationship',
    'guardian_relation',
    'relationship',
  ],
};

/** One raw data row: canonical columns when the parser could place them. */
export interface ImportCsvRow {
  /** 1-based data-row number as reported back to the registrar (header excluded). */
  row: number;
  values: Partial<Record<ImportColumn, string>>;
}

export interface ParsedImportCsv {
  rows: ImportCsvRow[];
  /** True when the first physical line looked like a header and was skipped. */
  headerSkipped: boolean;
  /**
   * Required canonical columns the header named no match for. Empty when the
   * file had no header (positional mapping) or when everything resolved.
   * The service turns a non-empty list into a 400 before touching any row.
   */
  missingColumns: ImportColumn[];
}

/** Lowercase, trim, and collapse spaces/hyphens to a single underscore. */
function normalizeHeaderCell(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/**
 * RFC 4180-lite cell parser: double quotes wrap cells (commas and newlines
 * survive inside them), `""` is a literal quote, CR / CRLF / LF all end a row.
 * Physical blank lines are dropped — paste boxes often end with one.
 */
export function parseCsvCells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;

  const endCell = () => {
    row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      endCell();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
      i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }
  // Final unterminated line still counts; a trailing newline must not add an
  // empty extra row (cell and row are both empty in that case).
  if (cell !== '' || row.length > 0) endRow();

  return rows.filter((cells) => cells.some((c) => c.trim() !== ''));
}

/** Detect a header: the first line names at least the last+first name columns. */
function looksLikeHeader(cells: string[]): boolean {
  const normalized = new Set(cells.map(normalizeHeaderCell));
  const namesLast = COLUMN_ALIASES.last_name.some((a) => normalized.has(a));
  const namesFirst = COLUMN_ALIASES.first_name.some((a) => normalized.has(a));
  return namesLast && namesFirst;
}

/**
 * Parse a pasted CSV into canonical rows. Never throws for row content —
 * malformed *rows* are reported per row by `validateStudentImportRow`; only a
 * structurally unusable header (missing required columns) is surfaced, via
 * `missingColumns`, for the service to reject with one clear message.
 */
export function parseStudentImportCsv(csv: string): ParsedImportCsv {
  const cellRows = parseCsvCells(csv ?? '');
  if (cellRows.length === 0) return { rows: [], headerSkipped: false, missingColumns: [] };

  if (looksLikeHeader(cellRows[0])) {
    const headerSkipped = true;
    const byAlias = new Map<string, number>();
    cellRows[0].forEach((cell, index) => byAlias.set(normalizeHeaderCell(cell), index));
    // Position of each canonical column in the header, -1 when the header
    // named no alias for it.
    const indexes = IMPORT_COLUMNS.map((column) => {
      for (const alias of COLUMN_ALIASES[column]) {
        const index = byAlias.get(alias);
        if (index !== undefined) return index;
      }
      return -1;
    });
    const missingColumns = REQUIRED_IMPORT_COLUMNS.filter(
      (c) => indexes[IMPORT_COLUMNS.indexOf(c)] < 0,
    );
    const dataRows = cellRows.slice(1);
    return {
      headerSkipped,
      missingColumns,
      // Map whatever the header resolved; unresolved columns stay undefined so
      // a partial header degrades to per-row "required" errors rather than
      // silently shifted values. (The service still refuses the batch up front
      // when a required column is missing.)
      rows: dataRows.map((cells, i) => {
        const values: Partial<Record<ImportColumn, string>> = {};
        indexes.forEach((index, c) => {
          if (index >= 0) values[IMPORT_COLUMNS[c]] = (cells[index] ?? '').trim();
        });
        return { row: i + 1, values };
      }),
    };
  }

  const dataRows = cellRows;
  return {
    headerSkipped: false,
    missingColumns: [],
    rows: dataRows.map((cells, i) => {
      const values: Partial<Record<ImportColumn, string>> = {};
      IMPORT_COLUMNS.forEach((column, c) => {
        values[column] = (cells[c] ?? '').trim();
      });
      return { row: i + 1, values };
    }),
  };
}

/* ------------------------------- validation ------------------------------- */

export const IMPORT_MIN_AGE = 3;
export const IMPORT_MAX_AGE = 25;
/** Hard file cap — the paste box is an onboarding helper, not a warehouse load. */
export const MAX_IMPORT_ROWS = 1000;

/** A learner row after field-level validation — everything the DB write needs. */
export interface ValidatedImportStudent {
  lastName: string;
  firstName: string;
  middleName: string | null;
  sex: 'M' | 'F';
  /** Date-only value pinned to UTC midnight (repo-wide convention). */
  birthDate: Date;
  /** 'YYYY-MM-DD' rendering of birthDate. */
  birthdateIso: string;
  gradeLevel: string;
  sectionName: string | null;
  /** Wave 6.2 — optional family columns (empty cell → null). */
  guardianName: string | null;
  guardianPhone: string | null;
  guardianRelationship: string | null;
}

export interface ImportRowOk {
  row: number;
  ok: true;
  student: ValidatedImportStudent;
}

export interface ImportRowError {
  row: number;
  ok: false;
  error: string;
}

export type ImportRowOutcome = ImportRowOk | ImportRowError;

/**
 * Type predicate for the failed-row member — the plain `!r.ok` guard does not
 * narrow under a strictNullChecks-off checker (Vercel's build type-check);
 * consumers narrow through this predicate instead (same runtime check).
 */
export function isImportRowError(r: ImportRowOutcome): r is ImportRowError {
  return !r.ok;
}

/** M / MALE → M, F / FEMALE → F, anything else is refused. */
export function normalizeImportSex(raw: string | undefined): 'M' | 'F' | null {
  const value = (raw ?? '').trim().toUpperCase();
  if (value === 'M' || value === 'MALE') return 'M';
  if (value === 'F' || value === 'FEMALE') return 'F';
  return null;
}

/**
 * Parse a birthdate as a real calendar day. Accepts YYYY-MM-DD (and slashed
 * variants of the same shape); refuses impossible days like 2026-02-30 rather
 * than silently rolling them into March.
 */
export function parseImportBirthdate(
  raw: string | undefined,
): { iso: string; date: Date } | null {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec((raw ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { iso: `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`, date };
}

/** Whole years lived by `now` for a date-only birth value (UTC arithmetic). */
export function ageOn(birth: Date, now: Date): number {
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

/** Field-level validation of one row. Pure — no DB, no section resolution. */
export function validateStudentImportRow(
  row: ImportCsvRow,
  now: Date = new Date(),
): ImportRowOutcome {
  const v = row.values;

  const lastName = (v.last_name ?? '').trim();
  if (!lastName) return { row: row.row, ok: false, error: 'Last name is required.' };
  if (lastName.length > 100) return { row: row.row, ok: false, error: 'Last name is too long.' };

  const firstName = (v.first_name ?? '').trim();
  if (!firstName) return { row: row.row, ok: false, error: 'First name is required.' };
  if (firstName.length > 100) return { row: row.row, ok: false, error: 'First name is too long.' };

  const middleName = (v.middle_name ?? '').trim() || null;
  if (middleName && middleName.length > 100) {
    return { row: row.row, ok: false, error: 'Middle name is too long.' };
  }

  const sex = normalizeImportSex(v.sex);
  if (!sex) {
    return { row: row.row, ok: false, error: 'Sex must be M, F, Male or Female.' };
  }

  const birth = parseImportBirthdate(v.birthdate);
  if (!birth) {
    return { row: row.row, ok: false, error: 'Birthdate must be a real calendar day (YYYY-MM-DD).' };
  }
  const age = ageOn(birth.date, now);
  if (age < IMPORT_MIN_AGE || age > IMPORT_MAX_AGE) {
    return {
      row: row.row,
      ok: false,
      error: `Birthdate out of range — learner must be ${IMPORT_MIN_AGE}–${IMPORT_MAX_AGE} years old (this row computes ${age}).`,
    };
  }

  const gradeRaw = (v.grade_level ?? '').trim();
  if (!/^\d{1,2}$/.test(gradeRaw) || Number(gradeRaw) < 1 || Number(gradeRaw) > 25) {
    return { row: row.row, ok: false, error: 'Grade level must be a number (e.g. 7 or 11).' };
  }

  // Guardian columns (Wave 6.2) — optional, but when present they must fit the
  // Person/Guardian fields they land in. Same 100-char bar as the student name.
  const guardianName = (v.guardian_name ?? '').trim() || null;
  if (guardianName && guardianName.length > 100) {
    return { row: row.row, ok: false, error: 'Guardian name is too long.' };
  }
  const guardianPhone = (v.guardian_phone ?? '').trim() || null;
  if (guardianPhone && guardianPhone.length > 50) {
    return { row: row.row, ok: false, error: 'Guardian phone is too long.' };
  }
  const guardianRelationship = (v.guardian_relationship ?? '').trim() || null;
  if (guardianRelationship && guardianRelationship.length > 100) {
    return { row: row.row, ok: false, error: 'Guardian relationship is too long.' };
  }

  return {
    row: row.row,
    ok: true,
    student: {
      lastName,
      firstName,
      middleName,
      sex,
      birthDate: birth.date,
      birthdateIso: birth.iso,
      gradeLevel: String(Number(gradeRaw)),
      sectionName: (v.section_name ?? '').trim() || null,
      guardianName,
      guardianPhone,
      guardianRelationship,
    },
  };
}

/**
 * Duplicate identity key — same last + first + birthdate. Used for both
 * guards: repeated lines in one file, and learners already on the campus
 * register (the service compares this against existing Student×Person rows).
 */
export function importDuplicateKey(lastName: string, firstName: string, birthdateIso: string): string {
  return `${lastName.trim().toLowerCase()}|${firstName.trim().toLowerCase()}|${birthdateIso}`;
}

export function importDuplicateKeyOf(student: ValidatedImportStudent): string {
  return importDuplicateKey(student.lastName, student.firstName, student.birthdateIso);
}

/** 'Surname, First [Middle]' — how import rows are named in reports. */
export function describeImportStudent(student: {
  lastName: string;
  firstName: string;
  middleName?: string | null;
}): string {
  return [student.lastName, student.firstName, student.middleName ?? undefined]
    .filter(Boolean)
    .join(', ');
}

/**
 * Case-insensitive section match within the target academic year. Exact text
 * (after trim/case) — a fuzzy prefix match could silently seat a learner in
 * "7 - Sampaguita" when the file said "7 - Sampaguita B".
 */
export function matchSectionByName<T extends { name: string }>(
  sectionName: string,
  sections: T[],
): T | null {
  const needle = sectionName.trim().toLowerCase();
  if (!needle) return null;
  return sections.find((section) => section.name.trim().toLowerCase() === needle) ?? null;
}

/**
 * Transaction plan for the commit run. A file under IMPORT_CHUNK_SIZE rows
 * rides ONE withTenant transaction; larger files are committed in chunks of
 * IMPORT_CHUNK_SIZE, one transaction per chunk.
 *
 * Why not "one big transaction for anything < 500"? Prisma interactive
 * transactions default to a 5s timeout (withTenant exposes no options and
 * common/ is outside this module's blast radius). ~500 rows × 3 inserts is
 * comfortably over that ceiling on the pooled production database, so the
 * whole import would die with P2028 — chunked transactions keep every
 * transaction bounded AND give the registrar partial success ({created,
 * failed}) instead of all-or-nothing on a 400-line file.
 */
export const IMPORT_CHUNK_SIZE = 100;

export function chunkImportRows<T>(rows: T[]): T[][] {
  if (rows.length === 0) return [];
  if (rows.length < IMPORT_CHUNK_SIZE) return [rows];
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += IMPORT_CHUNK_SIZE) {
    chunks.push(rows.slice(i, i + IMPORT_CHUNK_SIZE));
  }
  return chunks;
}
