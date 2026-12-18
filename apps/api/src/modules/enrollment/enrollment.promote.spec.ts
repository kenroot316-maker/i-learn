import {
  nextGradeLevel,
  gradeOrder,
  pickBalancedSection,
  splitPersonName,
  type PromoteSection,
} from './enrollment.promote';

/**
 * The promote flow's pure rules — no DB, no NestJS. The grade ladder is the
 * policy surface (which grade promotes into which), the balanced picker is the
 * fairness surface, and the name splitter is what keeps a guardian find-or-
 * create from forking the family's Person rows. All three are used by the
 * service (enrollment.periods.service.ts) and the admissions provision().
 */

describe('nextGradeLevel', () => {
  it('promotes each DepEd ordinal grade to the next', () => {
    for (let ordinal = 1; ordinal <= 11; ordinal += 1) {
      expect(nextGradeLevel(`G${ordinal}`)).toEqual({ ok: true, toGrade: `G${ordinal + 1}` });
    }
  });

  it('graduates G12 — there is no G13', () => {
    expect(nextGradeLevel('G12')).toEqual({ ok: false, reason: 'GRADUATED' });
  });

  it('refuses free-form college labels instead of inventing policy', () => {
    for (const grade of ['1st Year', '2nd Year', '3rd Year', '4th Year', 'Kinder', '']) {
      expect(nextGradeLevel(grade)).toEqual({ ok: false, reason: 'UNSUPPORTED_GRADE' });
    }
  });

  it('lets a gradeMap override the ordinal default', () => {
    expect(nextGradeLevel('G7', { G7: 'G9' })).toEqual({ ok: true, toGrade: 'G9' });
    // An override can even name a grade the ladder does not parse.
    expect(nextGradeLevel('1st Year', { '1st Year': '2nd Year' })).toEqual({
      ok: true,
      toGrade: '2nd Year',
    });
  });

  it('ignores blank override entries (the registrar cleared the field)', () => {
    expect(nextGradeLevel('G7', { G7: '' })).toEqual({ ok: true, toGrade: 'G8' });
    expect(nextGradeLevel('G7', { G7: '   ' })).toEqual({ ok: true, toGrade: 'G8' });
  });

  it('treats G1 correctly — the ladder floor', () => {
    expect(nextGradeLevel('G1')).toEqual({ ok: true, toGrade: 'G2' });
  });
});

describe('gradeOrder', () => {
  it('orders the ordinal grades by number', () => {
    expect(gradeOrder('G7')).toBeLessThan(gradeOrder('G10'));
    expect(gradeOrder('G12')).toBeLessThan(gradeOrder('1st Year'));
    expect(gradeOrder('G1')).toBeLessThan(gradeOrder('G2'));
  });

  it('sends non-ordinal grades to the back of the list', () => {
    expect(gradeOrder('1st Year')).toBe(1000);
  });
});

describe('pickBalancedSection', () => {
  const sections: PromoteSection[] = [
    { id: 'sec-b', name: 'Bonifacio', gradeLevel: 'G8', capacity: 40 },
    { id: 'sec-a', name: 'Agoncillo', gradeLevel: 'G8', capacity: 40 },
    { id: 'sec-c', name: 'Del Pilar', gradeLevel: 'G9', capacity: 40 },
  ];

  it('picks the section with the fewest enrolled learners', () => {
    const fills = new Map([
      ['sec-a', 10],
      ['sec-b', 39],
      ['sec-c', 20],
    ]);
    expect(pickBalancedSection(sections, fills)?.id).toBe('sec-a');
  });

  it('treats a section absent from the fill map as empty (zero-count sections are not in the groupBy)', () => {
    const fills = new Map([
      ['sec-a', 10],
      ['sec-b', 39],
    ]);
    expect(pickBalancedSection(sections, fills)?.id).toBe('sec-c');
  });

  it('breaks ties on section name so a dry run and its commit agree', () => {
    const fills = new Map([
      ['sec-a', 5],
      ['sec-b', 5],
      ['sec-c', 5],
    ]);
    expect(pickBalancedSection(sections, fills)?.id).toBe('sec-a'); // Agoncillo < Bonifacio < Del Pilar
  });

  it('is pool-faithful — the caller filters the pool by target grade', () => {
    // The service filters the pool by target grade; the picker itself is pool-
    // faithful — documented here so a future generic use knows the contract.
    const g8Only = sections.filter((section) => section.gradeLevel === 'G8');
    const fills = new Map([
      ['sec-a', 3],
      ['sec-b', 0],
    ]);
    expect(pickBalancedSection(g8Only, fills)?.id).toBe('sec-b');
  });

  it('returns null for an empty pool (the caller skips NO_SECTION)', () => {
    expect(pickBalancedSection([], new Map())).toBeNull();
  });
});

describe('splitPersonName', () => {
  it('splits given name(s) and family name on the last word', () => {
    expect(splitPersonName('Juan dela Cruz')).toEqual({ firstName: 'Juan dela', lastName: 'Cruz' });
    expect(splitPersonName('Maria Santos')).toEqual({ firstName: 'Maria', lastName: 'Santos' });
  });

  it('puts a single-word name in the family-name slot (lastName is NOT NULL)', () => {
    expect(splitPersonName('Cher')).toEqual({ firstName: '-', lastName: 'Cher' });
  });

  it('collapses whitespace and handles the empty string', () => {
    expect(splitPersonName('  Ana   Reyes  ')).toEqual({ firstName: 'Ana', lastName: 'Reyes' });
    expect(splitPersonName('   ')).toEqual({ firstName: '-', lastName: '-' });
  });
});
