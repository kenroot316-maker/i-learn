/**
 * Canonical delivery phases — mirror docs/06-roadmap-phases-and-delivery-plan.md.
 * Anchored to the Philippine academic calendar (enrollment Mar–May, SY opens Jun–Aug).
 */
export interface PhaseDef {
  id: 'P0' | 'P1' | 'P2' | 'P3' | 'P4';
  name: string;
  window: string;
  goal: string;
}

export const PHASES: readonly PhaseDef[] = [
  { id: 'P0', name: 'Discovery & Design', window: 'Weeks 1–6', goal: 'Final data model, UX design system, architecture spikes, compliance gap analysis.' },
  { id: 'P1', name: 'Foundation', window: 'Months 2–5', goal: 'Tenancy, auth/RBAC, SIS core, admissions, portal skeletons, SF1 — before peak enrollment.' },
  { id: 'P2', name: 'Academic Core', window: 'Months 5–9', goal: 'Curriculum/sections, scheduling, attendance, grading, finance — before Q1 grade submission.' },
  { id: 'P3', name: 'Formation & Intelligence', window: 'Months 9–12', goal: 'Faith Formation, LMS-lite, HR, BI dashboards, CHED reports.' },
  { id: 'P4', name: 'Scale & AI', window: 'Year 2', goal: 'AI features, mobile apps, Extended Campus Suite, integration marketplace.' },
] as const;
