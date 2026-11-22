import { PaymentStatus, Role } from '@prisma/client';
import {
  allocationsForStudentAssessmentItems,
  computeFifoAllocations,
  computeOutstandingBalance,
  effectivePaidByAssessment,
  computeCampusReceivables,
  computeCampusReceivablesFromItems,
  includeLegacyPaidByAssessment,
  CoverageRow,
  effectiveCoverageByItem,
  effectiveCoverageFromDb,
  allocateConfirmedPayment,
  applyLegacyPaymentsToStatementItems,
  remainingPaymentCredit,
  existingAllocationCoverage,
  ownedAllocationAmounts,
  statementUnallocatedCredit,
  outstandingByAssessment,
  assertStatementAccess,
} from './finance.allocations';

/**
 * The allocation engine is pure on purpose — these specs pin the FIFO split
 * (exact, partial, overpay) and the status-based coverage recompute (a voided
 * or refunded receipt stops covering its fee lines without any row surgery),
 * without touching Prisma. The DB helpers in finance.allocations.ts are thin
 * adapters over these two functions: what the specs prove is what production
 * runs (same discipline as finance.rules.spec.ts).
 */

describe('existingAllocationCoverage — retry safety', () => {
  it('reserves prior fee-line coverage and only exposes the unallocated remainder', () => {
    const result = existingAllocationCoverage(
      [
        { assessmentItemId: 'item-a', amount: 300 },
        { assessmentItemId: 'item-a', amount: 100 },
        { assessmentItemId: 'item-b', amount: 250 },
      ],
      1000,
    );
    expect(result.coverage).toEqual(new Map([
      ['item-a', 400],
      ['item-b', 250],
    ]));
    expect(result.remainingAmount).toBe(250);
  });

  it('does not allocate more when all of a receipt is already represented', () => {
    const result = existingAllocationCoverage(
      [{ assessmentItemId: 'item-a', amount: 700 }],
      700,
    );
    expect(result.remainingAmount).toBe(0);
  });

  it('counts malformed rows against the receipt total without attributing them to a foreign fee item', () => {
    const result = existingAllocationCoverage(
      [{ assessmentItemId: 'owned-item', amount: 300 }],
      1000,
      [300, 200],
    );
    expect(result.coverage).toEqual(new Map([['owned-item', 300]]));
    expect(result.remainingAmount).toBe(500);
  });
});

describe('statementUnallocatedCredit — reversed receipts are not available credit', () => {
  it('shows only the confirmed receipt remainder as credit', () => {
    expect(statementUnallocatedCredit(PaymentStatus.CONFIRMED, 1000, [600])).toBe(400);
  });

  it.each([PaymentStatus.PENDING, PaymentStatus.REFUNDED, PaymentStatus.VOIDED])(
    'does not expose %s receipt remainder as credit',
    (status) => {
      expect(statementUnallocatedCredit(status, 1000, [600])).toBe(0);
    },
  );

  it('does not create a negative credit when legacy allocations exceed the receipt', () => {
    expect(statementUnallocatedCredit(PaymentStatus.CONFIRMED, 500, [300, 250])).toBe(0);
  });
});

/** Fixture: three fee lines in allocation (creation) order. */
const ITEMS = [
  { id: 'item_tuition', amount: 3000 },
  { id: 'item_misc', amount: 2000 },
  { id: 'item_lab', amount: 2000 },
];

const NO_COVERAGE = new Map<string, number>();

describe('computeOutstandingBalance — payment validation', () => {
  const assessments = [
    { id: 'ay_2025', items: [{ id: 'a_old', name: 'Old fee', amount: 2000 }] },
    { id: 'ay_2026', items: [{ id: 'a_new', name: 'New fee', amount: 3000 }] },
  ];

  it('subtracts FIFO allocations from the correct assessment and account total', () => {
    const allocations = [
      {
        assessmentItemId: 'a_old',
        amount: 1000,
        paymentStatus: PaymentStatus.CONFIRMED,
      },
      {
        assessmentItemId: 'a_new',
        amount: 500,
        paymentStatus: PaymentStatus.CONFIRMED,
      },
    ];
    expect(computeOutstandingBalance(assessments, allocations, [], 'ay_2025')).toBe(1000);
    expect(computeOutstandingBalance(assessments, allocations, [])).toBe(3500);
  });

  it('preserves legacy linked receipts and only nets unlinked legacy credit account-wide', () => {
    const legacy = [
      { id: 'legacy_linked', assessmentId: 'ay_2025', amount: 400, paidAt: '2026-01-01T00:00:00.000Z' },
      { id: 'legacy_credit', assessmentId: null, amount: 250, paidAt: '2026-01-02T00:00:00.000Z' },
    ];
    expect(computeOutstandingBalance(assessments, [], legacy, 'ay_2025')).toBe(1600);
    expect(computeOutstandingBalance(assessments, [], legacy)).toBe(4350);
  });

  it('clamps over-covered fee lines independently when validating a payment', () => {
    expect(computeOutstandingBalance(
      [{
        id: 'ay_2025',
        items: [
          { id: 'tuition', name: 'Tuition', amount: 100 },
          { id: 'laboratory', name: 'Laboratory', amount: 100 },
        ],
      }],
      [{
        assessmentItemId: 'tuition',
        amount: 150,
        paymentStatus: PaymentStatus.CONFIRMED,
      }],
      [],
      'ay_2025',
    )).toBe(100);
  });

  it('does not count pending, refunded, or voided allocation rows as settled', () => {
    const allocations = [
      { assessmentItemId: 'a_old', amount: 300, paymentStatus: PaymentStatus.PENDING },
      { assessmentItemId: 'a_old', amount: 400, paymentStatus: PaymentStatus.REFUNDED },
      { assessmentItemId: 'a_old', amount: 500, paymentStatus: PaymentStatus.VOIDED },
    ];
    expect(computeOutstandingBalance(assessments, allocations, [], 'ay_2025')).toBe(2000);
  });
});

describe('effectivePaidByAssessment — FIFO receivables attribution', () => {
  it('attributes one confirmed payment to every assessment its fee items cover', () => {
    const paid = effectivePaidByAssessment([
      {
        assessmentId: 'ay_2025',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 10000,
        paymentStatus: PaymentStatus.CONFIRMED,
      },
      {
        assessmentId: 'ay_2026',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 2000,
        paymentStatus: PaymentStatus.CONFIRMED,
      },
    ]);
    expect(paid.get('ay_2025')).toBe(10000);
    expect(paid.get('ay_2026')).toBe(2000);
  });

  it('ignores pending, refunded, voided, and cross-student allocations', () => {
    const paid = effectivePaidByAssessment([
      {
        assessmentId: 'ay_2025',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 100,
        paymentStatus: PaymentStatus.PENDING,
      },
      {
        assessmentId: 'ay_2025',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 200,
        paymentStatus: PaymentStatus.REFUNDED,
      },
      {
        assessmentId: 'ay_2025',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 300,
        paymentStatus: PaymentStatus.VOIDED,
      },
      {
        assessmentId: 'ay_2025',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_b',
        amount: 9000,
        paymentStatus: PaymentStatus.CONFIRMED,
      },
    ]);
    expect(paid.size).toBe(0);
  });
});

describe('computeCampusReceivables — campus overview balance', () => {
  it('does not net one student credit against another student debt', () => {
    expect(computeCampusReceivables(
      [
        { id: 'assessment_a', total: 1000, studentId: 'student_a' },
        { id: 'assessment_b', total: 800, studentId: 'student_b' },
      ],
      [{
        assessmentId: 'assessment_a',
        assessmentStudentId: 'student_a',
        paymentStudentId: 'student_a',
        amount: 1500,
        paymentStatus: PaymentStatus.CONFIRMED,
      }],
      [],
    )).toBe(800);
  });

  it('includes same-student legacy payments and ignores foreign legacy receipts', () => {
    expect(computeCampusReceivables(
      [{ id: 'assessment_a', total: 1000, studentId: 'student_a' }],
      [],
      [
        { assessmentId: 'assessment_a', assessmentStudentId: 'student_a', paymentStudentId: 'student_a', amount: 300 },
        { assessmentId: 'assessment_a', assessmentStudentId: 'student_a', paymentStudentId: 'student_b', amount: 900 },
      ],
    )).toBe(700);
  });

  it('nets unlinked legacy account credits only against the same student receivables', () => {
    expect(computeCampusReceivables(
      [
        { id: 'assessment_a1', total: 1000, studentId: 'student_a' },
        { id: 'assessment_a2', total: 500, studentId: 'student_a' },
        { id: 'assessment_b', total: 800, studentId: 'student_b' },
      ],
      [],
      [],
      [
        { studentId: 'student_a', amount: 1200 },
        { studentId: 'student_b', amount: 100 },
      ],
    )).toBe(1000);
  });

  it('does not let excess account credit create negative campus receivables', () => {
    expect(computeCampusReceivables(
      [{ id: 'assessment_a', total: 1000, studentId: 'student_a' }],
      [],
      [],
      [{ studentId: 'student_a', amount: 2500 }],
    )).toBe(0);
  });
});

describe('includeLegacyPaidByAssessment — legacy receipt compatibility', () => {
  it('adds only directly linked legacy receipts owned by the assessment student', () => {
    const allocated = new Map([['ay_2025', 1000]]);
    const paid = includeLegacyPaidByAssessment(allocated, [
      { assessmentId: 'ay_2025', assessmentStudentId: 'student_a', paymentStudentId: 'student_a', amount: 500 },
      { assessmentId: 'ay_2026', assessmentStudentId: 'student_a', paymentStudentId: 'student_a', amount: 250 },
      { assessmentId: 'ay_2025', assessmentStudentId: 'student_a', paymentStudentId: 'student_b', amount: 9000 },
    ]);
    expect(paid.get('ay_2025')).toBe(1500);
    expect(paid.get('ay_2026')).toBe(250);
  });
});

describe('allocationsForStudentAssessmentItems — statement ownership', () => {
  it('excludes fee allocations that do not belong to the statement student', () => {
    const allocations = [
      { assessmentItemId: 'student_a_tuition', amount: 1200 },
      { assessmentItemId: 'student_b_tuition', amount: 9000 },
    ];
    const ownItems = new Set(['student_a_tuition']);

    expect(allocationsForStudentAssessmentItems(allocations, ownItems)).toEqual([
      { assessmentItemId: 'student_a_tuition', amount: 1200 },
    ]);
  });

  it('returns no allocations when the student has no assessment items', () => {
    expect(
      allocationsForStudentAssessmentItems(
        [{ assessmentItemId: 'foreign_item', amount: 500 }],
        new Set<string>(),
      ),
    ).toEqual([]);
  });
});

describe('computeFifoAllocations — the FIFO split', () => {
  it('splits a payment across fee lines in order, oldest first', () => {
    // The canonical ₱5,000 receipt: tuition fills to the cap, the rest rolls
    // into the next line.
    const { allocations, unallocated } = computeFifoAllocations(
      [{ id: 'tuition', amount: 3000 }, { id: 'misc', amount: 2000 }],
      NO_COVERAGE,
      5000,
    );
    expect(allocations).toEqual([
      { assessmentItemId: 'tuition', amount: 3000 },
      { assessmentItemId: 'misc', amount: 2000 },
    ]);
    expect(unallocated).toBe(0);
  });

  it('partially covers the first item before moving on', () => {
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, NO_COVERAGE, 1200);
    expect(allocations).toEqual([{ assessmentItemId: 'item_tuition', amount: 1200 }]);
    expect(unallocated).toBe(0);
  });

  it('resumes at the first uncovered line on the next payment', () => {
    // First payment covered 1200 of tuition; the next fills tuition, then misc.
    const covered = new Map([['item_tuition', 1200]]);
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, covered, 4500);
    expect(allocations).toEqual([
      { assessmentItemId: 'item_tuition', amount: 1800 },
      { assessmentItemId: 'item_misc', amount: 2000 },
      { assessmentItemId: 'item_lab', amount: 700 },
    ]);
    expect(unallocated).toBe(0);
  });

  it('keeps an overpayment remainder unallocated as credit/advance', () => {
    const { allocations, unallocated } = computeFifoAllocations(
      [{ id: 'tuition', amount: 3000 }, { id: 'misc', amount: 2000 }],
      NO_COVERAGE,
      6000,
    );
    expect(allocations).toEqual([
      { assessmentItemId: 'tuition', amount: 3000 },
      { assessmentItemId: 'misc', amount: 2000 },
    ]);
    expect(unallocated).toBe(1000);
  });

  it('never allocates more than the payment amount', () => {
    const total = ITEMS.reduce((s, i) => s + i.amount, 0);
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, NO_COVERAGE, total);
    expect(allocations.reduce((s, a) => s + a.amount, 0)).toBe(total);
    expect(unallocated).toBe(0);
  });

  it('skips items already fully covered by prior CONFIRMED payments', () => {
    const covered = new Map([
      ['item_tuition', 3000],
      ['item_misc', 2000],
    ]);
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, covered, 2500);
    expect(allocations).toEqual([{ assessmentItemId: 'item_lab', amount: 2000 }]);
    expect(unallocated).toBe(500);
  });

  it('allocates nothing when every line is already covered', () => {
    const covered = new Map(ITEMS.map((i) => [i.id, i.amount] as const));
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, covered, 1000);
    expect(allocations).toEqual([]);
    expect(unallocated).toBe(1000);
  });

  it('allocates nothing for a zero-amount payment', () => {
    const { allocations, unallocated } = computeFifoAllocations(ITEMS, NO_COVERAGE, 0);
    expect(allocations).toEqual([]);
    expect(unallocated).toBe(0);
  });

  it('allocates nothing with no fee lines (credit stays whole)', () => {
    const { allocations, unallocated } = computeFifoAllocations([], NO_COVERAGE, 800);
    expect(allocations).toEqual([]);
    expect(unallocated).toBe(800);
  });

  it('rounds to centavos — float noise never leaks into a split', () => {
    const { allocations, unallocated } = computeFifoAllocations(
      [{ id: 'a', amount: 1000.1 }, { id: 'b', amount: 500.25 }],
      NO_COVERAGE,
      1500.35,
    );
    expect(allocations).toEqual([
      { assessmentItemId: 'a', amount: 1000.1 },
      { assessmentItemId: 'b', amount: 500.25 },
    ]);
    expect(unallocated).toBe(0);
  });

  it('a covered amount larger than the line never drives the room negative', () => {
    // Defensive: over-covered data (should not exist) must not produce a
    // negative allocation on the next run.
    const covered = new Map([['item_tuition', 3200]]);
    const { allocations } = computeFifoAllocations(ITEMS, covered, 5000);
    expect(allocations.find((a) => a.assessmentItemId === 'item_tuition')).toBeUndefined();
    expect(allocations[0].assessmentItemId).toBe('item_misc');
  });
});

describe('effectiveCoverageByItem — what still counts after void/refund', () => {
  const rows = (overrides: Partial<CoverageRow>[]): CoverageRow[] =>
    overrides.map((o, i) => ({
      assessmentItemId: `item_${i}`,
      amount: 100,
      paymentStatus: PaymentStatus.CONFIRMED,
      ...o,
    }));

  it('sums CONFIRMED allocations per item', () => {
    const covered = effectiveCoverageByItem([
      { assessmentItemId: 'tuition', amount: 3000, paymentStatus: PaymentStatus.CONFIRMED },
      { assessmentItemId: 'tuition', amount: 500, paymentStatus: PaymentStatus.CONFIRMED },
      { assessmentItemId: 'misc', amount: 750, paymentStatus: PaymentStatus.CONFIRMED },
    ]);
    expect(covered.get('tuition')).toBe(3500);
    expect(covered.get('misc')).toBe(750);
  });

  it('excludes VOIDED payments — a voided OR re-opens the lines it covered', () => {
    // OR-2026-0005 covered tuition 3000, then was voided. The rows stay (audit
    // trail) but coverage drops to zero: the statement recomputes by status.
    const covered = effectiveCoverageByItem([
      { assessmentItemId: 'tuition', amount: 3000, paymentStatus: PaymentStatus.VOIDED },
      { assessmentItemId: 'misc', amount: 1000, paymentStatus: PaymentStatus.CONFIRMED },
    ]);
    expect(covered.has('tuition')).toBe(false);
    expect(covered.get('misc')).toBe(1000);
  });

  it('excludes REFUNDED payments — handed-back money stops covering', () => {
    // Seed case: OR-2026-0004 (Maria, ₱5,000) is REFUNDED — if it had carried
    // allocations they must not count.
    const covered = effectiveCoverageByItem([
      { assessmentItemId: 'tuition', amount: 5000, paymentStatus: PaymentStatus.REFUNDED },
    ]);
    expect(covered.size).toBe(0);
  });

  it('excludes PENDING payments — not money yet', () => {
    const covered = effectiveCoverageByItem(
      rows([{ assessmentItemId: 'tuition', paymentStatus: PaymentStatus.PENDING }]),
    );
    expect(covered.size).toBe(0);
  });

  it('a later void frees exactly one payment’s share, not everyone’s', () => {
    // Two receipts covered tuition; voiding one leaves the other's share.
    const covered = effectiveCoverageByItem([
      { assessmentItemId: 'tuition', amount: 2000, paymentStatus: PaymentStatus.CONFIRMED },
      { assessmentItemId: 'tuition', amount: 1000, paymentStatus: PaymentStatus.VOIDED },
    ]);
    expect(covered.get('tuition')).toBe(2000);
  });
});

describe('void → reissue lifecycle (composed, the H5 path)', () => {
  it('a voided payment’s line re-opens and the replacement allocates fresh', () => {
    // 1. OR-0007 (₱5,000) allocates tuition 3000 + misc 2000.
    const first = computeFifoAllocations(
      ITEMS.slice(0, 2),
      NO_COVERAGE,
      5000,
    );
    expect(first.allocations).toHaveLength(2);

    // 2. The OR is voided — rows kept, coverage now ignores them.
    const coveredAfterVoid = effectiveCoverageByItem([
      ...first.allocations.map((a) => ({
        assessmentItemId: a.assessmentItemId,
        amount: a.amount,
        paymentStatus: PaymentStatus.VOIDED,
      })),
    ]);

    // 3. The replacement receipt (₱5,000) re-allocates the SAME lines fresh.
    const reissue = computeFifoAllocations(ITEMS.slice(0, 2), coveredAfterVoid, 5000);
    expect(reissue.allocations).toEqual([
      { assessmentItemId: 'item_tuition', amount: 3000 },
      { assessmentItemId: 'item_misc', amount: 2000 },
    ]);
    expect(reissue.unallocated).toBe(0);
  });

  it('a refund frees its share for the next payment without row deletion', () => {
    // OR-0008 covered tuition 3000 then was refunded; OR-0009 (₱1,500) lands.
    const covered = effectiveCoverageByItem([
      { assessmentItemId: 'item_tuition', amount: 3000, paymentStatus: PaymentStatus.REFUNDED },
    ]);
    const next = computeFifoAllocations(ITEMS, covered, 1500);
    expect(next.allocations).toEqual([
      { assessmentItemId: 'item_tuition', amount: 1500 },
    ]);
  });
});


describe('effectiveCoverageFromDb — payment ownership filter', () => {
  it('queries only confirmed allocations belonging to the same student', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        assessmentItemId: 'own_item',
        amount: 750,
        payment: { status: PaymentStatus.CONFIRMED },
      },
    ]);
    const tx = {
      paymentAllocation: { findMany },
    } as unknown as import('@prisma/client').Prisma.TransactionClient;

    const covered = await effectiveCoverageFromDb(tx, ['own_item', 'foreign_item'], 'campus_a', 'student_a', 'payment_current');

    expect(findMany).toHaveBeenCalledWith({
      where: {
        campusId: 'campus_a',
        assessmentItemId: { in: ['own_item', 'foreign_item'] },
        payment: {
          campusId: 'campus_a',
          studentId: 'student_a',
          student: { campusId: 'campus_a' },
          status: PaymentStatus.CONFIRMED,
          id: { not: 'payment_current' },
        },
        assessmentItem: { assessment: { campusId: 'campus_a', studentId: 'student_a', student: { campusId: 'campus_a' } } },
      },
      select: {
        assessmentItemId: true,
        amount: true,
        payment: { select: { status: true } },
      },
    });
    expect(covered).toEqual(new Map([['own_item', 750]]));
  });

  it('does not query when there are no assessment items', async () => {
    const findMany = jest.fn();
    const tx = { paymentAllocation: { findMany } } as unknown as import('@prisma/client').Prisma.TransactionClient;
    await expect(effectiveCoverageFromDb(tx, [], 'campus_a', 'student_a')).resolves.toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();
  });
});


describe('legacy receipt attribution in student statements', () => {
  const items = [
    { id: 'tuition', assessmentId: 'ay1', name: 'Tuition', amount: 3000 },
    { id: 'misc', assessmentId: 'ay1', name: 'Miscellaneous', amount: 2000 },
    { id: 'next_year', assessmentId: 'ay2', name: 'Tuition', amount: 4000 },
  ];

  it('attributes legacy confirmed receipts to their linked assessment fee lines in paidAt order', () => {
    const result = applyLegacyPaymentsToStatementItems(items, new Map(), [
      { id: 'later', assessmentId: 'ay1', amount: 2500, paidAt: '2026-02-01T00:00:00.000Z' },
      { id: 'earlier', assessmentId: 'ay1', amount: 3500, paidAt: '2026-01-01T00:00:00.000Z' },
    ]);

    expect(result.coverage).toEqual(new Map([
      ['tuition', 3000],
      ['misc', 3000],
    ]));
    expect(result.allocationsByPayment.get('earlier')).toEqual([
      { assessmentItemId: 'tuition', itemName: 'Tuition', amount: 3000 },
      { assessmentItemId: 'misc', itemName: 'Miscellaneous', amount: 500 },
    ]);
    expect(result.allocationsByPayment.get('later')).toEqual([
      { assessmentItemId: 'misc', itemName: 'Miscellaneous', amount: 1500 },
    ]);
    // A new receipt must continue after the legacy-paid lines, not charge them again.
    expect(computeFifoAllocations(
      items.map((item) => ({ id: item.id, amount: item.amount })),
      result.coverage,
      1000,
    ).allocations).toEqual([{ assessmentItemId: 'next_year', amount: 1000 }]);
  });

  it('reserves modern confirmed coverage, never crosses assessment years, and leaves excess as credit', () => {
    const result = applyLegacyPaymentsToStatementItems(
      items,
      new Map([['tuition', 2500]]),
      [{ id: 'legacy', assessmentId: 'ay1', amount: 3000, paidAt: '2025-08-01T00:00:00.000Z' }],
    );

    expect(result.coverage).toEqual(new Map([
      ['tuition', 3000],
      ['misc', 500],
    ]));
    expect(result.allocationsByPayment.get('legacy')).toEqual([
      { assessmentItemId: 'tuition', itemName: 'Tuition', amount: 500 },
      { assessmentItemId: 'misc', itemName: 'Miscellaneous', amount: 500 },
    ]);
    expect(result.coverage.has('next_year')).toBe(false);
  });

  it('applies an unlinked legacy account credit FIFO across the oldest outstanding assessments', () => {
    const result = applyLegacyPaymentsToStatementItems(items, new Map(), [
      { id: 'account_credit', assessmentId: null, amount: 3500, paidAt: '2025-08-01T00:00:00.000Z' },
    ]);
    expect(result.coverage).toEqual(new Map([
      ['tuition', 3000],
      ['misc', 500],
    ]));
    expect(result.allocationsByPayment.get('account_credit')).toEqual([
      { assessmentItemId: 'tuition', itemName: 'Tuition', amount: 3000 },
      { assessmentItemId: 'misc', itemName: 'Miscellaneous', amount: 500 },
    ]);
  });

  it('keeps account-level legacy credit on the same FIFO assessment when creation timestamps tie', () => {
    // The statement and aging queries both order assessments by createdAt,
    // then ID. Items are passed to the pure allocator in that canonical order.
    const tiedAssessmentItems = [
      { id: 'first_item', assessmentId: 'assessment_a', name: 'Oldest by ID', amount: 1000 },
      { id: 'second_item', assessmentId: 'assessment_b', name: 'Next by ID', amount: 1000 },
    ];
    const result = applyLegacyPaymentsToStatementItems(tiedAssessmentItems, new Map(), [
      { id: 'legacy_credit', assessmentId: null, amount: 750, paidAt: '2026-01-01T00:00:00.000Z' },
    ]);
    expect(result.coverage).toEqual(new Map([['first_item', 750]]));
    expect(result.coverage.has('second_item')).toBe(false);
  });

  it('carries only the unallocated remainder of a partially allocated receipt forward', () => {
    const laterItems = [
      { id: 'old_year_fee', assessmentId: 'ay1', name: 'Old year fee', amount: 600 },
      { id: 'new_year_fee', assessmentId: 'ay2', name: 'New year fee', amount: 1000 },
    ];
    const persistedCoverage = new Map([['old_year_fee', 600]]);
    const remainder = remainingPaymentCredit(1000, [600]);
    expect(remainder).toBe(400);

    const result = applyLegacyPaymentsToStatementItems(laterItems, persistedCoverage, [
      { id: 'partially_allocated_receipt', assessmentId: null, amount: remainder, paidAt: '2026-01-01T00:00:00.000Z' },
    ]);
    expect(result.coverage).toEqual(new Map([
      ['old_year_fee', 600],
      ['new_year_fee', 400],
    ]));
    expect(result.allocationsByPayment.get('partially_allocated_receipt')).toEqual([
      { assessmentItemId: 'new_year_fee', itemName: 'New year fee', amount: 400 },
    ]);
  });

  it('keeps a linked receipt remainder inside its linked assessment', () => {
    const linkedRemainder = remainingPaymentCredit(1000, [600]);
    const result = applyLegacyPaymentsToStatementItems([
      { id: 'linked_fee', assessmentId: 'ay1', name: 'Linked fee', amount: 600 },
      { id: 'later_year_fee', assessmentId: 'ay2', name: 'Later year fee', amount: 1000 },
    ], new Map([['linked_fee', 600]]), [
      { id: 'linked_receipt', assessmentId: 'ay1', amount: linkedRemainder, paidAt: '2026-01-01T00:00:00.000Z' },
    ]);
    expect(result.coverage.get('later_year_fee')).toBeUndefined();
    expect(result.allocationsByPayment.get('linked_receipt')).toEqual([]);
  });

  it('does not turn an over-allocated receipt into negative credit', () => {
    expect(remainingPaymentCredit(500, [300, 250])).toBe(0);
    expect(remainingPaymentCredit(500, [200, 100])).toBe(200);
  });

  it('does not invent fee-line allocations when there are no legacy payments', () => {
    const result = applyLegacyPaymentsToStatementItems(items, new Map(), []);
    expect(result.coverage.size).toBe(0);
    expect(result.allocationsByPayment.size).toBe(0);
  });
});


describe('outstandingByAssessment — fee-line balance parity with statements', () => {
  it('clamps over-covered fee lines before summing the assessment balance', () => {
    const items = [
      { id: 'tuition', assessmentId: 'assessment_a', amount: 100 },
      { id: 'laboratory', assessmentId: 'assessment_a', amount: 100 },
    ];
    const outstanding = outstandingByAssessment(
      items,
      new Map([
        ['tuition', 150],
        ['laboratory', 0],
      ]),
    );

    // The statement shows tuition outstanding = 0 and laboratory = 100.
    // Assessment-level subtraction (200 - 150) would incorrectly show 50.
    expect(outstanding.get('assessment_a')).toBe(100);
  });

  it('sums separate assessment balances without mixing assessment IDs', () => {
    const outstanding = outstandingByAssessment(
      [
        { id: 'item_a', assessmentId: 'assessment_a', amount: 500 },
        { id: 'item_b', assessmentId: 'assessment_b', amount: 300 },
      ],
      new Map([
        ['item_a', 200],
        ['item_b', 100],
      ]),
    );
    expect(outstanding).toEqual(new Map([
      ['assessment_a', 300],
      ['assessment_b', 200],
    ]));
  });

  it("is empty-safe and ignores coverage beyond an item's amount", () => {
    expect(outstandingByAssessment([], new Map()).size).toBe(0);
    expect(outstandingByAssessment(
      [{ id: 'item', assessmentId: 'assessment', amount: 250 }],
      new Map([['item', 300]]),
    )).toEqual(new Map([['assessment', 0]]));
  });
});


describe('computeCampusReceivablesFromItems — overview parity with student statements', () => {
  it('clamps over-covered fee lines independently instead of subtracting at assessment level', () => {
    expect(computeCampusReceivablesFromItems(
      [{
        id: 'assessment_a',
        studentId: 'student_a',
        items: [
          { id: 'tuition', name: 'Tuition', amount: 100 },
          { id: 'laboratory', name: 'Laboratory', amount: 100 },
        ],
      }],
      [{ assessmentItemId: 'tuition', amount: 150, paymentStatus: PaymentStatus.CONFIRMED }],
      [],
    )).toBe(100);
  });

  it('attributes legacy linked and account-level receipts FIFO before summing receivables', () => {
    expect(computeCampusReceivablesFromItems(
      [
        {
          id: 'assessment_a',
          studentId: 'student_a',
          items: [
            { id: 'tuition', name: 'Tuition', amount: 300 },
            { id: 'misc', name: 'Miscellaneous', amount: 200 },
          ],
        },
        {
          id: 'assessment_b',
          studentId: 'student_b',
          items: [{ id: 'other', name: 'Other fee', amount: 400 }],
        },
      ],
      [],
      [
        { id: 'linked', studentId: 'student_a', assessmentId: 'assessment_a', amount: 250, paidAt: '2026-01-01T00:00:00.000Z' },
        { id: 'account_credit', studentId: 'student_a', assessmentId: null, amount: 200, paidAt: '2026-01-02T00:00:00.000Z' },
      ],
    )).toBe(450);
  });

  it('does not apply one student account credit to another student\'s fee items', () => {
    expect(computeCampusReceivablesFromItems(
      [
        { id: 'assessment_a', studentId: 'student_a', items: [{ id: 'a_fee', name: 'A fee', amount: 100 }] },
        { id: 'assessment_b', studentId: 'student_b', items: [{ id: 'b_fee', name: 'B fee', amount: 100 }] },
      ],
      [],
      [{ id: 'a_credit', studentId: 'student_a', assessmentId: null, amount: 100, paidAt: '2026-01-01T00:00:00.000Z' }],
    )).toBe(100);
  });

  it('does not count non-confirmed allocation rows', () => {
    expect(computeCampusReceivablesFromItems(
      [{
        id: 'assessment_a',
        studentId: 'student_a',
        items: [{ id: 'tuition', name: 'Tuition', amount: 500 }],
      }],
      [{ assessmentItemId: 'tuition', amount: 500, paymentStatus: PaymentStatus.REFUNDED }],
      [],
    )).toBe(500);
  });
});


describe('assertStatementAccess — student identity isolation', () => {
  it('campus-scopes and locks the student identity before allowing a self-statement read', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'student-1' }]);
    const tx = { $queryRaw: queryRaw } as any;

    await expect(assertStatementAccess(
      tx,
      'student-1',
      'campus-1',
      { sub: 'student-user-1', role: Role.STUDENT },
    )).resolves.toBeUndefined();

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('FROM "Student" s');
    expect(sql).toContain('s."userId"');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF s');
  });

  it('denies a student whose login is not linked to the requested campus student', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]) } as any;

    await expect(assertStatementAccess(
      tx,
      'student-foreign',
      'campus-1',
      { sub: 'student-user-1', role: Role.STUDENT },
    )).rejects.toThrow('You can only view your own statement.');
  });
});

describe('assertStatementAccess — parent relationship isolation', () => {
  it('locks the campus-scoped guardian-child link before allowing a parent statement read', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ studentId: 'student-1' }]);
    const tx = { $queryRaw: queryRaw } as any;

    await expect(assertStatementAccess(
      tx,
      'student-1',
      'campus-1',
      { sub: 'parent-user-1', role: Role.PARENT },
    )).resolves.toBeUndefined();

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('INNER JOIN "Guardian"');
    expect(sql).toContain('INNER JOIN "Student"');
    expect(sql).toContain('g."campusId"');
    expect(sql).toContain('s."campusId"');
    expect(sql).toContain('FOR KEY SHARE OF gs');
  });

  it('denies a parent when no campus-scoped guardian-child link exists', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]) } as any;

    await expect(assertStatementAccess(
      tx,
      'student-foreign',
      'campus-1',
      { sub: 'parent-user-1', role: Role.PARENT },
    )).rejects.toThrow('This student is not linked to your guardian account.');
  });
});


describe('allocateConfirmedPayment tenant boundary', () => {
  it('refuses to allocate a payment that is not owned by the supplied campus and student', async () => {
    const paymentFindFirst = jest.fn().mockResolvedValue(null);
    const assessmentFindMany = jest.fn();
    const tx = {
      payment: { findFirst: paymentFindFirst },
      assessment: { findMany: assessmentFindMany },
    } as unknown as import('@prisma/client').Prisma.TransactionClient;

    await expect(allocateConfirmedPayment(tx, 'campus_a', {
      id: 'payment_foreign',
      studentId: 'student_a',
      amount: 500,
      assessmentId: null,
    })).rejects.toThrow('Confirmed payment not found for this student and campus');

    expect(paymentFindFirst).toHaveBeenCalledWith({
      where: {
        id: 'payment_foreign',
        campusId: 'campus_a',
        studentId: 'student_a',
        student: { campusId: 'campus_a' },
        status: PaymentStatus.CONFIRMED,
      },
      select: { id: true },
    });
    expect(assessmentFindMany).not.toHaveBeenCalled();
  });
});


describe('ownedAllocationAmounts — receipt credit reconciliation', () => {
  it('subtracts only allocations against the receipt student assessments', () => {
    expect(ownedAllocationAmounts([
      { amount: 100, assessmentItem: { assessment: { studentId: 'student_a' } } },
      { amount: 900, assessmentItem: { assessment: { studentId: 'student_b' } } },
      { amount: 50, assessmentItem: { assessment: { studentId: 'student_a' } } },
    ], 'student_a')).toEqual([100, 50]);
  });

  it('does not subtract foreign allocations or assume missing allocations', () => {
    expect(ownedAllocationAmounts([
      { amount: 900, assessmentItem: { assessment: { studentId: 'student_b' } } },
    ], 'student_a')).toEqual([]);
    expect(ownedAllocationAmounts([], 'student_a')).toEqual([]);
  });
});
