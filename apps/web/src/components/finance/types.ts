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
  day: {
    date: string;
    collected: number;
    refunded: number;
    netCollected: number;
    count: number;
    refundCount: number;
  };
  month: {
    label: string;
    collected: number;
    refunded: number;
    netCollected: number;
    byMethod: Record<string, number>;
    refundedByMethod: Record<string, number>;
    netByMethod: Record<string, number>;
  };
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
    status: string;
    receivedByName: string | null;
    note: string | null;
  }>;
  refundRows: Array<{
    id: string;
    paymentId: string;
    orNumber: string;
    refundedAt: string;
    studentName: string;
    method: string;
    amount: number;
    actorName: string;
    reason: string;
  }>;
  totals: {
    amount: number;
    count: number;
    byMethod: Record<string, number>;
    refundedAmount: number;
    refundCount: number;
    netAmount: number;
  };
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

export interface StudentStatement {
  student: { id: string; lrn: string | null; firstName: string; lastName: string };
  items: StatementItem[];
  payments: StatementPayment[];
  totals: {
    totalAssessed: number;
    totalPaidConfirmed: number;
    totalOutstanding: number;
    creditAdvance: number;
  };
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
