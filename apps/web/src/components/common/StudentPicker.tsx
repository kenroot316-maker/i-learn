'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, ErrorNote, Input, Spinner, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { useDebounced } from '@/components/admin/shared';

/**
 * Shared searchable learner picker (item #14, C14 — verbatim legacy port).
 *
 * Backed by GET /v1/enrollment/students — the registrar's learner directory —
 * instead of GET /v1/students, which caps at 100 rows with no search and let
 * students beyond the first 100 silently vanish from every picker modal.
 * The directory supports `q=` (name or LRN, case-insensitive contains) and
 * returns up to 200 rows per page.
 *
 * Behavior contract: loads the unfiltered list when `open` turns true, then
 * type-to-search with a 250ms debounce once at least DIRECTORY_MIN_CHARS are
 * typed; loading, empty and error states render inside the list box so every
 * caller gets the same look for free.
 */

/** One row of GET /v1/enrollment/students (only the fields pickers need). */
export interface DirectoryStudent {
  id: string;
  lrn: string | null;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  gradeLevel?: string | null;
  sectionName?: string | null;
  levelType?: string | null;
  enrollmentStatus?: string | null;
  /**
   * NOT part of the directory response today — read defensively. If the API
   * ever includes the person reference, pickers that need it (candidates)
   * upgrade automatically without another fetch.
   */
  personId?: string | null;
}

export const DIRECTORY_MIN_CHARS = 2;
export const DIRECTORY_DEBOUNCE_MS = 250;

/** One row of GET /v1/students (Student + nested person) — only the fields
 * the 'students' feed mapping needs. */
interface StudentsFeedRow {
  id: string;
  lrn: string | null;
  person?: { firstName?: string | null; lastName?: string | null; middleName?: string | null } | null;
}

export function directoryLabel(row: DirectoryStudent): string {
  return `${row.firstName} ${row.lastName}`.trim();
}

/** Which backend feed backs the picker:
 * - 'directory' (default): GET /v1/enrollment/students — the registrar's
 *   learner directory (ENROLLMENT_READ ring). Richer rows (grade/section).
 * - 'students': GET /v1/students — the plain learner list (includes FFC,
 *   the faith portal's role). Rows come back as Student-with-person, mapped
 *   to the same DirectoryStudent shape so callers stay identical. */
export type StudentPickerFeed = 'directory' | 'students';

export function StudentPicker({
  open,
  picked,
  onPick,
  onClear,
  disabled,
  placeholder = 'Search name or LRN…',
  feed = 'directory',
}: {
  /** Gate on the host modal — nothing renders or fetches while closed. */
  open: boolean;
  /** The chosen learner; replaces the search box until cleared. */
  picked: DirectoryStudent | null;
  onPick: (row: DirectoryStudent) => void;
  onClear: () => void;
  disabled?: boolean;
  placeholder?: string;
  feed?: StudentPickerFeed;
}) {
  const [rows, setRows] = useState<DirectoryStudent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const term = query.trim();
  const requestId = useRef(0);
  const debounced = useDebounced(query, DIRECTORY_DEBOUNCE_MS);

  // Re-arm when the host modal reopens: fresh list, empty search. The bump of
  // requestId also discards any in-flight fetch from the previous open.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRows([]);
    setError(null);
    setLoading(false);
    requestId.current += 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || disabled) return;
    const searched = debounced.trim();
    // Type-to-search only once the term is long enough; the unfiltered list
    // (empty term) is what "load-on-open" shows.
    if (searched.length > 0 && searched.length < DIRECTORY_MIN_CHARS) return;
    const id = ++requestId.current;
    setLoading(true);
    (async () => {
      try {
        const qs = searched ? `?q=${encodeURIComponent(searched)}` : '';
        if (feed === 'students') {
          // The plain /students list: Student rows with a nested person —
          // map to the shared DirectoryStudent shape (limit 500 = the
          // endpoint's max page, same reach a campus picker realistically
          // needs; type-to-search keeps the visible list short).
          const data = await api<StudentsFeedRow[]>(`/students${qs}${qs ? '&' : '?'}limit=500`);
          if (requestId.current === id) {
            setRows(
              Array.isArray(data)
                ? data.map((row) => ({
                    id: row.id,
                    lrn: row.lrn,
                    firstName: row.person?.firstName ?? '',
                    lastName: row.person?.lastName ?? '',
                    middleName: row.person?.middleName ?? null,
                  }))
                : [],
            );
            setError(null);
          }
          return;
        }
        const data = await api<DirectoryStudent[]>(`/enrollment/students${qs}`);
        if (requestId.current === id) {
          // Crash-guard: non-array 2xx body degrades to empty list.
          setRows(Array.isArray(data) ? data : []);
          setError(null);
        }
      } catch (e) {
        if (requestId.current === id) setError((e as Error).message);
      } finally {
        if (requestId.current === id) setLoading(false);
      }
    })();
    return () => {
      requestId.current += 1;
    };
  }, [open, disabled, debounced, feed]);

  if (picked) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium text-ink">{directoryLabel(picked)}</p>
          <p className="truncate text-[12px] text-ink-3">
            {picked.lrn
              ? `LRN ${picked.lrn}`
              : [picked.gradeLevel, picked.sectionName].filter(Boolean).join(' · ') || 'Learner'}
          </p>
        </div>
        {!disabled && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            Change
          </Button>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="relative">
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
        />
        <Input
          type="text"
          value={query}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className="pl-9"
        />
      </div>

      <div
        className={cn(
          'mt-2 max-h-60 divide-y divide-hairline overflow-y-auto rounded-xl border border-hairline',
          disabled && 'pointer-events-none opacity-50',
        )}
      >
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner className="h-5 w-5" />
          </div>
        ) : error ? (
          <div className="p-3">
            <ErrorNote>{error}</ErrorNote>
          </div>
        ) : term.length > 0 && term.length < DIRECTORY_MIN_CHARS ? (
          <p className="px-4 py-6 text-center text-[13px] text-ink-3">
            Type at least {DIRECTORY_MIN_CHARS} characters to search.
          </p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-ink-3">
            {term
              ? 'No learners match that name or LRN.'
              : 'No learners on this campus register yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-hairline">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onPick(row)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors duration-apple ease-apple hover:bg-surface"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium text-ink">
                      {row.lastName}, {row.firstName}
                    </span>
                    <span className="block truncate text-[12px] text-ink-3">
                      {[row.gradeLevel, row.sectionName].filter(Boolean).join(' · ') || 'Learner'}
                    </span>
                  </span>
                  {row.lrn && (
                    <span className="shrink-0 text-[12px] tabular-nums text-ink-3">{row.lrn}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
