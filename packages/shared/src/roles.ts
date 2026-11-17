/**
 * Canonical AASS role keys — mirror the 11 canonical roles in
 * docs/01-vision-scope-and-stakeholder-analysis.md.
 * Used by RBAC (M2), seeds, and the web shell.
 */
export const ROLE_KEYS = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'REGISTRAR',
  'PRINCIPAL',
  'DEAN',
  'FACULTY',
  'STUDENT',
  'PARENT',
  'ACCOUNTING',
  'FFC',
  'HR_OFFICER',
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Readonly<Record<RoleKey, string>> = {
  SUPER_ADMIN: 'Super Admin (network level)',
  CAMPUS_ADMIN: 'Campus Admin',
  REGISTRAR: 'Registrar',
  PRINCIPAL: 'Principal (Basic Ed)',
  DEAN: 'Dean (College)',
  FACULTY: 'Faculty',
  STUDENT: 'Student',
  PARENT: 'Parent/Guardian',
  ACCOUNTING: 'Accounting/Cashier',
  FFC: 'Faith Formation Coordinator (FFC)',
  HR_OFFICER: 'HR Officer',
};
