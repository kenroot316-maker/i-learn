/**
 * Canonical AASS module catalog — mirrors docs/03-feature-catalog-and-modules.md.
 * These IDs are the shared vocabulary across planning docs, code modules,
 * events, permissions, and the UI. Never rename an ID; deprecate and add.
 */
export type PhaseId = 'P1' | 'P2' | 'P3' | 'P4' | 'future';

export interface ModuleDef {
  id: string;
  name: string;
  /** Phase where the module's Must-scope is delivered (see phases.ts). */
  phase: PhaseId;
  summary: string;
}

export const MODULES: readonly ModuleDef[] = [
  {
    id: 'M1',
    name: 'Tenancy & Organization Management',
    phase: 'P1',
    summary: 'Organization → Campus → Academic Year → Term hierarchy, campus feature flags.',
  },
  {
    id: 'M2',
    name: 'Identity, Access & RBAC',
    phase: 'P1',
    summary: 'Keycloak SSO + MFA, scoped roles, delegated admin, API keys.',
  },
  {
    id: 'M3',
    name: 'Student Information System (SIS)',
    phase: 'P1',
    summary: 'Student 360 profile, guardians, document vault, movement history, alumni conversion.',
  },
  {
    id: 'M4',
    name: 'Admissions & Registrar',
    phase: 'P1',
    summary: 'Online applications, pipeline, entrance exams, OCR-assisted requirements, batch enrollment.',
  },
  {
    id: 'M5',
    name: 'Academic Management',
    phase: 'P2',
    summary: 'Curriculum versioning, sections, offerings, timetable with conflict detection, rooms.',
  },
  {
    id: 'M6',
    name: 'Attendance',
    phase: 'P2',
    summary: 'Homeroom + subject attendance, absence alerts, daily attendance record (SF2).',
  },
  {
    id: 'M7',
    name: 'Grading & Assessment',
    phase: 'P2',
    summary: 'DepEd grading — written work, performance tasks, quarterly assessments transmuted on the DepEd scale — plus college term grading, grade lock, honors, auto report card (SF9) and permanent record (SF10).',
  },
  {
    id: 'M8',
    name: 'LMS-lite',
    phase: 'P3',
    summary: 'Assignments, quizzes, rubrics, content library, syncs grades to the class record.',
  },
  {
    id: 'M9',
    name: 'Finance & Billing',
    phase: 'P2',
    summary: 'Fee structures, fee charges, GCash/Maya/Dragonpay, OR series, reconciliation, refunds.',
  },
  {
    id: 'M10',
    name: 'HR & Faculty Management',
    phase: 'P3',
    summary: 'Employee 360, PRC/LET credentials, teaching loads, evaluations, payroll-ready export.',
  },
  {
    id: 'M11',
    name: 'Faith Formation (Catholic toggle)',
    phase: 'P3',
    summary: 'Sacramental records, retreats, service hours, Mass attendance, formation reports. Per-campus toggle.',
  },
  {
    id: 'M12',
    name: 'Communication & Portals',
    phase: 'P1',
    summary: 'Portals (student/parent/faculty), announcements, SMS/email/push, emergency broadcast.',
  },
  {
    id: 'M13',
    name: 'Compliance & Government Reporting',
    phase: 'P1',
    summary: 'Student masterlist (SF1), daily attendance record (SF2), promotion report (SF5), promotion summary (SF6), report card (SF9) and permanent record (SF10) generation, EBEIS/LIS interop, CHED reports, PAASCU packs.',
  },
  {
    id: 'M14',
    name: 'Analytics, BI & AI',
    phase: 'P3',
    summary: 'Role dashboards, at-risk early warning, sectioning/scheduling optimizers, forecasting, chatbot.',
  },
  {
    id: 'M15',
    name: 'Extended Campus Suite',
    phase: 'future',
    summary: 'Library, facilities, clinic, guidance, alumni — Phase 4 backlog, not committed.',
  },
] as const;

export function moduleById(id: string): ModuleDef | undefined {
  return MODULES.find((m) => m.id === id);
}
