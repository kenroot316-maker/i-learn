import type { BadgeTone } from '@/components/ui';
import { titleFrom } from '@/components/student/status';
import { formatPeso } from '@/lib/format';
import type { InstallmentStatus } from '@/components/finance/types';

/** Payment-method and fee-category vocabulary (M9). */

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  GCASH: 'GCash',
  MAYA: 'Maya',
  BANK_TRANSFER: 'Bank transfer',
};

export function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? titleFrom(method);
}

const METHOD_TONES: Record<string, BadgeTone> = {
  CASH: 'gray',
  GCASH: 'blue',
  MAYA: 'purple',
  BANK_TRANSFER: 'amber',
};

export function methodTone(method: string): BadgeTone {
  return METHOD_TONES[method] ?? 'gray';
}

const CATEGORY_LABELS: Record<string, string> = {
  TUITION: 'Tuition',
  MISC: 'Miscellaneous',
  LAB: 'Laboratory',
  OTHER: 'Other',
};

export function feeCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? titleFrom(category);
}

/** OR numbers are the campus 'YYYY-NNNN' receipt series. */
export function orLabel(orNumber: string | null | undefined): string {
  return orNumber ? `OR ${orNumber}` : 'OR —';
}

/* ------------------- payment plans + installments (Track B §3) -------------------- */

const PLAN_CODE_LABELS: Record<string, string> = {
  ANNUAL: 'Annual (full payment)',
  SEMESTRAL: 'Semestral',
  QUARTERLY: 'Quarterly',
  MONTHLY: 'Monthly',
};

export function planCodeLabel(code: string | null | undefined): string {
  return (code && PLAN_CODE_LABELS[code]) || titleFrom(code) || '—';
}

/* -------------------- installment status (Track B §3) --------------------- */

const INSTALLMENT_LABELS: Record<InstallmentStatus, string> = {
  PAID: 'Paid',
  PARTIAL: 'Partial',
  DUE: 'Due',
  OVERDUE: 'Overdue',
};

export function installmentLabel(status: string | null | undefined): string {
  return (status && INSTALLMENT_LABELS[status as InstallmentStatus]) || '—';
}

/** Color is data (§9.3): PAID green, PARTIAL amber, DUE slate, OVERDUE red. */
const INSTALLMENT_TONES: Record<InstallmentStatus, BadgeTone> = {
  PAID: 'green',
  PARTIAL: 'amber',
  DUE: 'gray',
  OVERDUE: 'red',
};

export function installmentTone(status: string | null | undefined): BadgeTone {
  return (status && INSTALLMENT_TONES[status as InstallmentStatus]) || 'gray';
}

/* ------------------------ discounts (Track B §3, G3) ------------------------ */

/** ₱ or % — a discount's value rendered in its own kind's unit. */
export function discountValueLabel(kind: string, value: number): string {
  return kind === 'PERCENT' ? `${value}%` : formatPeso(value);
}

const DISCOUNT_KIND_LABELS: Record<string, string> = {
  PERCENT: 'Percent',
  FIXED: 'Fixed amount',
};

export function discountKindLabel(kind: string): string {
  return DISCOUNT_KIND_LABELS[kind] ?? titleFrom(kind);
}

const APPLIES_TO_LABELS: Record<string, string> = {
  TUITION: 'Tuition only',
  ALL: 'All fee lines',
};

export function discountAppliesToLabel(appliesTo: string): string {
  return APPLIES_TO_LABELS[appliesTo] ?? titleFrom(appliesTo);
}
