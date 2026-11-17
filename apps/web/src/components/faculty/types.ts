'use client';

import type { ScheduleEntry, TermRef } from '@/components/registrar/types';

/**
 * Shared faculty types, DepEd grading vocabulary and helpers.
 * Contract: docs/agents/DESIGN-SYSTEM.md · scope: docs/agents/SHARED-MEMORY.md.
 * AGENT-ACADEMIC owns this file.
 */

/** Faculty plus network administrators, whose read/oversight access is enforced by the API. */
export const FACULTY_ROLES = ['FACULTY', 'SUPER_ADMIN'] as const;

export const GRADE_COMPONENTS = ['WW', 'PT', 'QA', 'FINAL'] as const;
export type GradeComponent = (typeof GRADE_COMPONENTS)[number];

/** DepEd DO 8 s. 2015 component names — canonical glossary labels
 * (docs/TERMINOLOGY.md): full word first, code in parens for first mention. */
export const COMPONENT_LABELS: Record<string, string> = {
  WW: 'Written work (WW)',
  PT: 'Performance task (PT)',
  QA: 'Quarterly assessment (QA)',
  FINAL: 'Final grade',
};

export const COMPONENT_SHORT: Record<string, string> = {
  WW: 'WW',
  PT: 'PT',
  QA: 'QA',
  FINAL: 'Final',
};

/** Basic Ed weights — written works 30, performance tasks 50, quarterly 20. */
export const BASIC_ED_WEIGHTS = { WW: 30, PT: 50, QA: 20 } as const;

export const ATTENDANCE_CODES = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const;
export type AttendanceCode = (typeof ATTENDANCE_CODES)[number];

export const ATTENDANCE_LABELS: Record<string, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  ABSENT: 'Absent',
  EXCUSED: 'Excused',
};

export const ATTENDANCE_LETTERS: Record<string, string> = {
  PRESENT: 'P',
  LATE: 'L',
  ABSENT: 'A',
  EXCUSED: 'E',
};

export interface ClassScope {
  kind: 'load' | 'section';
  sectionId: string;
  sectionName: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
  capacity: number;
  loadId: string | null;
  subjectId: string | null;
  subjectCode: string | null;
  subjectName: string | null;
  term: TermRef | null;
  schedule: ScheduleEntry[];
  facultyName: string | null;
  adviserName: string | null;
}

export interface RosterPayload {
  date: string;
  isToday: boolean;
  isFuture: boolean;
  schoolDay: boolean;
  saved: boolean;
  savedAt: string | null;
  scope: ClassScope;
  rows: Array<{
    enrollmentId: string;
    studentId: string;
    lrn: string | null;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    status: AttendanceCode | null;
    note: string | null;
    recordedAt: string | null;
  }>;
  summary: {
    total: number;
    marked: number;
    unmarked: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
  };
}

export interface MarkResult {
  date: string;
  scope: ClassScope;
  created: number;
  updated: number;
  saved: number;
  tally: Record<AttendanceCode, number>;
}

export interface AttendanceSummaryPayload {
  scope: ClassScope;
  from: string | null;
  to: string | null;
  rows: Array<{
    no: number;
    enrollmentId: string;
    studentId: string;
    lrn: string | null;
    firstName: string;
    lastName: string;
    name: string;
    sex: string | null;
    PRESENT: number;
    LATE: number;
    ABSENT: number;
    EXCUSED: number;
    total: number;
    rate: number | null;
  }>;
  totals: {
    PRESENT: number;
    LATE: number;
    ABSENT: number;
    EXCUSED: number;
    total: number;
    rate: number | null;
  };
}

export interface GradeCell {
  id: string;
  raw: number | null;
  base: number | null;
  percent: number | null;
  updatedAt: string;
}

export interface SheetRow {
  no: number;
  enrollmentId: string;
  studentId: string;
  lrn: string | null;
  firstName: string;
  lastName: string;
  middleName: string | null;
  name: string;
  sex: string | null;
  components: { WW: GradeCell | null; PT: GradeCell | null; QA: GradeCell | null };
  final: {
    id: string;
    raw: number | null;
    base: number | null;
    percent: number | null;
    transmuted: number | null;
    remarks: string | null;
    updatedAt: string;
  } | null;
  parts: { WW: number | null; PT: number | null; QA: number | null };
  initial: number | null;
  transmuted: number | null;
  remarks: string | null;
  descriptor: string | null;
  passed: boolean | null;
  equivalent: { code: string; label: string; remark: string } | null;
  incomplete: string[];
}

export interface SheetPayload {
  scope: {
    loadId: string;
    sectionId: string;
    sectionName: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    subjectId: string;
    subjectCode: string;
    subjectName: string;
    termId: string;
    termCode: string;
    termType: string;
    termStartsAt: string;
    termEndsAt: string;
    isBasicEd: boolean;
    schedule: ScheduleEntry[];
    facultyName: string | null;
    adviserName: string | null;
  };
  locked: boolean;
  lockedAt: string | null;
  lockedByName: string | null;
  weights: { WW: number; PT: number; QA: number } | null;
  rows: SheetRow[];
  summary: {
    total: number;
    complete: number;
    incomplete: number;
    passing: number;
    failing: number;
    average: number | null;
    highest: number | null;
    lowest: number | null;
  };
}

/** Descriptor tone for a Basic Ed transmuted grade / College equivalent. */
export function gradeTone(passed: boolean | null): 'green' | 'red' | 'gray' {
  if (passed === null) return 'gray';
  return passed ? 'green' : 'red';
}

export function formatScore(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(digits);
}

/** '2026-10-13' → 'Mon, Oct 13' for the attendance date strip. */
export function weekdayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** First day of the current month as 'YYYY-MM-01' — the summary's default window. */
export function monthStartIso(): string {
  return `${todayIso().slice(0, 7)}-01`;
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** The next class today, or null when the day is done. */
export function nextToday(loads: Array<{ today: { start: string }[] }>): { start: string } | null {
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcoming = loads
    .flatMap((load) => load.today)
    .filter((entry) => minutesOf(entry.start) >= nowMinutes)
    .sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
  return upcoming[0] ?? null;
}
