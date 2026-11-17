/**
 * Paste-from-Excel for the faculty gradebook (rebuild v2, Grok H2) — pure
 * logic, no DOM, no imports, so it unit-tests in isolation (the jest spec
 * lives beside the grading module in apps/api and imports this file).
 *
 * A teacher copies a column block from a spreadsheet (Excel / Google Sheets /
 * LibreOffice) and pastes it into the per-component paste dialog. The clipboard
 * arrives as TSV: rows separated by \n (Excel uses \r\n), columns by \t.
 *
 * Supported shapes per row — mixed freely:
 *   "12"                          → raw 12, base unchanged
 *   "12/20"                       → raw 12, base 20
 *   "Dela Cruz, Juan\t12"         → matched by name, then the score
 *   "136012345678\t12"            → matched by LRN, then the score
 *   "1\tDela Cruz, Juan\t12\t20"  → sequence no., name, raw, total
 *   "" (blank row) / "No.\tName\tWW" (header) → skipped
 *
 * A row that carries a name/LRN that does NOT match the roster is never
 * positionally filled — a typo'd name must not silently grade the wrong
 * learner. Only rows with no identity column at all map onto the roster in
 * order (the plain "paste the score column" habit).
 */

/** One roster row the paste can match against — the sheet's rows, flattened. */
export interface PasteRosterEntry {
  enrollmentId: string;
  /** Display form, e.g. "Dela Cruz, Juan". */
  name: string;
  lrn: string | null;
}

/** A parsed score cell: raw (and optional total) as input-ready text. */
export interface PastedScore {
  /** Text for the raw-score input; '' means leave the cell empty. */
  raw: string;
  /** Text for the total-points input, or null to leave the base unchanged. */
  base: string | null;
}

export interface ParsedPasteRow {
  /** 1-based row number within the pasted block (for warnings). */
  row: number;
  /** How the row was matched to the roster. */
  match: 'name' | 'lrn' | 'order' | 'none';
  enrollmentId: string | null;
  /** Roster name when matched, else the text the row carried. */
  label: string | null;
  /** The score columns of this row; null = nothing usable. */
  score: PastedScore | null;
}

export interface ParsePasteResult {
  rows: ParsedPasteRow[];
  headerRowsSkipped: number;
  blankRowsSkipped: number;
  matchedCount: number;
  unmatchedCount: number;
  /** Human-readable problems: unmatched rows, junk cells, ignored columns. */
  warnings: string[];
  /** Total grid cells (raw + base) a successful apply would fill. */
  fillableCells: number;
}

export interface ScoreCellParse {
  kind: 'score' | 'empty' | 'junk';
  raw: string;
  base: string | null;
}

/** Splits the clipboard into a grid; tolerates \r\n, \n and trailing blanks. */
export function parsePasteGrid(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.map((line) => line.split('\t'));
}

/**
 * "12" → 12 · "12/20" → raw 12, base 20 · "" → empty · "absent" → junk.
 * Accepts decimal commas ("12,5") and thousands separators ("1,250.50")
 * because Philippine Excel locales use both.
 */
export function parseScoreCell(text: string): ScoreCellParse {
  const value = text.trim();
  if (value === '') return { kind: 'empty', raw: '', base: null };
  const slash = value.split('/');
  if (slash.length === 2) {
    const raw = normalizeNumber(slash[0]);
    const base = normalizeNumber(slash[1]);
    if (raw !== null && base !== null && Number(base) > 0) {
      return { kind: 'score', raw, base };
    }
    return { kind: 'junk', raw: value, base: null };
  }
  const raw = normalizeNumber(value);
  if (raw !== null) return { kind: 'score', raw, base: null };
  return { kind: 'junk', raw: value, base: null };
}

/** ' 1,250.50 ' → '1250.5' · '12,5' → '12.5' · '12,345' → '12345' · 'abc' → null. */
function normalizeNumber(text: string): string | null {
  let cleaned = text.trim().replace(/\s/g, '');
  if (cleaned === '') return null;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    cleaned = cleaned.replace(/,/g, ''); // 1,250.50 — commas are thousands
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, ''); // 12,345 — grouped thousands
  } else {
    cleaned = cleaned.replace(/,/g, '.'); // 12,5 — decimal comma
  }
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? String(n) : null;
}

/** Lowercase word tokens without punctuation or single-letter initials. */
function nameTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/** Token-set equality — "Cruz, Dela Juan" ≡ "Juan Dela Cruz". */
function sameName(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || ta.length !== tb.length) return false;
  const set = new Set(tb);
  return ta.every((t) => set.has(t));
}

/**
 * Short-form match — "Santos, Maria" against "Santos, Maria Clara": the typed
 * tokens are an ordered prefix of the roster's. Unique wins; ambiguous or
 * disjoint never matches (the caller warns instead of guessing).
 */
function prefixName(typed: string, rosterName: string): boolean {
  const ta = nameTokens(typed);
  const tb = nameTokens(rosterName);
  if (!ta.length || ta.length >= tb.length) return false;
  return ta.every((t, i) => t === tb[i]);
}

/** PH LRN is 12 digits; anything digit-only ≥ 8 chars is treated as one. */
function looksLikeLrn(text: string): boolean {
  return /^\d{8,}$/.test(text.replace(/[\s-]/g, ''));
}

function normalizeLrn(text: string): string {
  return text.replace(/[\s-]/g, '');
}

const HEADER_WORDS = new Set([
  'no',
  'num',
  'number',
  'lrn',
  'name',
  'learner',
  'students',
  'student',
  'sex',
  'section',
  'raw',
  'total',
  'score',
  'scores',
  'base',
  'grade',
  'grades',
  'initial',
  'transmuted',
  'remarks',
  'ww',
  'pt',
  'qa',
  'final',
]);

/** Header rows carry column captions, never a numeric score. */
export function isHeaderRow(row: string[]): boolean {
  const cells = row.map((c) => c.trim()).filter(Boolean);
  if (!cells.length) return false;
  if (cells.some((c) => parseScoreCell(c).kind === 'score')) return false;
  return cells.some((c) => {
    const words = c.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
    return words.some((w) => HEADER_WORDS.has(w));
  });
}

/**
 * A leading "No." column: every cell an integer reading 1, 2, 3, … in row
 * order. Only considered when the paste has more than one column, so a plain
 * column of scores can never be mistaken for a sequence.
 */
function isOrdinalColumn(grid: string[][], col: number): boolean {
  if (grid.length < 2) return false;
  let expected = 1;
  let seen = 0;
  for (const row of grid) {
    const cell = (row[col] ?? '').trim();
    if (cell === '') continue;
    if (!/^\d+$/.test(cell) || Number(cell) !== expected) return false;
    expected += 1;
    seen += 1;
  }
  return seen > 0;
}

/**
 * Parse a pasted TSV block against the roster for ONE component's paste
 * dialog. The first score column fills the component's raw score, the second
 * its total points; columns beyond those are reported as ignored.
 */
export function parseGradebookPaste(text: string, roster: PasteRosterEntry[]): ParsePasteResult {
  const grid = parsePasteGrid(text);
  const warnings: string[] = [];
  const rows: ParsedPasteRow[] = [];
  let headerRowsSkipped = 0;
  let blankRowsSkipped = 0;
  /** Roster slots an explicit (name/LRN) match already consumed. */
  const taken = new Set<string>();

  const ordinal = new Set<number>();
  if (grid.length && Math.max(...grid.map((r) => r.length)) > 1) {
    for (let c = 0; c < Math.max(...grid.map((r) => r.length)); c += 1) {
      if (isOrdinalColumn(grid, c)) ordinal.add(c);
    }
  }
  const scoreCol = (cell: string, col: number) =>
    col >= 0 && !ordinal.has(col) && cell !== '' && parseScoreCell(cell).kind === 'score';

  let orderIndex = 0;
  for (const row of grid) {
    const cells = row.map((c) => c.trim());
    const filled = cells.filter(Boolean);
    if (!filled.length) {
      blankRowsSkipped += 1;
      continue;
    }
    if (isHeaderRow(row)) {
      headerRowsSkipped += 1;
      continue;
    }
    const rowNo = rows.length + blankRowsSkipped + headerRowsSkipped + 1;

    const scoreStart = cells.findIndex((cell, col) => scoreCol(cell, col));
    if (scoreStart === -1) {
      rows.push({
        row: rowNo,
        match: 'none',
        enrollmentId: null,
        label: filled.join(' ') || null,
        score: null,
      });
      warnings.push(`Row ${rowNo}: no score found — skipped.`);
      continue;
    }

    // Identity columns: try LRN, then name, on every cell before the scores.
    let enrollmentId: string | null = null;
    let match: ParsedPasteRow['match'] = 'none';
    let label: string | null = null;
    let identityTyped: string | null = null;
    for (let c = 0; c < scoreStart && !enrollmentId; c += 1) {
      const cell = cells[c];
      if (!cell) continue;
      if (looksLikeLrn(cell)) {
        identityTyped = cell;
        const hit = roster.find((r) => r.lrn && normalizeLrn(r.lrn) === normalizeLrn(cell));
        if (hit && !taken.has(hit.enrollmentId)) {
          enrollmentId = hit.enrollmentId;
          label = hit.name;
          match = 'lrn';
        } else if (hit) {
          warnings.push(`Row ${rowNo}: ${hit.name} is filled twice — keeping the first.`);
        } else {
          warnings.push(`Row ${rowNo}: LRN ${cell} is not in this class roster.`);
        }
      } else if (/[a-z]/i.test(cell)) {
        identityTyped = cell;
        const exact = roster.find((r) => sameName(r.name, cell) && !taken.has(r.enrollmentId));
        if (exact) {
          enrollmentId = exact.enrollmentId;
          label = exact.name;
          match = 'name';
        } else {
          // Short forms ("Santos, Maria" → "Santos, Maria Clara") — only when
          // exactly one roster name starts with the typed tokens.
          const exactAny = roster.find((r) => sameName(r.name, cell));
          if (exactAny && taken.has(exactAny.enrollmentId)) {
            warnings.push(
              `Row ${rowNo}: ${exactAny.name} is filled twice — keeping the first.`,
            );
            break;
          }
          const prefixes = roster.filter((r) => prefixName(cell, r.name));
          const free = prefixes.filter((r) => !taken.has(r.enrollmentId));
          if (free.length === 1) {
            enrollmentId = free[0].enrollmentId;
            label = free[0].name;
            match = 'name';
          } else if (free.length > 1) {
            warnings.push(
              `Row ${rowNo}: "${cell}" matches more than one learner — write the full name.`,
            );
          } else if (!prefixes.length) {
            warnings.push(
              `Row ${rowNo}: "${cell}" does not match any learner in this roster — copy the Name column as-is, or paste just the score column to fill in roster order.`,
            );
          }
        }
      }
    }
    if (enrollmentId) taken.add(enrollmentId);

    if (!enrollmentId && !identityTyped) {
      // No identity column at all — positional: the Nth pasted row maps to the
      // Nth roster row. A row whose name FAILED to match never lands here.
      const hit = roster[orderIndex] ?? null;
      orderIndex += 1;
      if (hit && !taken.has(hit.enrollmentId)) {
        enrollmentId = hit.enrollmentId;
        label = hit.name;
        match = 'order';
      } else if (hit) {
        warnings.push(`Row ${rowNo}: ${hit.name} is filled twice — keeping the first.`);
      } else {
        warnings.push(`Row ${rowNo}: more rows than learners in the roster — skipped.`);
      }
    }

    const first = parseScoreCell(cells[scoreStart]);
    const secondText = cells[scoreStart + 1] ?? '';
    const second = secondText ? parseScoreCell(secondText) : null;
    if (second && second.kind === 'junk') {
      warnings.push(`Row ${rowNo}: "${secondText}" in the total column is not a number — ignored.`);
    }
    // The total comes from the second column; "12/20" in one cell also carries it.
    const raw = first.kind === 'score' ? first.raw : '';
    const base =
      second && second.kind === 'score'
        ? second.raw
        : first.kind === 'score'
          ? first.base
          : null;
    if (first.kind === 'junk') {
      warnings.push(`Row ${rowNo}: "${first.raw}" is not a score — the cell was left empty.`);
    }
    const extra = cells.length - (scoreStart + 2);
    if (extra > 0 && cells.slice(scoreStart + 2).some((c) => c !== '')) {
      warnings.push(
        `Row ${rowNo}: ${extra} extra column${extra === 1 ? '' : 's'} pasted — this dialog fills one component (raw, optional total), so they were ignored.`,
      );
    }

    const score: PastedScore | null = first.kind === 'empty' && !base ? null : { raw, base };
    rows.push({ row: rowNo, match, enrollmentId, label, score });
  }

  const matchedRows = rows.filter((r) => r.enrollmentId && r.score);
  const fillableCells = matchedRows.reduce((sum, r) => sum + (r.score!.base !== null ? 2 : 1), 0);
  const unmatchedCount = rows.filter((r) => !r.enrollmentId || !r.score).length;

  return {
    rows,
    headerRowsSkipped,
    blankRowsSkipped,
    matchedCount: matchedRows.length,
    unmatchedCount,
    warnings,
    fillableCells,
  };
}

/**
 * Apply a parsed paste to the cell map. `keyFor` builds the Gradebook's cell
 * key so this file stays decoupled from the component's own key format.
 * raw > base is dropped here with a warning — the save endpoint refuses the
 * whole batch otherwise, and one bad cell should not sink forty good ones.
 */
export function applyPaste(
  parsed: ParsePasteResult,
  keyFor: (enrollmentId: string, field: 'raw' | 'base') => string,
): { cells: Record<string, string>; warnings: string[] } {
  const cells: Record<string, string> = {};
  const warnings: string[] = [];
  for (const row of parsed.rows) {
    if (!row.enrollmentId || !row.score) continue;
    const { raw, base } = row.score;
    if (raw !== '') {
      if (base !== null && Number(raw) > Number(base)) {
        warnings.push(
          `${row.label}: raw score ${raw} is above the ${base}-point total — the cell was not filled.`,
        );
        continue;
      }
      cells[keyFor(row.enrollmentId, 'raw')] = raw;
    }
    if (base !== null) cells[keyFor(row.enrollmentId, 'base')] = base;
  }
  return { cells, warnings: [...parsed.warnings, ...warnings] };
}
