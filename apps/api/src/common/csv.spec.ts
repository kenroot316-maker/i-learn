import { escapeCsvCell } from './csv';

describe('escapeCsvCell', () => {
  it.each(['=1+1', '+SUM(A1:A2)', '-10+20', '@cmd', '  =1+1', '\\t@cmd'])(
    'neutralizes formula-like values in %j',
    (value) => expect(escapeCsvCell(value)).toBe(`'${value}`),
  );

  it('neutralizes and quotes formula-like values containing quotes', () => {
    expect(escapeCsvCell('@HYPERLINK("https://example.com")')).toBe('"\'@HYPERLINK(""https://example.com"")"');
  });

  it('quotes commas, quotes, and line breaks', () => {
    expect(escapeCsvCell('cash, "counter"')).toBe('"cash, ""counter"""');
    expect(escapeCsvCell('line one\\nline two')).toBe('"line one\\nline two"');
    expect(escapeCsvCell('line one\\r\\nline two')).toBe('"line one\\r\\nline two"');
  });

  it('returns empty cells for nullish values', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('preserves ordinary text and numbers', () => {
    expect(escapeCsvCell('OR-2026-001')).toBe('OR-2026-001');
    expect(escapeCsvCell(1250.5)).toBe('1250.5');
  });
});
