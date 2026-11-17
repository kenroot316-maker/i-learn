'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { AdminElectionDetail } from '@/components/vote/types';

/* ------------------------------- date inputs ------------------------------ */

/**
 * `datetime-local` and the API speak different dialects: the input hands back a
 * local wall-clock string with no zone, and the DTO requires ISO-8601. These two
 * convert between them through the browser's own zone — which is the timezone
 * the person typing actually means — and the API stores an instant, so nothing
 * is lost in the round trip.
 */
export function localInputToIso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/* --------------------------------- labels -------------------------------- */

/** The roles an election draws its roll from — mirrors the API's own allow-list. */
export const ELIGIBLE_ROLE_OPTIONS = [
  { value: 'STUDENT', label: 'Students' },
  { value: 'FACULTY', label: 'Faculty' },
  { value: 'PARENT', label: 'Parents' },
] as const;

const ROLE_LABEL: Record<string, string> = {
  STUDENT: 'Students',
  FACULTY: 'Faculty',
  PARENT: 'Parents',
};

export function eligibleRoleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

/**
 * One line describing who may vote. The roll is the whole eligibility rule, so
 * this is shown verbatim next to the Seal button rather than summarised away.
 */
export function eligibilitySummary(eligibility: AdminElectionDetail['eligibility']): string {
  const parts: string[] = [];
  if (eligibility.roles.length) parts.push(eligibility.roles.map(eligibleRoleLabel).join(', '));
  if (eligibility.levelTypes.length) parts.push(eligibility.levelTypes.join(', '));
  if (eligibility.gradeLevels.length) parts.push(eligibility.gradeLevels.join(', '));
  if (eligibility.programs.length) parts.push(eligibility.programs.join(', '));
  return parts.length ? parts.join(' · ') : 'Nobody — no criteria set';
}

/* --------------------------- eligibility options -------------------------- */

interface SectionRow {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
}

export interface EligibilityOptions {
  /** Level types that actually have sections on this campus, in campus order. */
  levelTypes: string[];
  /** Grade levels grouped by level type — the narrowest useful presentation. */
  gradeLevelsByType: Record<string, string[]>;
  /** Every grade level at once, for a campus-wide picker. */
  gradeLevels: string[];
  programs: string[];
  loading: boolean;
  error: string | null;
}

const EMPTY_OPTIONS: EligibilityOptions = {
  levelTypes: [],
  gradeLevelsByType: {},
  gradeLevels: [],
  programs: [],
  loading: true,
  error: null,
};

/**
 * The eligibility pickers offer what the campus actually runs, read from its own
 * sections rather than a hardcoded DepEd list — a campus with no G7 section
 * should not be offered "G7" as a narrowing, because the roll would come back
 * empty and the election could not open.
 */
export function useEligibilityOptions(
  enabled: boolean,
  fallbackLevelTypes: string[],
): EligibilityOptions {
  const [options, setOptions] = useState<EligibilityOptions>(EMPTY_OPTIONS);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const sections = await api<SectionRow[]>('/academic/sections');
        if (cancelled) return;
        const byType: Record<string, string[]> = {};
        const programs = new Set<string>();
        for (const section of sections) {
          const list = byType[section.levelType] ?? (byType[section.levelType] = []);
          if (section.gradeLevel && !list.includes(section.gradeLevel)) list.push(section.gradeLevel);
          if (section.program) programs.add(section.program);
        }
        const ordered = fallbackLevelTypes.filter((type) => byType[type]);
        for (const type of Object.keys(byType)) {
          if (!ordered.includes(type)) ordered.push(type);
        }
        setOptions({
          levelTypes: ordered,
          gradeLevelsByType: byType,
          gradeLevels: Object.values(byType).flat(),
          programs: [...programs].sort((a, b) => a.localeCompare(b)),
          loading: false,
          error: null,
        });
      } catch (e) {
        if (cancelled) return;
        // A reader without academic access still gets the role buckets — the
        // level/grade/program narrowing is optional, so this degrades rather
        // than blocking election setup.
        setOptions({
          ...EMPTY_OPTIONS,
          levelTypes: fallbackLevelTypes,
          loading: false,
          error: (e as Error).message,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, fallbackLevelTypes.join('|')]);

  return options;
}

/* ---------------------------------- CSV ---------------------------------- */

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Client-side CSV export. The numbers on screen are already exactly what should
 * leave the building, so a round trip to a new endpoint would only add a second
 * implementation of the same query.
 */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): void {
  // A BOM, so Excel reads UTF-8 names as they are written instead of mojibake.
  const body = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([`﻿${body}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** `2026-10-13_ssg-election` — safe as a filename on every platform. */
export function fileStem(...parts: Array<string | null | undefined>): string {
  return parts
    .filter(Boolean)
    .join('_')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/* ------------------------------- lifecycle -------------------------------- */

/** The ballot is editable only while the election is still being built. */
export function isConfigurable(status: string): boolean {
  return status === 'DRAFT' || status === 'SCHEDULED';
}

export function isDecided(status: string): boolean {
  return status === 'CLOSED' || status === 'PUBLISHED';
}
