'use client';

import { useEffect, useState } from 'react';
import type { BadgeTone } from '@/components/ui';

/**
 * Shared registrar types, DepEd vocabulary and helpers.
 * Contract: docs/agents/DESIGN-SYSTEM.md · scope: docs/agents/SHARED-MEMORY.md.
 * AGENT-ACADEMIC owns this file.
 */

/* ----------------------------------- gate ---------------------------------- */

/** Roles admitted to the registrar portal (mirrors the API's @Roles). */
export const REGISTRAR_ROLES = ['SUPER_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN'] as const;

/* ---------------------------------- levels --------------------------------- */

export const LEVEL_TYPES = ['JHS', 'SHS', 'COLLEGE'] as const;
export type LevelType = (typeof LEVEL_TYPES)[number];

export const LEVEL_LABELS: Record<string, string> = {
  JHS: 'Junior High School',
  SHS: 'Senior High School',
  COLLEGE: 'College',
};

export const LEVEL_SHORT: Record<string, string> = {
  JHS: 'JHS',
  SHS: 'SHS',
  COLLEGE: 'College',
};

/** Basic Ed = JHS + SHS (DepEd), College = CHED. */
export function isBasicEd(levelType: string | null | undefined): boolean {
  return !!levelType && levelType !== 'COLLEGE';
}

export function levelLabel(levelType: string | null | undefined): string {
  if (!levelType) return '—';
  return LEVEL_LABELS[levelType] ?? levelType;
}

export const ENROLLMENT_STATUSES = ['ENROLLED', 'TRANSFERRED_OUT', 'DROPPED', 'GRADUATED'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

const ENROLLMENT_STATUS_LABELS: Record<string, string> = {
  ENROLLED: 'Enrolled',
  TRANSFERRED_OUT: 'Transferred out',
  DROPPED: 'Dropped',
  GRADUATED: 'Graduated',
};

export function enrollmentLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return ENROLLMENT_STATUS_LABELS[status] ?? status;
}

/** Colour is data: only live/finished states carry a tone. */
export function enrollmentTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case 'ENROLLED':
      return 'green';
    case 'DROPPED':
      return 'red';
    case 'TRANSFERRED_OUT':
      return 'amber';
    case 'GRADUATED':
      return 'blue';
    default:
      return 'gray';
  }
}

export const ATTENDANCE_CODES = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const;
export type AttendanceCode = (typeof ATTENDANCE_CODES)[number];

export const ATTENDANCE_LABELS: Record<string, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  ABSENT: 'Absent',
  EXCUSED: 'Excused',
};

/** SF2 / daily sheet letters (P present, L late, A absent, E excused). */
export const ATTENDANCE_LETTERS: Record<string, string> = {
  PRESENT: 'P',
  LATE: 'L',
  ABSENT: 'A',
  EXCUSED: 'E',
};

export function attendanceTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case 'PRESENT':
      return 'green';
    case 'LATE':
      return 'amber';
    case 'ABSENT':
      return 'red';
    case 'EXCUSED':
      return 'blue';
    default:
      return 'gray';
  }
}

export const TERM_TYPE_LABELS: Record<string, string> = {
  QUARTER: 'Quarter',
  SEMESTER: 'Semester',
  SUMMER: 'Summer',
};

/* ---------------------------------- payloads -------------------------------- */

export interface CampusRef {
  id: string;
  name: string;
  slug: string;
}

export interface TermRef {
  id: string;
  code: string;
  type: string;
  startsAt: string;
  endsAt: string;
  active?: boolean;
  containsToday?: boolean;
}

export interface OverviewPayload {
  campus: (CampusRef & { levelTypes: string[]; faithFormationEnabled: boolean }) | null;
  academicYear: { id: string; code: string; startsAt: string; endsAt: string } | null;
  activeTerm: TermRef | null;
  terms: TermRef[];
  counts: {
    students: number;
    sections: number;
    subjects: number;
    loads: number;
    capacity: number;
    enrolled: number;
  };
  levels: Array<{
    levelType: string;
    gradeLevel: string;
    sections: number;
    capacity: number;
    enrolled: number;
  }>;
  statusCounts: Array<{ status: string; count: number }>;
  attendance: {
    date: string;
    isToday: boolean;
    marked: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
  };
}

export interface YearRow {
  id: string;
  code: string;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  sections: number;
  enrollments: number;
  terms: TermRef[];
}

export interface YearsPayload {
  activeYearId: string | null;
  years: YearRow[];
}

export interface SectionRow {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
  capacity: number;
  adviser: { id: string; name: string } | null;
  academicYear: { id: string; code: string };
  enrolled: number;
  loads: number;
  enrollments: number;
}

export interface SubjectRow {
  id: string;
  code: string;
  name: string;
  levelType: string;
  gradeLevel: string;
  units: number | null;
  loads: number;
}

export interface FacultyRef {
  id: string;
  name: string;
  email: string;
}

export interface ScheduleEntry {
  day: string;
  start: string;
  end: string;
  room: string | null;
}

export interface LoadRow {
  id: string;
  schedule: ScheduleEntry[];
  today: ScheduleEntry[];
  faculty: { id: string; name: string } | null;
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    capacity: number;
    adviser: { id: string; name: string } | null;
  };
  subject: {
    id: string;
    code: string;
    name: string;
    units: number | null;
    levelType: string;
    gradeLevel: string;
  };
  term: TermRef;
  enrolled: number;
}

export interface LoadsPayload {
  today: string;
  activeTermId: string | null;
  terms: TermRef[];
  loads: LoadRow[];
}

export interface DirectoryRow {
  id: string;
  lrn: string | null;
  status: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  sex: string | null;
  enrollmentId: string | null;
  enrollmentStatus: string | null;
  levelType: string | null;
  gradeLevel: string | null;
  sectionName: string | null;
  program: string | null;
  academicYearCode: string | null;
}

export interface EnrollmentRow {
  id: string;
  status: string;
  createdAt: string;
  student: {
    id: string;
    lrn: string | null;
    firstName: string;
    lastName: string;
    middleName: string | null;
    name: string;
  };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
  };
  academicYear: { id: string; code: string };
}

export interface CandidateRow {
  id: string;
  lrn: string | null;
  firstName: string;
  lastName: string;
  middleName: string | null;
  sex: string | null;
}

export interface CandidatesPayload {
  academicYearId: string | null;
  candidates: CandidateRow[];
}

export interface ProfilePayload {
  student: {
    id: string;
    lrn: string | null;
    status: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    birthDate: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    campus: CampusRef | null;
  };
  current: {
    enrollmentId: string;
    status: string;
    sectionName: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
    academicYearCode: string;
  } | null;
  guardians: Array<{
    name: string;
    relationship: string;
    phone: string | null;
    email: string | null;
    occupation: string | null;
  }>;
  enrollments: Array<{
    id: string;
    status: string;
    createdAt: string;
    academicYear: { id: string; code: string; startsAt: string; endsAt: string };
    section: {
      id: string;
      name: string;
      gradeLevel: string;
      levelType: string;
      program: string | null;
      adviserName: string | null;
    };
  }>;
  attendance: {
    summary: {
      PRESENT: number;
      LATE: number;
      ABSENT: number;
      EXCUSED: number;
      total: number;
      rate: number | null;
      month: string;
    };
    recent: Array<{
      id: string;
      date: string;
      subjectCode: string | null;
      subjectName: string | null;
      status: string;
      note: string | null;
    }>;
  };
  grades: {
    terms: Array<{
      id: string;
      code: string;
      type: string;
      academicYearCode: string;
      startsAt: string;
      endsAt: string;
      gwa: number | null;
      subjects: Array<{
        subjectId: string;
        code: string;
        name: string;
        units: number | null;
        levelType: string;
        final: number | null;
        components: Array<{
          component: string;
          rawScore: number | null;
          baseScore: number | null;
          transmuted: number | null;
          remarks: string | null;
        }>;
      }>;
    }>;
  };
  finance: {
    assessmentTotal: number;
    paid: number;
    balance: number;
    assessments: Array<{
      id: string;
      academicYear: { id: string; code: string };
      total: number;
      paid: number;
      balance: number;
      items: Array<{ id: string; name: string; amount: number }>;
    }>;
    payments: Array<{
      id: string;
      orNumber: string;
      amount: number;
      method: string;
      status: string;
      reference: string | null;
      note: string | null;
      paidAt: string;
    }>;
  };
}

export interface Sf1Payload {
  school: { name: string; slug: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    track: string | null;
    adviserName: string | null;
    capacity: number;
  };
  academicYear: { code: string; startsAt: string; endsAt: string };
  rows: Array<{
    no: number;
    studentId: string;
    lrn: string | null;
    lastName: string;
    firstName: string;
    middleName: string | null;
    name: string;
    sex: string | null;
    birthDate: string | null;
    age: number | null;
    address: string | null;
    guardian: string | null;
    guardianRelationship: string | null;
    guardianContact: string | null;
    status: string;
  }>;
  summary: { male: number; female: number; total: number };
}

export interface Sf2Payload {
  school: { name: string; slug: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: string;
    program: string | null;
    adviserName: string | null;
  };
  academicYear: { code: string };
  month: string;
  columns: Array<{ date: string; day: string; weekday: string; future: boolean }>;
  rows: Array<{
    no: number;
    studentId: string;
    lrn: string | null;
    lastName: string;
    firstName: string;
    middleName: string | null;
    name: string;
    sex: string | null;
    marks: Record<string, { code: string; source: string }>;
    present: number;
    late: number;
    absent: number;
    excused: number;
    marked: number;
  }>;
  legend: Array<{ status: string; letter: string }>;
  summary: {
    male: number;
    female: number;
    total: number;
    schoolDays: number;
    classDays: number;
  };
}

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: string[];
  pinned: boolean;
  publishedAt: string;
  authorName: string;
  scope: 'network' | 'campus';
}

/* ---------------------------------- helpers -------------------------------- */

export function fullName(person: {
  firstName: string;
  middleName?: string | null;
  lastName: string;
}): string {
  return [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ');
}

/** 'Dela Cruz, Juan' — the roster form used on DepEd forms. */
export function rosterName(person: { firstName: string; lastName: string }): string {
  return `${person.lastName}, ${person.firstName}`;
}

export function scheduleText(entries: ScheduleEntry[] | null | undefined): string {
  if (!entries || entries.length === 0) return 'No schedule set';
  return entries
    .map((entry) => `${entry.day} ${entry.start}–${entry.end}${entry.room ? ` · ${entry.room}` : ''}`)
    .join('  |  ');
}

export function percent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '—';
  return `${value.toFixed(digits)}%`;
}

export function score2(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(2);
}

/** '2026-10-13' → 'Oct 13, 2026' without timezone surprises. */
export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** '2026-10' → 'October 2026'. */
export function monthLabel(month: string | null | undefined): string {
  if (!month) return '—';
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** Today on the server's calendar as 'YYYY-MM-DD' — the sheets' default date. */
export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function monthIso(): string {
  return todayIso().slice(0, 7);
}

/** Trailing debounce for search inputs. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** CSV download from a header row + body rows (client-side, no dependency). */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | null>>): void {
  const escape = (cell: string | number | null | undefined) => {
    const value = cell === null || cell === undefined ? '' : String(cell);
    return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  };
  const csv = [header, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Grade-level options in DepEd order (G7–G12 + College year levels). */
export const GRADE_LEVELS: Record<string, string[]> = {
  JHS: ['G7', 'G8', 'G9', 'G10'],
  SHS: ['G11', 'G12'],
  COLLEGE: ['1st Year', '2nd Year', '3rd Year', '4th Year'],
};

/** Basic Ed subjects live on WW/PT/QA (30/50/20); College on the final grade. */
export const BASIC_ED_WEIGHTS = { WW: 30, PT: 50, QA: 20 } as const;

/**
 * Who may WRITE the registrar domain (item #14 C13/C12 — import, transferee
 * evaluation; also 2A): enrollment movement, student import, academic setup.
 * Mirrors the API's ENROLLMENT_WRITE / ACADEMIC_WRITE on
 * apps/api/src/modules/{enrollment,academic}/*.controller.ts — PRINCIPAL and
 * DEAN are read-only leadership there, so the UI must never offer them a
 * mutation button that can only end in a 403.
 */
export const REGISTRAR_WRITE_ROLES: ReadonlyArray<string> = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'REGISTRAR',
];

export function canWriteRegistrar(role: string | null | undefined): boolean {
  return !!role && (REGISTRAR_WRITE_ROLES as ReadonlyArray<string>).includes(role);
}
