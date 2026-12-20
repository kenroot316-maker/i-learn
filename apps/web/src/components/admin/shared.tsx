'use client';

import { useEffect, useState } from 'react';
import { ROLE_KEYS, ROLE_LABELS, type RoleKey } from '@aass/shared';
import type { BadgeTone } from '@/components/ui';

/**
 * Shared admin-console types, vocabulary, and helpers.
 * Contract: docs/agents/DESIGN-SYSTEM.md · scope: docs/agents/SHARED-MEMORY.md.
 * AGENT-ADMIN owns this file.
 */

/* ---------------------------------- roles ---------------------------------- */

/** Roles admitted to the admin console (mirrors UsersController's @Roles). */
export const ADMIN_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'HR_OFFICER'] as const;

/** Network-level roles: no campus assignment, full-network visibility. */
export const NETWORK_ROLES = ['SUPER_ADMIN', 'HR_OFFICER'] as const;

/** True when a role is network-level (no campus assignment). */
export function isNetworkRole(role: string | null | undefined): boolean {
  return !!role && (NETWORK_ROLES as readonly string[]).includes(role);
}

/** Directory scope for /admin/staff — everyone except students and parents. */
export const STAFF_ROLES: RoleKey[] = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'HR_OFFICER',
  'REGISTRAR',
  'PRINCIPAL',
  'DEAN',
  'FACULTY',
  'ACCOUNTING',
  'FFC',
];

/** Faculty & Staff tabs. */
export const STAFF_GROUP: Record<'all' | 'faculty' | 'leadership' | 'administration', RoleKey[]> = {
  all: STAFF_ROLES,
  faculty: ['FACULTY'],
  leadership: ['REGISTRAR', 'PRINCIPAL', 'DEAN'],
  administration: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'HR_OFFICER', 'ACCOUNTING', 'FFC'],
};

/** Short, human labels for dense badges/selects (ROLE_LABELS are long-form). */
const SHORT_ROLE: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  CAMPUS_ADMIN: 'Campus Admin',
  REGISTRAR: 'Registrar',
  PRINCIPAL: 'Principal',
  DEAN: 'Dean',
  FACULTY: 'Faculty',
  STUDENT: 'Student',
  PARENT: 'Parent',
  ACCOUNTING: 'Accounting',
  FFC: 'FF Coordinator',
  HR_OFFICER: 'HR Officer',
};

export function shortRole(role: string | null | undefined): string {
  if (!role) return '—';
  return SHORT_ROLE[role] ?? (ROLE_LABELS as Record<string, string>)[role] ?? role;
}

export const ROLE_OPTIONS: Array<{ value: RoleKey; label: string }> = ROLE_KEYS.map((key) => ({
  value: key,
  label: SHORT_ROLE[key] ?? key,
}));

/** Badge tone for a role — restrained: only network roles carry colour. */
export function roleTone(role: string): BadgeTone {
  if (role === 'SUPER_ADMIN') return 'purple';
  if (role === 'HR_OFFICER') return 'blue';
  if (role === 'CAMPUS_ADMIN') return 'blue';
  return 'gray';
}

/** Badge tone for an audit entity. */
export function entityTone(entity: string): BadgeTone {
  switch (entity) {
    case 'User':
      return 'blue';
    case 'Campus':
      return 'purple';
    case 'Announcement':
      return 'amber';
    case 'Payment':
      return 'green';
    default:
      return 'gray';
  }
}

/* --------------------------------- levels ---------------------------------- */

export const LEVEL_TYPES = ['JHS', 'SHS', 'COLLEGE'] as const;
export type LevelType = (typeof LEVEL_TYPES)[number];

export const LEVEL_LABELS: Record<LevelType, string> = {
  JHS: 'Junior High School',
  SHS: 'Senior High School',
  COLLEGE: 'College',
};

/* -------------------------------- audience --------------------------------- */

/** Compact audience label for badges — "All roles" or a comma list. */
export function audienceLabel(audience: string[] | null | undefined): string {
  if (!audience || audience.length === 0 || audience.includes('ALL')) return 'All roles';
  return audience.map((r) => shortRole(r)).join(', ');
}

/* ---------------------------------- meta ----------------------------------- */

/**
 * The before/after pair the C5 meta convention asks writers to record —
 * `meta: { before: {...}, after: {...}, ...context }`. Returns null whenever
 * the entry carries no such pair, so the audit drawer can choose between a
 * diff view and a plain JSON view.
 */
export function metaDiff(
  meta: Record<string, unknown> | null | undefined,
): { before: Record<string, unknown> | null; after: Record<string, unknown> | null } | null {
  if (!meta || typeof meta !== 'object') return null;
  const before = isPlainRecord(meta.before) ? meta.before : null;
  const after = isPlainRecord(meta.after) ? meta.after : null;
  if (!before && !after) return null;
  return { before, after };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** "created" / "removed" / "changed" — one word for a before/after entry. */
export function metaChangeKind(meta: Record<string, unknown> | null | undefined): string | null {
  const diff = metaDiff(meta);
  if (!diff) return null;
  if (diff.before && diff.after) return 'changed';
  return diff.after ? 'created' : 'removed';
}

/**
 * One-line summary of an audit entry's meta object. A before/after entry
 * collapses to a "changed/created/removed" word plus its other context keys —
 * the full pair belongs to the detail drawer, not a table cell.
 */
export function metaSummary(meta: Record<string, unknown> | null | undefined): string {
  if (!meta) return '—';
  const entries = Object.entries(meta).filter(([, v]) => v !== null && v !== undefined);
  if (entries.length === 0) return '—';
  const flat = ([k, v]: [string, unknown]) =>
    `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
  const change = metaChangeKind(meta);
  const others = entries.filter(([k]) => k !== 'before' && k !== 'after');
  const head = others.slice(0, change ? 2 : 3).map(flat).join(' · ');
  if (change) return `${head ? `${head} · ` : ''}${change}`;
  return head || '—';
}

/** True when a cell has something the drawer can expand into. */
export function metaHasDetail(meta: Record<string, unknown> | null | undefined): boolean {
  return !!meta && Object.keys(meta).length > 0;
}

/* ---------------------------------- hooks ---------------------------------- */

/** Trailing debounce for search inputs. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/* ---------------------------------- types ---------------------------------- */

export interface CampusRow {
  id: string;
  name: string;
  slug: string;
  levelTypes: string[];
  faithFormationEnabled: boolean;
  featureFlags?: Record<string, unknown> | null;
  /** Wave 6 — the public /enroll marketing profile (nullable, published facts). */
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  createdAt?: string;
}

export interface CampusCounts {
  students: number;
  academicYears: number;
  sections: number;
  users: number;
}

export interface CampusDetail extends CampusRow {
  counts: CampusCounts;
}

export interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  campusId: string | null;
  campusName: string | null;
  active: boolean;
  createdAt: string;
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

export interface AuditRow {
  id: string;
  campusId: string | null;
  actorName: string;
  action: string;
  entity: string;
  entityId: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
