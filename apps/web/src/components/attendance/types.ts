'use client';

import type { BadgeTone } from '@/components/ui';

/**
 * Phase 2 attendance types — the payloads the scanning endpoints return.
 *
 * One file for the kiosk, the faculty live board and the admin oversight page,
 * for the same reason `tasks/types.ts` and `vote/types.ts` are single files: the
 * station and the board behind it must agree on what `WRONG_SECTION` looks like,
 * and two copies of a result colour is how they stop agreeing.
 *
 * Scope: docs/agents/SHARED-MEMORY.md.
 */

/* --------------------------------- unions --------------------------------- */

export const SCAN_KINDS = ['IN', 'OUT'] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

export const SESSION_STATUSES = ['OPEN', 'CLOSED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/**
 * Every way a read can come back. `ACCEPTED` is the only one that changes an
 * attendance record — the rest are answers, not errors, which is why the kiosk
 * renders all of them through the same code path.
 */
export const SCAN_RESULTS = [
  'ACCEPTED',
  'DUPLICATE',
  'UNKNOWN',
  'NOT_ENROLLED',
  'WRONG_SECTION',
  'TOO_EARLY',
  'IN_REQUIRED',
  'CLOSED',
] as const;
export type ScanResult = (typeof SCAN_RESULTS)[number];

export const RESULT_LABELS: Record<ScanResult, string> = {
  ACCEPTED: 'Recorded',
  DUPLICATE: 'Already scanned',
  UNKNOWN: 'ID not recognised',
  NOT_ENROLLED: 'Not enrolled',
  WRONG_SECTION: 'Not in this class',
  TOO_EARLY: 'Too early',
  IN_REQUIRED: 'Time-in required first',
  CLOSED: 'Session closed',
};

/** What the operator should do next — the refusal text is not self-explanatory. */
export const RESULT_HINTS: Record<ScanResult, string> = {
  ACCEPTED: 'Time recorded against this session.',
  DUPLICATE: 'This badge was already read in for this session. Nothing changed.',
  UNKNOWN: 'No learner or staff record carries that number. Check the card.',
  NOT_ENROLLED: 'A real learner, but not in this section.',
  WRONG_SECTION: 'Enrolled elsewhere — send them to their own class station.',
  TOO_EARLY: 'Recorded in the scan log but not applied: the bell is over an hour away.',
  IN_REQUIRED: 'This campus requires a recorded time-in before a staff time-out can be accepted.',
  CLOSED: 'This session has been closed. Reopen it before scanning again.',
};

const RESULT_TONES: Record<ScanResult, BadgeTone> = {
  ACCEPTED: 'green',
  DUPLICATE: 'amber',
  UNKNOWN: 'red',
  NOT_ENROLLED: 'red',
  WRONG_SECTION: 'amber',
  TOO_EARLY: 'purple',
  IN_REQUIRED: 'amber',
  CLOSED: 'gray',
};

export function resultTone(result: ScanResult): BadgeTone {
  return RESULT_TONES[result] ?? 'gray';
}

/* --------------------------------- payloads -------------------------------- */

export interface SessionRow {
  id: string;
  status: SessionStatus;
  mode: string;
  sectionId: string;
  sectionName: string;
  gradeLevel: string;
  levelType: string;
  loadId: string | null;
  subjectCode: string | null;
  subjectName: string | null;
  startsAt: string | null;
  endsAt: string | null;
  graceMinutes: number;
  openedAt: string;
  openedByName: string | null;
  closedAt: string | null;
  marked: number;
}

export interface SessionListPayload {
  date: string;
  isToday: boolean;
  sessions: SessionRow[];
}

export interface BoardRow {
  enrollmentId: string;
  studentId: string;
  lrn: string | null;
  firstName: string;
  lastName: string;
  middleName: string | null;
  sex: string | null;
  status: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED' | null;
  timeIn: string | null;
  scannedAt: string | null;
  timeOut: string | null;
  minutesLate: number | null;
  note: string | null;
  marked: boolean;
  scanned: boolean;
}

export interface BoardScan {
  id: string;
  kind: ScanKind;
  result: ScanResult;
  idValue: string;
  scannedAt: string;
  deviceLabel: string | null;
  scannedByName: string | null;
  personName: string | null;
}

export interface BoardPayload {
  /** Present on `open`/`close` only — the route that created the session. */
  created?: boolean;
  session: {
    id: string;
    status: SessionStatus;
    mode: string;
    date: string;
    sectionId: string;
    sectionName: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    loadId: string | null;
    subjectCode: string | null;
    subjectName: string | null;
    startsAt: string | null;
    endsAt: string | null;
    graceMinutes: number;
    openedAt: string;
    openedByName: string | null;
    closedAt: string | null;
  };
  rows: BoardRow[];
  scans: BoardScan[];
  summary: {
    total: number;
    marked: number;
    unmarked: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
    coverageRate: number | null;
  };
}

/** The scan reply — identical for students and staff, accepted or refused. */
export interface ScanReply {
  result: ScanResult;
  applied: boolean;
  message: string;
  scannedAt: string;
  kind: ScanKind;
  scanId: string | null;
  person: { kind: 'student' | 'staff'; name: string; reference: string | null } | null;
  mark: {
    status: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED';
    minutesLate: number | null;
    timeIn: string | null;
    timeOut: string | null;
  } | null;
  session: { sessionId: string | null; sectionName: string | null; subjectCode: string | null };
}

export interface ScanLogRow {
  id: string;
  kind: ScanKind;
  result: ScanResult;
  idValue: string;
  scannedAt: string;
  deviceLabel: string | null;
  personName: string | null;
  scannedByName: string | null;
  sessionId: string | null;
  sectionName: string | null;
}

export interface ScanLogPayload {
  from: string;
  to: string;
  scans: ScanLogRow[];
  summary: { total: number; accepted: number; rejected: number };
}

/** The kiosk's own ticker — deliberately slimmer than the ledger. */
export interface RecentPayload {
  scans: Array<{
    id: string;
    result: ScanResult;
    kind: ScanKind;
    idValue: string;
    scannedAt: string;
    personName: string | null;
    sectionName: string | null;
  }>;
}

export interface WorkEntry {
  day: string;
  start: string;
  end: string;
}

export interface StaffMonthPayload {
  month: string;
  employeeNo: string | null;
  name: string | null;
  workSchedule: WorkEntry[] | null;
  days: number;
  rows: Array<{
    date: string;
    timeIn: string | null;
    timeOut: string | null;
    minutesLate: number | null;
    status: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED';
    method: string;
    note: string | null;
  }>;
  summary: {
    recorded: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
  };
}

/** Campus-wide staff attendance for one day — the principal's view. */
export interface StaffDayPayload {
  date: string;
  isToday: boolean;
  rows: Array<{
    userId: string;
    name: string;
    role: string;
    employeeNo: string | null;
    workSchedule: WorkEntry[] | null;
    recorded: boolean;
    status: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED' | null;
    timeIn: string | null;
    timeOut: string | null;
    minutesLate: number | null;
    method: string | null;
    note: string | null;
  }>;
  summary: {
    staff: number;
    recorded: number;
    /** Not "absent" — nobody has marked them either way yet. */
    notIn: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
  };
}

/* --------------------------------- helpers --------------------------------- */

/** `2026-10-13T07:31:00Z` → `07:31` in the operator's own zone. */
export function clockOf(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * `2h 14m` between a time-in and a time-out.
 *
 * Shown as a duration rather than a second clock so the board answers "how long
 * were they here" without the reader doing subtraction.
 */
export function durationBetween(from: string | null, to: string | null): string {
  if (!from || !to) return '—';
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return '—';
  const minutes = Math.round((end - start) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** The window a session is enforcing, as the operator needs to read it. */
export function windowLabel(session: {
  startsAt: string | null;
  endsAt: string | null;
  graceMinutes: number;
}): string {
  if (!session.startsAt) return 'No scheduled window — any time counts as on time';
  const grace = session.graceMinutes > 0 ? ` · ${session.graceMinutes} min grace` : '';
  return `${clockOf(session.startsAt)}–${clockOf(session.endsAt)}${grace}`;
}

/** The label a kiosk shows at the top: what this station is collecting for. */
export function sessionLabel(session: {
  sectionName: string;
  subjectCode: string | null;
  subjectName: string | null;
  loadId: string | null;
}): string {
  if (!session.loadId) return `${session.sectionName} · homeroom`;
  return `${session.subjectCode ?? 'Class'} · ${session.sectionName}`;
}
