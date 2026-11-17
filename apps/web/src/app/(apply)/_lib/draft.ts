'use client';

import { useEffect, useRef, useState } from 'react';
import type { DraftInput } from './types';

/**
 * The draft that survives the phone.
 *
 * The failure this exists for is specific and common: a parent on a mid-range
 * Android, on prepaid data, twenty minutes into the form, taps "Take a photo".
 * The OS backgrounds the tab to open the camera, and on return the tab has been
 * evicted — and an unsaved form is empty. It happens at exactly the step this
 * feature adds, so the draft is written to `localStorage` on **every** change,
 * debounced, and restored on mount.
 *
 * Two deliberate choices:
 *   - there is **no "Save draft" button**. A button that must be pressed is a
 *     button that will not be pressed, and the failure mode is a lost form.
 *   - the store is keyed by campus code, so a family applying to one campus
 *     cannot have another campus's draft restored over the top of theirs.
 */

export const DRAFT_KEY_PREFIX = 'aass.apply.draft.';
const LAST_CAMPUS_KEY = 'aass.apply.lastCampus';

export interface DraftSnapshot {
  campusCode: string;
  reference: string | null;
  draftToken: string | null;
  step: number;
  values: DraftInput;
  savedAt: string;
}

export function emptyDraft(): DraftInput {
  return {
    applicantType: '',
    levelType: '',
    gradeLevel: '',
    program: '',
    track: '',
    alternateProgram: '',
    department: '',
    priorStrand: '',
    firstName: '',
    lastName: '',
    middleName: '',
    sex: '',
    birthDate: '',
    birthPlace: '',
    nationality: 'Filipino',
    religion: '',
    lrn: '',
    addressStreet: '',
    addressBarangay: '',
    addressCity: '',
    addressProvince: '',
    guardianName: '',
    guardianRelation: '',
    guardianPhone: '',
    guardianEmail: '',
    previousSchool: '',
    previousSchoolAddress: '',
    lastGradeCompleted: '',
  };
}

/** Keys are on-disk shape, not UI state — never assume the stored object is whole. */
export function readDraft(campusCode: string): DraftSnapshot | null {
  if (typeof window === 'undefined' || !campusCode) return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY_PREFIX + campusCode);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraftSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      campusCode,
      reference: typeof parsed.reference === 'string' ? parsed.reference : null,
      draftToken: typeof parsed.draftToken === 'string' ? parsed.draftToken : null,
      step: typeof parsed.step === 'number' && parsed.step >= 1 && parsed.step <= 5 ? parsed.step : 1,
      values: { ...emptyDraft(), ...(parsed.values ?? {}) },
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    };
  } catch {
    // A private window can refuse storage, and a corrupted entry is not worth a
    // broken form. Either way the wizard simply starts empty.
    return null;
  }
}

export function writeDraft(snapshot: DraftSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DRAFT_KEY_PREFIX + snapshot.campusCode, JSON.stringify(snapshot));
    window.localStorage.setItem(LAST_CAMPUS_KEY, snapshot.campusCode);
  } catch {
    /* storage full or refused — the server draft is the second layer */
  }
}

export function clearDraft(campusCode: string): void {
  if (typeof window === 'undefined' || !campusCode) return;
  try {
    window.localStorage.removeItem(DRAFT_KEY_PREFIX + campusCode);
  } catch {
    /* ignore */
  }
}

/** The campus a half-finished wizard belongs to, so a bare refresh still resumes. */
export function rememberCampus(campusCode: string): void {
  if (typeof window === 'undefined' || !campusCode) return;
  try {
    window.localStorage.setItem(LAST_CAMPUS_KEY, campusCode);
  } catch {
    /* ignore */
  }
}

export function lastCampus(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_CAMPUS_KEY);
  } catch {
    return null;
  }
}

export const AUTOSAVE_DEBOUNCE_MS = 400;

export interface DraftAutosave {
  campusCode: string;
  reference: string | null;
  draftToken: string | null;
  step: number;
  values: DraftInput;
  /**
   * False until the mount restore has run. Without this a pristine empty form
   * would overwrite a stored draft in the 400ms window before `readDraft` has
   * had a chance to put the answers back — which is the exact failure the whole
   * module exists to prevent.
   */
  enabled: boolean;
}

/**
 * Debounced write-on-change. 400ms is short enough that a tab eviction almost
 * never loses a keystroke and long enough that typing a name is one write rather
 * than forty.
 *
 * Two details that are load-bearing:
 *   - the effect is keyed on a **serialised content key**, never the object and
 *     never the whole snapshot. `savedAt` is stamped here, at write time: if the
 *     caller stamped it per render it would change on every render, re-arm the
 *     timer forever, and the "debounce" would write on every keystroke.
 *   - `enabled` gates the write, so the restore always wins the race on mount.
 */
export function useLocalDraft(input: DraftAutosave): { savedAt: string | null } {
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const latest = useRef(input);
  latest.current = input;

  const campusCode = input.campusCode;
  const key = input.enabled
    ? JSON.stringify({
        step: input.step,
        values: input.values,
        reference: input.reference,
        draftToken: input.draftToken,
      })
    : null;

  useEffect(() => {
    if (!key || !campusCode) return;
    const timer = window.setTimeout(() => {
      const current = latest.current;
      if (!current.enabled || !current.campusCode) return;
      const stamp = new Date().toISOString();
      writeDraft({
        campusCode: current.campusCode,
        reference: current.reference,
        draftToken: current.draftToken,
        step: current.step,
        values: current.values,
        savedAt: stamp,
      });
      setSavedAt(stamp);
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // `latest` is a ref on purpose: this effect must fire on a content change,
    // not on every render.
  }, [key, campusCode]);

  return { savedAt };
}
