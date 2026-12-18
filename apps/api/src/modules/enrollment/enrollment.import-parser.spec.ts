import {
  ageOn,
  chunkImportRows,
  describeImportStudent,
  importDuplicateKey,
  matchSectionByName,
  MAX_IMPORT_ROWS,
  normalizeImportSex,
  parseImportBirthdate,
  parseStudentImportCsv,
  validateStudentImportRow,
  type ImportCsvRow,
} from './enrollment.import-parser';

/**
 * Pins the pure import grammar (WP-E): the CSV the registrar pastes must parse
 * and validate identically whether it came from Excel, LibreOffice or a hand
 * typed paste box. Everything here is DB-free — the service's DB-facing halves
 * (section resolution, duplicate guards, transactional commit) build on these
 * exact shapes. Verbatim port from the legacy spec (item #14, C13).
 */

const row = (values: string[], index = 1): ImportCsvRow => ({
  row: index,
  values: {
    last_name: values[0] ?? '',
    first_name: values[1] ?? '',
    middle_name: values[2] ?? '',
    sex: values[3] ?? '',
    birthdate: values[4] ?? '',
    grade_level: values[5] ?? '',
    section_name: values[6] ?? '',
  },
});

/** Fixed "today" so age-sanity assertions never rot: 2026-10-17. */
const NOW = new Date('2026-10-17T00:00:00.000Z');

describe('parseStudentImportCsv — the paste-box grammar', () => {
  it('maps positionally when there is no header', () => {
    const parsed = parseStudentImportCsv('Dela Cruz,Juan,Reyes,M,2012-05-01,7,7 - Sampaguita');
    expect(parsed.headerSkipped).toBe(false);
    expect(parsed.missingColumns).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    // Wave 6.2: the three guardian columns are TRAILING — a 7-cell positional
    // row parses exactly as before, with the family columns empty.
    expect(parsed.rows[0].values).toEqual({
      last_name: 'Dela Cruz',
      first_name: 'Juan',
      middle_name: 'Reyes',
      sex: 'M',
      birthdate: '2012-05-01',
      grade_level: '7',
      section_name: '7 - Sampaguita',
      guardian_name: '',
      guardian_phone: '',
      guardian_relationship: '',
    });
  });

  it('detects and skips a header, whatever the case/spacing', () => {
    const parsed = parseStudentImportCsv(
      [
        'Last Name,First Name,Middle Name,Sex,Birthdate,Grade Level,Section Name',
        'Dela Cruz,Juan,Reyes,M,2012-05-01,7,7 - Sampaguita',
      ].join('\n'),
    );
    expect(parsed.headerSkipped).toBe(true);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].row).toBe(1); // data rows number from 1, header excluded
    expect(parsed.rows[0].values.first_name).toBe('Juan');
  });

  it('accepts reordered columns and common aliases', () => {
    const parsed = parseStudentImportCsv(
      [
        'SURNAME,GIVEN NAME,DOB,SEX,GRADE,SECTION,MIDDLE',
        'Reyes,Maria,2013-01-15,F,7,7 - Ilang-Ilang,Santos',
      ].join('\n'),
    );
    expect(parsed.missingColumns).toEqual([]);
    expect(parsed.rows[0].values).toMatchObject({
      last_name: 'Reyes',
      first_name: 'Maria',
      birthdate: '2013-01-15',
      sex: 'F',
      grade_level: '7',
      section_name: '7 - Ilang-Ilang',
      middle_name: 'Santos',
    });
  });

  it('reports missing required columns instead of guessing', () => {
    const parsed = parseStudentImportCsv('last_name,first_name,section_name\nDela Cruz,Juan,7-A');
    expect(parsed.missingColumns).toEqual(['sex', 'birthdate', 'grade_level']);
    // Rows still parse — the unnamed columns are simply absent.
    expect(parsed.rows[0].values.sex).toBeUndefined();
  });

  it('keeps commas, quotes and newlines inside quoted cells', () => {
    const parsed = parseStudentImportCsv(
      '"Santos, Jr.",Ana,"de la\nCruz",F,2011-12-25,7,"7 - ""A"" Section"',
    );
    expect(parsed.rows[0].values).toMatchObject({
      last_name: 'Santos, Jr.',
      first_name: 'Ana',
      middle_name: 'de la\nCruz',
      section_name: '7 - "A" Section',
    });
  });

  it('tolerates CRLF, a trailing newline and blank filler lines', () => {
    const parsed = parseStudentImportCsv(
      '\r\nDela Cruz,Juan,,M,2012-05-01,7,7 - A\r\n\r\nReyes,Maria,,F,2013-01-15,7,7 - B\r\n',
    );
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => r.values.last_name)).toEqual(['Dela Cruz', 'Reyes']);
  });

  it('returns no rows for empty paste', () => {
    expect(parseStudentImportCsv('').rows).toEqual([]);
    expect(parseStudentImportCsv('   \n  \n').rows).toEqual([]);
  });
});

describe('normalizeImportSex / parseImportBirthdate / ageOn — field primitives', () => {
  it.each(['M', 'm', 'MALE', 'Male'])('normalizes %s to M', (raw) => {
    expect(normalizeImportSex(raw)).toBe('M');
  });
  it.each(['F', 'f', 'FEMALE', 'female'])('normalizes %s to F', (raw) => {
    expect(normalizeImportSex(raw)).toBe('F');
  });
  it('refuses anything else (including X and blank)', () => {
    expect(normalizeImportSex('X')).toBeNull();
    expect(normalizeImportSex('')).toBeNull();
    expect(normalizeImportSex(undefined)).toBeNull();
    expect(normalizeImportSex('boy')).toBeNull();
  });

  it('parses YYYY-MM-DD pinned to UTC midnight', () => {
    const parsed = parseImportBirthdate('2012-05-01');
    expect(parsed?.iso).toBe('2012-05-01');
    expect(parsed?.date.toISOString()).toBe('2012-05-01T00:00:00.000Z');
  });

  it('tolerates slashes and unpadded parts, normalizing the iso output', () => {
    expect(parseImportBirthdate('2012/5/1')?.iso).toBe('2012-05-01');
  });

  it('refuses impossible days and garbage', () => {
    expect(parseImportBirthdate('2026-02-30')).toBeNull();
    expect(parseImportBirthdate('13/45/2006')).toBeNull();
    expect(parseImportBirthdate('May 1, 2012')).toBeNull();
    expect(parseImportBirthdate('')).toBeNull();
  });

  it('counts whole years, adjusting before the birthday', () => {
    expect(ageOn(new Date('2012-05-01T00:00:00.000Z'), NOW)).toBe(14); // had birthday
    expect(ageOn(new Date('2012-12-01T00:00:00.000Z'), NOW)).toBe(13); // not yet
  });
});

describe('validateStudentImportRow — the per-row contract', () => {
  const valid = ['Dela Cruz', 'Juan', 'Reyes', 'M', '2012-05-01', '7', '7 - Sampaguita'];

  it('accepts a clean row and normalizes every field', () => {
    const outcome = validateStudentImportRow(row(valid), NOW);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.student).toEqual({
      lastName: 'Dela Cruz',
      firstName: 'Juan',
      middleName: 'Reyes',
      sex: 'M',
      birthDate: new Date('2012-05-01T00:00:00.000Z'),
      birthdateIso: '2012-05-01',
      gradeLevel: '7',
      sectionName: '7 - Sampaguita',
      guardianName: null,
      guardianPhone: null,
      guardianRelationship: null,
    });
  });

  it('treats middle name and section as optional', () => {
    const outcome = validateStudentImportRow(row([valid[0], valid[1], '', 'F', '2012-05-01', '11', '']), NOW);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.student.middleName).toBeNull();
    expect(outcome.student.sectionName).toBeNull();
    expect(outcome.student.gradeLevel).toBe('11');
  });

  it('trims stray whitespace around values', () => {
    const outcome = validateStudentImportRow(row(['  Dela Cruz ', ' Juan ', '', ' male ', ' 2012-05-01 ', ' 7 ', ' ']), NOW);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.student.lastName).toBe('Dela Cruz');
    expect(outcome.student.sex).toBe('M');
    expect(outcome.student.sectionName).toBeNull();
  });

  it.each([
    ['', 'Juan', 'M', '2012-05-01', '7', /Last name is required/],
    ['Dela Cruz', '', 'M', '2012-05-01', '7', /First name is required/],
    ['Dela Cruz', 'Juan', 'X', '2012-05-01', '7', /Sex must be M, F, Male or Female/],
    ['Dela Cruz', 'Juan', 'M', 'not a date', '7', /Birthdate must be a real calendar day/],
    ['Dela Cruz', 'Juan', 'M', '2026-02-30', '7', /Birthdate must be a real calendar day/],
    ['Dela Cruz', 'Juan', 'M', '2024-05-01', '7', /3–25 years old/], // age 2
    ['Dela Cruz', 'Juan', 'M', '1999-05-01', '7', /3–25 years old/], // age 27
    ['Dela Cruz', 'Juan', 'M', '2012-05-01', 'Grade 7', /Grade level must be a number/],
    ['Dela Cruz', 'Juan', 'M', '2012-05-01', '7.5', /Grade level must be a number/],
    ['Dela Cruz', 'Juan', 'M', '2012-05-01', '', /Grade level must be a number/],
  ])('rejects (%s, %s, sex=%s, bday=%s, grade=%s) with %s', (last, first, sex, bday, grade, message) => {
    const outcome = validateStudentImportRow(row([last, first, '', sex, bday, grade, '']), NOW);
    expect(outcome.ok).toBe(false);
    if (outcome.ok || !('error' in outcome)) return;
    expect(outcome.error).toMatch(message as RegExp);
  });

  it('carries the 1-based row number into every outcome', () => {
    const outcome = validateStudentImportRow(row(['', 'Juan', '', 'M', '2012-05-01', '7', ''], 7), NOW);
    expect(outcome).toMatchObject({ row: 7, ok: false });
  });

  it('honours the age window edges (3 and 25 pass)', () => {
    // 2023-10-17 → exactly 3 on NOW; 2001-10-17 → exactly 25.
    expect(validateStudentImportRow(row([valid[0], valid[1], '', 'M', '2023-10-17', '1', '']), NOW).ok).toBe(true);
    expect(validateStudentImportRow(row([valid[0], valid[1], '', 'M', '2001-10-17', '11', '']), NOW).ok).toBe(true);
  });
});

describe('guardian columns — the Wave 6.2 family fields', () => {
  it('parses guardian columns from a header row (aliases included)', () => {
    const parsed = parseStudentImportCsv(
      [
        'Last Name,First Name,Sex,Birthdate,Grade Level,Section,Guardian,Parent Contact,Relationship',
        'Dela Cruz,Juan,M,2012-05-01,7,7 - A,Cora Santos,09171000000,MOTHER',
      ].join('\n'),
    );
    expect(parsed.missingColumns).toEqual([]);
    expect(parsed.rows[0].values).toMatchObject({
      guardian_name: 'Cora Santos',
      guardian_phone: '09171000000',
      guardian_relationship: 'MOTHER',
    });
  });

  it('maps guardian cells positionally after the original seven columns', () => {
    const parsed = parseStudentImportCsv('Reyes,Maria,,F,2013-01-15,7,7 - B,Cora Santos,09170001111,MOTHER');
    expect(parsed.rows[0].values).toMatchObject({
      guardian_name: 'Cora Santos',
      guardian_phone: '09170001111',
      guardian_relationship: 'MOTHER',
    });
  });

  it('carries non-empty guardian fields into the validated student', () => {
    const outcome = validateStudentImportRow(
      {
        row: 1,
        values: {
          last_name: 'Reyes',
          first_name: 'Maria',
          sex: 'F',
          birthdate: '2013-01-15',
          grade_level: '7',
          guardian_name: '  Cora Santos ',
          guardian_phone: ' 09171000000 ',
          guardian_relationship: ' MOTHER ',
        },
      },
      NOW,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.student.guardianName).toBe('Cora Santos');
    expect(outcome.student.guardianPhone).toBe('09171000000');
    expect(outcome.student.guardianRelationship).toBe('MOTHER');
  });

  it('defaults blank guardian cells to null (no guardian, no link)', () => {
    const outcome = validateStudentImportRow(row(['Reyes', 'Maria', '', 'F', '2013-01-15', '7', '']), NOW);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.student.guardianName).toBeNull();
    expect(outcome.student.guardianPhone).toBeNull();
    expect(outcome.student.guardianRelationship).toBeNull();
  });

  it.each([
    ['guardian_name', 'x'.repeat(101), /Guardian name is too long/],
    ['guardian_phone', '9'.repeat(51), /Guardian phone is too long/],
    ['guardian_relationship', 'x'.repeat(101), /Guardian relationship is too long/],
  ])('rejects an oversized %s', (column, value, message) => {
    const outcome = validateStudentImportRow(
      {
        row: 1,
        values: {
          last_name: 'Reyes',
          first_name: 'Maria',
          sex: 'F',
          birthdate: '2013-01-15',
          grade_level: '7',
          [column]: value,
        },
      },
      NOW,
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok || !('error' in outcome)) return;
    expect(outcome.error).toMatch(message as RegExp);
  });
});

describe('importDuplicateKey — the duplicate identity guard', () => {
  it('is case- and whitespace-insensitive on names, exact on birthdate', () => {
    expect(importDuplicateKey(' Dela cruz ', 'JUAN', '2012-05-01')).toBe(
      importDuplicateKey('dela Cruz', 'juan', '2012-05-01'),
    );
    expect(importDuplicateKey('Dela Cruz', 'Juan', '2012-05-01')).not.toBe(
      importDuplicateKey('Dela Cruz', 'Juan', '2012-05-02'),
    );
    expect(importDuplicateKey('Dela Cruz', 'Juan', '2012-05-01')).not.toBe(
      importDuplicateKey('Dela Cruz', 'Juana', '2012-05-01'),
    );
  });
});

describe('matchSectionByName — case-insensitive EXACT section match', () => {
  const sections = [
    { id: 's1', name: '7 - Sampaguita' },
    { id: 's2', name: '7 - Sampaguita B' },
    { id: 's3', name: '11 - STEM 1' },
  ];

  it('matches ignoring case and padding', () => {
    expect(matchSectionByName('  7 - sampaguita ', sections)?.id).toBe('s1');
    expect(matchSectionByName('11 - stem 1', sections)?.id).toBe('s3');
  });

  it('never fuzzy-matches a prefix', () => {
    expect(matchSectionByName('7 - Sampaguita B extra', sections)).toBeNull();
    expect(matchSectionByName('7 - Sampag', sections)).toBeNull();
  });

  it('returns null for blank input and unknown sections', () => {
    expect(matchSectionByName('', sections)).toBeNull();
    expect(matchSectionByName('8 - Acacia', sections)).toBeNull();
  });
});

describe('describeImportStudent — report labels', () => {
  it('renders "Surname, First [Middle]"', () => {
    expect(describeImportStudent({ lastName: 'Dela Cruz', firstName: 'Juan', middleName: 'Reyes' })).toBe(
      'Dela Cruz, Juan, Reyes',
    );
    expect(describeImportStudent({ lastName: 'Reyes', firstName: 'Maria', middleName: null })).toBe(
      'Reyes, Maria',
    );
  });
});

describe('chunkImportRows — the commit transaction plan', () => {
  it('returns no chunks for no rows', () => {
    expect(chunkImportRows([])).toEqual([]);
  });

  it('keeps a file under the chunk size in ONE transaction', () => {
    const small = Array.from({ length: 99 }, (_, i) => i);
    expect(chunkImportRows(small)).toEqual([small]);
  });

  it('splits bigger files into IMPORT_CHUNK_SIZE chunks', () => {
    const big = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => i); // 1000 rows
    const chunks = chunkImportRows(big);
    expect(chunks).toHaveLength(10);
    expect(chunks.every((chunk) => chunk.length === 100)).toBe(true);
    expect(chunks.flat()).toEqual(big);
  });

  it('appends a short remainder chunk', () => {
    const rows = Array.from({ length: 250 }, (_, i) => i);
    const chunks = chunkImportRows(rows);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
  });
});
