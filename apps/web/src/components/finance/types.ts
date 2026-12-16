/** Response shapes for the Finance Office (M9) endpoints. */

export interface StudentLite {
  id: string;
  lrn: string | null;
  person: { firstName: string; lastName: string };
}

/** One line of a payment's auto-allocation (v2.1) — where the money went. */
export interface PaymentAllocationLine {
  assessmentItemId: string;
  itemName: string;
  amount: number;
}

export interface FinanceOverview {
  day: { date: string; collected: number; count: number };
  month: { label: string; collected: number; byMethod: Record<string, number> };
  receivables: number;
  pendingConfirmations: number;
}

export interface FeeItem {
  id: string;
  name: string;
  amount: number;
  category: string;
  gradeLevel: string | null;
  active: boolean;
}

export interface AdminAssessmentItem {
  id: string;
  name: string;
  amount: number;
}

export interface AdminAssessment {
  id: string;
  studentId: string;
  academicYearId: string;
  /** Joined by GET /finance/assessments — the human "2026-2027" for the raw id. */
  academicYearCode?: string | null;
  total: number;
  createdAt: string;
  items: AdminAssessmentItem[];
  student: StudentLite;
  payments: Array<{ id: string; amount: number; status: string; orNumber: string }>;
  /* Track B §3 (G2) — installment schedule fields, additive on the API:
     absent entirely on the pre-plan backend, so every read is optional. */
  /** The plan the schedule was generated from, when the assessment has one. */
  paymentPlan?: { id: string; code: string; name: string } | null;
  /** Generated installment schedule — cumulative-paid waterfall drives status. */
  installments?: AssessmentInstallment[];
  /* Track B §3 (G3) — discount snapshots taken at assessment time
     (name + amount frozen). Absent on pre-G3 backends, so the read is
     optional like every other schedule field. */
  discounts?: AssessmentDiscountLine[];
}

export interface AdminPayment {
  id: string;
  amount: number;
  method: string;
  reference: string | null;
  orNumber: string;
  status: string;
  paidAt: string;
  note: string | null;
  student: StudentLite;
  assessment: {
    id: string;
    academicYearId: string;
    /** Snapshot items — the receipt prints them without a second fetch. */
    items?: Array<{ name: string; amount: number }> | null;
  } | null;
  receivedBy: { name: string } | null;
  /** Void stamp (H5) — present only once the receipt has been voided. */
  voidedByName?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  /** Auto-allocation breakdown (v2.1) — additive; rows persist through void/refund. */
  allocations?: PaymentAllocationLine[];
}

export interface CollectionsReport {
  date: string;
  rows: Array<{
    id: string;
    orNumber: string;
    paidAt: string;
    studentName: string;
    method: string;
    reference: string | null;
    amount: number;
    receivedByName: string | null;
    note: string | null;
  }>;
  totals: { amount: number; count: number; byMethod: Record<string, number> };
}

/** Raw Payment row returned by POST /finance/payments (record). */
export interface RecordedPayment {
  id: string;
  studentId: string;
  orNumber: string;
  amount: number;
  method: string;
  status: string;
  reference: string | null;
  note: string | null;
  paidAt: string;
  /** Auto-allocation breakdown (v2.1) — additive; shown on the fresh receipt. */
  allocations?: PaymentAllocationLine[];
  /** Confirmed money not applied to any fee line — credit/advance. */
  unallocated?: number;
}

/* ----------------------- per-fee statement (v2.1) ----------------------- */

/** GET /finance/students/:studentId/statement — one fee line of the account. */
export interface StatementItem {
  assessmentItemId: string;
  assessmentId: string;
  academicYearId: string;
  academicYearCode: string;
  name: string;
  amount: number;
  allocatedConfirmed: number;
  outstanding: number;
}

/** One payment on the statement, with where its money was applied. */
export interface StatementPayment {
  id: string;
  orNumber: string;
  amount: number;
  method: string;
  status: string;
  reference: string | null;
  note: string | null;
  paidAt: string;
  allocations: PaymentAllocationLine[];
  unallocated: number;
}

/** One row of a statement block's installment schedule (Track B §3). */
export interface StatementInstallment {
  id?: string;
  seq: number;
  label: string;
  amount: number;
  dueDate: string | null;
  amountPaid?: number;
  outstanding?: number;
  cumulativeDue?: number;
  cumulativePaid?: number;
  status?: InstallmentStatus;
}

/** One discount snapshot on a statement block (Track B §3, G3). Charges are
    already NET (the composer freezes post-discount lines), so the amount says
    what was taken off — informational, never added back to the owed total. */
export interface StatementDiscountLine {
  id: string;
  discountId: string | null;
  name: string;
  amount: number;
}

/**
 * One per-assessment schedule block of GET /finance/students/:id/statement
 * (Track B §3 — additive on the API; absent on pre-plan backends, so every
 * read is optional). Carries the plan the schedule was generated from plus
 * the derived waterfall statuses the family view renders. The discount
 * snapshots joined the blocks in the G3 slice (workplan item #6).
 */
export interface StatementAssessmentBlock {
  assessmentId: string;
  academicYearId: string;
  academicYearCode: string;
  plan: { id: string; code: string; name: string } | null;
  charges: Array<{ id: string; name: string; amount: number }>;
  /** Discount snapshots — absent on pre-G3 backends. */
  discounts?: StatementDiscountLine[];
  installments: StatementInstallment[];
  totals: { charges: number; paid: number; balance: number; discounts?: number };
}

export interface StudentStatement {
  student: { id: string; lrn: string | null; firstName: string; lastName: string };
  items: StatementItem[];
  payments: StatementPayment[];
  /** Per-assessment schedule blocks — one per assessment, oldest first. */
  assessments?: StatementAssessmentBlock[];
  totals: {
    totalAssessed: number;
    totalPaidConfirmed: number;
    totalOutstanding: number;
    creditAdvance: number;
  };
}

/* ------------------- payment plans + installments (Track B §3, G2) ------------------- */

/** The payment-plan vocabulary: ANNUAL (full payment) through MONTHLY. */
export const PAYMENT_PLAN_CODES = ['ANNUAL', 'SEMESTRAL', 'QUARTERLY', 'MONTHLY'] as const;
export type PaymentPlanCode = (typeof PAYMENT_PLAN_CODES)[number];

/** One row of GET/POST/PATCH /finance/payment-plans (same shapes as fee-items). */
export interface PaymentPlan {
  id: string;
  code: PaymentPlanCode | string;
  name: string;
  installmentCount: number;
  gapMonths: number;
  /** Day of month (1–28) each installment falls due. */
  dueDay: number;
  description?: string | null;
  active: boolean;
}

/** Waterfall status of one installment: cumulative CONFIRMED payments vs due. */
export type InstallmentStatus = 'PAID' | 'PARTIAL' | 'DUE' | 'OVERDUE';

export interface AssessmentInstallment {
  id: string;
  seq: number;
  label: string;
  amount: number;
  dueDate: string | null;
  status?: InstallmentStatus;
}

/** POST /finance/assessments/:id/regenerate-plan result. */
export interface RegeneratePlanResult {
  assessment: AdminAssessment;
  plan: { id: string; code: string; name: string };
  installments: AssessmentInstallment[];
  totals: { assessed: number; paid: number; balance: number };
}

/* ------------------------- discounts (Track B §3, G3) ------------------------- */

/** How a discount computes. PERCENT is a share of each targeted item's
    remaining amount; FIXED is a peso amount (the shape ESC grants and SHS
    vouchers take). */
export type DiscountKind = 'PERCENT' | 'FIXED';

/** Which fee lines a discount may come off. TUITION-only is the default. */
export type DiscountAppliesTo = 'TUITION' | 'ALL';

/** One row of GET/POST/PATCH /finance/discounts (same shapes as fee-items). */
export interface Discount {
  id: string;
  name: string;
  kind: DiscountKind | string;
  value: number;
  appliesTo: DiscountAppliesTo | string;
  active: boolean;
}

/** A discount snapshot on an assessment — name + amount are frozen at issue.
    `amount` is present when the API returned a frozen snapshot row; `kind` +
    `value` ride along for renderers that fall back to the definition's unit. */
export interface AssessmentDiscountLine {
  id?: string;
  name: string;
  amount?: number;
  kind?: DiscountKind | string;
  value?: number;
}

/* ------------------------- bulk assessment (H6) ------------------------- */

export interface FinanceAcademicYear {
  id: string;
  code: string;
  isActive: boolean;
}

export interface FinanceSection {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  /** Active (ENROLLED) enrollment count — shown in the scope picker. */
  enrolled: number;
}

/** GET /finance/assessments/bulk-preview — the dry numbers behind the sweep. */
export interface BulkPreview {
  targets: number;
  skipped: number;
}

/** POST /finance/assessments/bulk result. */
export interface BulkAssessmentResult {
  created: number;
  skipped: number;
}
