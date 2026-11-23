'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Modal,
  Select,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { RetryButton } from '@/components/portal/retry';
import { scheduleText, type LoadsPayload } from '@/components/registrar/types';
import {
  COMPONENT_LABELS,
  formatScore,
  gradeTone,
  type GradeComponent,
  type SheetPayload,
} from '@/components/faculty/types';
import { weightGroupLabel, weightMixLabel } from '@/components/grading/mapeh';
import {
  applyPaste,
  parseGradebookPaste,
  lockHint,
  reviewStateLabel,
  reviewStateTone,
  type GradebookReviewState,
  type ParsePasteResult,
  type PasteRosterEntry,
} from '@aass/shared';

/** Basic Ed rows carry WW/PT/QA; College rows carry a single FINAL column. */
const BASIC_COMPONENTS: GradeComponent[] = ['WW', 'PT', 'QA'];

interface ScorePatch {
  enrollmentId: string;
  component: GradeComponent;
  rawScore: number | null;
  baseScore?: number;
}

/* ------------------------ review / unlock-request shapes ------------------ */

/**
 * GET /grading/sheet rides the C3 approval state along with the rows
 * (`review` + `reviewState` — see grading-review.ts on the API). The base
 * SheetPayload type predates the review flow and is owned by another agent,
 * so the governed shape is declared here.
 */
interface SheetReviewInfo {
  status: 'DRAFT' | 'FINALIZED' | 'REVIEWED';
  finalizedByName: string | null;
  finalizedAt: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
}

/**
 * MAPEH family info riding on the sheet scope (DO 8 s. 2015): a load on a
 * MAPEH component — or on the parent subject itself — links to the parent
 * learning area and its sibling components, whose transmuted FINALs the API
 * averages into the parent grade at finalize.
 */
interface SheetMapehFamily {
  parentSubjectId: string;
  parentCode: string;
  parentName: string;
  components: Array<{ subjectId: string; code: string; name: string }>;
}

/** The read-only MAPEH summary strip rows (GET /grading/sheet → `mapeh`). */
interface SheetMapehStrip {
  parentSubjectId: string;
  parentCode: string;
  parentName: string;
  components: Array<{ subjectId: string; code: string; name: string }>;
  rows: Array<{
    enrollmentId: string;
    average: number | null;
    missing: string[];
    remarks: 'Passed' | 'Failed' | null;
  }>;
}

interface GovernedSheetPayload extends SheetPayload {
  review: SheetReviewInfo | null;
  reviewState: GradebookReviewState;
  scope: SheetPayload['scope'] & {
    weightGroup?: string | null;
    mapehFamily?: SheetMapehFamily | null;
  };
  mapeh?: SheetMapehStrip | null;
}

/** One row of GET /grading/unlock-requests (the gradebook polls it for the badge). */
interface UnlockRequestItem {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'DISMISSED';
  reason: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

interface UnlockRequestListPayload {
  items: UnlockRequestItem[];
  total: number;
  page: number;
  pageSize: number;
}

const cellKey = (enrollmentId: string, component: GradeComponent, field: 'raw' | 'base') =>
  `${enrollmentId}:${component}:${field}`;

/** /faculty/gradebook — DepEd WW/PT/QA entry, transmutation, the review →
 *  lock state machine, unlock requests, paste-from-Excel and keyboard nav. */
export function Gradebook() {
  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [loadId, setLoadId] = useState('');
  const [sheet, setSheet] = useState<GovernedSheetPayload | null>(null);
  const [cells, setCells] = useState<Record<string, string>>({});
  const [rosterQuery, setRosterQuery] = useState('');
  const [needsAttentionOnly, setNeedsAttentionOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Kept apart from `error` (the sheet's own): only this one blanks the page. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'finalize' | 'lock' | null>(null);

  /* Cells filled by the last paste — highlighted until the next save/reload. */
  const [pastedKeys, setPastedKeys] = useState<Set<string>>(new Set());

  /* Unlock request (teacher → approvals queue). */
  const [unlockReq, setUnlockReq] = useState<UnlockRequestItem | null>(null);
  const [unlockReqNonce, setUnlockReqNonce] = useState(0);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  /* Paste-from-Excel dialog, one component at a time. */
  const [pasteFor, setPasteFor] = useState<GradeComponent | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  /** Non-fatal apply warnings, surfaced before the dialog closes. */
  const [pasteWarnings, setPasteWarnings] = useState<string[] | null>(null);

  /* Keyboard navigation across the score grid. */
  const gridRefs = useRef(new Map<string, HTMLInputElement>());
  // Ignore responses from a previously selected class/subject load.
  const sheetRequestRef = useRef(0);
  const mutationInFlightRef = useRef(false);
  const selectedLoadIdRef = useRef(loadId);
  selectedLoadIdRef.current = loadId;

  /* --------------------------------- loading -------------------------------- */

  const loadLoads = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await api<LoadsPayload>('/academic/loads?mine=true');
      setLoads(payload);
      const requested =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('load')
          : null;
      setLoadId(
        requested && payload.loads.some((load) => load.id === requested)
          ? requested
          : (payload.loads[0]?.id ?? ''),
      );
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLoads();
  }, [loadLoads]);

  const components: GradeComponent[] = useMemo(
    () => (sheet ? (sheet.scope.isBasicEd ? BASIC_COMPONENTS : ['FINAL']) : []),
    [sheet],
  );

  const seed = useCallback((payload: GovernedSheetPayload) => {
    const next: Record<string, string> = {};
    const basic = payload.scope.isBasicEd;
    for (const row of payload.rows) {
      if (basic) {
        for (const component of BASIC_COMPONENTS) {
          const cell = row.components[component as 'WW' | 'PT' | 'QA'];
          next[cellKey(row.enrollmentId, component, 'raw')] =
            cell?.raw === null || cell?.raw === undefined ? '' : String(cell.raw);
          next[cellKey(row.enrollmentId, component, 'base')] =
            cell?.base === null || cell?.base === undefined ? '100' : String(cell.base);
        }
      } else {
        next[cellKey(row.enrollmentId, 'FINAL', 'raw')] =
          row.final?.raw === null || row.final?.raw === undefined ? '' : String(row.final.raw);
        next[cellKey(row.enrollmentId, 'FINAL', 'base')] =
          row.final?.base === null || row.final?.base === undefined ? '100' : String(row.final.base);
      }
    }
    return next;
  }, []);

  const loadSheet = useCallback(
    async (id: string) => {
      if (!id) return;
      const requestId = ++sheetRequestRef.current;
      setSheetLoading(true);
      setError(null);
      setSheet(null);
      setCells({});
      setPastedKeys(new Set());
      try {
        const payload = await api<GovernedSheetPayload>(`/grading/sheet?loadId=${id}`);
        if (requestId !== sheetRequestRef.current) return;
        setSheet(payload);
        setCells(seed(payload));
        setUnlockReqNonce((n) => n + 1);
      } catch (e) {
        if (requestId !== sheetRequestRef.current) return;
        setError((e as Error).message);
        setSheet(null);
      } finally {
        if (requestId === sheetRequestRef.current) setSheetLoading(false);
      }
    },
    [seed],
  );

  useEffect(() => {
    if (loadId) void loadSheet(loadId);
  }, [loadId, loadSheet]);

  const termId = sheet?.scope.termId ?? null;

  /**
   * The latest unlock request for THIS load+term — the pending badge and the
   * "dismissed with note" line. A quiet 15 s poll picks up the decision made
   * on the Approvals page without a manual reload.
   */
  useEffect(() => {
    if (!loadId || !termId) {
      setUnlockReq(null);
      return;
    }
    let cancelled = false;
    const fetchReq = async () => {
      try {
        const payload = await api<UnlockRequestListPayload>(
          `/grading/unlock-requests?sectionSubjectId=${loadId}&termId=${termId}&pageSize=1`,
        );
        if (!cancelled) setUnlockReq(payload.items[0] ?? null);
      } catch {
        // The status rider is best-effort — the sheet itself stays authoritative.
        if (!cancelled) setUnlockReq(null);
      }
    };
    void fetchReq();
    const timer = window.setInterval(fetchReq, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadId, termId, unlockReqNonce]);

  /* ------------------------- review state + keyboard ------------------------ */

  /** LOCKED rides on top of the review row — mirror of the API's describeReviewState. */
  const reviewState: GradebookReviewState = sheet
    ? sheet.locked
      ? 'LOCKED'
      : (sheet.reviewState ?? sheet.review?.status ?? 'DRAFT')
    : 'DRAFT';
  const canLock = reviewState === 'REVIEWED';
  const lockTooltip = lockHint(reviewState);

  /**
   * The decision poll above only refreshes the request row — but an APPROVED
   * request has already cleared the lock stamps server-side, so pull the sheet
   * too and the editable grid replaces the LOCKED banner without a manual
   * reload. DISMISSED keeps the lock, so it needs no reload.
   */
  useEffect(() => {
    if (unlockReq?.status === 'APPROVED' && sheet?.locked && loadId) {
      void loadSheet(loadId);
    }
  }, [unlockReq?.status, sheet?.locked, loadId, loadSheet]);

  function onCellKeyDown(event: React.KeyboardEvent<HTMLInputElement>, key: string) {
    if (!sheet || sheet.locked) return;
    const stride = components.length * 2; // one row of cells
    const index = gridOrder.indexOf(key);
    if (index === -1) return;
    let target: number | null = null;
    if (event.key === 'ArrowLeft') target = index - 1;
    else if (event.key === 'ArrowRight') target = index + 1;
    else if (event.key === 'ArrowUp') target = index - stride;
    else if (event.key === 'Enter' || event.key === 'ArrowDown') target = index + stride;
    if (target === null) return;
    const nextKey = gridOrder[target];
    if (!nextKey) return;
    event.preventDefault();
    const next = gridRefs.current.get(nextKey);
    if (next) {
      next.focus();
      next.select();
    }
  }

  /* ---------------------------------- saving -------------------------------- */

  const dirty = useMemo(() => {
    if (!sheet) return [] as ScorePatch[];
    const patches: ScorePatch[] = [];
    for (const row of sheet.rows) {
      for (const component of components) {
        const existing =
          component === 'FINAL'
            ? row.final
            : (row.components[component as 'WW' | 'PT' | 'QA'] ?? null);
        const rawText = (cells[cellKey(row.enrollmentId, component, 'raw')] ?? '').trim();
        const baseText = (cells[cellKey(row.enrollmentId, component, 'base')] ?? '').trim();
        const originalRaw =
          existing?.raw === null || existing?.raw === undefined ? '' : String(existing.raw);
        const originalBase =
          existing?.base === null || existing?.base === undefined ? '100' : String(existing.base);
        if (rawText === originalRaw && baseText === originalBase) continue;
        patches.push({
          enrollmentId: row.enrollmentId,
          component,
          rawScore: rawText === '' ? null : Number(rawText),
          ...(baseText === '' ? {} : { baseScore: Number(baseText) }),
        });
      }
    }
    return patches;
  }, [cells, components, sheet]);

  async function save() {
    if (!sheet || !loadId || mutationInFlightRef.current) return;
    const targetLoadId = loadId;
    const invalid = dirty.find(
      (patch) =>
        (patch.rawScore !== null && !Number.isFinite(patch.rawScore)) ||
        (patch.baseScore !== undefined && !Number.isFinite(patch.baseScore)),
    );
    if (invalid) {
      setError('Scores must be numbers — check the highlighted columns.');
      return;
    }
    if (dirty.length === 0) {
      setNote('Nothing has changed since the last save.');
      return;
    }
    mutationInFlightRef.current = true;
    setBusy('save');
    setError(null);
    setNote(null);
    try {
      const result = await api<{ saved: number }>('/grading/scores', {
        method: 'POST',
        body: JSON.stringify({ loadId: targetLoadId, entries: dirty }),
      });
      if (selectedLoadIdRef.current === targetLoadId) {
        await loadSheet(targetLoadId);
        setNote(`${result.saved} score${result.saved === 1 ? '' : 's'} saved.`);
      }
    } catch (e) {
      if (selectedLoadIdRef.current === targetLoadId) setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusy(null);
    }
  }

  /* ------------------------- finalize / lock / unlock ----------------------- */

  async function act(kind: 'finalize' | 'lock') {
    if (!loadId || mutationInFlightRef.current) return;
    const targetLoadId = loadId;
    const targetSheet = sheet;
    mutationInFlightRef.current = true;
    setBusy(kind);
    setError(null);
    setNote(null);
    try {
      if (kind === 'finalize') {
        await api('/grading/finalize', { method: 'POST', body: JSON.stringify({ loadId: targetLoadId }) });
        if (selectedLoadIdRef.current === targetLoadId) setNote(
          targetSheet?.scope.isBasicEd
            ? `Final grades computed from the weighted written work, performance task and quarterly assessment scores, then transmuted on the DepEd scale.${
                targetSheet?.mapeh
                  ? ` The ${targetSheet.mapeh.parentName} learning-area average was recomputed from the component grades where all four were present.`
                  : ''
              } The record now waits for a principal/registrar review before it can be locked.`
            : 'Final grades recomputed with the College equivalent. The record now waits for a principal/registrar review before it can be locked.',
        );
      } else {
        await api('/grading/lock', { method: 'POST', body: JSON.stringify({ loadId: targetLoadId }) });
        if (selectedLoadIdRef.current === targetLoadId) setNote('Grades locked for this term. Corrections now go through an unlock request.');
      }
      if (selectedLoadIdRef.current === targetLoadId) {
        await loadSheet(targetLoadId);
        setConfirming(null);
      }
    } catch (e) {
      if (selectedLoadIdRef.current === targetLoadId) setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusy(null);
    }
  }

  async function submitUnlockRequest() {
    if (!sheet || !loadId || mutationInFlightRef.current) return;
    const targetLoadId = loadId;
    const targetTermId = sheet.scope.termId;
    const reason = unlockReason.trim();
    if (!reason) {
      setUnlockError('A reason is required — the reviewer decides on this text alone.');
      return;
    }
    mutationInFlightRef.current = true;
    setBusy('unlockRequest');
    setUnlockError(null);
    try {
      await api('/grading/unlock-requests', {
        method: 'POST',
        body: JSON.stringify({
          sectionSubjectId: targetLoadId,
          termId: targetTermId,
          reason,
        }),
      });
      if (selectedLoadIdRef.current === targetLoadId) {
        setUnlockOpen(false);
        setUnlockReason('');
        setUnlockReqNonce((n) => n + 1);
        setNote(
        'Unlock request sent — it now waits for a principal/registrar decision on the Approvals page.',
        );
      }
    } catch (e) {
      if (selectedLoadIdRef.current === targetLoadId) setUnlockError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusy(null);
    }
  }

  /* ------------------------------ paste dialog ------------------------------ */

  const roster: PasteRosterEntry[] = useMemo(
    () =>
      sheet
        ? sheet.rows.map((row) => ({
            enrollmentId: row.enrollmentId,
            name: row.name,
            lrn: row.lrn,
          }))
        : [],
    [sheet],
  );

  const visibleGradeRows = useMemo(() => {
    if (!sheet) return [];
    const q = rosterQuery.trim().toLocaleLowerCase();
    return sheet.rows.filter((row) => {
      const matchesQuery = !q || [row.name, row.firstName, row.lastName, row.lrn ?? '']
        .some((value) => value.toLocaleLowerCase().includes(q));
      const needsAttention = row.incomplete.length > 0;
      return matchesQuery && (!needsAttentionOnly || needsAttention);
    });
  }, [sheet, rosterQuery, needsAttentionOnly]);

  /** Keyboard movement follows the filtered visual roster, not hidden rows. */
  const gridOrder = useMemo(() => {
    const order: string[] = [];
    for (const row of visibleGradeRows) {
      for (const component of components) {
        order.push(cellKey(row.enrollmentId, component, 'raw'));
        order.push(cellKey(row.enrollmentId, component, 'base'));
      }
    }
    return order;
  }, [visibleGradeRows, components]);

  const pasteParsed: ParsePasteResult | null = useMemo(
    () => (pasteFor && pasteText.trim() ? parseGradebookPaste(pasteText, roster) : null),
    [pasteFor, pasteText, roster],
  );

  function openPaste(component: GradeComponent) {
    setPasteFor(component);
    setPasteText('');
    setPasteError(null);
    setPasteWarnings(null);
  }

  function closePaste() {
    setPasteFor(null);
    setPasteText('');
    setPasteError(null);
    setPasteWarnings(null);
  }

  function applyPasteNow() {
    if (!pasteFor || !pasteParsed) return;
    const component = pasteFor;
    const parsed = pasteParsed;
    const { cells: filled, warnings } = applyPaste(parsed, (enrollmentId, field) =>
      cellKey(enrollmentId, component, field),
    );
    const cellCount = Object.keys(filled).length;
    if (cellCount === 0) {
      setPasteError('Nothing could be filled — check the warnings below.');
      return;
    }
    setCells((current) => ({ ...current, ...filled }));
    setPastedKeys((prev) => {
      const next = new Set(prev);
      for (const key of Object.keys(filled)) next.add(key);
      return next;
    });
    const fresh = warnings.slice(parsed.warnings.length);
    if (fresh.length) {
      // Stay open: the teacher should see what did NOT land before saving.
      setPasteError(null);
      setPasteWarnings(fresh);
      return;
    }
    closePaste();
    setNote(
      `Filled ${cellCount} cell${cellCount === 1 ? '' : 's'} for ${
        COMPONENT_LABELS[component] ?? component
      } from the clipboard — review the highlighted cells, then Save scores.`,
    );
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Class record" sub="Loading your classes…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (!loads || loads.loads.length === 0) {
    return (
      <>
        <PageHeader title="Class record" />
        {loadError ? (
          <>
            <ErrorNote>{loadError}</ErrorNote>
            <div className="mt-3">
              <RetryButton onClick={() => void loadLoads()} loading={loading} />
            </div>
          </>
        ) : (
          <Card>
            <EmptyState
              icon="chartBar"
              title="No class to grade"
              body="Your class record follows the subjects the registrar assigns to you."
            />
          </Card>
        )}
      </>
    );
  }

  const pendingRequest = unlockReq?.status === 'PENDING' ? unlockReq : null;
  const dismissedRequest = unlockReq?.status === 'DISMISSED' ? unlockReq : null;

  return (
    <>
      <PageHeader
        title="Class record"
        sub={
          sheet
            ? `${sheet.scope.subjectCode} — ${sheet.scope.subjectName} · ${sheet.scope.sectionName} · ${sheet.scope.termCode}`
            : 'Pick a class'
        }
        actions={
          <>
            <Button
              variant="secondary"
              loading={busy === 'save'}
              onClick={save}
              disabled={sheet?.locked || Boolean(busy)}
              className="max-sm:h-11"
            >
              <Icon name="check" className="h-4 w-4" />
              Save scores
            </Button>
            {sheet?.locked ? (
              pendingRequest ? (
                <Button
                  variant="secondary"
                  disabled
                  className="max-sm:h-11"
                  title="An unlock request is already waiting for a principal/registrar decision."
                >
                  <Icon name="hourglass" className="h-4 w-4" />
                  Unlock pending
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => setUnlockOpen(true)}
                  disabled={Boolean(busy)}
                  className="max-sm:h-11"
                >
                  <Icon name="key" className="h-4 w-4" />
                  Request unlock
                </Button>
              )
            ) : (
              <>
                <Button
                  variant="secondary"
                  loading={busy === 'finalize'}
                  disabled={Boolean(busy)}
                  onClick={() => setConfirming('finalize')}
                  className="max-sm:h-11"
                >
                  <Icon name="sparkle" className="h-4 w-4" />
                  Finalize
                </Button>
                {/* The lock is review-gated (C3): finalize only submits the
                    record; a principal/registrar must REVIEW it first. The
                    tooltip and the status card say so in plain words. */}
                <span title={lockTooltip ?? undefined} className="inline-flex">
                  <Button
                    onClick={() => setConfirming('lock')}
                    disabled={!canLock || Boolean(busy)}
                    className="max-sm:h-11"
                  >
                    <Icon name="lock" className="h-4 w-4" />
                    Lock term
                  </Button>
                </span>
              </>
            )}
          </>
        }
      />

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Class" className="w-[340px]">
          <Select value={loadId} onChange={(event) => setLoadId(event.target.value)}>
            {loads.loads.map((load) => (
              <option key={load.id} value={load.id}>
                {load.subject.code} — {load.section.gradeLevel} {load.section.name} · {load.term.code}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="secondary" onClick={() => loadSheet(loadId)} disabled={sheetLoading} className="max-sm:h-11">
          <Icon name="refresh" className="h-4 w-4" />
          Reload
        </Button>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
          {!sheet && (
            <div className="mt-3">
              <RetryButton onClick={() => void loadSheet(loadId)} loading={sheetLoading} />
            </div>
          )}
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}

      {sheetLoading || !sheet ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <>
          {/* ------------------------- class record status ------------------------ */}
          <Card className="mb-5">
            <CardHeader
              title="Class record status"
              sub="Finalize → principal/registrar review → lock. The lock is what the registrar reports on."
              action={<Badge tone={reviewStateTone(reviewState)}>{reviewStateLabel(reviewState)}</Badge>}
            />
            <div className="space-y-1.5 px-5 pb-5 text-[13px] text-ink-2">
              {reviewState === 'DRAFT' && (
                <p>
                  Not finalized yet. Run <strong>Finalize</strong> to compute the final grades and
                  submit this record for review.
                </p>
              )}
              {reviewState === 'FINALIZED' && (
                <p>
                  Finalized by {sheet.review?.finalizedByName ?? '—'}
                  {sheet.review?.finalizedAt ? ` on ${formatDateTime(sheet.review.finalizedAt)}` : ''}.
                  Waiting on a principal/registrar review — <strong>Lock term</strong> opens after
                  that review.
                </p>
              )}
              {reviewState === 'REVIEWED' && (
                <p>
                  Reviewed by {sheet.review?.reviewedByName ?? '—'}
                  {sheet.review?.reviewedAt ? ` on ${formatDateTime(sheet.review.reviewedAt)}` : ''}.
                  You can lock the term now; locking freezes every score for{' '}
                  {sheet.scope.termCode}.
                </p>
              )}
              {reviewState === 'LOCKED' && (
                <p>
                  Locked{sheet.lockedByName ? ` by ${sheet.lockedByName}` : ''}
                  {sheet.lockedAt ? ` on ${formatDateTime(sheet.lockedAt)}` : ''}. Scores cannot
                  change until the lock is opened — use <strong>Request unlock</strong> and give the
                  reason.
                </p>
              )}
              {reviewState !== 'REVIEWED' && reviewState !== 'LOCKED' && lockTooltip && (
                <p className="text-ink-3">{lockTooltip}</p>
              )}
              {pendingRequest && (
                <div className="flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning/5 px-4 py-3 text-[13px] text-warning">
                  <Icon name="hourglass" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Unlock request pending approval — sent{' '}
                    {formatDateTime(pendingRequest.requestedAt)}:{' '}
                    <span className="text-ink-2">&ldquo;{pendingRequest.reason}&rdquo;</span>
                  </span>
                </div>
              )}
              {dismissedRequest && (
                <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
                  <Icon name="infoCircle" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Last unlock request was dismissed by {dismissedRequest.decidedByName ?? '—'}
                    {dismissedRequest.decidedAt ? ` on ${formatDateTime(dismissedRequest.decidedAt)}` : ''}
                    {dismissedRequest.decisionNote ? ` — “${dismissedRequest.decisionNote}”` : ''}. You
                    can submit a new request.
                  </span>
                </div>
              )}
            </div>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label="Learners"
              value={sheet.summary.total}
              icon="users"
              hint={`${sheet.summary.complete} with a complete set`}
            />
            <StatCard
              label="Class average"
              value={formatScore(sheet.summary.average)}
              icon="chartBar"
              hint={
                sheet.summary.highest !== null
                  ? `High ${formatScore(sheet.summary.highest)} · Low ${formatScore(sheet.summary.lowest)}`
                  : 'No grade yet'
              }
            />
            <StatCard label="Passing" value={sheet.summary.passing} icon="checkCircle" />
            <StatCard label="Failing" value={sheet.summary.failing} icon="alertCircle" />
            <StatCard
              label="Incomplete"
              value={sheet.summary.incomplete}
              icon="doc"
              hint="Missing a component"
            />
          </div>

          <Card className="mt-5">
            <CardHeader
              title="Grading period"
              sub={`${sheet.scope.termCode} · ${formatDate(sheet.scope.termStartsAt)} – ${formatDate(
                sheet.scope.termEndsAt,
              )}`}
              action={
                sheet.weights ? (
                  // The active DO 8 mix for THIS subject — it differs by weight
                  // family (Languages 30/50/20, Sci&Math 40/40/20, MAPEH 20/60/20).
                  <Badge tone="gray">{weightMixLabel(sheet.weights)}</Badge>
                ) : (
                  <Badge tone="gray">College — final grade</Badge>
                )
              }
            />
            <div className="px-5 pb-5">
              <p className="text-[13px] text-ink-2">{scheduleText(sheet.scope.schedule)}</p>
              {sheet.scope.adviserName && (
                <p className="mt-1 text-[12px] text-ink-3">
                  Class adviser: {sheet.scope.adviserName}
                </p>
              )}
              {sheet.weights && (
                <p className="mt-1 text-[12px] text-ink-3">
                  Weight family: {weightGroupLabel(sheet.scope.weightGroup)} (DepEd DO 8, s. 2015
                  §6) — written work {sheet.weights.WW}% · performance task {sheet.weights.PT}% ·
                  quarterly assessment {sheet.weights.QA}%.
                </p>
              )}
              {sheet.scope.mapehFamily && (
                <p className="mt-1 text-[12px] text-ink-3">
                  Part of {sheet.scope.mapehFamily.parentName} ({sheet.scope.mapehFamily.parentCode}
                  ) together with{' '}
                  {sheet.scope.mapehFamily.components
                    .filter((component) => component.subjectId !== sheet.scope.subjectId)
                    .map((component) => component.name)
                    .join(' · ')
                    || 'no other component'}
                  . The MAPEH learning-area grade below is the average of the components'
                  transmuted grades.
                </p>
              )}
            </div>
          </Card>

          {/* MAPEH summary strip — read-only, computed by the API from the
              family components' transmuted FINALs (DO 8 aggregates MAPEH into
              one learning area). Every family load shows the same numbers. */}
          {sheet.mapeh && (
            <Card className="mt-5">
              <CardHeader
                title={`${sheet.mapeh.parentName} — quarterly average`}
                sub={`Average of the transmuted grades in ${sheet.mapeh.components
                  .map((component) => component.name)
                  .join(' · ')} — written when every component load finalizes.`}
                action={<Badge tone="gray">Computed · read-only</Badge>}
              />
              <div className="px-5 pb-5">
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Learner</TH>
                        <TH align="center">{sheet.mapeh.parentName} grade</TH>
                        <TH>Missing components</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {sheet.mapeh.rows.map((row) => {
                        const learner = sheet.rows.find(
                          (candidate) => candidate.enrollmentId === row.enrollmentId,
                        );
                        return (
                          <TR key={row.enrollmentId}>
                            <TD>
                              <span className="font-medium text-ink">
                                {learner
                                  ? `${learner.lastName}, ${learner.firstName}`
                                  : 'Learner not on this sheet'}
                              </span>
                            </TD>
                            <TD align="center">
                              {row.average === null ? (
                                <span className="text-ink-3">—</span>
                              ) : (
                                <Badge tone={row.remarks === 'Failed' ? 'red' : 'green'}>
                                  {formatScore(row.average)}
                                </Badge>
                              )}
                            </TD>
                            <TD className="text-[13px] text-ink-2">
                              {row.average === null ? row.missing.join(', ') || '—' : '—'}
                            </TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </TableWrap>
              </div>
            </Card>
          )}

          {sheet.rows.length === 0 ? (
            <Card className="mt-5">
              <EmptyState
                icon="users"
                title="Nobody is enrolled in this class"
                body="Grades can be entered once the registrar enrols learners into the section."
              />
            </Card>
          ) : (
            <div className="mt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-[220px] flex-1 sm:max-w-sm">
                  <input
                    type="search"
                    value={rosterQuery}
                    onChange={(event) => setRosterQuery(event.target.value)}
                    placeholder="Find learner by name or LRN"
                    aria-label="Search gradebook learners"
                    className="h-10 w-full rounded-apple border border-hairline bg-white px-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-accent focus:ring-[3px] focus:ring-accent/15 focus:outline-none"
                  />
                </div>
                <label className="inline-flex min-h-10 items-center gap-2 text-[13px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={needsAttentionOnly}
                    onChange={(event) => setNeedsAttentionOnly(event.target.checked)}
                    className="h-4 w-4 accent-current"
                  />
                  Needs attention only
                </label>
                <span className="text-[12px] text-ink-3" aria-live="polite">
                  {visibleGradeRows.length} of {sheet.rows.length} learners
                </span>
                {(rosterQuery || needsAttentionOnly) && (
                  <Button size="sm" variant="ghost" onClick={() => { setRosterQuery(''); setNeedsAttentionOnly(false); }}>
                    Clear
                  </Button>
                )}
              </div>
              {visibleGradeRows.length === 0 ? (
                <Card><EmptyState icon="search" title="No learners match this view" body="Clear the search or attention filter to see the full class roster." action={<Button variant="secondary" onClick={() => { setRosterQuery(''); setNeedsAttentionOnly(false); }}>Clear filters</Button>} /></Card>
              ) : (
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH className="w-12">#</TH>
                      <TH>Learner</TH>
                      {components.map((component) => (
                        <TH key={component} align="center">
                          <div className="flex flex-col items-center gap-1">
                            <span>
                              {component === 'FINAL'
                                ? 'Final grade'
                                : (COMPONENT_LABELS[component] ?? component)}
                            </span>
                            {!sheet.locked && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="max-sm:min-h-[44px]"
                                onClick={() => openPaste(component)}
                              >
                                <Icon name="clipboard" className="h-3.5 w-3.5" />
                                Paste
                              </Button>
                            )}
                          </div>
                        </TH>
                      ))}
                      {sheet.scope.isBasicEd ? (
                        <>
                          <TH align="right">Initial grade</TH>
                          <TH align="right">Transmuted</TH>
                        </>
                      ) : (
                        <>
                          <TH align="right">Percent</TH>
                          <TH align="center">Equivalent</TH>
                        </>
                      )}
                      <TH>Remarks</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {visibleGradeRows.map((row) => (
                      <TR key={row.enrollmentId}>
                        <TD className="text-ink-3 tabular-nums">{row.no}</TD>
                        <TD>
                          <span className="font-medium text-ink">
                            {row.lastName}, {row.firstName}
                            {row.middleName ? ` ${row.middleName.charAt(0)}.` : ''}
                          </span>
                          <span className="mt-0.5 block text-[12px] text-ink-3 tabular-nums">
                            {row.lrn ?? 'No LRN on record'}
                          </span>
                        </TD>
                        {components.map((component) => (
                          <TD key={component} align="center">
                            <div className="flex items-center justify-center gap-1">
                              {(['raw', 'base'] as const).map((field) => {
                                const key = cellKey(row.enrollmentId, component, field);
                                return (
                                  <span key={field} className="flex items-center gap-1">
                                    {field === 'base' && <span className="text-ink-3">/</span>}
                                    {/* A plain <input>, not the Input primitive: the
                                        keyboard navigation needs a ref per cell, and
                                        ui.tsx's Input is not forwardRef (shared file,
                                        not this task's to change). Classes mirror it. */}
                                    <input
                                      type="number"
                                      min={field === 'raw' ? 0 : 1}
                                      max={1000}
                                      step="0.01"
                                      disabled={sheet.locked}
                                      value={cells[key] ?? ''}
                                      onChange={(event) =>
                                        setCells((current) => ({
                                          ...current,
                                          [key]: event.target.value,
                                        }))
                                      }
                                      onKeyDown={(event) => onCellKeyDown(event, key)}
                                      ref={(el) => {
                                        if (el) gridRefs.current.set(key, el);
                                        else gridRefs.current.delete(key);
                                      }}
                                      aria-label={`${row.lastName}, ${row.firstName} — ${
                                        COMPONENT_LABELS[component] ?? component
                                      } ${field === 'raw' ? 'raw score' : 'total points'}`}
                                      className={[
                                        'h-8 w-[62px] rounded-apple border border-hairline bg-white px-2 text-center text-[13px] tabular-nums text-ink',
                                        'placeholder:text-ink-3 transition-all duration-apple ease-apple',
                                        'focus:border-accent focus:ring-[3px] focus:ring-accent/15 focus:outline-none',
                                        'disabled:cursor-not-allowed disabled:bg-surface disabled:text-ink-3',
                                        'max-sm:h-11 max-sm:w-[72px] max-sm:text-[16px]',
                                        pastedKeys.has(key) ? 'bg-warning/5 ring-2 ring-warning/50' : '',
                                      ].join(' ')}
                                      placeholder={field === 'raw' ? '—' : undefined}
                                    />
                                  </span>
                                );
                              })}
                            </div>
                          </TD>
                        ))}
                        {sheet.scope.isBasicEd ? (
                          <>
                            <TD align="right">{formatScore(row.initial)}</TD>
                            <TD align="right">
                              <span className="inline-flex items-center gap-2">
                                <Badge tone={gradeTone(row.passed)}>
                                  {formatScore(row.transmuted)}
                                </Badge>
                              </span>
                            </TD>
                          </>
                        ) : (
                          <>
                            <TD align="right">{formatScore(row.initial)}</TD>
                            <TD align="center">
                              {row.equivalent ? (
                                <Badge tone={gradeTone(row.passed)}>{row.equivalent.code}</Badge>
                              ) : (
                                <span className="text-ink-3">—</span>
                              )}
                            </TD>
                          </>
                        )}
                        <TD className="text-[13px] text-ink-2">
                          {row.remarks ??
                            (row.incomplete.length
                              ? `Incomplete — ${row.incomplete
                                  .map((component) => COMPONENT_LABELS[component] ?? component)
                                  .join(', ')}`
                              : '—')}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-xl text-[12px] text-ink-3">
                  {sheet.scope.isBasicEd && sheet.weights
                    ? `DepEd DO 8, s. 2015 — this subject's weight family (${weightGroupLabel(
                        sheet.scope.weightGroup,
                      )}): Written work (WW) ${sheet.weights.WW}% · Performance task (PT) ${
                        sheet.weights.PT
                      }% · Quarterly assessment (QA) ${sheet.weights.QA}%. The initial grade is the weighted score; Transmuted is the learner's grade on the DepEd scale (60 → 75, below 60 → 74, Failed).`
                    : 'College grading — the final percentage maps to the 1.00–5.00 equivalent scale.'}{' '}
                  Arrow keys or Enter move between cells; each component&rsquo;s Paste button fills a
                  column copied from Excel or Google Sheets.
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] text-ink-2">
                    {dirty.length ? `${dirty.length} unsaved change${dirty.length === 1 ? '' : 's'}` : 'All changes saved'}
                  </span>
                  <Button
                    variant="secondary"
                    loading={busy === 'save'}
                    disabled={sheet.locked || dirty.length === 0}
                    onClick={save}
                    className="max-sm:h-11"
                  >
                    <Icon name="check" className="h-4 w-4" />
                    Save scores
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={confirming === 'finalize'}
        onClose={() => setConfirming(null)}
        title="Finalize this term's grades?"
        sub={sheet ? `${sheet.scope.subjectCode} · ${sheet.scope.sectionName} · ${sheet.scope.termCode}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)} disabled={busy === 'finalize'}>
              Cancel
            </Button>
            <Button loading={busy === 'finalize'} onClick={() => act('finalize')}>
              Finalize grades
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          {sheet?.scope.isBasicEd
            ? 'The weighted written work, performance task and quarterly assessment score of every learner is transmuted on the DepEd scale and written as the final grade. Learners missing a component are skipped.'
            : 'Each learner’s final percentage is recomputed and its equivalent remark refreshed.'}{' '}
          {sheet?.mapeh &&
            `Where all four MAPEH components have final grades, the ${
              sheet.mapeh.parentName
            } learning-area average is refreshed too. `}
          Finalizing submits the class record for a principal/registrar review — the lock opens only
          after that review.
        </p>
      </Modal>

      <Modal
        open={confirming === 'lock'}
        onClose={() => setConfirming(null)}
        title="Lock this term's grades?"
        sub="Locked grades cannot be edited, by you or the registrar, until an unlock is approved."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)} disabled={busy === 'lock'}>
              Cancel
            </Button>
            <Button loading={busy === 'lock'} onClick={() => act('lock')}>
              Lock grades
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          The class record has been reviewed
          {sheet?.review?.reviewedByName ? ` by ${sheet.review.reviewedByName}` : ''}, so the term can
          be frozen. Every score in {sheet?.scope.termCode ?? 'this term'} becomes read-only, and a
          correction afterwards needs an approved unlock request.
        </p>
      </Modal>

      {/* Unlock request — the ordinary way back into a locked record (C3/C4). */}
      <Modal
        open={unlockOpen}
        onClose={() => setUnlockOpen(false)}
        title="Request to unlock this term?"
        sub={
          sheet
            ? `${sheet.scope.subjectCode} · ${sheet.scope.sectionName} · ${sheet.scope.termCode}`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setUnlockOpen(false)} disabled={busy === 'unlockRequest'}>
              Cancel
            </Button>
            <Button loading={busy === 'unlockRequest'} onClick={() => void submitUnlockRequest()}>
              <Icon name="send" className="h-4 w-4" />
              Send request
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Your request — with this reason and your name — goes to the principal/registrar
            Approvals queue. If it is approved, the grades become editable again and you re-finalize
            for a fresh review.
          </p>
          <Field label="Why does the lock need to open?" required hint="Up to 1000 characters.">
            <Textarea
              value={unlockReason}
              maxLength={1000}
              autoFocus
              placeholder="e.g. Encoded 86 for Dela Cruz instead of 68 — needs correcting before the report card prints."
              onChange={(e) => setUnlockReason(e.target.value)}
            />
          </Field>
          {unlockError && <ErrorNote>{unlockError}</ErrorNote>}
        </div>
      </Modal>

      {/* Paste-from-Excel — one component block at a time (H2). */}
      <Modal
        open={pasteFor !== null}
        onClose={() => closePaste()}
        title={`Paste scores — ${pasteFor ? (COMPONENT_LABELS[pasteFor] ?? pasteFor) : ''}`}
        sub="Copy the column from your spreadsheet, paste it here, then apply."
        width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => closePaste()}>
              Cancel
            </Button>
            <Button
              onClick={() => applyPasteNow()}
              disabled={!pasteParsed || pasteParsed.fillableCells === 0}
            >
              <Icon name="clipboardCheck" className="h-4 w-4" />
              {pasteParsed && pasteParsed.fillableCells > 0
                ? `Fill ${pasteParsed.fillableCells} cell${pasteParsed.fillableCells === 1 ? '' : 's'}`
                : 'Fill cells'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Rows match by name or LRN when you copy those columns too, otherwise they fill the
            roster in order. Header and blank rows are skipped; raw/total pairs like{' '}
            <span className="font-mono text-[12px]">12/20</span> are understood.
          </p>
          <Textarea
            value={pasteText}
            autoFocus
            rows={9}
            placeholder={'Dela Cruz, Juan\t45/50\nSantos, Maria Clara\t12'}
            onChange={(e) => {
              setPasteText(e.target.value);
              setPasteWarnings(null);
              setPasteError(null);
            }}
            className="font-mono text-[13px]"
          />
          {pasteParsed && (
            <div className="space-y-2">
              <p className="text-[13px] text-ink">
                <strong>{pasteParsed.matchedCount}</strong> of {pasteParsed.rows.length} row
                {pasteParsed.rows.length === 1 ? '' : 's'} matched · {pasteParsed.fillableCells}{' '}
                cell{pasteParsed.fillableCells === 1 ? '' : 's'} will be filled
                {pasteParsed.headerRowsSkipped + pasteParsed.blankRowsSkipped > 0 &&
                  ` · ${pasteParsed.headerRowsSkipped + pasteParsed.blankRowsSkipped} header/blank row(s) skipped`}
              </p>
              {(pasteParsed.warnings.length > 0 || pasteWarnings) && (
                <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-warning/25 bg-warning/5 px-4 py-3 text-[13px] text-warning">
                  {pasteWarnings?.map((warning, i) => (
                    <p key={`apply-${i}`}>{warning}</p>
                  ))}
                  {pasteParsed.warnings.map((warning, i) => (
                    <p key={i}>{warning}</p>
                  ))}
                </div>
              )}
            </div>
          )}
          {pasteError && <ErrorNote>{pasteError}</ErrorNote>}
        </div>
      </Modal>
    </>
  );
}
