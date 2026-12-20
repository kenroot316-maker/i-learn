import {
  gradeOrder,
  nextGradeLevel,
  pickBalancedSection,
  withPlannedPicks,
  type PromoteSection,
} from './enrollment.promote';

/**
 * The promote flow's pure rules (Wave 6 parity) — no DB, no NestJS. The grade
 * ladder is the policy surface (which grade promotes into which) and the
 * balanced picker is the fairness surface. Both are used by
 * enrollment.periods.service.ts's promote().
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

describe('withPlannedPicks', () => {
  const sections: PromoteSection[] = [
    { id: 'sec-a', name: 'Aguinaldo', gradeLevel: 'G8', capacity: 40 },
    { id: 'sec-b', name: 'Benjamin', gradeLevel: 'G8', capacity: 40 },
  ];

  it('lets picks made earlier in the same run count toward fill — the run balances across sections', () => {
    // Both sections start empty (a fresh target year): without the merge the
    // picker would see a permanent 0-0 tie broken by name and pile every
    // learner into Aguinaldo — the legacy behavior this helper prevents.
    const fills = new Map<string, number>();
    const planned = new Map<string, number>();
    const picks: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const picked = pickBalancedSection(sections, withPlannedPicks(fills, planned))!;
      picks.push(picked.id);
      planned.set(picked.id, (planned.get(picked.id) ?? 0) + 1);
    }
    expect(picks).toEqual(['sec-a', 'sec-b', 'sec-a', 'sec-b']);
  });

  it('still prefers the DB-emptiest section once planned picks even out', () => {
    const fills = new Map([
      ['sec-a', 30],
      ['sec-b', 2],
    ]);
    const planned = new Map([
      ['sec-b', 1],
    ]);
    // Benjamin: 2 DB + 1 planned = 3; Aguinaldo: 30 — Benjamin wins despite
    // carrying a planned pick.
    expect(pickBalancedSection(sections, withPlannedPicks(fills, planned))?.id).toBe('sec-b');
  });

  it('does not mutate the inputs (a dry run can rebuild the merge)', () => {
    const fills = new Map([['sec-a', 1]]);
    const planned = new Map([['sec-a', 2]]);
    const merged = withPlannedPicks(fills, planned);
    expect(merged.get('sec-a')).toBe(3);
    expect(fills.get('sec-a')).toBe(1);
    expect(planned.get('sec-a')).toBe(2);
  });
});
