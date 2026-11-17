import type { BadgeTone } from '@/components/ui';
import type {
  AttendanceStatusCode,
  PaymentStatusCode,
} from '@/components/student/portal-types';

/** Domain → Badge tone/label maps. Colour is data — see DESIGN-SYSTEM §9. */

/* ------------------------------- attendance -------------------------------- */

const ATTENDANCE_TONES: Record<AttendanceStatusCode, BadgeTone> = {
  PRESENT: 'green',
  LATE: 'amber',
  ABSENT: 'red',
  EXCUSED: 'blue',
};

const ATTENDANCE_LABELS: Record<AttendanceStatusCode, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  ABSENT: 'Absent',
  EXCUSED: 'Excused',
};

export function attendanceTone(status: string): BadgeTone {
  return ATTENDANCE_TONES[status as AttendanceStatusCode] ?? 'gray';
}

export function attendanceLabel(status: string): string {
  return ATTENDANCE_LABELS[status as AttendanceStatusCode] ?? titleFrom(status);
}

/* -------------------------------- payments --------------------------------- */

const PAYMENT_TONES: Record<PaymentStatusCode, BadgeTone> = {
  PENDING: 'amber',
  CONFIRMED: 'green',
  REFUNDED: 'gray',
};

const PAYMENT_LABELS: Record<PaymentStatusCode, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  REFUNDED: 'Refunded',
};

export function paymentTone(status: string): BadgeTone {
  return PAYMENT_TONES[status as PaymentStatusCode] ?? 'gray';
}

export function paymentLabel(status: string): string {
  return PAYMENT_LABELS[status as PaymentStatusCode] ?? titleFrom(status);
}

/* --------------------------------- misc ------------------------------------ */

export function titleFrom(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(' ');
}

/** Human label for an academic level type (JHS | SHS | COLLEGE). */
export function levelTypeLabel(levelType: string | null | undefined): string {
  switch (levelType) {
    case 'JHS':
      return 'Junior High School';
    case 'SHS':
      return 'Senior High School';
    case 'COLLEGE':
      return 'College';
    default:
      return titleFrom(levelType) || '—';
  }
}

/** Term code → readable label (Q1 | S1 | SUMMER). */
export function termLabel(code: string | null | undefined, type?: string | null): string {
  if (!code) return '—';
  if (type === 'SEMESTER') return `${code} (Semester)`;
  if (type === 'SUMMER') return 'Summer';
  return code;
}

/** School-day code ('MTH' | 'TF' | 'MWF' | 'W') → individual weekday keys. */
export function expandDays(code: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === 'T' && code[i + 1] === 'H') {
      out.push('TH');
      i += 1;
    } else {
      out.push(ch);
    }
  }
  return out;
}

const DAY_NAMES: Record<string, string> = {
  M: 'Monday',
  T: 'Tuesday',
  W: 'Wednesday',
  TH: 'Thursday',
  F: 'Friday',
};

export function dayName(code: string): string {
  return DAY_NAMES[code] ?? code;
}

/** JS Date.getDay() (0=Sun) → school-day key. */
export function schoolDayKey(date: Date): string | null {
  return (['', 'M', 'T', 'W', 'TH', 'F', ''][date.getDay()] || null) ?? null;
}

export const WEEK_ORDER = ['M', 'T', 'W', 'TH', 'F'] as const;
