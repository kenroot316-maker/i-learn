/** Shared formatting helpers — money, dates, initials (PH locale). */

export function formatPeso(value: number | null | undefined): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
  }).format(value ?? 0);
}

export function formatPesoCompact(value: number | null | undefined): string {
  return `₱${new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 }).format(value ?? 0)}`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

export function formatDateLong(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    // Audit trail, receipts and announcement stamps are governance records of a
    // Philippine school: they read in Manila time regardless of where the
    // viewer's device clock sits. (Same convention as the dayLabel helpers.)
    timeZone: 'Asia/Manila',
  }).format(new Date(value));
}

export function initialsOf(name: string | null | undefined): string {
  return (
    (name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '—'
  );
}

export function titleCase(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Suspension notices store an internal machine marker in their title
 * ("[SUSPENSION] Classes suspended — Oct 16, 2026 (Manila)") so the campus-wide
 * banner can find them without a schema column. Feeds must render the HUMAN
 * title only — the marker is never user-visible.
 */
export function isSuspensionAnnouncementTitle(title: string | null | undefined): boolean {
  return /^\[SUSPENSION\]/i.test(title ?? '');
}

export function announcementDisplayTitle(title: string | null | undefined): string {
  return (title ?? '').replace(/^\[SUSPENSION\]\s*/i, '');
}
