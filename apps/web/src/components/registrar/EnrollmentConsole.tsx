'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  cn,
  EmptyState,
  ErrorNote,
  Field,
  IconButton,
  Input,
  Menu,
  Modal,
  ProgressBar,
  Select,
  Skeleton,
  SkeletonLines,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Tabs,
  Toggle,
} from '@/components/ui';
import { api, apiText, downloadText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  GRADE_LEVELS,
  LEVEL_SHORT,
  canWriteRegistrar,
  dayLabel,
  enrollmentLabel,
  enrollmentTone,
  useDebounced,
  type CandidateRow,
  type EnrollmentRow,
  type SectionRow,
  type YearsPayload,
} from '@/components/registrar/types';
import { StudentImport } from './StudentImport';

type Tab = 'roster' | 'add' | 'stats' | 'masterlist';

interface BatchResult {
  section: { id: string; name: string };
  created: Array<{ studentId: string; enrollmentId: string }>;
  skipped: Array<{ studentId: string; reason: string }>;
}

/** Names are resolved at submit time — the candidate list is refetched straight after. */
interface BatchOutcome {
  sectionName: string;
  created: number;
  skipped: Array<{ studentId: string; name: string; reason: string }>;
}

/* ----------------------------- Wave 6 payloads ------------------------------ */

/**
 * GET /enrollment/periods — the enrollment season(s) for this campus. Every
 * field past `id`/`name`/`status` is read defensively: a period that predates
 * a column must still render.
 */
interface PeriodRow {
  id: string;
  name: string;
  status: string; // DRAFT | OPEN | CLOSED
  opensAt: string | null;
  closesAt: string | null;
  levelTypes?: string[];
  gradeLevels?: string[];
  acceptingNew?: boolean;
  acceptingReturning?: boolean;
  academicYear?: { id: string; code: string };
}

/** GET /enrollment/periods/:id/stats — per-grade headcount, section fill, funnel. */
interface GradeStat {
  gradeLevel: string;
  headcount: number | null;
  capacity: number | null;
  male: number | null;
  female: number | null;
  sections: Array<{ id: string; name: string; fill: number; capacity: number }>;
}

interface StatsView {
  source: 'period' | 'campus';
  enrolled: number | null;
  capacity: number | null;
  utilization: number | null;
  sections: number | null;
  male: number | null;
  female: number | null;
  perGrade: GradeStat[];
  perLevelType: Array<{
    levelType: string;
    enrolled: number | null;
    capacity: number | null;
    sections: number | null;
  }>;
  funnel: Array<{ status: string; count: number }>;
  newCount: number | null;
  returningCount: number | null;
}

/** GET /enrollment/masterlist — the school-wide SF1-style roster (all sections of a grade). */
interface MasterlistPayload {
  rows: Array<{
    lrn: string | null;
    name: string | null;
    sex: string | null;
    birthDate: string | null;
    age: number | null;
    sectionName: string | null;
    guardianName: string | null;
    status: string | null;
  }>;
  summary: { male: number | null; female: number | null; total: number | null };
}

/** POST /enrollment/promote (dryRun) — the would-promote report. */
interface PromotePreview {
  wouldPromote: Array<{
    studentId: string | null;
    name: string | null;
    fromGrade: string | null;
    toGrade: string | null;
    sectionId: string | null;
  }>;
  skipped: Array<{ studentId: string | null; name: string; reason: string | null }>;
}

/** Funnel statuses (Application) → plain words. An unknown status shows raw. */
const FUNNEL_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  NEEDS_DOCUMENTS: 'Needs documents',
  EXAM_SCHEDULED: 'Exam scheduled',
  WAITLISTED: 'Waitlisted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  ENROLLED: 'Enrolled',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
};

function funnelLabel(status: string): string {
  return FUNNEL_LABELS[status] ?? status;
}

const PERIOD_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  OPEN: 'Open',
  CLOSED: 'Closed',
};

function periodStatusTone(status: string): 'green' | 'amber' | 'gray' {
  if (status === 'OPEN') return 'green';
  if (status === 'DRAFT') return 'amber';
  return 'gray';
}

/** "Closes in N days" for the OPEN period — copy only; the API still gates the dates. */
function periodCountdownLabel(closesAt: string | null): string | null {
  if (!closesAt) return null;
  const then = new Date(closesAt).getTime();
  if (!Number.isFinite(then)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.ceil((then - today.getTime()) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return 'Closes today';
  return `Closes in ${days} day${days === 1 ? '' : 's'}`;
}

/** DepEd grade order (G7→G12, then college years) for the masterlist's grade picker. */
const GRADE_ORDER: string[] = [...GRADE_LEVELS.JHS, ...GRADE_LEVELS.SHS, ...GRADE_LEVELS.COLLEGE];

function gradeRank(gradeLevel: string): number {
  const index = GRADE_ORDER.indexOf(gradeLevel);
  return index === -1 ? GRADE_ORDER.length : index;
}

/* --------------------------------- readers ---------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function n(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function s(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
function nArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.map(asRecord).filter((row): row is Record<string, unknown> => row !== null)
    : [];
}

/** `utilization` may arrive as 0–1 or 0–100; 1.0 as a fraction reads as 1%. */
function toPercent(value: unknown): number | null {
  const raw = n(value);
  if (raw === null) return null;
  return raw <= 1 ? raw * 100 : raw;
}

function buildPeriodStatsView(raw: unknown): StatsView {
  const record = asRecord(raw);
  const totals = record ? (asRecord(record.totals) ?? {}) : {};
  const newVsReturning = record ? (asRecord(record.newVsReturning) ?? {}) : {};

  const perGrade: GradeStat[] = nArray(record?.perGrade)
    .map((row) => ({
      gradeLevel: s(row.gradeLevel) ?? '—',
      headcount: n(row.headcount),
      capacity: n(row.capacity),
      male: n(row.male),
      female: n(row.female),
      sections: nArray(row.sections)
        .map((section) => ({
          id: s(section.id) ?? '',
          name: s(section.name) ?? '—',
          fill: n(section.fill) ?? 0,
          capacity: n(section.capacity) ?? 0,
        }))
        .filter((section) => section.id !== ''),
    }))
    .sort((a, b) => gradeRank(a.gradeLevel) - gradeRank(b.gradeLevel));

  const funnel = nArray(record?.funnel)
    .map((row) => ({ status: s(row.status) ?? '—', count: n(row.count) ?? 0 }))
    .sort((a, b) => b.count - a.count);

  return {
    source: 'period',
    enrolled: n(totals.enrolled),
    capacity: n(totals.capacity),
    utilization: toPercent(totals.utilization),
    sections: n(totals.sections),
    male: n(totals.male),
    female: n(totals.female),
    perGrade,
    perLevelType: [],
    funnel,
    newCount: n(newVsReturning.new),
    returningCount: n(newVsReturning.returning),
  };
}

/**
 * The fallback (`GET /enrollment/stats?academicYearId=`) — campus-wide totals
 * plus a per-level-type breakdown. Whatever it sends, the view keeps only
 * numbers it actually found; the panel renders "—" around the rest.
 */
function buildCampusStatsView(raw: unknown): StatsView {
  const record = asRecord(raw);
  const totals = record ? (asRecord(record.totals) ?? record) : {};
  const perLevelType = nArray(record?.perLevelType)
    .map((row) => ({
      levelType: s(row.levelType) ?? '—',
      enrolled: n(row.enrolled),
      capacity: n(row.capacity),
      sections: n(row.sections),
    }))
    .sort((a, b) => a.levelType.localeCompare(b.levelType));

  return {
    source: 'campus',
    enrolled: n(totals.enrolled),
    capacity: n(totals.capacity),
    utilization: toPercent(totals.utilization),
    sections: n(totals.sections),
    male: n(totals.male),
    female: n(totals.female),
    perGrade: [],
    perLevelType,
    funnel: [],
    newCount: null,
    returningCount: null,
  };
}

function buildMasterlist(raw: unknown): MasterlistPayload {
  const record = asRecord(raw);
  const summary = record ? (asRecord(record.summary) ?? {}) : {};
  return {
    rows: nArray(record?.rows).map((row) => ({
      lrn: s(row.lrn),
      name: s(row.name),
      sex: s(row.sex),
      birthDate: s(row.birthDate),
      age: n(row.age),
      sectionName: s(row.sectionName),
      guardianName: s(row.guardianName),
      status: s(row.status),
    })),
    summary: {
      male: n(summary.male),
      female: n(summary.female),
      total: n(summary.total),
    },
  };
}

function buildPromotePreview(raw: unknown): PromotePreview {
  const record = asRecord(raw);
  return {
    wouldPromote: nArray(record?.wouldPromote).map((row) => ({
      studentId: s(row.studentId),
      name: s(row.name),
      fromGrade: s(row.fromGrade),
      toGrade: s(row.toGrade),
      sectionId: s(row.sectionId),
    })),
    skipped: nArray(record?.skipped).map((row) => ({
      studentId: s(row.studentId) || null,
      // When the API names the skipped learner, prefer it; the console also
      // resolves ids against the loaded roster/candidates.
      name: s(row.name) ?? '',
      reason: s(row.reason),
    })),
  };
}

/** Statuses a registrar can move a learner to, with the verb shown in the menu. */
const MOVES: Array<{ status: string; label: string; icon: IconName }> = [
  { status: 'ENROLLED', label: 'Re-enrol in this section', icon: 'check' },
  { status: 'DROPPED', label: 'Mark as dropped', icon: 'x' },
  { status: 'TRANSFERRED_OUT', label: 'Mark as transferred out', icon: 'arrowRight' },
  { status: 'GRADUATED', label: 'Mark as graduated', icon: 'checkCircle' },
];

/** /registrar/enrollment — assign to sections, batch enrol, import a CSV of
 * new learners, move status, run the season (periods / stats / masterlist /
 * promote) — C9/C10/C13, items #7/#14. */
export function EnrollmentConsole() {
  const { user } = useSession();
  // RBAC (Wave 3): PRINCIPAL/DEAN read the console but never move it — the API
  // (ENROLLMENT_WRITE) already refuses them, so the write affordances are
  // hidden rather than left to fail. Season/status/promote affordances follow.
  const canWrite = canWriteRegistrar(user?.role);

  const [years, setYears] = useState<Array<{ id: string; code: string }>>([]);
  const [yearId, setYearId] = useState('');
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [roster, setRoster] = useState<EnrollmentRow[]>([]);
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('roster');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<{ row: EnrollmentRow; status: string } | null>(null);
  const [moving, setMoving] = useState<EnrollmentRow | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [batch, setBatch] = useState<BatchOutcome | null>(null);
  const debounced = useDebounced(query);

  /* -------------------------- Wave 6: periods/stats -------------------------- */

  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [periodBusy, setPeriodBusy] = useState(false);
  // "New season" (POST /enrollment/periods) — the banner's create affordance.
  const [seasonOpen, setSeasonOpen] = useState(false);
  const [periodConfirm, setPeriodConfirm] = useState<{
    period: PeriodRow;
    status: 'OPEN' | 'CLOSED';
  } | null>(null);
  const [statsView, setStatsView] = useState<StatsView | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [masterlist, setMasterlist] = useState<MasterlistPayload | null>(null);
  const [masterlistLoading, setMasterlistLoading] = useState(false);
  const [masterlistGrade, setMasterlistGrade] = useState('');
  const [masterlistCsvBusy, setMasterlistCsvBusy] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteFrom, setPromoteFrom] = useState('');
  const [promoteTo, setPromoteTo] = useState('');
  const [promotePreview, setPromotePreview] = useState<PromotePreview | null>(null);
  const [promoteBusy, setPromoteBusy] = useState(false);
  const [periodReloadKey, setPeriodReloadKey] = useState(0);
  // WP-E bulk import (C13, item #14): the Add-learners tab's paste-CSV wizard.
  const [importOpen, setImportOpen] = useState(false);

  // The promote preview's skipped rows must never print raw student UUIDs.
  // Resolve them against the data this console already loaded — the roster
  // (with composed names) and the add-learner candidates — before falling
  // back to a short-id label.
  const learnerNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of roster) {
      if (row.student?.id && row.student.name) map.set(row.student.id, row.student.name);
    }
    for (const row of candidates) {
      const name = [row.lastName, row.firstName, row.middleName].filter(Boolean).join(' ');
      if (row.id && name) map.set(row.id, name);
    }
    return map;
  }, [roster, candidates]);

  function skippedLabel(row: { studentId: string | null; name: string }): {
    text: string;
    fullId: string | null;
  } {
    if (row.name) return { text: row.name, fullId: row.studentId };
    const resolved = row.studentId ? learnerNames.get(row.studentId) : undefined;
    if (resolved) return { text: resolved, fullId: row.studentId };
    if (row.studentId) {
      return { text: `Learner ${row.studentId.slice(0, 8)}`, fullId: row.studentId };
    }
    return { text: 'Unnamed learner', fullId: null };
  }

  // The promote preview must never print the API's raw machine codes
  // (UNSUPPORTED_GRADE / NO_SECTION / …) at the operator. Map each to the
  // sentence a registrar can act on — unknown codes fall through verbatim so a
  // future server-side reason never renders as blank.
  const SKIP_REASON_TEXT: Record<string, string> = {
    GRADUATED: 'Already graduated — no next grade to promote into.',
    UNSUPPORTED_GRADE: 'Grade level has no automatic next grade (college years promote by program, not by this wizard).',
    ALREADY_ENROLLED: 'Already enrolled in the target school year.',
    NO_SECTION: 'No section exists for the next grade level in the target year yet — create one in Academic Setup first.',
    SECTION_FULL: 'Every section of the next grade is at capacity.',
    SECTION_GRADE_MISMATCH: 'The pinned target section belongs to a different grade level.',
    TRANSFERRED_OUT: 'Transferred out — not returning next year.',
    DROPPED: 'Dropped — not returning next year.',
  };
  function skipReasonText(reason: string | null): string {
    if (!reason) return 'No reason given';
    return SKIP_REASON_TEXT[reason] ?? reason;
  }

  /* --------------------------------- loading -------------------------------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<YearsPayload>('/academic/years');
        if (cancelled) return;
        setYears(payload.years.map((year) => ({ id: year.id, code: year.code })));
        setYearId(payload.activeYearId ?? payload.years[0]?.id ?? '');
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!yearId) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`);
        if (cancelled) return;
        setSections(rows);
        setSectionId((current) => (rows.some((s) => s.id === current) ? current : (rows[0]?.id ?? '')));
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yearId]);

  // The enrollment season banner is context, not the page: a periods endpoint
  // that fails (or has not shipped yet) must leave the console fully usable.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<PeriodRow[]>('/enrollment/periods');
        if (!cancelled) setPeriods(Array.isArray(rows) ? rows : []);
      } catch {
        if (!cancelled) setPeriods([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [periodReloadKey]);

  const refreshRoster = useMemo(
    () =>
      async function refresh(section: string) {
        const rows = await api<EnrollmentRow[]>(`/enrollment?sectionId=${section}`);
        setRoster(rows);
      },
    [],
  );

  const refreshCandidates = useMemo(
    () =>
      async function refresh(year: string, q: string) {
        const params = new URLSearchParams({ academicYearId: year });
        if (q.trim()) params.set('q', q.trim());
        const payload = await api<{ candidates: CandidateRow[] }>(`/enrollment/candidates?${params}`);
        setCandidates(payload.candidates);
      },
    [],
  );

  useEffect(() => {
    if (!sectionId) {
      setRoster([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<EnrollmentRow[]>(`/enrollment?sectionId=${sectionId}`);
        if (!cancelled) {
          setRoster(rows);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sectionId]);

  useEffect(() => {
    if (!yearId || tab !== 'add') return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ academicYearId: yearId });
        if (debounced.trim()) params.set('q', debounced.trim());
        const payload = await api<{ candidates: CandidateRow[] }>(
          `/enrollment/candidates?${params}`,
        );
        if (!cancelled) {
          setCandidates(payload.candidates);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yearId, debounced, tab]);

  /* ---------------------- Wave 6: derived period / stats --------------------- */

  // The banner's period: the one for the ACTIVE school year, OPEN preferred,
  // else the one that closes last. Never invents one from thin air.
  const currentPeriod = useMemo<PeriodRow | null>(() => {
    const scoped = periods.filter((period) => !yearId || period.academicYear?.id === yearId);
    const pool = scoped.length > 0 ? scoped : periods;
    if (pool.length === 0) return null;
    const open = pool.find((period) => period.status === 'OPEN');
    if (open) return open;
    return [...pool].sort((a, b) => {
      const aClose = a.closesAt ? new Date(a.closesAt).getTime() : 0;
      const bClose = b.closesAt ? new Date(b.closesAt).getTime() : 0;
      return bClose - aClose;
    })[0];
  }, [periods, yearId]);

  // Stats read the OPEN (or latest) period when one exists, and fall back to
  // the campus-wide endpoint when the console has no season to point at.
  useEffect(() => {
    if (tab !== 'stats') return;
    let cancelled = false;
    setStatsLoading(true);
    (async () => {
      try {
        if (currentPeriod?.id) {
          const raw = await api<unknown>(`/enrollment/periods/${currentPeriod.id}/stats`);
          if (!cancelled) setStatsView(buildPeriodStatsView(raw));
        } else if (yearId) {
          const raw = await api<unknown>(`/enrollment/stats?academicYearId=${yearId}`);
          if (!cancelled) setStatsView(buildCampusStatsView(raw));
        } else if (!cancelled) {
          setStatsView(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setStatsView(null);
        }
      } finally {
        if (!cancelled) setStatsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, currentPeriod?.id, yearId]);

  const masterlistGradeOptions = useMemo(() => {
    const grades = Array.from(new Set(sections.map((row) => row.gradeLevel))).filter(Boolean);
    return grades.sort((a, b) => gradeRank(a) - gradeRank(b) || a.localeCompare(b));
  }, [sections]);

  useEffect(() => {
    if (tab !== 'masterlist' || !yearId) return;
    let cancelled = false;
    setMasterlistLoading(true);
    (async () => {
      try {
        const params = new URLSearchParams({ academicYearId: yearId });
        if (masterlistGrade) params.set('gradeLevel', masterlistGrade);
        const raw = await api<unknown>(`/enrollment/masterlist?${params}`);
        if (!cancelled) setMasterlist(buildMasterlist(raw));
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setMasterlist(null);
        }
      } finally {
        if (!cancelled) setMasterlistLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, yearId, masterlistGrade]);

  /* -------------------------------- mutations ------------------------------- */

  async function moveStatus(row: EnrollmentRow, status: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api(`/enrollment/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshRoster(row.section.id);
      setNote(`${row.student.name} is now ${enrollmentLabel(status).toLowerCase()}.`);
      setPending(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function moveSection() {
    if (!moving || !moveTo) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api(`/enrollment/${moving.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ sectionId: moveTo }),
      });
      const target = sections.find((row) => row.id === moveTo);
      setNote(`${moving.student.name} moved to ${target?.name ?? 'the new section'}.`);
      setMoving(null);
      setMoveTo('');
      setSectionId(moveTo);
      const rows = await api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`);
      setSections(rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function enrollPicked() {
    if (!sectionId || picked.length === 0) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await api<BatchResult>('/enrollment/batch', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: picked,
          sectionId,
          academicYearId: yearId,
          overrideCapacity,
        }),
      });
      setBatch({
        sectionName: result.section.name,
        created: result.created.length,
        skipped: result.skipped.map((row) => {
          const candidate = candidates.find((c) => c.id === row.studentId);
          return {
            studentId: row.studentId,
            name: candidate
              ? `${candidate.lastName}, ${candidate.firstName}`
              : row.studentId.slice(0, 8),
            reason: row.reason,
          };
        }),
      });
      setPicked([]);
      await Promise.all([refreshRoster(sectionId), refreshCandidates(yearId, debounced)]);
      const rows = await api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`);
      setSections(rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Open / close the enrollment season (PATCH status, confirmed first). */
  async function changePeriodStatus() {
    if (!periodConfirm) return;
    setPeriodBusy(true);
    setError(null);
    try {
      await api(`/enrollment/periods/${periodConfirm.period.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: periodConfirm.status }),
      });
      setNote(
        periodConfirm.status === 'OPEN'
          ? `${periodConfirm.period.name} is open — families can see it on the campus enrollment page.`
          : `${periodConfirm.period.name} is closed.`,
      );
      setPeriodConfirm(null);
      setPeriodReloadKey((key) => key + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPeriodBusy(false);
    }
  }

  async function downloadMasterlistCsv() {
    if (!yearId) return;
    setMasterlistCsvBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ academicYearId: yearId });
      if (masterlistGrade) params.set('gradeLevel', masterlistGrade);
      const csv = await apiText(`/enrollment/masterlist.csv?${params}`);
      downloadText(
        `masterlist-${masterlistGrade || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
      );
      setNote('Masterlist downloaded.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMasterlistCsvBusy(false);
    }
  }

  function openPromoteWizard() {
    // From = the year on screen; to = the next one the campus has (often the
    // only other). The wizard disables itself when there is nowhere to go.
    setPromoteFrom(yearId);
    setPromoteTo(years.find((year) => year.id !== yearId)?.id ?? '');
    setPromotePreview(null);
    setPromoteOpen(true);
  }

  async function previewPromotion() {
    if (!promoteFrom || !promoteTo || promoteFrom === promoteTo) return;
    setPromoteBusy(true);
    setError(null);
    try {
      const raw = await api<unknown>('/enrollment/promote', {
        method: 'POST',
        body: JSON.stringify({
          fromAcademicYearId: promoteFrom,
          toAcademicYearId: promoteTo,
          dryRun: true,
        }),
      });
      setPromotePreview(buildPromotePreview(raw));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPromoteBusy(false);
    }
  }

  async function commitPromotion() {
    if (!promotePreview || !promoteFrom || !promoteTo) return;
    setPromoteBusy(true);
    setError(null);
    try {
      const raw = await api<unknown>('/enrollment/promote', {
        method: 'POST',
        body: JSON.stringify({
          fromAcademicYearId: promoteFrom,
          toAcademicYearId: promoteTo,
          dryRun: false,
        }),
      });
      const committed =
        buildPromotePreview(raw).wouldPromote.length || promotePreview.wouldPromote.length;
      const toCode = years.find((year) => year.id === promoteTo)?.code ?? 'the next school year';
      setNote(
        `${committed} learner${committed === 1 ? '' : 's'} promoted into SY ${toCode}.`,
      );
      setPromoteOpen(false);
      setPromotePreview(null);
      setPeriodReloadKey((key) => key + 1);
      if (sectionId) await refreshRoster(sectionId);
      await refreshCandidates(yearId, debounced);
      const rows = await api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`);
      setSections(rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPromoteBusy(false);
    }
  }

  /** Reload every feed the import touches: the roster, the candidate pool and
   * the section fill counts (imported rows consume seats). */
  async function refreshAfterImport() {
    if (sectionId) await refreshRoster(sectionId);
    await refreshCandidates(yearId, debounced);
    const rows = await api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`);
    setSections(rows);
    setSectionId((current) =>
      rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
    );
    setNote('Import finished — class lists and section counts are refreshed.');
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Enrollment" sub="Loading the school years…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  if (years.length === 0) {
    return (
      <>
        <PageHeader title="Enrollment" />
        <Card>
          <EmptyState
            icon="calendar"
            title="No school year is set up yet"
            body="Create the school year, its terms and at least one section before enrolling learners."
          />
        </Card>
      </>
    );
  }

  const section = sections.find((row) => row.id === sectionId) ?? null;
  const seated = section ? section.enrolled : roster.filter((r) => r.status === 'ENROLLED').length;
  const searched = debounced.trim()
    ? roster.filter((row) => {
        const needle = debounced.trim().toLowerCase();
        return (
          row.student.name.toLowerCase().includes(needle) ||
          (row.student.lrn ?? '').includes(needle)
        );
      })
    : roster;
  const yearCode = years.find((year) => year.id === yearId)?.code ?? '';
  const tabs: ReadonlyArray<{ value: Tab; label: string }> = [
    { value: 'roster', label: `Class list (${roster.length})` },
    ...(canWrite ? [{ value: 'add' as const, label: 'Add learners' }] : []),
    { value: 'stats', label: 'Stats' },
    { value: 'masterlist', label: 'Masterlist' },
  ];

  return (
    <>
      <PageHeader
        title="Enrollment"
        sub={
          section
            ? `${section.name} · ${section.gradeLevel} · ${seated}/${section.capacity} seated`
            : 'Pick a school year and section to begin'
        }
        actions={
          canWrite ? (
            <Button variant="secondary" size="sm" onClick={openPromoteWizard}>
              <Icon name="arrowRight" className="h-4 w-4" />
              Promote
            </Button>
          ) : undefined
        }
      />

      {/* ------------------------- enrollment season banner ---------------------- */}
      <Card className="mb-5">
        {currentPeriod ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[15px] font-semibold tracking-tight text-ink">
                  {currentPeriod.name}
                </p>
                <Badge tone={periodStatusTone(currentPeriod.status)}>
                  {PERIOD_STATUS_LABELS[currentPeriod.status] ?? currentPeriod.status}
                </Badge>
                {currentPeriod.status === 'OPEN' &&
                  (() => {
                    const countdown = periodCountdownLabel(currentPeriod.closesAt);
                    return countdown ? (
                      <Badge tone="blue">
                        <Icon name="timer" className="mr-1 h-3.5 w-3.5" />
                        {countdown}
                      </Badge>
                    ) : null;
                  })()}
              </div>
              <p className="mt-1 text-[13px] text-ink-2">
                {currentPeriod.academicYear?.code ? `SY ${currentPeriod.academicYear.code} · ` : ''}
                {currentPeriod.opensAt
                  ? `Opens ${formatDate(currentPeriod.opensAt)}`
                  : 'No open date'}
                {' · '}
                {currentPeriod.closesAt
                  ? `closes ${formatDate(currentPeriod.closesAt)}`
                  : 'no close date'}
                {currentPeriod.status === 'OPEN' && ' · visible on the public campus page'}
              </p>
            </div>
            {canWrite && (
              <div className="flex items-center gap-2">
                {/* New season on every status — next year's season is created
                    while this one is still open or already closed. */}
                <Button variant="secondary" size="sm" onClick={() => setSeasonOpen(true)}>
                  <Icon name="plus" className="h-4 w-4" />
                  New season
                </Button>
                {currentPeriod.status === 'DRAFT' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={periodBusy}
                    onClick={() => setPeriodConfirm({ period: currentPeriod, status: 'OPEN' })}
                  >
                    Open enrollment
                  </Button>
                )}
                {currentPeriod.status === 'OPEN' && (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={periodBusy}
                    onClick={() => setPeriodConfirm({ period: currentPeriod, status: 'CLOSED' })}
                  >
                    Close enrollment
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div className="flex items-start gap-2.5 text-[13px] text-ink-2">
              <Icon name="infoCircle" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              <span>
                No enrollment period is configured for this campus yet. Without one there is no public
                "enrollment open" season on the campus page — the roster, stats and masterlist below
                still work.
              </span>
            </div>
            {canWrite && (
              <Button variant="secondary" size="sm" onClick={() => setSeasonOpen(true)}>
                <Icon name="plus" className="h-4 w-4" />
                New season
              </Button>
            )}
          </div>
        )}
      </Card>

      {/* Scope row: year/section pickers + the tab switcher. The Section
          picker only means anything on the class-list/add tabs — stats and
          masterlist are year-scoped, not section-scoped. */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="School year" className="w-[180px]">
          <Select value={yearId} onChange={(event) => setYearId(event.target.value)}>
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                SY {year.code}
              </option>
            ))}
          </Select>
        </Field>
        {(tab === 'roster' || tab === 'add') && (
          <Field label="Section" className="w-[260px]">
            <Select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
              {sections.length === 0 && <option value="">No sections in this year</option>}
              {sections.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.gradeLevel} · {row.name} ({row.enrolled}/{row.capacity})
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="ml-auto">
          <Tabs value={tab} onChange={setTab} tabs={tabs} />
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
          {/* The success note needs a way off the screen. Quiet × on the right
              — the ErrorNote row's sibling idiom — just hides it; the next
              action's note replaces the text as before. */}
          <IconButton
            icon="x"
            label="Dismiss note"
            onClick={() => setNote(null)}
            className="ml-auto shrink-0"
          />
        </div>
      )}

      {tab === 'stats' ? (
        <StatsPanel view={statsView} loading={statsLoading} yearCode={yearCode} />
      ) : tab === 'masterlist' ? (
        <MasterlistPanel
          yearCode={yearCode}
          grade={masterlistGrade}
          gradeOptions={masterlistGradeOptions}
          onGradeChange={setMasterlistGrade}
          payload={masterlist}
          loading={masterlistLoading}
          csvBusy={masterlistCsvBusy}
          onDownloadCsv={downloadMasterlistCsv}
          canDownload={canWrite}
        />
      ) : !section ? (
        <Card>
          <EmptyState
            icon="bookOpen"
            title="No sections for this school year"
            body="Create a section in Academic Setup, then come back to enroll its learners."
          />
        </Card>
      ) : tab === 'roster' ? (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Seated"
              value={`${seated}/${section.capacity}`}
              icon="users"
              hint={section.adviser ? `Adviser: ${section.adviser.name}` : 'No adviser assigned'}
            />
            <StatCard
              label="Sections in year"
              value={sections.length}
              icon="bookOpen"
              hint={`${LEVEL_SHORT[section.levelType] ?? section.levelType}${section.program ? ` · ${section.program}` : ''}`}
            />
            <StatCard label="Subject loads" value={section.loads} icon="docText" />
            <StatCard
              label="Seats free"
              value={Math.max(section.capacity - seated, 0)}
              icon="checkCircle"
              hint={seated >= section.capacity ? 'Section is full' : 'Capacity to spare'}
            />
          </div>

          <Card className="mb-5">
            <CardHeader
              title="Section fill"
              sub={`${section.gradeLevel} · ${section.name}`}
              action={
                <div className="w-[200px]">
                  <ProgressBar
                    value={section.capacity ? Math.round((seated / section.capacity) * 100) : 0}
                  />
                </div>
              }
            />
          </Card>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search this class list"
                className="pl-9"
              />
            </div>
            {searched.length !== roster.length && (
              <span className="text-[13px] text-ink-3">{searched.length} shown</span>
            )}
          </div>

          {roster.length === 0 ? (
            <Card>
              <EmptyState
                icon="users"
                title="Nobody is enrolled in this section yet"
                body={
                  canWrite
                    ? 'Use Add learners to enrol candidates from the campus register in one pass.'
                    : 'No learners are enrolled in this section yet.'
                }
                action={
                  canWrite ? (
                    <Button onClick={() => setTab('add')}>
                      <Icon name="plus" className="h-4 w-4" />
                      Add learners
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH className="w-12">#</TH>
                    <TH>Learner</TH>
                    <TH>LRN</TH>
                    <TH>Status</TH>
                    <TH>Enrolled on</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {searched.map((row, index) => (
                    <TR key={row.id}>
                      <TD className="text-ink-3 tabular-nums">{index + 1}</TD>
                      <TD>
                        <span className="font-medium text-ink">{row.student.name}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {row.section.gradeLevel} · {row.section.name}
                        </span>
                      </TD>
                      <TD className="tabular-nums text-ink-2">{row.student.lrn ?? '—'}</TD>
                      <TD>
                        <Badge tone={enrollmentTone(row.status)}>
                          {enrollmentLabel(row.status)}
                        </Badge>
                      </TD>
                      <TD className="text-ink-2">{row.academicYear.code}</TD>
                      <TD align="right">
                        <div className="flex justify-end">
                          {canWrite ? (
                            <Menu
                              items={[
                                ...MOVES.filter((move) => move.status !== row.status).map(
                                  (move) => ({
                                    label: move.label,
                                    icon: move.icon,
                                    danger: move.status !== 'ENROLLED',
                                    onSelect: () => {
                                      setNote(null);
                                      setPending({ row, status: move.status });
                                    },
                                  }),
                                ),
                                {
                                  label: 'Move to another section',
                                  icon: 'arrowRight' as const,
                                  onSelect: () => {
                                    setMoving(row);
                                    setMoveTo('');
                                  },
                                },
                              ]}
                            >
                              <IconButton
                                icon="moreVertical"
                                label={`Actions for ${row.student.name}`}
                              />
                            </Menu>
                          ) : (
                            // ink-4: a decorative "no actions" marker — the
                            // role is read-only here, and an empty action
                            // column would look like missing data.
                            <span className="text-ink-4">—</span>
                          )}
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-hairline bg-white px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-ink-2">
                Candidates with no enrollment for SY {years.find((y) => y.id === yearId)?.code}. They
                will be enrolled into <span className="font-medium text-ink">{section.name}</span>.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[13px] text-ink-2">Override capacity</span>
              <Toggle
                checked={overrideCapacity}
                onChange={setOverrideCapacity}
                label="Override section capacity"
              />
            </div>
            {/* WP-E bulk import (C13): brand-new learners are not candidates —
                they exist nowhere yet, so the candidate picker cannot seat
                them. The paste-CSV wizard creates Person+Student+Enrollment in
                one audited pass; this button opens it. */}
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <Icon name="upload" className="h-4 w-4" />
              Import CSV
            </Button>
            <Button disabled={picked.length === 0} loading={busy} onClick={enrollPicked}>
              <Icon name="plus" className="h-4 w-4" />
              Enrol {picked.length || ''} selected
            </Button>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search name or LRN"
                className="pl-9"
              />
            </div>
            {candidates.length > 0 && (
              <Button
                variant="ghost"
                onClick={() =>
                  setPicked(
                    picked.length === candidates.length ? [] : candidates.map((row) => row.id),
                  )
                }
              >
                {picked.length === candidates.length ? 'Clear selection' : 'Select all'}
              </Button>
            )}
          </div>

          {candidates.length === 0 ? (
            <Card>
              <EmptyState
                icon="users"
                title="No candidates left for this school year"
                body="Every learner on the campus register already has an enrollment for this year."
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH className="w-12">
                      <span className="sr-only">Select</span>
                    </TH>
                    <TH>Learner</TH>
                    <TH>LRN</TH>
                    <TH>Sex</TH>
                  </TR>
                </THead>
                <TBody>
                  {candidates.map((row) => {
                    const on = picked.includes(row.id);
                    return (
                      <TR
                        key={row.id}
                        onClick={() =>
                          setPicked((current) =>
                            current.includes(row.id)
                              ? current.filter((id) => id !== row.id)
                              : [...current, row.id],
                          )
                        }
                      >
                        <TD>
                          <span
                            className={
                              on
                                ? 'inline-flex h-5 w-5 items-center justify-center rounded-md bg-ink text-white'
                                : 'inline-flex h-5 w-5 items-center justify-center rounded-md border border-hairline'
                            }
                          >
                            {on && <Icon name="check" className="h-3.5 w-3.5" />}
                          </span>
                        </TD>
                        <TD className="font-medium text-ink">
                          {row.lastName}, {row.firstName}
                          {row.middleName ? ` ${row.middleName}` : ''}
                        </TD>
                        <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                        <TD className="text-ink-2">{row.sex ?? '—'}</TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}

      {/* ---------------------------- status movement ---------------------------- */}
      <Modal
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        title={pending ? `${enrollmentLabel(pending.status)}?` : ''}
        sub={
          pending
            ? `${pending.row.student.name} — ${pending.row.section.gradeLevel} · ${pending.row.section.name}`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant={pending?.status === 'ENROLLED' ? 'primary' : 'danger'}
              loading={busy}
              onClick={() => pending && moveStatus(pending.row, pending.status)}
            >
              Confirm
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-2">
          {pending?.status === 'ENROLLED'
            ? 'This restores the learner to the class list. Attendance and grades already recorded are kept.'
            : 'The learner stays on the record with their attendance and grades, but leaves the active class list. This can be undone by re-enrolling them.'}
        </p>
      </Modal>

      {/* ------------------------------ section move ----------------------------- */}
      <Modal
        open={Boolean(moving)}
        onClose={() => setMoving(null)}
        title="Move to another section"
        sub={moving ? `${moving.student.name} · currently ${moving.section.name}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMoving(null)} disabled={busy}>
              Cancel
            </Button>
            <Button loading={busy} disabled={!moveTo} onClick={moveSection}>
              Move learner
            </Button>
          </>
        }
      >
        <Field
          label="Destination section"
          hint="Only sections of the same school year can receive the learner."
        >
          <Select value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
            <option value="">Select a section</option>
            {sections
              .filter((row) => row.id !== moving?.section.id)
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.gradeLevel} · {row.name} ({row.enrolled}/{row.capacity})
                </option>
              ))}
          </Select>
        </Field>
      </Modal>

      {/* -------------------------------- batch result --------------------------- */}
      <Modal
        open={Boolean(batch)}
        onClose={() => setBatch(null)}
        title="Batch enrollment finished"
        sub={batch ? `${batch.created} enrolled into ${batch.sectionName}` : undefined}
        width="max-w-lg"
        footer={<Button onClick={() => setBatch(null)}>Done</Button>}
      >
        {batch && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <StatCard label="Enrolled" value={batch.created} icon="checkCircle" />
              <StatCard label="Skipped" value={batch.skipped.length} icon="alertCircle" />
            </div>
            {batch.skipped.length > 0 && (
              <div>
                <p className="mb-2 text-[13px] font-medium text-ink">Skipped learners</p>
                <ul className="space-y-2">
                  {batch.skipped.map((row) => (
                    <li
                      key={row.studentId}
                      className="rounded-xl border border-hairline px-3.5 py-2.5"
                    >
                      <p className="text-[13px] font-medium text-ink">{row.name}</p>
                      <p className="mt-0.5 text-[12px] text-ink-2">{row.reason}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* ------------------------------ period confirm --------------------------- */}
      <Modal
        open={Boolean(periodConfirm)}
        onClose={() => setPeriodConfirm(null)}
        title={
          periodConfirm?.status === 'OPEN'
            ? 'Open this enrollment period?'
            : 'Close this enrollment period?'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setPeriodConfirm(null)} disabled={periodBusy}>
              Cancel
            </Button>
            <Button
              variant={periodConfirm?.status === 'CLOSED' ? 'danger' : 'primary'}
              loading={periodBusy}
              onClick={changePeriodStatus}
            >
              {periodConfirm?.status === 'OPEN' ? 'Open enrollment' : 'Close enrollment'}
            </Button>
          </>
        }
      >
        {periodConfirm && (
          <p className="text-[13px] text-ink-2">
            <strong className="font-semibold">{periodConfirm.period.name}</strong>{' '}
            {periodConfirm.status === 'OPEN'
              ? 'becomes visible as "enrollment open" on the campus’s public page, with its close date. Families can start applying.'
              : 'leaves the public page. Applications already in the queue stay there; nothing is deleted.'}
          </p>
        )}
      </Modal>

      {/* ------------------------------ new season ------------------------------- */}
      <NewSeasonModal
        open={seasonOpen}
        years={years}
        initialYearId={yearId}
        onClose={() => setSeasonOpen(false)}
        onCreated={(name) => {
          // The console's existing periods refresh path, same as a status move.
          setPeriodReloadKey((key) => key + 1);
          setNote(`${name} created as a draft — open it when enrollment is ready.`);
        }}
      />

      {/* --------------------------- bulk import wizard --------------------------- */}
      {canWrite && (
        <StudentImport
          open={importOpen}
          onClose={() => setImportOpen(false)}
          academicYearId={yearId}
          academicYearCode={yearCode}
          sections={sections.map((row) => ({
            id: row.id,
            name: row.name,
            gradeLevel: row.gradeLevel,
            enrolled: row.enrolled,
            capacity: row.capacity,
          }))}
          onImported={() => {
            void refreshAfterImport();
          }}
        />
      )}

      {/* ---------------------------- promote wizard ----------------------------- */}
      <Modal
        open={promoteOpen}
        onClose={() => !promoteBusy && setPromoteOpen(false)}
        title="Promote returning students"
        sub="Re-enrol this year's learners into their next grade level for the target school year."
        width="max-w-2xl"
        footer={
          promotePreview ? (
            <>
              <Button
                variant="secondary"
                disabled={promoteBusy}
                onClick={() => setPromotePreview(null)}
              >
                Back
              </Button>
              <Button
                loading={promoteBusy}
                disabled={promotePreview.wouldPromote.length === 0}
                onClick={commitPromotion}
              >
                Promote {promotePreview.wouldPromote.length || ''} learner
                {promotePreview.wouldPromote.length === 1 ? '' : 's'}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                disabled={promoteBusy}
                onClick={() => setPromoteOpen(false)}
              >
                Cancel
              </Button>
              <Button
                loading={promoteBusy}
                disabled={!promoteFrom || !promoteTo || promoteFrom === promoteTo}
                onClick={previewPromotion}
              >
                Preview promotion
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From school year" required>
              <Select
                value={promoteFrom}
                onChange={(event) => {
                  setPromoteFrom(event.target.value);
                  setPromotePreview(null);
                }}
              >
                <option value="">Select a year</option>
                {years.map((year) => (
                  <option key={year.id} value={year.id} disabled={year.id === promoteTo}>
                    SY {year.code}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="To school year" required>
              <Select
                value={promoteTo}
                onChange={(event) => {
                  setPromoteTo(event.target.value);
                  setPromotePreview(null);
                }}
              >
                <option value="">Select a year</option>
                {years.map((year) => (
                  <option key={year.id} value={year.id} disabled={year.id === promoteFrom}>
                    SY {year.code}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {promoteFrom && promoteTo && promoteFrom === promoteTo && (
            <p className="text-[13px] text-warning">
              The two school years must be different — promotion moves learners FROM one year TO the
              next.
            </p>
          )}
          {!promoteTo && years.length < 2 && (
            <p className="text-[13px] text-ink-2">
              Only one school year exists on this campus. Create the next school year in Academic
              Setup first — promotion needs a year to move learners into.
            </p>
          )}

          {promotePreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <StatCard
                  label="Would promote"
                  value={promotePreview.wouldPromote.length}
                  icon="checkCircle"
                  hint="Next grade derived from the current section"
                />
                <StatCard
                  label="Skipped"
                  value={promotePreview.skipped.length}
                  icon="alertCircle"
                  hint="With the reason the API gave"
                />
              </div>

              {promotePreview.wouldPromote.length > 0 ? (
                <div className="max-h-96 overflow-y-auto">
                  <TableWrap className="rounded-none border-0">
                    <Table>
                      <THead>
                        <TR>
                          <TH>Learner</TH>
                          <TH>From</TH>
                          <TH>To</TH>
                          <TH>Section</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {promotePreview.wouldPromote.map((row, index) => (
                          <TR key={row.studentId ?? index}>
                            <TD className="font-medium text-ink">{row.name ?? '—'}</TD>
                            <TD className="text-ink-2">{row.fromGrade ?? '—'}</TD>
                            <TD className="text-ink-2">{row.toGrade ?? '—'}</TD>
                            <TD>
                              {row.sectionId ? (
                                <Badge tone="gray">Assigned</Badge>
                              ) : (
                                <Badge tone="blue">Auto-assign</Badge>
                              )}
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                </div>
              ) : (
                <p className="text-[13px] text-ink-2">
                  Nobody qualifies for promotion between these two years.
                </p>
              )}

              {promotePreview.skipped.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-medium text-ink">Skipped learners</p>
                  <ul className="max-h-96 space-y-2 overflow-y-auto">
                    {promotePreview.skipped.map((row, index) => {
                      const label = skippedLabel(row);
                      return (
                        <li
                          key={row.studentId ?? index}
                          className="rounded-xl border border-hairline px-3.5 py-2.5"
                        >
                          {/* The full id rides as a tooltip so an unresolved
                              learner can still be looked up. */}
                          <p
                            className="text-[13px] font-medium text-ink"
                            title={label.fullId ?? undefined}
                          >
                            {label.text}
                          </p>
                          <p className="mt-0.5 text-[12px] text-ink-2">
                            {skipReasonText(row.reason)}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <p className="text-[12px] text-ink-3">
                Confirming creates the enrollments in the target year (source PROMOTION, linked to
                this year's record). Sections balance automatically where none was named.
              </p>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

/* ------------------------------ stats panel --------------------------------- */

/**
 * The Stats tab. Numbers come from the OPEN (or latest) enrollment period's
 * stats endpoint; when the campus has no season at all the campus-wide
 * endpoint fills in what it can (`view.source` says which). Missing numbers
 * render as "—" — a statistic that is not known must not read as zero.
 */
function StatsPanel({
  view,
  loading,
  yearCode,
}: {
  view: StatsView | null;
  loading: boolean;
  yearCode: string;
}) {
  if (loading) {
    return (
      <div className="space-y-4" aria-hidden="true">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[104px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  if (!view) {
    return (
      <Card>
        <EmptyState
          icon="chartBar"
          title="Statistics are not available yet"
          body="There is no enrollment period to measure and no campus-wide statistics for this school year."
        />
      </Card>
    );
  }

  const hasGradeRows = view.perGrade.length > 0;
  const fillRows = view.perGrade.flatMap((grade) =>
    grade.sections.map((section) => ({ ...section, gradeLevel: grade.gradeLevel })),
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Enrolled"
          value={view.enrolled ?? '—'}
          icon="users"
          hint={
            // The sex split belongs to the Enrolled card — it describes learners,
            // not sections.
            view.male !== null && view.female !== null
              ? `${view.male} male · ${view.female} female`
              : view.source === 'period'
                ? `SY ${yearCode} · this period`
                : `SY ${yearCode} · campus-wide`
          }
        />
        <StatCard
          label="Capacity"
          value={view.capacity ?? '—'}
          icon="bookOpen"
          hint="Seats across sections"
        />
        <StatCard
          label="Utilization"
          value={view.utilization === null ? '—' : `${Math.round(view.utilization)}%`}
          icon="chartBar"
          hint="Enrolled vs capacity"
        />
        <StatCard
          label="Sections"
          value={view.sections ?? (hasGradeRows ? fillRows.length : '—')}
          icon="grid"
          hint="Active sections this year"
        />
      </div>

      {hasGradeRows && (
        <Card>
          <CardHeader
            title="By grade level"
            sub="Headcount against seat capacity for each grade."
          />
          <ul className="divide-y divide-hairline border-t border-hairline">
            {view.perGrade.map((grade) => (
              <li key={grade.gradeLevel} className="px-5 py-3.5 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                  <p className="text-[14px] font-medium text-ink">{grade.gradeLevel}</p>
                  <p className="text-[12px] text-ink-2 tabular-nums">
                    {grade.headcount ?? '—'}
                    {grade.capacity !== null ? ` / ${grade.capacity}` : ''} seated
                    {grade.male !== null || grade.female !== null
                      ? ` · M ${grade.male ?? '—'} · F ${grade.female ?? '—'}`
                      : ''}
                  </p>
                </div>
                <ProgressBar
                  className="mt-2"
                  value={
                    grade.capacity && grade.headcount !== null
                      ? Math.round((grade.headcount / grade.capacity) * 100)
                      : 0
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {fillRows.length > 0 && (
        <Card>
          <CardHeader
            title="Section fill"
            sub="Every section in the period, with its seat count."
          />
          <div className="max-h-96 overflow-y-auto border-t border-hairline">
            <TableWrap className="rounded-none border-0">
              <Table>
                <THead>
                  <TR>
                    <TH>Section</TH>
                    <TH>Grade</TH>
                    <TH align="right">Fill</TH>
                    <TH align="right">Capacity</TH>
                  </TR>
                </THead>
                <TBody>
                  {fillRows.map((row, index) => (
                    <TR key={`${row.id}-${index}`}>
                      <TD className="font-medium text-ink">{row.name}</TD>
                      <TD className="text-ink-2">{row.gradeLevel}</TD>
                      <TD align="right" className="tabular-nums text-ink-2">
                        {row.fill}
                      </TD>
                      <TD align="right" className="tabular-nums text-ink-2">
                        {row.capacity || '—'}
                        {row.capacity > 0 && row.fill >= row.capacity && (
                          <Badge tone="amber" className="ml-2">
                            Full
                          </Badge>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          </div>
        </Card>
      )}

      {!hasGradeRows && view.perLevelType.length > 0 && (
        <Card>
          <CardHeader
            title="By level type"
            sub="Campus-wide enrollment per level (fallback statistics)."
          />
          <ul className="divide-y divide-hairline border-t border-hairline">
            {view.perLevelType.map((row) => (
              <li
                key={row.levelType}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-5 py-3.5 sm:px-6"
              >
                <p className="text-[14px] font-medium text-ink">
                  {LEVEL_SHORT[row.levelType] ?? row.levelType}
                </p>
                <p className="text-[12px] text-ink-2 tabular-nums">
                  {row.enrolled ?? '—'} enrolled
                  {row.capacity !== null ? ` / ${row.capacity}` : ''}
                  {row.sections !== null ? ` · ${row.sections} sections` : ''}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(view.funnel.length > 0 || view.newCount !== null || view.returningCount !== null) && (
        <Card>
          <CardHeader
            title="Intake funnel"
            sub="Applications by status — where the season's intake stands."
          />
          <div className="border-t border-hairline px-5 py-4 sm:px-6">
            {view.newCount !== null || view.returningCount !== null ? (
              <div className="mb-4 grid grid-cols-2 gap-3">
                <StatCard label="New" value={view.newCount ?? '—'} icon="userCheck" />
                <StatCard label="Returning" value={view.returningCount ?? '—'} icon="refresh" />
              </div>
            ) : null}
            {view.funnel.length > 0 ? (
              <ul className="space-y-1.5">
                {view.funnel.map((row) => (
                  <li
                    key={row.status}
                    className="flex items-center justify-between rounded-xl border border-hairline px-3.5 py-2.5"
                  >
                    <span className="text-[13px] text-ink">{funnelLabel(row.status)}</span>
                    <span className="text-[13px] font-medium tabular-nums text-ink-2">
                      {row.count}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-ink-2">No application funnel recorded yet.</p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ---------------------------- masterlist panel ------------------------------ */

/**
 * The Masterlist tab — the school-wide SF1-style roster. Unlike the class
 * list, this one crosses sections: pick a grade (or all grades) and read every
 * enrolled learner in it with their section, guardian and status. The CSV
 * button pulls the same query from the audited export endpoint.
 */
function MasterlistPanel({
  yearCode,
  grade,
  gradeOptions,
  onGradeChange,
  payload,
  loading,
  csvBusy,
  onDownloadCsv,
  canDownload,
}: {
  yearCode: string;
  grade: string;
  gradeOptions: string[];
  onGradeChange: (next: string) => void;
  payload: MasterlistPayload | null;
  loading: boolean;
  csvBusy: boolean;
  onDownloadCsv: () => void;
  canDownload: boolean;
}) {
  const rows = payload?.rows ?? [];
  const summary = payload?.summary;

  return (
    <div className="space-y-4">
      {/* Hand-rolled toolbar on purpose: the masterlist has no text search — a
          required search input would be dead chrome. Grade filter + summary
          badges + CSV stay bespoke. */}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Grade level" className="w-[200px]">
          <Select value={grade} onChange={(event) => onGradeChange(event.target.value)}>
            <option value="">All grades</option>
            {gradeOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </Field>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {summary && (
            <>
              <Badge tone="gray">
                Male {summary.male ?? '—'}
              </Badge>
              <Badge tone="gray">
                Female {summary.female ?? '—'}
              </Badge>
              <Badge tone="blue">
                Total {summary.total ?? '—'}
              </Badge>
            </>
          )}
          {canDownload && (
            <Button variant="secondary" size="sm" loading={csvBusy} onClick={onDownloadCsv}>
              <Icon name="download" className="h-4 w-4" />
              Download CSV
            </Button>
          )}
        </div>
      </div>

      <p className="text-[13px] text-ink-2">
        SF1-style masterlist for SY {yearCode}
        {grade ? ` · ${grade}` : ' · all grades'} — every section's learners in one sheet.
      </p>

      {loading ? (
        <Card className="p-5">
          <SkeletonLines lines={6} />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon="users"
            title="No learners on this masterlist"
            body="No enrolled learners match this school year and grade yet. Enroll learners in the Class list tab first."
          />
        </Card>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <TableWrap className="rounded-none border-0">
            <Table>
              <THead>
                <TR>
                  <TH>LRN</TH>
                  <TH>Learner</TH>
                  <TH>Sex</TH>
                  <TH>Birth date</TH>
                  <TH>Age</TH>
                  <TH>Section</TH>
                  <TH>Guardian</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row, index) => (
                  <TR key={`${row.lrn ?? 'no-lrn'}-${index}`}>
                    <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                    <TD className="font-medium text-ink">{row.name ?? '—'}</TD>
                    <TD className="text-ink-2">{row.sex ?? '—'}</TD>
                    <TD className="text-ink-2">{dayLabel(row.birthDate)}</TD>
                    <TD className="tabular-nums text-ink-2">{row.age ?? '—'}</TD>
                    <TD className="text-ink-2">{row.sectionName ?? '—'}</TD>
                    <TD className="text-ink-2">{row.guardianName ?? '—'}</TD>
                    <TD>
                      <Badge tone={enrollmentTone(row.status)}>
                        {row.status ? enrollmentLabel(row.status) : '—'}
                      </Badge>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- new season --------------------------------- */

/** A `YYYY-MM-DD` input value `offsetDays` from today, on the local clock —
 * a UTC computation would push a PH evening into tomorrow's input. */
function seasonDayInput(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** The level types a season can scope to (enrollment.dto.ts LEVEL_TYPES). */
const SEASON_LEVELS = ['JHS', 'SHS', 'COLLEGE'] as const;

/**
 * "New season" — POST /enrollment/periods. The API allows ONE season per
 * school year (the second POST for the same AY is a 409, surfaced verbatim
 * below), so the year picker starts at the year on screen and the name
 * pre-suggests "SY <code> Enrollment" until the registrar types their own.
 * Dates leave as full ISO strings (the DTO is @IsISO8601): opens at local
 * midnight, closes at 23:59:59, so "closes Aug 1" includes that whole day.
 * `active` from the original brief is deliberately not sent — the DTO has no
 * such field; a new period starts DRAFT and "Open enrollment" publishes it.
 */
function NewSeasonModal({
  open,
  years,
  initialYearId,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** The console's loaded academic years — a season must enroll INTO one. */
  years: Array<{ id: string; code: string }>;
  /** The school year the console is currently scoped to. */
  initialYearId: string;
  onClose: () => void;
  /** Fired after a 2xx so the console reloads its periods and notes. */
  onCreated: (name: string) => void;
}) {
  const [yearId, setYearId] = useState('');
  const [name, setName] = useState('');
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [levels, setLevels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset per open: the year on screen, its suggested name, today → +60 days.
  // No level picked means every campus level — the field is simply not sent.
  useEffect(() => {
    if (!open) return;
    const year = years.find((row) => row.id === initialYearId) ?? years[0];
    setYearId(year?.id ?? '');
    setName(year ? `SY ${year.code} Enrollment` : '');
    setOpensAt(seasonDayInput());
    setClosesAt(seasonDayInput(60));
    setLevels([]);
    setBusy(false);
    setError(null);
  }, [open, years, initialYearId]);

  // Switching years re-suggests the name — but only while the registrar has
  // not typed their own title (an untouched suggestion is the tell).
  function pickYear(id: string) {
    setYearId(id);
    const code = years.find((row) => row.id === id)?.code ?? '';
    setName((current) =>
      current === '' || /^SY .* Enrollment$/.test(current) ? `SY ${code} Enrollment` : current,
    );
  }

  function toggleLevel(level: string) {
    setLevels((current) =>
      current.includes(level) ? current.filter((row) => row !== level) : [...current, level],
    );
  }

  async function submit() {
    const title = name.trim();
    if (!yearId) {
      setError('Choose the school year this season enrolls into.');
      return;
    }
    if (!title) {
      setError('Give the season a name.');
      return;
    }
    if (!opensAt || !closesAt) {
      setError('Both an open date and a close date are required.');
      return;
    }
    // YYYY-MM-DD strings compare correctly as text — no Date parsing needed.
    if (closesAt <= opensAt) {
      setError('The close date must be after the open date.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/enrollment/periods', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: yearId,
          name: title,
          opensAt: new Date(`${opensAt}T00:00:00`).toISOString(),
          closesAt: new Date(`${closesAt}T23:59:59`).toISOString(),
          ...(levels.length ? { levelTypes: levels } : {}),
        }),
      });
      onCreated(title);
      onClose();
    } catch (e) {
      // A season that already exists for the school year arrives as the API's
      // 409 — its "edit it instead" message reads here verbatim.
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="New enrollment season"
      sub="One season per school year — it becomes the campus's public “enrollment open” window once opened."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button loading={busy} onClick={submit}>
            Create season
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="School year" required hint="The year the season enrolls INTO.">
            <Select value={yearId} onChange={(event) => pickYear(event.target.value)}>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  SY {year.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Season name" required>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={160}
              placeholder="e.g. SY 2027-2028 Enrollment"
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Opens" required>
            <Input type="date" value={opensAt} onChange={(event) => setOpensAt(event.target.value)} />
          </Field>
          <Field label="Closes" required>
            <Input
              type="date"
              value={closesAt}
              min={opensAt || undefined}
              onChange={(event) => setClosesAt(event.target.value)}
            />
          </Field>
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink">Levels</p>
          <div className="flex flex-wrap gap-2">
            {SEASON_LEVELS.map((level) => {
              const on = levels.includes(level);
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => toggleLevel(level)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-[13px]',
                    'transition-colors duration-apple ease-apple',
                    on ? 'border-ink bg-surface text-ink' : 'border-hairline text-ink-2 hover:bg-surface',
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                      on ? 'border-ink bg-ink text-white' : 'border-hairline',
                    )}
                  >
                    {on ? '✓' : ''}
                  </span>
                  {LEVEL_SHORT[level] ?? level}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[13px] text-ink-3">
            {levels.length
              ? 'The season covers only these levels.'
              : 'No level picked — the season covers every level the campus runs.'}
          </p>
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
