import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import {
  assertBulkCap,
  assertFinanceCalendarDay,
  assertBulkScopeFields,
  assertReissueScope,
  assertVoidable,
  filterOwnedRefunds,
  paymentHistoryCursorFilter,
  ownedAllocationAmounts,
  BULK_ASSESSMENT_CAP,
  pickBulkTargets,
  round2,
  settledTotal,
  summarizeCollectionsCash,
  summarizeCollectionsByMethod,
} from './finance.rules';

/**
 * The finance rules are pure on purpose — these specs pin the void/reissue
 * state machine (H5), the settled-money exclusion that every balance leans on,
 * and the bulk-assessment (H6) scope resolution, without touching Prisma.
 */

describe('filterOwnedRefunds — receipt/student ownership', () => {
  it('keeps only refunds belonging to the original receipt student', () => {
    const owned = { id: 'r1', studentId: 'student_a', payment: { studentId: 'student_a' } };
    const mismatched = { id: 'r2', studentId: 'student_b', payment: { studentId: 'student_a' } };
    expect(filterOwnedRefunds([owned, mismatched])).toEqual([owned]);
  });

  it('is empty-safe', () => {
    expect(filterOwnedRefunds([])).toEqual([]);
  });
});

describe('summarizeCollectionsByMethod — net cash by tender', () => {
  it('subtracts refunds from the original tender method without hiding gross receipts', () => {
    expect(summarizeCollectionsByMethod(
      [
        { amount: 1000, method: 'CASH' },
        { amount: 500, method: 'GCASH' },
      ],
      [
        { amount: 300, method: 'CASH' },
        { amount: 700, method: 'BANK_TRANSFER' },
      ],
    )).toEqual({
      grossByMethod: { CASH: 1000, GCASH: 500 },
      refundedByMethod: { CASH: 300, BANK_TRANSFER: 700 },
      netByMethod: { CASH: 700, GCASH: 500, BANK_TRANSFER: -700 },
    });
  });
});

describe('assertVoidable — the void state machine (H5)', () => {
  it('lets a CONFIRMED payment void', () => {
    expect(() => assertVoidable(PaymentStatus.CONFIRMED)).not.toThrow();
  });

  it('refuses every other status with 409', () => {
    for (const status of [
      PaymentStatus.PENDING,
      PaymentStatus.REFUNDED,
      PaymentStatus.VOIDED,
    ] as const) {
      try {
        assertVoidable(status);
        fail(`expected ${status} to throw`);
      } catch (e) {
        expect(e).toBeInstanceOf(ConflictException);
        expect((e as ConflictException).message).toContain(status.toLowerCase());
      }
    }
  });

  it('never allows a pending payment to void — it was never money', () => {
    expect(() => assertVoidable(PaymentStatus.PENDING)).toThrow(ConflictException);
  });

  it('never re-voids a VOIDED payment', () => {
    expect(() => assertVoidable(PaymentStatus.VOIDED)).toThrow(/already|voided/i);
  });
});

describe('assertReissueScope — replacement receipt ownership', () => {
  it('allows a replacement to retain the original student and assessment scope', () => {
    expect(() => assertReissueScope(
      { studentId: 'student_a', assessmentId: 'assessment_a' },
      { studentId: 'student_a', assessmentId: 'assessment_a' },
    )).not.toThrow();
  });

  it('allows account-level receipts to remain account-level', () => {
    expect(() => assertReissueScope(
      { studentId: 'student_a', assessmentId: null },
      { studentId: 'student_a', assessmentId: null },
    )).not.toThrow();
  });

  it('rejects moving a voided receipt to a different student account', () => {
    expect(() => assertReissueScope(
      { studentId: 'student_a', assessmentId: null },
      { studentId: 'student_b', assessmentId: null },
    )).toThrow(ConflictException);
    expect(() => assertReissueScope(
      { studentId: 'student_a', assessmentId: null },
      { studentId: 'student_b', assessmentId: null },
    )).toThrow(/original student account/i);
  });

  it('rejects changing the original assessment allocation scope', () => {
    expect(() => assertReissueScope(
      { studentId: 'student_a', assessmentId: 'assessment_old' },
      { studentId: 'student_a', assessmentId: 'assessment_new' },
    )).toThrow(/original assessment scope/i);
  });
});

describe('settledTotal — what counts against a balance', () => {
  it('sums CONFIRMED payments only, rounded to centavos', () => {
    expect(
      settledTotal([
        { amount: 1000.5, status: PaymentStatus.CONFIRMED },
        { amount: 250.253, status: PaymentStatus.CONFIRMED },
      ]),
    ).toBe(1250.75);
  });

  it('excludes PENDING — not money yet', () => {
    expect(settledTotal([{ amount: 500, status: PaymentStatus.PENDING }])).toBe(0);
  });

  it('excludes REFUNDED — the money was handed back', () => {
    expect(
      settledTotal([
        { amount: 500, status: PaymentStatus.CONFIRMED },
        { amount: 500, status: PaymentStatus.REFUNDED },
      ]),
    ).toBe(500);
  });

  it('excludes VOIDED — a voided OR stops reducing what the student owes (H5)', () => {
    expect(
      settledTotal([
        { amount: 3000, status: PaymentStatus.CONFIRMED },
        { amount: 1200, status: PaymentStatus.VOIDED },
      ]),
    ).toBe(3000);
  });

  it('is empty-safe', () => {
    expect(settledTotal([])).toBe(0);
  });
});

describe('pickBulkTargets — bulk assessment resolution (H6)', () => {
  it('charges every enrolled student who has no assessment yet, in order', () => {
    const { targets, skipped } = pickBulkTargets(['s1', 's2', 's3'], []);
    expect(targets).toEqual(['s1', 's2', 's3']);
    expect(skipped).toBe(0);
  });

  it('skips students who already carry an assessment for the year', () => {
    const { targets, skipped } = pickBulkTargets(['s1', 's2', 's3'], ['s2']);
    expect(targets).toEqual(['s1', 's3']);
    expect(skipped).toBe(1);
  });

  it('never duplicates a student who appears twice in the enrollment list', () => {
    const { targets, skipped } = pickBulkTargets(['s1', 's1', 's2'], []);
    expect(targets).toEqual(['s1', 's2']);
    expect(skipped).toBe(0);
  });

  it('a duplicate that is also already-assessed counts as skipped exactly once', () => {
    const { targets, skipped } = pickBulkTargets(['s1', 's1'], ['s1']);
    expect(targets).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('skips every student when the year is already fully assessed', () => {
    const { targets, skipped } = pickBulkTargets(['s1', 's2'], ['s1', 's2']);
    expect(targets).toEqual([]);
    expect(skipped).toBe(2);
  });
});

describe('assertBulkCap — the runaway-sweep guard', () => {
  it('allows a target set at the cap', () => {
    expect(() => assertBulkCap(BULK_ASSESSMENT_CAP)).not.toThrow();
  });

  it('throws 400 past the cap, naming the size and the limit', () => {
    try {
      assertBulkCap(BULK_ASSESSMENT_CAP + 1);
      fail('expected over-cap run to throw');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const message = (e as BadRequestException).message;
      expect(message).toContain(String(BULK_ASSESSMENT_CAP + 1));
      expect(message).toContain(String(BULK_ASSESSMENT_CAP));
    }
  });
});

describe('assertBulkScopeFields — scope-conditional payload validation', () => {
  it('SECTION needs a sectionId', () => {
    expect(() => assertBulkScopeFields('SECTION', 'sec_1')).not.toThrow();
    expect(() => assertBulkScopeFields('SECTION')).toThrow(BadRequestException);
    expect(() => assertBulkScopeFields('SECTION')).toThrow(/sectionId is required/);
  });

  it('GRADE_LEVEL needs a gradeLevel', () => {
    expect(() => assertBulkScopeFields('GRADE_LEVEL', undefined, 'G7')).not.toThrow();
    expect(() => assertBulkScopeFields('GRADE_LEVEL')).toThrow(/gradeLevel is required/);
  });

  it('rejects cross-scope fields — a typo must not silently charge the wrong students', () => {
    expect(() => assertBulkScopeFields('SECTION', 'sec_1', 'G7')).toThrow(
      /gradeLevel only applies/,
    );
    expect(() => assertBulkScopeFields('GRADE_LEVEL', 'sec_1', 'G7')).toThrow(
      /sectionId only applies/,
    );
  });

  it('rejects an unknown scope outright', () => {
    expect(() => assertBulkScopeFields('CAMPUS')).toThrow(BadRequestException);
  });
});


describe('round2 — centavo-safe monetary rounding', () => {
  it('rounds common binary floating-point half-cent values upward', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(10.105)).toBe(10.11);
  });

  it('does not round a value below the half-cent boundary upward', () => {
    expect(round2(1.004)).toBe(1);
    expect(round2(2.674)).toBe(2.67);
  });
});

describe('summarizeCollectionsCash — dated gross receipts and refunds', () => {
  it('keeps original receipts gross and subtracts refunds as separate cash outflows', () => {
    const result = summarizeCollectionsCash(
      [
        { amount: 1000, method: 'CASH' },
        { amount: 250.25, method: 'GCASH' },
      ],
      [{ amount: 1000 }],
    );
    expect(result).toEqual({
      grossAmount: 1250.25,
      refundedAmount: 1000,
      netAmount: 250.25,
      receiptCount: 2,
      refundCount: 1,
      byMethod: { CASH: 1000, GCASH: 250.25 },
    });
  });

  it('keeps a later refund on its own business day instead of rewriting the receipt day', () => {
    const receiptDay = summarizeCollectionsCash(
      [{ amount: 5000, method: 'CASH' }],
      [],
    );
    const refundDay = summarizeCollectionsCash(
      [],
      [{ amount: 5000 }],
    );

    expect(receiptDay).toMatchObject({ grossAmount: 5000, refundedAmount: 0, netAmount: 5000, receiptCount: 1 });
    expect(refundDay).toMatchObject({ grossAmount: 0, refundedAmount: 5000, netAmount: -5000, receiptCount: 0, refundCount: 1 });
  });

  it('rounds each total to centavos and supports refund-only business days', () => {
    expect(summarizeCollectionsCash([], [{ amount: 10.105 }])).toEqual({
      grossAmount: 0,
      refundedAmount: 10.11,
      netAmount: -10.11,
      receiptCount: 0,
      refundCount: 1,
      byMethod: {},
    });
  });
});


describe('paymentHistoryCursorFilter — stable descending keyset pagination', () => {
  it('includes older timestamps and lower IDs at the exact timestamp boundary', () => {
    const paidAt = new Date('2026-11-21T03:04:05.123Z');
    expect(paymentHistoryCursorFilter(paidAt, 'receipt_20')).toEqual({
      OR: [
        { paidAt: { lt: paidAt } },
        { paidAt, id: { lt: 'receipt_20' } },
      ],
    });
  });

  it('uses strict comparisons so the cursor row cannot repeat', () => {
    const filter = paymentHistoryCursorFilter(new Date('2026-11-21T03:04:05.123Z'), 'receipt_20');
    expect(filter.OR[0]).toHaveProperty('paidAt.lt');
    expect(filter.OR[1]).toHaveProperty('id.lt', 'receipt_20');
    expect(filter.OR[1]).not.toHaveProperty('id.lte');
  });
});


describe('assertFinanceCalendarDay — strict report dates', () => {
  it.each(['2026-02-28', '2024-02-29', '2000-01-01'])('accepts valid date %s', (value) => {
    expect(() => assertFinanceCalendarDay(value)).not.toThrow();
  });

  it.each(['2026-02-29', '2026-02-31', '2026-13-01', '26-02-01', '2026-2-01'])(
    'rejects impossible or malformed date %s',
    (value) => {
      expect(() => assertFinanceCalendarDay(value)).toThrow(BadRequestException);
    },
  );
});


describe('ownedAllocationAmounts — finance ledger ownership', () => {
  it('counts only allocations against the receipt student own assessments', () => {
    expect(ownedAllocationAmounts([
      { amount: 100, assessmentItem: { assessment: { studentId: 'student_a' } } },
      { amount: 250, assessmentItem: { assessment: { studentId: 'student_b' } } },
      { amount: 50, assessmentItem: { assessment: { studentId: 'student_a' } } },
    ], 'student_a')).toEqual([100, 50]);
  });

  it('returns no allocation credit for another student or an empty list', () => {
    expect(ownedAllocationAmounts([
      { amount: 100, assessmentItem: { assessment: { studentId: 'student_b' } } },
    ], 'student_a')).toEqual([]);
    expect(ownedAllocationAmounts([], 'student_a')).toEqual([]);
  });
});
