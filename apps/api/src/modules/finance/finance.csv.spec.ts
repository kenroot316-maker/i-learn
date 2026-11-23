import { escapeCsvCell } from './finance.csv';

describe('escapeCsvCell — safe finance exports', () => {
  it.each(['=1+1', '+SUM(A1:A2)', '-10+20', '  =1+1', '\t@cmd'])(
    'neutralizes spreadsheet formulas in %j',
    (value) => {
      expect(escapeCsvCell(value)).toBe(`'${value}`);
    },
  );

  it('neutralizes formula cells that also contain quotes', () => {
    expect(escapeCsvCell('@HYPERLINK("https://example.com")')).toBe("\"'@HYPERLINK(\"\"https://example.com\"\")\"");
  });
  it('quotes delimiters and doubles embedded quotes', () => {
    expect(escapeCsvCell('cash, "counter"')).toBe('"cash, ""counter"""');
    expect(escapeCsvCell('line one\nline two')).toBe('"line one\nline two"');
    expect(escapeCsvCell('line one\r\nline two')).toBe('"line one\r\nline two"');
  });

  it('returns empty cells for nullish values', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('preserves ordinary text and numeric values', () => {
    expect(escapeCsvCell('OR-2026-001')).toBe('OR-2026-001');
    expect(escapeCsvCell(1250.5)).toBe('1250.5');
    expect(escapeCsvCell(false)).toBe('false');
  });
});
