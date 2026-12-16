import { PaymentStatus } from '@prisma/client';
import { round2 } from './finance.rules';

/**
 * Installment + discount engine (Track B §3) — the PURE layer behind
 * payment plans, discounts and derived installment status. No Prisma, no DI:
 * the controller and the statement/portal read models call these exact
 * functions, so what the specs prove is what production runs (the same
 * discipline as finance.rules.ts and finance.allocations.ts).
 *
 * Money contract: every amount rounds to centavos (round2) at each step, and
 * a schedule's installment amounts always sum EXACTLY to the assessment total
 * (the rounding remainder lands on the LAST installment), so the waterfall
 * below can never leak a centavo between "assessed" and "scheduled".
 *
 * Status is derived, never stored: a CONFIRMED payment fills installments in
 * seq order (the same waterfall the FIFO item allocator uses), so one number
 * — the assessment's settled total — drives every status on every screen.
 */

/** Slack for float noise — money comparisons never trust raw floats. */
export const INSTALLMENT_EPSILON = 0.005;

export type InstallmentStatus = 'PAID' | 'PARTIAL' | 'DUE' | 'OVERDUE';

/** The slice of a PaymentPlan row the generator needs (keeps callers mockable). */
export interface PlanShape {
  installmentCount: number;
  gapMonths: number;
  dueDay: number;
}

/** One installment row before it is persisted (or as read back from the DB). */
export interface InstallmentShape {
  seq: number;
  label: string;
  amount: number;
  dueDate: Date;
}

export interface GeneratedInstallment extends InstallmentShape {
  id?: string;
}

/** The slice of a Discount row the applier needs. */
export interface DiscountShape {
  id: string;
  name: string;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  appliesTo: 'TUITION' | 'ALL';
}

/** One assessment charge line, with the FeeItem category that scopes TUITION discounts. */
export interface ChargeItem {
  id: string;
  name: string;
  amount: number;
  category: string;
}

/** The AssessmentDiscount snapshot row a discount application produces. */
export interface AppliedDiscount {
  discountId: string;
  name: string;
  amount: number;
}

export interface ApplyDiscountsResult {
  /** The charge items with their amounts reduced (same order as the input). */
  items: ChargeItem[];
  /** One snapshot row per discount, in the order the discounts were given. */
  discounts: AppliedDiscount[];
  /** round2 of the adjusted items' sum — the post-discount assessment total. */
  total: number;
}

/* ------------------------------- date helpers ------------------------------ */

/** Days in a UTC month (monthIndex is 0-based, JS convention). */
export function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Add calendar months to a date-only value, clamping the day when the target
 * month is shorter — the "Jan 31 + 1 month → Feb 28" normalization. Always
 * returns a fresh date-only value (UTC midnight); never mutates the input.
 */
export function addMonthsClamped(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth() + months;
  const normalizedYear = year + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  const day = Math.min(date.getUTCDate(), daysInUtcMonth(normalizedYear, normalizedMonth));
  return new Date(Date.UTC(normalizedYear, normalizedMonth, day));
}

/* ---------------------------- schedule generation --------------------------- */

/** "Installment 1 — Upon Enrollment", "Installment 2 — Month 1", … */
export function installmentLabel(seq: number, gapMonths: number): string {
  if (seq <= 1) return 'Installment 1 — Upon Enrollment';
  return `Installment ${seq} — Month ${(seq - 1) * Math.max(0, gapMonths)}`;
}

/**
 * The due date of one installment: installment 1 falls due AT the assessment
 * date; seq n > 1 falls due on the plan's dueDay of the month (n−1)·gapMonths
 * after the first due's month. The day clamps to the target month's length so
 * month arithmetic can never overflow (defensive — dueDay is validated 1–28,
 * which no month is shorter than, but bad data must not mint Feb 31).
 */
export function installmentDueDate(
  firstDue: Date,
  seq: number,
  gapMonths: number,
  dueDay: number,
): Date {
  if (seq <= 1) return new Date(firstDue.getTime());
  const shifted = addMonthsClamped(firstDue, (seq - 1) * Math.max(0, gapMonths));
  const day = Math.min(Math.max(Math.trunc(dueDay), 1), daysInUtcMonth(shifted.getUTCFullYear(), shifted.getUTCMonth()));
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), day));
}

/**
 * Split a total into `count` install amounts that sum EXACTLY to the total:
 * every installment but the last carries round2(total / count) and the LAST
 * carries the rounding remainder (e.g. ₱10,000 ÷ 3 → 3,333.33 + 3,333.33 +
 * 3,333.34).
 */
export function splitInstallmentAmounts(total: number, count: number): number[] {
  const n = Math.max(1, Math.trunc(count));
  const share = round2(total / n);
  const amounts: number[] = [];
  for (let i = 0; i < n - 1; i += 1) amounts.push(share);
  const last = round2(total - share * (n - 1));
  amounts.push(last);
  return amounts;
}

/**
 * The full schedule for one assessment under one plan. The first installment
 * is due at the assessment date; the rest follow the plan's gap/dueDay.
 */
export function generatePlanInstallments(
  plan: PlanShape,
  total: number,
  firstDue: Date,
): GeneratedInstallment[] {
  const count = Math.max(1, Math.trunc(plan.installmentCount));
  const amounts = splitInstallmentAmounts(total, count);
  return amounts.map((amount, index) => {
    const seq = index + 1;
    return {
      seq,
      label: installmentLabel(seq, plan.gapMonths),
      amount,
      dueDate: installmentDueDate(firstDue, seq, plan.gapMonths, plan.dueDay),
    };
  });
}

/**
 * The trivial schedule when the family did not pick a plan: one installment
 * for the whole total, due immediately. (Pre-wave assessments carry no
 * installment rows at all — every reader tolerates a missing schedule.)
 */
export function fullPaymentInstallment(total: number, firstDue: Date): GeneratedInstallment[] {
  return [{ seq: 1, label: 'Full payment', amount: round2(total), dueDate: new Date(firstDue.getTime()) }];
}

/* ------------------------------ discount engine ----------------------------- */

/**
 * Apply assessment discounts to the charge items (Track B §3 contract):
 *
 *  - PERCENT discounts run FIRST (in the order given), then FIXED — a fixed
 *    peso grant consumes what the percentage left, never the other way round.
 *  - Every discount targets TUITION-category items first, then the rest (only
 *    when appliesTo = ALL; appliesTo = TUITION never touches other lines).
 *  - PERCENT: value% of each targeted item's REMAINING amount, capped at that
 *    amount (a >100% definition can never flip a line negative).
 *  - FIXED: subtract the peso value from targeted items in order, stopping at
 *    zero — overflow spills across items, never past them.
 *  - No item ever goes negative; each discount snapshots ONE row with the
 *    total pesos it actually took (0 when the earlier discounts already
 *    wiped the targeted lines — the record shows it was considered).
 */
export function applyDiscounts(items: ChargeItem[], discounts: DiscountShape[]): ApplyDiscountsResult {
  // Remaining amount per item, in a stable "TUITION first" order — FIXED
  // discounts eat the tuition lines before touching misc/lab fees.
  const order = items
    .map((item, index) => ({ index, isTuition: item.category === 'TUITION' }))
    .sort((a, b) => Number(b.isTuition) - Number(a.isTuition))
    .map((entry) => entry.index);
  const remaining = items.map((item) => round2(item.amount));

  const rows: AppliedDiscount[] = [];
  const scopeAllows = (discount: DiscountShape, index: number): boolean =>
    discount.appliesTo === 'ALL' || items[index].category === 'TUITION';

  for (const discount of discounts.filter((d) => d.kind === 'PERCENT')) {
    let applied = 0;
    for (const index of order) {
      if (!scopeAllows(discount, index)) continue;
      const take = Math.min(round2((remaining[index] * discount.value) / 100), remaining[index]);
      if (take <= 0) continue;
      remaining[index] = round2(remaining[index] - take);
      applied = round2(applied + take);
    }
    rows.push({ discountId: discount.id, name: discount.name, amount: applied });
  }

  for (const discount of discounts.filter((d) => d.kind === 'FIXED')) {
    let left = round2(discount.value);
    for (const index of order) {
      if (left <= INSTALLMENT_EPSILON) break;
      if (!scopeAllows(discount, index)) continue;
      const take = Math.min(left, remaining[index]);
      if (take <= 0) continue;
      remaining[index] = round2(remaining[index] - take);
      left = round2(left - take);
    }
    rows.push({ discountId: discount.id, name: discount.name, amount: round2(discount.value - left) });
  }

  const adjusted = items.map((item, index) => ({ ...item, amount: round2(remaining[index]) }));
  return {
    items: adjusted,
    discounts: rows,
    total: round2(adjusted.reduce((sum, item) => sum + item.amount, 0)),
  };
}

/* ---------------------------- derived status (waterfall) -------------------- */

/**
 * One installment of a schedule with its waterfall-derived status attached.
 * `cumulativeDue`/`cumulativePaid` are the running schedule-vs-payment
 * totals THROUGH this installment — the running balance an SOA prints.
 */
export interface InstallmentStatusView {
  id?: string;
  seq: number;
  label: string;
  amount: number;
  dueDate: Date;
  /** Money that settled onto THIS installment (≤ amount). */
  amountPaid: number;
  /** amount − amountPaid — what this installment still wants. */
  outstanding: number;
  cumulativeDue: number;
  cumulativePaid: number;
  status: InstallmentStatus;
}

/**
 * The installment waterfall (Track B §3): CONFIRMED money fills the schedule
 * in seq order. Per installment:
 *   PAID    — fully covered (money may sit past it as credit; that is fine).
 *   OVERDUE — not fully covered AND dueDate < today (start of today, Manila).
 *   PARTIAL — some money landed on it, not all, not overdue.
 *   DUE     — outstanding, nothing on it yet, not overdue.
 *
 * `today` must be a date-only value (academic.util.manilaDayOf) so the
 * overdue comparison is on the Manila calendar day. Installments are sorted
 * by seq defensively; an assessment with NO installments yields [] — callers
 * tolerate that (pre-wave rows).
 */
export function computeInstallmentStatuses(
  installments: Array<InstallmentShape & { id?: string }>,
  confirmedPaidTotal: number,
  today: Date,
): InstallmentStatusView[] {
  const ordered = [...installments].sort((a, b) => a.seq - b.seq);
  let dueRunning = 0;
  let paidLeft = Math.max(0, round2(confirmedPaidTotal));
  const views: InstallmentStatusView[] = [];

  for (const installment of ordered) {
    const amount = round2(installment.amount);
    const amountPaid = round2(Math.min(paidLeft, amount));
    paidLeft = round2(paidLeft - amountPaid);
    const cumulativeDue = round2(dueRunning + amount);
    const cumulativePaid = round2(dueRunning + amountPaid);
    dueRunning = cumulativeDue;

    const fullyPaid = amount <= INSTALLMENT_EPSILON || amountPaid >= amount - INSTALLMENT_EPSILON;
    const overdue = !fullyPaid && installment.dueDate.getTime() < today.getTime();
    const status: InstallmentStatus = fullyPaid
      ? 'PAID'
      : overdue
        ? 'OVERDUE'
        : amountPaid > INSTALLMENT_EPSILON
          ? 'PARTIAL'
          : 'DUE';

    views.push({
      ...(installment.id !== undefined ? { id: installment.id } : {}),
      seq: installment.seq,
      label: installment.label,
      amount,
      dueDate: installment.dueDate,
      amountPaid,
      outstanding: round2(amount - amountPaid),
      cumulativeDue,
      cumulativePaid,
      status,
    });
  }
  return views;
}

/**
 * The first OVERDUE installment of a schedule (by seq) plus how far behind it
 * stands — the row the finance overdue list and the reminder bridge act on.
 * Returns null when nothing is overdue. `amountOverdue` is the cumulative
 * shortfall THROUGH that installment (with the waterfall, that is exactly the
 * assessment's total overdue money); `daysOverdue` counts whole Manila days
 * past the due date.
 */
export function firstOverdueInstallment(
  installments: Array<InstallmentShape & { id?: string }>,
  confirmedPaidTotal: number,
  today: Date,
): { installment: InstallmentStatusView; amountOverdue: number; daysOverdue: number } | null {
  const views = computeInstallmentStatuses(installments, confirmedPaidTotal, today);
  const row = views.find((view) => view.status === 'OVERDUE');
  if (!row) return null;
  return {
    installment: row,
    amountOverdue: round2(row.cumulativeDue - row.cumulativePaid),
    daysOverdue: Math.max(0, Math.floor((today.getTime() - row.dueDate.getTime()) / 86_400_000)),
  };
}

/**
 * The settled money behind an assessment's waterfall: ONLY CONFIRMED counts —
 * the same arithmetic as settledTotal()/outstandingBalance(). Convenience
 * wrapper so callers with raw payment rows don't re-derive the filter.
 */
export function confirmedPaidTotal(payments: Array<{ amount: number; status: PaymentStatus }>): number {
  return round2(
    payments.reduce(
      (sum, payment) => (payment.status === PaymentStatus.CONFIRMED ? sum + payment.amount : sum),
      0,
    ),
  );
}
