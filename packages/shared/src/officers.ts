/**
 * Class officers (P39 → college structure) — the catalog shared by the API
 * (validation) and the web (pickers, labels). A school's officers exist at
 * three nested scopes:
 *
 *   SECTION       — one set/class: BSIT-1-A elects its own officers.
 *   PROGRAM_LEVEL — one course's year level: all BSIT 1st-Year sections
 *                   together elect program-level officers.
 *   DEPARTMENT    — a whole department: College of Computer Studies officers.
 *
 * Positions follow the standard Philippine class-officer slate. The API
 * accepts any of these, or a custom label up to 60 chars — schools rename
 * things, and the record must not fight them.
 */

export type OfficerScopeValue = 'SECTION' | 'PROGRAM_LEVEL' | 'DEPARTMENT';

export const OFFICER_SCOPES: OfficerScopeValue[] = [
  'SECTION',
  'PROGRAM_LEVEL',
  'DEPARTMENT',
];

export const OFFICER_SCOPE_LABELS: Record<OfficerScopeValue, string> = {
  SECTION: 'Class set',
  PROGRAM_LEVEL: 'Program year level',
  DEPARTMENT: 'Department',
};

/** The standard Philippine class-officer slate, in ceremony order. */
export const OFFICER_POSITIONS: string[] = [
  'President',
  'Vice President',
  'Secretary',
  'Treasurer',
  'Auditor',
  'Public Information Officer',
  'Business Manager',
  'Sergeant-at-Arms',
  'Muse',
  'Escort',
];

export function isOfficerScope(value: unknown): value is OfficerScopeValue {
  return typeof value === 'string' && (OFFICER_SCOPES as string[]).includes(value);
}

/** A position is valid if it is a known one or any 1–60 char custom label. */
export function isValidOfficerPosition(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 60;
}
