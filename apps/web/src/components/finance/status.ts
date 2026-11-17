import type { BadgeTone } from '@/components/ui';
import { titleFrom } from '@/components/student/status';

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
