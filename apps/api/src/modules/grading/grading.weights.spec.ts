import { SubjectWeightGroup } from '@prisma/client';
import {
  BASIC_ED_WEIGHTS,
  WEIGHT_GROUPS,
  mapehAverage,
  resolveWeightGroup,
  transmute,
  weightedInitial,
  weightedInitialGrouped,
} from './grading.transmutation';

/**
 * DO 8 s. 2015 §6 weight families + the MAPEH learning-area average — the pure
 * DepEd arithmetic behind the gradebook sheet, finalize and the report forms.
 * Every weight mix, the null-until-complete rule and the half-up rounding are
 * verified here so the service cannot drift from the official mixes.
 */

describe('WEIGHT_GROUPS — the three DO 8 s. 2015 §6 weight families', () => {
  it('carries the official mixes', () => {
    expect(WEIGHT_GROUPS[SubjectWeightGroup.LANG_AP_ESP]).toEqual({ WW: 0.3, PT: 0.5, QA: 0.2 });
    expect(WEIGHT_GROUPS[SubjectWeightGroup.SCI_MATH]).toEqual({ WW: 0.4, PT: 0.4, QA: 0.2 });
    expect(WEIGHT_GROUPS[SubjectWeightGroup.MAPEH_EPP_TLE]).toEqual({ WW: 0.2, PT: 0.6, QA: 0.2 });
  });

  it('each family sums to 1 — components share the whole grade', () => {
    for (const group of Object.values(SubjectWeightGroup)) {
      const mix = WEIGHT_GROUPS[group];
      const total = mix.WW + mix.PT + mix.QA;
      expect(total).toBeCloseTo(1, 10);
    }
  });

  it('BASIC_ED_WEIGHTS stays the Languages/AP/EsP mix (the historical default)', () => {
    expect(BASIC_ED_WEIGHTS).toBe(WEIGHT_GROUPS[SubjectWeightGroup.LANG_AP_ESP]);
  });
});

describe('resolveWeightGroup — the null fallback', () => {
  it('falls back to LANG_AP_ESP for subjects seeded before the column existed', () => {
    expect(resolveWeightGroup(null)).toBe(SubjectWeightGroup.LANG_AP_ESP);
    expect(resolveWeightGroup(undefined)).toBe(SubjectWeightGroup.LANG_AP_ESP);
  });

  it('passes known groups straight through', () => {
    expect(resolveWeightGroup(SubjectWeightGroup.LANG_AP_ESP)).toBe(SubjectWeightGroup.LANG_AP_ESP);
    expect(resolveWeightGroup(SubjectWeightGroup.SCI_MATH)).toBe(SubjectWeightGroup.SCI_MATH);
    expect(resolveWeightGroup(SubjectWeightGroup.MAPEH_EPP_TLE)).toBe(SubjectWeightGroup.MAPEH_EPP_TLE);
  });
});

describe('weightedInitialGrouped — the family actually changes the arithmetic', () => {
  const parts = { WW: 80, PT: 90, QA: 70 };

  it('Languages/AP/EsP: 80·30 + 90·50 + 70·20 = 83.00', () => {
    expect(weightedInitialGrouped(parts, SubjectWeightGroup.LANG_AP_ESP).initial).toBe(83);
  });

  it('Science & Math: 80·40 + 90·40 + 70·20 = 82.00 — lower than the language mix on the same scores', () => {
    expect(weightedInitialGrouped(parts, SubjectWeightGroup.SCI_MATH).initial).toBe(82);
  });

  it('MAPEH/EPP/TLE: 80·20 + 90·60 + 70·20 = 84.00 — performance tasks weigh heaviest', () => {
    expect(weightedInitialGrouped(parts, SubjectWeightGroup.MAPEH_EPP_TLE).initial).toBe(84);
  });

  it('a null weight group resolves to the default family', () => {
    expect(weightedInitialGrouped(parts, null).initial).toBe(83);
  });

  it('rounds half-up to 2 decimals like every DepEd number in the gradebook', () => {
    // 0.4·33.335 + 0.4·66.665 + 0.2·50 = 13.334 + 26.666 + 10 = 50.00 exactly
    expect(
      weightedInitialGrouped({ WW: 33.335, PT: 66.665, QA: 50 }, SubjectWeightGroup.SCI_MATH)
        .initial,
    ).toBe(50);
  });

  it('keeps the DO 8 completeness rule: a missing component leaves no initial grade', () => {
    const outcome = weightedInitialGrouped({ WW: 80, PT: null, QA: 70 }, SubjectWeightGroup.MAPEH_EPP_TLE);
    expect(outcome.initial).toBeNull();
    expect(outcome.missing).toEqual(['PT']);
    expect(outcome.parts).toEqual({ WW: 80, PT: null, QA: 70 });
  });

  it('feeds the transmutation table: MAPEH mix 85.8 initial → 91 transmuted', () => {
    const weighted = weightedInitialGrouped(
      { WW: 85, PT: 88, QA: 80 },
      SubjectWeightGroup.MAPEH_EPP_TLE,
    );
    expect(weighted.initial).toBe(85.8);
    expect(transmute(weighted.initial as number).transmuted).toBe(91);
  });
});

describe('weightedInitial — the historical alias', () => {
  it('behaves exactly like the grouped form on the default family', () => {
    const parts = { WW: 76.5, PT: 84.25, QA: 61 };
    expect(weightedInitial(parts)).toEqual(
      weightedInitialGrouped(parts, SubjectWeightGroup.LANG_AP_ESP),
    );
  });

  it('still mixes 30/50/20 (reports.promotion fallback depends on this)', () => {
    expect(weightedInitial({ WW: 80, PT: 90, QA: 70 }).initial).toBe(83);
  });
});

describe('mapehAverage — the MAPEH learning-area grade', () => {
  it('averages the four component transmuted grades', () => {
    expect(mapehAverage([92, 88, 90, 85])).toEqual({ average: 88.75, missing: [] });
  });

  it('rounds half-up to 2 decimals (90.125 → 90.13)', () => {
    expect(mapehAverage([90, 90, 90, 90.5]).average).toBe(90.13);
  });

  it('is null until EVERY component is present — one missing Music grade blocks the area', () => {
    const outcome = mapehAverage([92, null, 90, 85]);
    expect(outcome.average).toBeNull();
    expect(outcome.missing).toEqual(['1']);
  });

  it('reports every missing position when the family is ungraded', () => {
    expect(mapehAverage([null, null, null, null])).toEqual({
      average: null,
      missing: ['0', '1', '2', '3'],
    });
  });

  it('treats non-finite values as missing instead of poisoning the average', () => {
    expect(mapehAverage([92, Number.NaN, 88, 90])).toEqual({ average: null, missing: ['1'] });
  });

  it('an empty family has nothing to average and nothing missing', () => {
    expect(mapehAverage([])).toEqual({ average: null, missing: [] });
  });

  it('averages on the report-card scale without re-transmuting (74 floor stays 74-scaled)', () => {
    // 74 (a transmuted floor) drags the area down but never below the floor band.
    const outcome = mapehAverage([74, 100, 88, 92]);
    expect(outcome.average).toBe(88.5);
    expect(outcome.average).toBeGreaterThanOrEqual(74);
  });
});
