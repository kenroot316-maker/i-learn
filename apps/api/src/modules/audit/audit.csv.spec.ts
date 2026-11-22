import { auditToCsv, escapeCsvField } from './audit.service';

describe('audit CSV export safety', () => {
  it.each(['=1+1', '+SUM(A1:A2)', '-1+2', '@SUM(A1:A2)', '\t=1+1', '\r@SUM(A1:A2)', '  =HYPERLINK("https://example.test")'])(
    'neutralizes spreadsheet formula prefix in %s',
    (value) => {
      expect(escapeCsvField(value)).toBe(`'${value}`);
    },
  );

  it('retains RFC 4180 quoting after neutralizing formula-like content', () => {
    expect(escapeCsvField('=SUM("A1", "A2")')).toBe(`"'=SUM(""A1"", ""A2"")"`);
  });

  it('keeps ordinary audit values unchanged', () => {
    expect(escapeCsvField('actor@example.test')).toBe('actor@example.test');
    expect(escapeCsvField('2026-11-20T12:00:00.000Z')).toBe('2026-11-20T12:00:00.000Z');
  });

  it('quotes carriage returns and newlines inside a CSV field', () => {
    expect(escapeCsvField('first\\nsecond')).toBe('"first\\nsecond"');
    expect(escapeCsvField('first\\rsecond')).toBe('"first\\rsecond"');
  });

  it('neutralizes a user-controlled actor name in a complete export', () => {
    const csv = auditToCsv([{
      id: 'audit-1',
      createdAt: '2026-11-20T12:00:00.000Z',
      campusId: 'campus-1',
      actorName: '=HYPERLINK("https://example.test")',
      action: 'profile.self.update',
      entity: 'Person',
      entityId: 'person-1',
      meta: null,
    }]);
    expect(csv).toContain(`"'=HYPERLINK(""https://example.test"")"`);
  });
});
