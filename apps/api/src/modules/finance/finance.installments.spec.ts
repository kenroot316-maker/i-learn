import { PaymentStatus } from '@prisma/client';
import {
  addMonthsClamped,
  applyDiscounts,
  computeInstallmentStatuses,
  confirmedPaidTotal,
  daysInUtcMonth,
  firstOverdueInstallment,
  fullPaymentInstallment,
  generatePlanInstallments,
  installmentDueDate,
  installmentLabel,
  splitInstallmentAmounts,
} from './finance.installments';

/**
 * The installment + discount engine is pure on purpose — these specs pin the
 * waterfall status derivation (paid/partial/due/overdue), the discount
 * application order and caps, and the schedule generation (month-end clamp,
 * gap math, even split with the remainder on the last installment), without
 * touching Prisma. The controller and the statement/portal read models call
 * these exact functions, so what the specs prove is what production runs.
 */

const TODAY = new Date('2026-10-18T00:00:00.000Z');
const DUE_PAST = new Date('2026-09-05T00:00:00.000Z');
const DUE_TODAY = new Date('2026-10-18T00:00:00.000Z');
const DUE_FUTURE = new Date('2026-11-05T00:00:00.000Z');

/** Shorthand for building a schedule row. */
function inst(seq: number, amount: number, dueDate: Date, label = `Installment ${seq}`) {
  return { seq, label, amount, dueDate };
}

/* ------------------------------ waterfall status ---------------------------- */

describe('computeInstallmentStatuses — the waterfall', () => {
  it('marks every installment PAID when the settled total covers the schedule', () => {
    const rows = [inst(1, 5000, DUE_PAST), inst(2, 5000, DUE_FUTURE)];
    const views = computeInstallmentStatuses(rows, 10000, TODAY);
    expect(views.map((v) => v.status)).toEqual(['PAID', 'PAID']);
    expect(views[1].cumulativeDue).toBe(10000);
    expect(views[1].cumulativePaid).toBe(10000);
  });

  it('fills installments in seq order — the second sees only what spills past the first', () => {
    const rows = [inst(1, 5000, DUE_PAST), inst(2, 5000, DUE_FUTURE)];
    const views = computeInstallmentStatuses(rows, 6000, TODAY);
    expect(views[0]).toMatchObject({ status: 'PAID', amountPaid: 5000, cumulativePaid: 5000 });
    expect(views[1]).toMatchObject({ status: 'PARTIAL', amountPaid: 1000, outstanding: 4000 });
    expect(views[1].cumulativePaid).toBe(6000);
  });

  it('OVERDUE when past due and not fully covered — even with partial money on it', () => {
    const rows = [inst(1, 5000, DUE_PAST), inst(2, 5000, DUE_PAST)];
    const views = computeInstallmentStatuses(rows, 6000, TODAY);
    expect(views[0].status).toBe('PAID');
    expect(views[1].status).toBe('OVERDUE');
  });

  it('an installment due TODAY is DUE, not OVERDUE (dueDate < startOfToday is strict)', () => {
    const rows = [inst(1, 5000, DUE_TODAY)];
    expect(computeInstallmentStatuses(rows, 0, TODAY)[0].status).toBe('DUE');
  });

  it('DUE = outstanding, nothing on it yet, not overdue', () => {
    const rows = [inst(1, 3000, DUE_FUTURE), inst(2, 3000, DUE_FUTURE)];
    const views = computeInstallmentStatuses(rows, 0, TODAY);
    expect(views.map((v) => v.status)).toEqual(['DUE', 'DUE']);
  });

  it('money past the whole schedule stays credit — every installment reads PAID', () => {
    const rows = [inst(1, 1000, DUE_FUTURE)];
    const views = computeInstallmentStatuses(rows, 2500, TODAY);
    expect(views[0]).toMatchObject({ status: 'PAID', amountPaid: 1000, cumulativePaid: 1000 });
  });

  it('a fully-paid installment is never OVERDUE, however far past due it is', () => {
    const rows = [inst(1, 1000, new Date('2026-01-01T00:00:00.000Z'))];
    expect(computeInstallmentStatuses(rows, 1000, TODAY)[0].status).toBe('PAID');
  });

  it('a zero-amount installment is PAID, never overdue', () => {
    const rows = [inst(1, 0, DUE_PAST)];
    expect(computeInstallmentStatuses(rows, 0, TODAY)[0].status).toBe('PAID');
  });

  it('tolerates assessments with NO installments (pre-wave rows)', () => {
    expect(computeInstallmentStatuses([], 5000, TODAY)).toEqual([]);
  });

  it('sorts by seq defensively — a mis-ordered read cannot scramble the waterfall', () => {
    const rows = [inst(2, 2000, DUE_PAST), inst(1, 1000, DUE_PAST)];
    const views = computeInstallmentStatuses(rows, 1500, TODAY);
    expect(views.map((v) => v.seq)).toEqual([1, 2]);
    expect(views.map((v) => v.status)).toEqual(['PAID', 'OVERDUE']);
  });

  it('rounds to centavos — float noise never flips a status', () => {
    const rows = [inst(1, 3333.33, DUE_FUTURE), inst(2, 3333.33, DUE_FUTURE), inst(3, 3333.34, DUE_FUTURE)];
    const views = computeInstallmentStatuses(rows, 3333.33, TODAY);
    expect(views.map((v) => v.status)).toEqual(['PAID', 'DUE', 'DUE']);
    expect(views.reduce((s, v) => s + v.amount, 0)).toBe(10000);
  });

  it('carries ids through when the rows came from the database', () => {
    const views = computeInstallmentStatuses(
      [{ id: 'ins_7', seq: 1, label: 'Full payment', amount: 100, dueDate: DUE_FUTURE }],
      0,
      TODAY,
    );
    expect(views[0].id).toBe('ins_7');
  });
});

describe('confirmedPaidTotal — the settled money behind the waterfall', () => {
  it('sums CONFIRMED only', () => {
    expect(
      confirmedPaidTotal([
        { amount: 500, status: PaymentStatus.CONFIRMED },
        { amount: 250, status: PaymentStatus.PENDING },
        { amount: 100, status: PaymentStatus.VOIDED },
        { amount: 50, status: PaymentStatus.REFUNDED },
        { amount: 0.004, status: PaymentStatus.CONFIRMED },
      ]),
    ).toBe(500);
  });
});

/* --------------------------------- overdue ---------------------------------- */

describe('firstOverdueInstallment — the delinquency row', () => {
  it('returns the earliest-seq overdue installment with its shortfall and day count', () => {
    const rows = [inst(1, 5000, DUE_PAST), inst(2, 5000, DUE_FUTURE)];
    const overdue = firstOverdueInstallment(rows, 0, TODAY);
    expect(overdue).not.toBeNull();
    expect(overdue!.installment.seq).toBe(1);
    expect(overdue!.amountOverdue).toBe(5000);
    // Sep 5 → Oct 18 inclusive of whole days between.
    expect(overdue!.daysOverdue).toBe(43);
  });

  it('skips installments the money already covered and reports the first behind', () => {
    const rows = [inst(1, 5000, DUE_PAST), inst(2, 4000, DUE_PAST)];
    const overdue = firstOverdueInstallment(rows, 5000, TODAY);
    expect(overdue!.installment.seq).toBe(2);
    expect(overdue!.amountOverdue).toBe(4000);
  });

  it('returns null when nothing is overdue (future dues, fully paid, or no schedule)', () => {
    expect(firstOverdueInstallment([inst(1, 5000, DUE_FUTURE)], 0, TODAY)).toBeNull();
    expect(firstOverdueInstallment([inst(1, 5000, DUE_PAST)], 5000, TODAY)).toBeNull();
    expect(firstOverdueInstallment([], 0, TODAY)).toBeNull();
  });

  it('an installment due today is not overdue yet', () => {
    expect(firstOverdueInstallment([inst(1, 5000, DUE_TODAY)], 0, TODAY)).toBeNull();
  });
});

/* ------------------------------- discounts ---------------------------------- */

const TUITION = { id: 'tuition', name: 'Tuition — Grade 7', amount: 25000, category: 'TUITION' };
const MISC = { id: 'misc', name: 'Miscellaneous Fee', amount: 3500, category: 'MISC' };
const LAB = { id: 'lab', name: 'Laboratory Fee', amount: 2000, category: 'LAB' };

describe('applyDiscounts — the Track B §3 contract', () => {
  it('PERCENT on TUITION takes value% of the tuition line only', () => {
    const result = applyDiscounts([TUITION, MISC], [
      { id: 'd1', name: 'Sibling Discount', kind: 'PERCENT', value: 10, appliesTo: 'TUITION' },
    ]);
    expect(result.items.find((i) => i.id === 'tuition')!.amount).toBe(22500);
    expect(result.items.find((i) => i.id === 'misc')!.amount).toBe(3500);
    expect(result.discounts).toEqual([
      { discountId: 'd1', name: 'Sibling Discount', amount: 2500 },
    ]);
    expect(result.total).toBe(26000);
  });

  it('PERCENT ALL hits every line (tuition first is irrelevant — it never exhausts)', () => {
    const result = applyDiscounts([TUITION, MISC], [
      { id: 'd1', name: 'Across the board', kind: 'PERCENT', value: 10, appliesTo: 'ALL' },
    ]);
    expect(result.items.map((i) => i.amount)).toEqual([22500, 3150]);
    expect(result.discounts[0].amount).toBe(2850);
  });

  it('FIXED overflows across TUITION items first, then the rest, and stops at zero', () => {
    const result = applyDiscounts([TUITION, MISC, LAB], [
      { id: 'esc', name: 'ESC Grant', kind: 'FIXED', value: 26000, appliesTo: 'ALL' },
    ]);
    // 25000 off tuition, 1000 spills onto misc; lab untouched, 0 left.
    expect(result.items.map((i) => i.amount)).toEqual([0, 2500, 2000]);
    expect(result.discounts[0].amount).toBe(26000);
    expect(result.total).toBe(4500);
  });

  it('FIXED never drives an item negative when the grant exceeds every line', () => {
    const result = applyDiscounts([TUITION], [
      { id: 'd1', name: 'Over-generous', kind: 'FIXED', value: 99999, appliesTo: 'ALL' },
    ]);
    expect(result.items[0].amount).toBe(0);
    expect(result.discounts[0].amount).toBe(25000);
    expect(result.total).toBe(0);
  });

  it('PERCENT runs before FIXED regardless of payload order', () => {
    const result = applyDiscounts([TUITION], [
      { id: 'esc', name: 'ESC Grant', kind: 'FIXED', value: 11000, appliesTo: 'TUITION' },
      { id: 'sib', name: 'Sibling Discount', kind: 'PERCENT', value: 10, appliesTo: 'TUITION' },
    ]);
    // 10% comes off first: 25000 → 22500; the fixed 11000 lands after: 11500.
    expect(result.items[0].amount).toBe(11500);
    expect(result.discounts).toEqual([
      { discountId: 'sib', name: 'Sibling Discount', amount: 2500 },
      { discountId: 'esc', name: 'ESC Grant', amount: 11000 },
    ]);
  });

  it('a >100% PERCENT definition is capped at the item amount — never negative', () => {
    const result = applyDiscounts([TUITION, MISC], [
      { id: 'd1', name: 'Bad data', kind: 'PERCENT', value: 150, appliesTo: 'ALL' },
    ]);
    expect(result.items[0].amount).toBe(0);
    expect(result.items[1].amount).toBe(0);
    expect(result.total).toBe(0);
  });

  it('two PERCENT discounts compound on the REMAINING amounts', () => {
    const result = applyDiscounts([TUITION], [
      { id: 'sib', name: 'Sibling Discount', kind: 'PERCENT', value: 10, appliesTo: 'TUITION' },
      { id: 'hon', name: 'Academic Honors Discount', kind: 'PERCENT', value: 5, appliesTo: 'TUITION' },
    ]);
    // 25000 → 22500 → 21375; the honors % is of what the sibling % left.
    expect(result.items[0].amount).toBe(21375);
    expect(result.discounts.map((d) => d.amount)).toEqual([2500, 1125]);
  });

  it('percent applies before fixed (design §3); a capped voucher and a nothing-left discount still snapshot honestly', () => {
    const result = applyDiscounts([TUITION], [
      { id: 'esc', name: 'ESC Grant', kind: 'FIXED', value: 25000, appliesTo: 'TUITION' },
      { id: 'sib', name: 'Sibling Discount', kind: 'PERCENT', value: 10, appliesTo: 'TUITION' },
      { id: 'hon', name: 'Honors Grant', kind: 'FIXED', value: 5000, appliesTo: 'TUITION' },
    ]);
    expect(result.items[0].amount).toBe(0);
    // PERCENT computes on the original tuition (a voucher must not shrink the
    // sibling-discount base); FIXED then caps at the remainder, and a discount
    // that finds nothing left still records a 0-amount snapshot.
    expect(result.discounts).toEqual([
      { discountId: 'sib', name: 'Sibling Discount', amount: 2500 },
      { discountId: 'esc', name: 'ESC Grant', amount: 22500 },
      { discountId: 'hon', name: 'Honors Grant', amount: 0 },
    ]);
  });

  it('FIXED on TUITION scope never touches non-tuition lines', () => {
    const result = applyDiscounts([MISC, LAB, TUITION], [
      { id: 'esc', name: 'ESC Grant', kind: 'FIXED', value: 30000, appliesTo: 'TUITION' },
    ]);
    expect(result.items.map((i) => i.amount)).toEqual([3500, 2000, 0]);
  });

  it('applies with no discounts untouched', () => {
    const result = applyDiscounts([TUITION, MISC], []);
    expect(result.items.map((i) => i.amount)).toEqual([25000, 3500]);
    expect(result.discounts).toEqual([]);
    expect(result.total).toBe(28500);
  });
});

/* ----------------------------- schedule generation --------------------------- */

describe('splitInstallmentAmounts — even split, remainder on the LAST', () => {
  it('divides cleanly when the total splits evenly', () => {
    expect(splitInstallmentAmounts(10000, 4)).toEqual([2500, 2500, 2500, 2500]);
  });

  it('puts the centavo remainder on the LAST installment (10,000 ÷ 3)', () => {
    expect(splitInstallmentAmounts(10000, 3)).toEqual([3333.33, 3333.33, 3333.34]);
  });

  it('always sums back to the total exactly', () => {
    for (const [total, count] of [[28500, 10], [100, 3], [2, 3], [0.01, 3], [25000, 7]] as const) {
      const amounts = splitInstallmentAmounts(total, count);
      expect(amounts).toHaveLength(count);
      expect(Math.round(amounts.reduce((s, a) => s + a, 0) * 100) / 100).toBe(total);
    }
  });

  it('a single installment carries the whole total', () => {
    expect(splitInstallmentAmounts(25000, 1)).toEqual([25000]);
  });

  it('never produces negative amounts on tiny totals', () => {
    for (const amount of splitInstallmentAmounts(0.01, 4)) expect(amount).toBeGreaterThanOrEqual(0);
  });
});

describe('addMonthsClamped — month-end normalization', () => {
  it('Jan 31 + 1 month → Feb 28 (the doc example)', () => {
    expect(addMonthsClamped(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
  });

  it('crosses year boundaries (Dec + 1 → Jan of the next year)', () => {
    expect(addMonthsClamped(new Date('2026-12-05T00:00:00.000Z'), 1).toISOString()).toBe(
      '2027-01-05T00:00:00.000Z',
    );
  });

  it('multi-month gaps work (Jan + 14 months → Mar next year)', () => {
    expect(addMonthsClamped(new Date('2026-01-31T00:00:00.000Z'), 14).toISOString()).toBe(
      '2027-03-31T00:00:00.000Z',
    );
  });

  it('clamps to a leap February correctly', () => {
    expect(addMonthsClamped(new Date('2024-01-31T00:00:00.000Z'), 1).toISOString()).toBe(
      '2024-02-29T00:00:00.000Z',
    );
  });

  it('never mutates the input date', () => {
    const input = new Date('2026-01-31T00:00:00.000Z');
    addMonthsClamped(input, 1);
    expect(input.toISOString()).toBe('2026-01-31T00:00:00.000Z');
  });

  it('daysInUtcMonth agrees with the clamp (Feb 2026 = 28 days)', () => {
    expect(daysInUtcMonth(2026, 1)).toBe(28);
    expect(daysInUtcMonth(2024, 1)).toBe(29);
    expect(daysInUtcMonth(2026, 3)).toBe(30);
  });
});

describe('installmentDueDate — gap math on the plan dueDay', () => {
  const FIRST_DUE = new Date('2026-06-20T00:00:00.000Z');

  it('installment 1 falls due AT the assessment date', () => {
    expect(installmentDueDate(FIRST_DUE, 1, 1, 5).toISOString()).toBe(FIRST_DUE.toISOString());
  });

  it('seq n > 1 is dueDay of the month (n−1)·gapMonths after the first due', () => {
    // MONTHLY (gap 1): #2 = Jul 5, #3 = Aug 5.
    expect(installmentDueDate(FIRST_DUE, 2, 1, 5).toISOString()).toBe('2026-07-05T00:00:00.000Z');
    expect(installmentDueDate(FIRST_DUE, 3, 1, 5).toISOString()).toBe('2026-08-05T00:00:00.000Z');
    // SEMESTRAL (gap 6): #2 = Dec 5.
    expect(installmentDueDate(FIRST_DUE, 2, 6, 5).toISOString()).toBe('2026-12-05T00:00:00.000Z');
    // QUARTERLY (gap 3): #4 = Mar 5 of the next year.
    expect(installmentDueDate(FIRST_DUE, 4, 3, 5).toISOString()).toBe('2027-03-05T00:00:00.000Z');
  });

  it('defensively clamps an out-of-range dueDay to the month length (Feb 30 → Feb 28)', () => {
    expect(installmentDueDate(new Date('2027-01-10T00:00:00.000Z'), 2, 1, 30).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z',
    );
  });
});

describe('installmentLabel — the schedule labels', () => {
  it('the first installment is "Upon Enrollment"', () => {
    expect(installmentLabel(1, 1)).toBe('Installment 1 — Upon Enrollment');
  });

  it('later installments carry their month offset ((seq−1)·gapMonths)', () => {
    expect(installmentLabel(2, 1)).toBe('Installment 2 — Month 1');
    expect(installmentLabel(2, 6)).toBe('Installment 2 — Month 6');
    expect(installmentLabel(4, 3)).toBe('Installment 4 — Month 9');
  });
});

describe('generatePlanInstallments — the full schedule', () => {
  it('MONTHLY (10 × 1, dueDay 5): first at the assessment, then the 5th of each month', () => {
    const rows = generatePlanInstallments(
      { installmentCount: 10, gapMonths: 1, dueDay: 5 },
      28500,
      new Date('2026-06-20T00:00:00.000Z'),
    );
    expect(rows).toHaveLength(10);
    expect(rows[0]).toMatchObject({ seq: 1, label: 'Installment 1 — Upon Enrollment', amount: 2850, dueDate: new Date('2026-06-20T00:00:00.000Z') });
    expect(rows[1]).toMatchObject({ seq: 2, label: 'Installment 2 — Month 1', dueDate: new Date('2026-07-05T00:00:00.000Z') });
    expect(rows[9]).toMatchObject({ seq: 10, label: 'Installment 10 — Month 9', dueDate: new Date('2027-03-05T00:00:00.000Z') });
    // Remainder lands on the last installment; the schedule sums to the total.
    expect(Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100).toBe(28500);
  });

  it('ANNUAL (1 × 0): one installment at the assessment date', () => {
    const rows = generatePlanInstallments(
      { installmentCount: 1, gapMonths: 0, dueDay: 5 },
      25000,
      new Date('2026-06-20T00:00:00.000Z'),
    );
    expect(rows).toEqual([
      { seq: 1, label: 'Installment 1 — Upon Enrollment', amount: 25000, dueDate: new Date('2026-06-20T00:00:00.000Z') },
    ]);
  });

  it('SEMESTRAL (2 × 6): second installment six months later on the dueDay', () => {
    const rows = generatePlanInstallments(
      { installmentCount: 2, gapMonths: 6, dueDay: 5 },
      28500,
      new Date('2026-06-20T00:00:00.000Z'),
    );
    expect(rows.map((r) => r.amount)).toEqual([14250, 14250]);
    expect(rows[1].dueDate.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('splits the post-discount total it is handed (the controller applies discounts first)', () => {
    const rows = generatePlanInstallments(
      { installmentCount: 4, gapMonths: 3, dueDay: 5 },
      26000,
      new Date('2026-06-20T00:00:00.000Z'),
    );
    expect(rows.map((r) => r.amount)).toEqual([6500, 6500, 6500, 6500]);
  });
});

describe('fullPaymentInstallment — the no-plan schedule', () => {
  it('one "Full payment" installment for the whole total, due immediately', () => {
    const firstDue = new Date('2026-06-20T00:00:00.000Z');
    expect(fullPaymentInstallment(28500, firstDue)).toEqual([
      { seq: 1, label: 'Full payment', amount: 28500, dueDate: firstDue },
    ]);
  });
});
