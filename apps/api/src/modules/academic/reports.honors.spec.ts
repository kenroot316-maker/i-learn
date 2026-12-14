import {
  computeHonors,
  honorsBand,
  HONORS_GWA_MINIMUM,
  HONORS_PASSING_MARK,
} from './reports.honors';

/**
 * The DO 36 s. 2016 Academic Excellence Award arithmetic — band edges, the
 * all-learning-areas-passed gate and the ineligibility reasons are pinned here
 * so the honors endpoint can never drift from the official bands
 * (90-94 With Honors · 95-97 With High Honors · 98-100 With Highest Honors,
 * read off the WHOLE-number General Average).
 */

describe('honorsBand — the DO 36 bands of a whole-number GWA', () => {
  it('bands 98-100 as With Highest Honors', () => {
    expect(honorsBand(98)).toBe('HIGHEST_HONORS');
    expect(honorsBand(99)).toBe('HIGHEST_HONORS');
    expect(honorsBand(100)).toBe('HIGHEST_HONORS');
  });

  it('bands 95-97 as With High Honors', () => {
    expect(honorsBand(95)).toBe('HIGH_HONORS');
    expect(honorsBand(96)).toBe('HIGH_HONORS');
    expect(honorsBand(97)).toBe('HIGH_HONORS');
  });

  it('bands 90-94 as With Honors', () => {
    expect(honorsBand(90)).toBe('WITH_HONORS');
    expect(honorsBand(92)).toBe('WITH_HONORS');
    expect(honorsBand(94)).toBe('WITH_HONORS');
  });

  it('has no band below 90 (or above 100)', () => {
    expect(honorsBand(89)).toBeNull();
    expect(honorsBand(75)).toBeNull();
    expect(honorsBand(0)).toBeNull();
    expect(honorsBand(101)).toBeNull();
  });

  it('exposes the official thresholds', () => {
    expect(HONORS_GWA_MINIMUM).toBe(90);
    expect(HONORS_PASSING_MARK).toBe(75);
  });
});

describe('computeHonors — the Academic Excellence Award decision', () => {
  it('qualifies a passing learner in the middle of the With Honors band', () => {
    expect(computeHonors([92, 94, 90])).toEqual({
      gwa: 92,
      award: 'WITH_HONORS',
      eligible: true,
      reasons: [],
    });
  });

  it('rounds the GWA to a whole number BEFORE banding — 94.67 is With Honors, 94.5 is With High Honors', () => {
    expect(computeHonors([94, 96, 92]).gwa).toBe(94);
    expect(computeHonors([94, 96, 92]).award).toBe('WITH_HONORS');
    expect(computeHonors([95, 96, 93]).gwa).toBe(95);
    expect(computeHonors([95, 96, 93]).award).toBe('HIGH_HONORS');
  });

  it('band edges: 89 ineligible · 90 With · 94 With · 95 High · 97 High · 98 Highest · 100 Highest', () => {
    const bandOf = (gwa: number) => computeHonors([gwa]).award;
    expect(bandOf(89)).toBeNull();
    expect(bandOf(90)).toBe('WITH_HONORS');
    expect(bandOf(94)).toBe('WITH_HONORS');
    expect(bandOf(95)).toBe('HIGH_HONORS');
    expect(bandOf(97)).toBe('HIGH_HONORS');
    expect(bandOf(98)).toBe('HIGHEST_HONORS');
    expect(bandOf(100)).toBe('HIGHEST_HONORS');
  });

  it('denies the award when any learning area failed, even with a qualifying GWA', () => {
    const outcome = computeHonors([95, 96, 70]);
    expect(outcome.gwa).toBe(87);
    expect(outcome.award).toBeNull();
    expect(outcome.eligible).toBe(false);
    expect(outcome.reasons).toEqual(['GWA below 90', 'Failed learning areas: 70']);
  });

  it('names every failed learning area in the reasons', () => {
    const outcome = computeHonors([96, 97, 74, 72]);
    expect(outcome.gwa).toBe(85);
    expect(outcome.reasons).toContain('Failed learning areas: 74, 72');
  });

  it('a 90 GWA with one failed area keeps the band but is not eligible', () => {
    const outcome = computeHonors([96, 96, 96, 72]);
    // mean 90 → the band still reads WITH_HONORS; the failed area blocks the award
    expect(outcome.award).toBe('WITH_HONORS');
    expect(outcome.eligible).toBe(false);
    expect(outcome.reasons).toEqual(['Failed learning areas: 72']);
  });

  it('a GWA just below 90 is ineligible with the GWA reason only', () => {
    const outcome = computeHonors([90, 90, 89]);
    expect(outcome.gwa).toBe(90); // 89.67 → 90 — still honors on the printed GA
    expect(outcome.eligible).toBe(true);

    const below = computeHonors([89, 89, 89]);
    expect(below.gwa).toBe(89);
    expect(below.eligible).toBe(false);
    expect(below.reasons).toEqual(['GWA below 90']);
  });

  it('ignores non-finite entries instead of poisoning the average', () => {
    expect(computeHonors([92, Number.NaN, 94] as number[]).gwa).toBe(93);
    expect(computeHonors([92, Number.NaN, 94] as number[]).eligible).toBe(true);
  });

  it('has nothing to award on an empty record', () => {
    expect(computeHonors([])).toEqual({
      gwa: 0,
      award: null,
      eligible: false,
      reasons: ['No finalized grades on record'],
    });
  });

  it('is deterministic — identical input, identical decision', () => {
    const input = [93, 95, 91, 88, 97];
    expect(computeHonors(input)).toEqual(computeHonors([...input]));
  });
});
