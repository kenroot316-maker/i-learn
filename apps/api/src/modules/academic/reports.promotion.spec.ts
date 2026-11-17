import { AcademicLevelType, GradeComponent } from '@prisma/client';
import {
  gwaOf,
  promotionDecision,
  quarterlyGrade,
  remarkFor,
  repetitionRate,
  type GradeLikeRow,
} from './reports.promotion';

/**
 * Pure arithmetic for the DepEd report forms, against seeded-shape fixtures —
 * Maria Santos' Q1 Mathematics 7 grades are exactly these numbers in the demo
 * tenant (WW 85, PT 90, QA 88, FINAL raw 87.7 → transmuted 92).
 */

const basicEd = AcademicLevelType.JHS;
const college = AcademicLevelType.COLLEGE;

function row(
  component: GradeComponent,
  rawScore: number | null,
  baseScore: number | null,
  transmuted: number | null = null,
  remarks: string | null = null,
): GradeLikeRow {
  return { component, rawScore, baseScore, transmuted, remarks };
}

describe('promotionDecision — DepEd DO 8 s. 2015 promotion rule', () => {
  it('promotes a learner with zero failures', () => {
    expect(promotionDecision(0, false)).toBe('Promoted');
  });

  it('promotes with one failed learning area', () => {
    expect(promotionDecision(1, false)).toBe('Promoted');
  });

  it('promotes with two failed learning areas (the DepEd cutoff)', () => {
    expect(promotionDecision(2, false)).toBe('Promoted');
  });

  it('retains from the third failure onward', () => {
    expect(promotionDecision(3, false)).toBe('Retained');
    expect(promotionDecision(8, false)).toBe('Retained');
  });

  it('never judges a learner whose record is incomplete', () => {
    expect(promotionDecision(0, true)).toBe('Incomplete');
    expect(promotionDecision(4, true)).toBe('Incomplete');
  });
});

describe('repetitionRate — SF6 per-section rollup', () => {
  it('is the retained share of the enrollment, 2 decimals', () => {
    expect(repetitionRate(1, 40)).toBe(2.5);
    expect(repetitionRate(1, 3)).toBe(33.33);
  });

  it('is zero when nobody was retained', () => {
    expect(repetitionRate(0, 40)).toBe(0);
  });

  it('has no rate for an empty section', () => {
    expect(repetitionRate(0, 0)).toBeNull();
  });
});

describe('quarterlyGrade — the SF9 report-card grade of one learning area', () => {
  it('uses the stored transmuted FINAL as-is (never recomputed)', () => {
    // Maria Santos · Mathematics 7 · Q1 2026-2027 — exactly the seeded rows.
    const rows = [
      row(GradeComponent.WW, 85, 100),
      row(GradeComponent.PT, 90, 100),
      row(GradeComponent.QA, 88, 100),
      row(GradeComponent.FINAL, 87.7, 100, 92, 'Passed'),
    ];
    expect(quarterlyGrade(basicEd, rows)).toEqual({
      quarterly: 92,
      remarks: 'Passed',
      source: 'FINAL',
    });
  });

  it('falls back to initial→transmute ONLY when the FINAL has no stored value and all components are complete', () => {
    // Same component scores without a stored FINAL: initial 88.10 → transmuted 92.
    const rows = [
      row(GradeComponent.WW, 85, 100),
      row(GradeComponent.PT, 90, 100),
      row(GradeComponent.QA, 88, 100),
    ];
    expect(quarterlyGrade(basicEd, rows)).toEqual({
      quarterly: 92,
      remarks: 'Passed',
      source: 'COMPUTED',
    });
  });

  it('keeps a stored remark even when the value had to be computed', () => {
    const rows = [
      row(GradeComponent.WW, 85, 100),
      row(GradeComponent.PT, 90, 100),
      row(GradeComponent.QA, 88, 100),
      row(GradeComponent.FINAL, null, null, null, 'Passed'),
    ];
    expect(quarterlyGrade(basicEd, rows)).toEqual({
      quarterly: 92,
      remarks: 'Passed',
      source: 'COMPUTED',
    });
  });

  it('reports a partially marked sheet as incomplete (no quarterly grade)', () => {
    const rows = [row(GradeComponent.WW, 85, 100), row(GradeComponent.PT, 90, 100)];
    expect(quarterlyGrade(basicEd, rows)).toEqual({
      quarterly: null,
      remarks: null,
      source: null,
    });
  });

  it('marks a below-60 sheet as 74 / Failed through the official table', () => {
    const rows = [
      row(GradeComponent.WW, 40, 100),
      row(GradeComponent.PT, 40, 100),
      row(GradeComponent.QA, 40, 100),
      row(GradeComponent.FINAL, 40, 100, 74, 'Failed'),
    ];
    const result = quarterlyGrade(basicEd, rows);
    expect(result.quarterly).toBe(74);
    expect(result.remarks).toBe('Failed');
  });

  it('reports College on the FINAL percentage with its stored CHED equivalent', () => {
    // Angel Reyes · IT-101 · S1 2026-2027 — the seeded College FINAL.
    const rows = [row(GradeComponent.FINAL, 92, 100, null, '1.50 — Very Good')];
    expect(quarterlyGrade(college, rows)).toEqual({
      quarterly: 92,
      remarks: '1.50 — Very Good',
      source: 'FINAL',
    });
  });

  it('derives a percentage for a College FINAL stored without one', () => {
    const rows = [row(GradeComponent.FINAL, 40, 50)];
    const result = quarterlyGrade(college, rows);
    expect(result.quarterly).toBe(80);
    expect(result.remarks).toBe('Passed');
  });
});

describe('remarkFor — Passed/Failed strictly against the 75 passing mark', () => {
  it('passes at 75 and fails at 74', () => {
    expect(remarkFor(75)).toBe('Passed');
    expect(remarkFor(74)).toBe('Failed');
  });
});

describe('gwaOf — General weighted average, the grading service rounding', () => {
  it('averages only the grades that exist', () => {
    // Maria Santos Q1 2026-2027: Mathematics 7 → 92, Science 7 → 95 ⇒ 93.5.
    expect(gwaOf([92, 95])).toBe(93.5);
    expect(gwaOf([92, null, 95])).toBe(93.5);
  });

  it('rounds half-up to 2 decimals like the grading service', () => {
    expect(gwaOf([91, 92, 92])).toBe(91.67);
    expect(gwaOf([92, 93])).toBe(92.5);
  });

  it('has no average without grades', () => {
    expect(gwaOf([])).toBeNull();
    expect(gwaOf([null, null])).toBeNull();
  });
});
