import {
  applyPaste,
  isHeaderRow,
  parseGradebookPaste,
  parseScoreCell,
  type PasteRosterEntry,
} from '@aass/shared';

/**
 * Unit tests for the Gradebook's paste-from-Excel parser (rebuild v2, H2).
 * The parser is pure and lives beside the web component it serves; the jest
 * runner in apps/api is the repo's only test rig, so this spec imports it
 * across workspaces.
 */

const ROSTER: PasteRosterEntry[] = [
  { enrollmentId: 'e-1', name: 'Santos, Maria Clara', lrn: '136012345678' },
  { enrollmentId: 'e-2', name: 'Dela Cruz, Juan', lrn: '136087654321' },
  { enrollmentId: 'e-3', name: 'Reyes, Angel', lrn: null },
];

const keyFor = (enrollmentId: string, field: 'raw' | 'base') => `${enrollmentId}:${field}`;

describe('parseScoreCell', () => {
  it('reads plain numbers and trims whitespace', () => {
    expect(parseScoreCell(' 88 ')).toEqual({ kind: 'score', raw: '88', base: null });
  });

  it('reads raw/total slash notation in both fields', () => {
    expect(parseScoreCell('12/20')).toEqual({ kind: 'score', raw: '12', base: '20' });
    expect(parseScoreCell('12 / 20')).toEqual({ kind: 'score', raw: '12', base: '20' });
  });

  it('accepts decimal commas and thousands separators (PH Excel locales)', () => {
    expect(parseScoreCell('12,5')).toEqual({ kind: 'score', raw: '12.5', base: null });
    expect(parseScoreCell('1,250.50')).toEqual({ kind: 'score', raw: '1250.5', base: null });
    expect(parseScoreCell('12,345')).toEqual({ kind: 'score', raw: '12345', base: null });
  });

  it('treats blank cells as empty and words as junk', () => {
    expect(parseScoreCell('').kind).toBe('empty');
    expect(parseScoreCell('absent').kind).toBe('junk');
    expect(parseScoreCell('/').kind).toBe('junk');
    expect(parseScoreCell('12/').kind).toBe('junk'); // a total of nothing
  });
});

describe('isHeaderRow', () => {
  it('recognizes the usual spreadsheet captions', () => {
    expect(isHeaderRow(['No.', 'Name', 'WW (raw/total)'])).toBe(true);
    expect(isHeaderRow(['Learner', 'LRN', 'Score'])).toBe(true);
  });

  it('never mistakes a data row for a header', () => {
    expect(isHeaderRow(['Dela Cruz, Juan', '12/20'])).toBe(false);
    expect(isHeaderRow(['1', 'Santos, Maria Clara', '88'])).toBe(false);
  });
});

describe('parseGradebookPaste', () => {
  it('maps a bare score column onto the roster by order', () => {
    const result = parseGradebookPaste('88\n92/100\n', ROSTER);
    expect(result.headerRowsSkipped).toBe(0);
    expect(result.blankRowsSkipped).toBe(0);
    expect(result.matchedCount).toBe(2);
    expect(result.unmatchedCount).toBe(0);
    expect(result.rows[0]).toMatchObject({ match: 'order', enrollmentId: 'e-1' });
    expect(result.rows[0].score).toEqual({ raw: '88', base: null });
    expect(result.rows[1].score).toEqual({ raw: '92', base: '100' });
    expect(result.fillableCells).toBe(3);
  });

  it('matches rows by name regardless of "Last, First" vs "First Last" order', () => {
    const result = parseGradebookPaste(
      'Juan Dela Cruz\t45/50\nSantos, Maria Clara\t40/50\n',
      ROSTER,
    );
    expect(result.rows[0]).toMatchObject({ match: 'name', enrollmentId: 'e-2' });
    expect(result.rows[1]).toMatchObject({ match: 'name', enrollmentId: 'e-1' });
    expect(result.warnings).toEqual([]);
  });

  it('matches a short-form name to its unique roster prefix', () => {
    const result = parseGradebookPaste('Santos, Maria\t50\n', ROSTER);
    expect(result.rows[0]).toMatchObject({ match: 'name', enrollmentId: 'e-1' });
  });

  it('matches by LRN and tolerates spaces/dashes', () => {
    const result = parseGradebookPaste('1360-1234-5678\t70\n', ROSTER);
    expect(result.rows[0]).toMatchObject({ match: 'lrn', enrollmentId: 'e-1' });
    expect(result.rows[0].score).toEqual({ raw: '70', base: null });
  });

  it('skips header and blank rows without consuming roster slots', () => {
    const result = parseGradebookPaste('No.\tName\tWW\n\n88\n\n92\n', ROSTER);
    expect(result.headerRowsSkipped).toBe(1);
    expect(result.blankRowsSkipped).toBe(2);
    expect(result.matchedCount).toBe(2);
    expect(result.rows[0].enrollmentId).toBe('e-1');
    expect(result.rows[1].enrollmentId).toBe('e-2');
  });

  it('treats a leading 1,2,3… column as a sequence number, not a score', () => {
    const result = parseGradebookPaste('1\t88\n2\t92\n', ROSTER);
    expect(result.rows[0]).toMatchObject({ match: 'order', enrollmentId: 'e-1' });
    expect(result.rows[0].score).toEqual({ raw: '88', base: null });
    expect(result.rows[1].enrollmentId).toBe('e-2');
  });

  it('reports unmatched names and junk cells as warnings, and never fills the wrong learner', () => {
    const result = parseGradebookPaste(
      'Unknown, Student\t12\nSantos, Maria Clara\tabc\n',
      ROSTER,
    );
    expect(result.matchedCount).toBe(0);
    expect(result.unmatchedCount).toBe(2);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toContain('does not match any learner');
    expect(result.warnings[1]).toContain('no score found');
  });

  it('ignores extra columns beyond raw+total with one warning per row', () => {
    const result = parseGradebookPaste('88\t100\tA\tgreat\n', ROSTER);
    expect(result.rows[0].score).toEqual({ raw: '88', base: '100' });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('extra column');
  });

  it('warns when the paste has more rows than the roster', () => {
    const result = parseGradebookPaste('10\n20\n30\n40\n', ROSTER);
    expect(result.matchedCount).toBe(3);
    expect(result.unmatchedCount).toBe(1);
    expect(result.warnings.some((w) => w.includes('more rows than learners'))).toBe(true);
  });

  it('never fills the same learner twice from two explicit rows', () => {
    const result = parseGradebookPaste('Santos, Maria\t50\nMaria Clara Santos\t60\n', ROSTER);
    expect(result.rows[0].enrollmentId).toBe('e-1');
    expect(result.rows[1].enrollmentId).toBeNull();
    expect(result.warnings.some((w) => w.includes('filled twice'))).toBe(true);
  });
});

describe('applyPaste', () => {
  it('writes raw and base cells for matched rows', () => {
    const parsed = parseGradebookPaste('Juan Dela Cruz\t45/50\n88\n', ROSTER);
    const { cells, warnings } = applyPaste(parsed, keyFor);
    expect(warnings).toEqual([]);
    expect(cells).toEqual({
      'e-2:raw': '45',
      'e-2:base': '50',
      'e-1:raw': '88',
    });
  });

  it('refuses a raw score above its total and says so', () => {
    const parsed = parseGradebookPaste('Santos, Maria Clara\t25/20\n', ROSTER);
    const { cells, warnings } = applyPaste(parsed, keyFor);
    expect(cells).toEqual({});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('above the 20-point total');
  });
});
