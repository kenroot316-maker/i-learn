'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  StatCard,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';

type TransferStatus =
  | 'REQUESTED'
  | 'SOURCE_RELEASED'
  | 'DESTINATION_ACCEPTED'
  | 'READY_TO_FINALIZE'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

interface TransferRow {
  id: string;
  studentId: string;
  studentNameSnapshot: string | null;
  studentLrnSnapshot: string | null;
  sourceCampusId: string;
  destinationCampusId: string;
  sourceCampusNameSnapshot: string | null;
  destinationCampusNameSnapshot: string | null;
  sourceSectionNameSnapshot: string | null;
  sourceAcademicYearCodeSnapshot: string | null;
  sourceLevelSnapshot: string | null;
  targetSectionId: string | null;
  targetAcademicYearId: string | null;
  targetSectionNameSnapshot: string | null;
  targetAcademicYearCodeSnapshot: string | null;
  status: TransferStatus;
  reason: string;
  effectiveDate: string;
  requestedByName: string;
  requestedByRole: string;
  requestNote: string | null;
  sourceDecisionNote: string | null;
  destinationDecisionNote: string | null;
  guardianConsentRequired: boolean;
  guardianAcknowledgedAt: string | null;
  sourceReleasedAt: string | null;
  destinationAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TransferEvent {
  id: string;
  sequence: number;
  eventType: string;
  fromStatus: TransferStatus | null;
  toStatus: TransferStatus;
  actorName: string;
  actorRole: string;
  note: string | null;
  createdAt: string;
}

interface TransferDetail extends TransferRow {
  events: TransferEvent[];
}

interface StudentDirectoryRow {
  id: string;
  lrn: string | null;
  status: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  enrollmentId: string | null;
  enrollmentStatus: string | null;
  levelType: string | null;
  gradeLevel: string | null;
  sectionName: string | null;
  academicYearCode: string | null;
}

interface DestinationCampusOption {
  id: string;
  name: string;
}

interface AcademicYearRow {
  id: string;
  code: string;
}

interface AcademicYearsPayload {
  years: AcademicYearRow[];
  activeYearId: string | null;
}

interface SectionOption {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  academicYearId: string;
  capacity: number;
  enrolled?: number;
}

type ActionKind = 'release' | 'accept' | 'reject' | 'cancel';
type Direction = 'all' | 'outgoing' | 'incoming';

const STATUS_LABEL: Record<TransferStatus, string> = {
  REQUESTED: 'Requested',
  SOURCE_RELEASED: 'Source released',
  DESTINATION_ACCEPTED: 'Destination accepted',
  READY_TO_FINALIZE: 'Approvals complete',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

function statusTone(status: TransferStatus): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'READY_TO_FINALIZE' || status === 'COMPLETED') return 'green';
  if (status === 'REJECTED' || status === 'CANCELLED' || status === 'EXPIRED') return 'red';
  if (status === 'REQUESTED' || status === 'SOURCE_RELEASED' || status === 'DESTINATION_ACCEPTED') return 'amber';
  return 'gray';
}

function localDateInputValue(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function transferName(row: TransferRow): string {
  return row.studentNameSnapshot?.trim() || `Learner record ${row.studentId.slice(0, 8)}`;
}

function campusName(value: string | null, id: string): string {
  return value?.trim() || `Campus ${id.slice(0, 8)}`;
}

function isOpen(status: TransferStatus): boolean {
  return ['REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE'].includes(status);
}

/**
 * Source/destination registrar workspace.
 *
 * Transfer identity shown to both campuses comes from immutable snapshots on
 * StudentTransfer. The screen intentionally never loads the other campus'
 * live Student or Enrollment rows, and deliberately offers no finalization.
 */
export function StudentTransferWorkspace() {
  const { activeCampus, user } = useSession();
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [query, setQuery] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [students, setStudents] = useState<StudentDirectoryRow[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentSearchLoading, setStudentSearchLoading] = useState(false);
  const [studentSearchInput, setStudentSearchInput] = useState('');
  const [studentId, setStudentId] = useState('');
  const [destinationCampusId, setDestinationCampusId] = useState('');
  const [destinationCampuses, setDestinationCampuses] = useState<DestinationCampusOption[]>([]);
  const [destinationsLoading, setDestinationsLoading] = useState(false);
  const [reason, setReason] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(() => localDateInputValue());
  const [requestNote, setRequestNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const [action, setAction] = useState<{ kind: ActionKind; transfer: TransferRow } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [years, setYears] = useState<AcademicYearRow[]>([]);
  const [targetYearId, setTargetYearId] = useState('');
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [targetSectionId, setTargetSectionId] = useState('');
  const [detail, setDetail] = useState<TransferDetail | null>(null);

  const refresh = useCallback(async () => {
    if (!activeCampus) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const path = `/student-transfers${params.size ? `?${params.toString()}` : ''}`;
      const data = await api<TransferRow[]>(path);
      setRows(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [activeCampus?.id, statusFilter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!action || action.kind !== 'accept') {
      setYears([]);
      setSections([]);
      setTargetYearId('');
      setTargetSectionId('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<AcademicYearsPayload>('/academic/years');
        if (cancelled) return;
        setYears(payload.years);
        setTargetYearId(payload.activeYearId ?? payload.years[0]?.id ?? '');
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [action?.kind]);

  useEffect(() => {
    if (!action || action.kind !== 'accept' || !targetYearId) {
      setSections([]);
      setTargetSectionId('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await api<SectionOption[]>(
          `/academic/sections?academicYearId=${encodeURIComponent(targetYearId)}`,
        );
        if (!cancelled) {
          setSections(data);
          setTargetSectionId((current) => data.some((section) => section.id === current)
            ? current
            : data[0]?.id ?? '');
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [action?.kind, targetYearId]);

  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (direction === 'outgoing' && row.sourceCampusId !== activeCampus?.id) return false;
      if (direction === 'incoming' && row.destinationCampusId !== activeCampus?.id) return false;
      if (!needle) return true;
      return [
        transferName(row),
        row.studentLrnSnapshot ?? '',
        row.sourceCampusNameSnapshot ?? '',
        row.destinationCampusNameSnapshot ?? '',
        row.reason,
        row.id,
      ].some((value) => value.toLowerCase().includes(needle));
    });
  }, [rows, direction, activeCampus?.id, query]);

  const openCreate = async () => {
    setError(null);
    setNotice(null);
    setStudentId('');
    setStudentSearchInput('');
    setDestinationCampusId('');
    setDestinationCampuses([]);
    setReason('');
    setRequestNote('');
    setIdempotencyKey(crypto.randomUUID());
    setCreateOpen(true);
    setStudentsLoading(true);
    setDestinationsLoading(true);
    try {
      const [data, destinations] = await Promise.all([
        api<StudentDirectoryRow[]>('/enrollment/students?limit=200'),
        api<DestinationCampusOption[]>('/student-transfers/destinations'),
      ]);
      setStudents(data);
      setDestinationCampuses(destinations);
      setDestinationCampusId(destinations[0]?.id ?? '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStudentsLoading(false);
      setDestinationsLoading(false);
    }
  };

  const searchStudents = async () => {
    setStudentSearchLoading(true);
    setStudentId('');
    setError(null);
    try {
      const q = studentSearchInput.trim();
      const params = new URLSearchParams({ limit: '500' });
      if (q) params.set('q', q);
      const data = await api<StudentDirectoryRow[]>(`/enrollment/students?${params.toString()}`);
      setStudents(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStudentSearchLoading(false);
    }
  };

  const eligibleStudents = useMemo(
    () => students.filter((student) =>
      student.status === 'ACTIVE' &&
      student.enrollmentStatus === 'ENROLLED' &&
      Boolean(student.enrollmentId),
    ),
    [students],
  );

  const createTransfer = async () => {
    const student = eligibleStudents.find((item) => item.id === studentId);
    if (!student || !destinationCampusId || !reason.trim() || !effectiveDate) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api('/student-transfers', {
        method: 'POST',
        body: JSON.stringify({
          destinationCampusId,
          studentId: student.id,
          sourceEnrollmentId: student.enrollmentId,
          reason: reason.trim(),
          effectiveDate,
          idempotencyKey,
          ...(requestNote.trim() ? { requestNote: requestNote.trim() } : {}),
        }),
      });
      setCreateOpen(false);
      setNotice('Transfer request created. The student and enrollment records have not been moved.');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openAction = async (kind: ActionKind, transfer: TransferRow) => {
    setError(null);
    setDecisionNote('');
    setAction({ kind, transfer });
  };

  const submitAction = async () => {
    if (!action || !decisionNote.trim()) return;
    if (action.kind === 'accept' && (!targetYearId || !targetSectionId)) return;
    const suffix = {
      release: 'source-release',
      accept: 'accept',
      reject: 'reject',
      cancel: 'cancel',
    }[action.kind];
    const body = action.kind === 'accept'
      ? { decisionNote: decisionNote.trim(), targetAcademicYearId: targetYearId, targetSectionId }
      : action.kind === 'cancel'
        ? { reason: decisionNote.trim() }
        : { decisionNote: decisionNote.trim() };

    setBusy(true);
    setError(null);
    try {
      await api(`/student-transfers/${action.transfer.id}/${suffix}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const label = action.kind === 'release'
        ? 'Source release recorded.'
        : action.kind === 'accept'
          ? 'Destination acceptance recorded. Any required parent acknowledgement remains in the Parent Portal.'
          : action.kind === 'reject'
            ? 'Transfer request rejected.'
            : 'Transfer request cancelled.';
      setNotice(label);
      setAction(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (transfer: TransferRow) => {
    setError(null);
    try {
      const data = await api<TransferDetail>(`/student-transfers/${transfer.id}`);
      setDetail(data);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const campusId = activeCampus?.id ?? '';
  const activeOpenCount = rows.filter((row) => isOpen(row.status)).length;
  const incomingCount = rows.filter((row) => row.destinationCampusId === campusId && isOpen(row.status)).length;
  const outgoingCount = rows.filter((row) => row.sourceCampusId === campusId && isOpen(row.status)).length;
  const readyCount = rows.filter((row) => row.status === 'READY_TO_FINALIZE').length;

  const canSourceRelease = (row: TransferRow) =>
    row.sourceCampusId === campusId && row.status === 'REQUESTED';
  const canDestinationAccept = (row: TransferRow) =>
    row.destinationCampusId === campusId && row.status === 'SOURCE_RELEASED';
  const canDestinationReject = (row: TransferRow) =>
    row.destinationCampusId === campusId && ['REQUESTED', 'SOURCE_RELEASED'].includes(row.status);
  const canCancel = (row: TransferRow) =>
    (row.sourceCampusId === campusId || row.destinationCampusId === campusId) &&
    isOpen(row.status);

  if (!user || !['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'].includes(user.role)) {
    return (
      <>
        <PageHeader title="Campus transfers" sub="Your account does not have access to the transfer office." />
        <Card>
          <EmptyState icon="shield" title="Transfer office access required" body="Only Super Admin, Campus Admin and Registrar accounts can manage campus transfer requests." />
        </Card>
      </>
    );
  }

  if (!activeCampus) {
    return (
      <>
        <PageHeader title="Campus transfers" sub="Select your campus to review transfer requests." />
        <Card><EmptyState icon="building" title="No active campus selected" body="Choose a campus from the portal header and try again." /></Card>
      </>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Campus transfers"
        sub={`Source and destination review ledger · ${activeCampus.name}`}
        actions={
          <Button onClick={() => void openCreate()}>
            <Icon name="plus" className="h-4 w-4" /> New transfer
          </Button>
        }
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open requests" value={activeOpenCount} icon="clipboardCheck" hint="Across both campus directions" />
        <StatCard label="Incoming" value={incomingCount} icon="arrowLeft" hint="Awaiting destination work" />
        <StatCard label="Outgoing" value={outgoingCount} icon="arrowRight" hint="Awaiting source or destination work" />
        <StatCard label="Approvals complete" value={readyCount} icon="checkCircle" hint="Finalization is still locked" />
      </div>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Direction" className="w-full sm:w-44">
            <Select value={direction} onChange={(event) => setDirection(event.target.value as Direction)}>
              <option value="all">All transfers</option>
              <option value="incoming">Incoming</option>
              <option value="outgoing">Outgoing</option>
            </Select>
          </Field>
          <Field label="Status" className="w-full sm:w-52">
            <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Search" className="min-w-[220px] flex-1">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Learner, LRN, campus or reason" />
          </Field>
          <Button variant="secondary" onClick={() => void refresh()} loading={loading}>
            <Icon name="refresh" className="h-4 w-4" /> Refresh
          </Button>
        </div>
      </Card>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : visibleRows.length === 0 ? (
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="No transfer requests found"
            body="Requests involving this campus will appear here. A new request starts from an active source-campus enrollment."
            action={<Button onClick={() => void openCreate()}>Create transfer request</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const incoming = row.destinationCampusId === campusId;
            const sourceName = campusName(row.sourceCampusNameSnapshot, row.sourceCampusId);
            const destinationName = campusName(row.destinationCampusNameSnapshot, row.destinationCampusId);
            return (
              <Card key={row.id} className="min-w-0 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-ink">{transferName(row)}</h2>
                      <Badge tone={statusTone(row.status)}>{STATUS_LABEL[row.status]}</Badge>
                      <Badge tone="gray">{incoming ? 'Incoming' : 'Outgoing'}</Badge>
                    </div>
                    <p className="mt-1 text-[13px] text-ink-2">
                      {sourceName} <Icon name="arrowRight" className="inline h-3.5 w-3.5" /> {destinationName}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => void openDetail(row)}>Timeline</Button>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Learner reference</p>
                    <p className="mt-1 text-[13px] font-medium text-ink">{row.studentLrnSnapshot || 'LRN not recorded'}</p>
                    <p className="text-[12px] text-ink-3">{row.studentId.slice(0, 10)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Source placement</p>
                    <p className="mt-1 text-[13px] font-medium text-ink">{row.sourceSectionNameSnapshot || 'Legacy placement'}</p>
                    <p className="text-[12px] text-ink-3">{[row.sourceLevelSnapshot, row.sourceAcademicYearCodeSnapshot].filter(Boolean).join(' · ') || 'Placement snapshot unavailable'}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Proposed effective date</p>
                    <p className="mt-1 text-[13px] font-medium text-ink">{formatDate(row.effectiveDate)}</p>
                    <p className="text-[12px] text-ink-3">Requested by {row.requestedByName}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Destination placement</p>
                    <p className="mt-1 text-[13px] font-medium text-ink">{row.targetSectionNameSnapshot || 'Not selected'}</p>
                    <p className="text-[12px] text-ink-3">{row.targetAcademicYearCodeSnapshot || 'Pending acceptance'}</p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-hairline bg-surface/40 px-3.5 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Reason for transfer</p>
                  <p className="mt-1 whitespace-pre-wrap text-[13px] leading-5 text-ink-2">{row.reason}</p>
                  {row.guardianConsentRequired && (
                    <p className="mt-2 text-[12px] text-ink-3">
                      Parent acknowledgement: {row.guardianAcknowledgedAt ? 'Recorded' : 'Required'}
                    </p>
                  )}
                </div>

                {row.status === 'READY_TO_FINALIZE' && (
                  <div className="mt-3 rounded-xl border border-success/20 bg-success/5 px-3.5 py-3 text-[12px] leading-5 text-ink-2">
                    All required office and guardian approvals are complete. Finalization remains locked pending a separately reviewed atomic transfer procedure. This workspace does not move Student or Enrollment records.
                  </div>
                )}

                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  {canSourceRelease(row) && (
                    <Button size="sm" onClick={() => void openAction('release', row)}>Release source record</Button>
                  )}
                  {canDestinationAccept(row) && (
                    <Button size="sm" onClick={() => void openAction('accept', row)}>Accept and place</Button>
                  )}
                  {canDestinationReject(row) && (
                    <Button size="sm" variant="danger" onClick={() => void openAction('reject', row)}>Reject</Button>
                  )}
                  {canCancel(row) && (
                    <Button size="sm" variant="ghost" onClick={() => void openAction('cancel', row)}>Cancel request</Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => { if (!busy) setCreateOpen(false); }}
        title="New campus transfer"
        sub="Create a request from an active enrollment on this campus. The learner remains on the source campus until a separately reviewed finalization."
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={busy} disabled={
              studentsLoading || studentSearchLoading || destinationsLoading || eligibleStudents.length === 0 ||
              destinationCampuses.length === 0 || !studentId ||
              !destinationCampusId || !reason.trim() || !effectiveDate
            } onClick={() => void createTransfer()}>
              Create request
            </Button>
          </>
        }
      >
        {studentsLoading ? <Skeleton className="h-32 rounded-xl" /> : (
          <div className="space-y-4">
            <Field label="Find learner" hint="Search by name or LRN to locate learners beyond the initial directory list.">
              <div className="flex gap-2">
                <Input
                  value={studentSearchInput}
                  onChange={(event) => setStudentSearchInput(event.target.value)}
                  placeholder="Search learner name or LRN"
                  disabled={studentsLoading || studentSearchLoading}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={studentSearchLoading}
                  disabled={studentsLoading || studentSearchLoading}
                  onClick={() => void searchStudents()}
                >
                  Search
                </Button>
              </div>
            </Field>
            <Field label="Learner" hint="Only active learners with an ENROLLED source record are selectable.">
              <Select value={studentId} onChange={(event) => setStudentId(event.target.value)} disabled={studentSearchLoading}>
                <option value="">Select learner</option>
                {eligibleStudents.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.lastName}, {student.firstName}{student.middleName ? ` ${student.middleName}` : ''} · {student.lrn || 'No LRN'} · {student.sectionName || 'No section'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Destination campus">
              <Select value={destinationCampusId} onChange={(event) => setDestinationCampusId(event.target.value)} disabled={destinationsLoading}>
                <option value="">Select destination campus</option>
                {destinationCampuses.map((campus) => (
                  <option key={campus.id} value={campus.id}>{campus.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Reason for transfer">
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Provide the reason recorded by the source campus."
                className="w-full rounded-xl border border-hairline bg-white px-3 py-2.5 text-[14px] text-ink outline-none focus:border-ink-3"
              />
            </Field>
            <Field label="Proposed effective date">
              <Input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} />
            </Field>
            <Field label="Additional note (optional)">
              <textarea
                value={requestNote}
                onChange={(event) => setRequestNote(event.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="Optional handover note."
                className="w-full rounded-xl border border-hairline bg-white px-3 py-2.5 text-[14px] text-ink outline-none focus:border-ink-3"
              />
            </Field>
            {eligibleStudents.length === 0 && (
              <p className="text-[12px] text-ink-3">
                {studentSearchInput.trim()
                  ? 'No active enrolled learner matches that search on this campus.'
                  : 'No active enrolled learner is available to start a transfer request on this campus.'}
              </p>
            )}
            {destinationCampuses.length === 0 && !destinationsLoading && (
              <p className="text-[12px] text-ink-3">No other active campus is available in this organization.</p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(action)}
        onClose={() => { if (!busy) setAction(null); }}
        title={
          action?.kind === 'release' ? 'Release source record'
            : action?.kind === 'accept' ? 'Accept transfer and choose placement'
              : action?.kind === 'reject' ? 'Reject transfer request'
                : 'Cancel transfer request'
        }
        sub={action ? transferName(action.transfer) : undefined}
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setAction(null)}>Close</Button>
            <Button
              loading={busy}
              disabled={
                !decisionNote.trim() ||
                (action?.kind === 'accept' && (!targetYearId || !targetSectionId))
              }
              variant={action?.kind === 'reject' || action?.kind === 'cancel' ? 'danger' : 'primary'}
              onClick={() => void submitAction()}
            >
              {action?.kind === 'release' ? 'Confirm release'
                : action?.kind === 'accept' ? 'Confirm acceptance'
                  : action?.kind === 'reject' ? 'Confirm rejection' : 'Confirm cancellation'}
            </Button>
          </>
        }
      >
        {action?.kind === 'accept' && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            <Field label="Destination school year">
              <Select value={targetYearId} onChange={(event) => setTargetYearId(event.target.value)}>
                <option value="">Select year</option>
                {years.map((year) => <option key={year.id} value={year.id}>{year.code}</option>)}
              </Select>
            </Field>
            <Field label="Destination section">
              <Select value={targetSectionId} onChange={(event) => setTargetSectionId(event.target.value)}>
                <option value="">Select section</option>
                {sections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.gradeLevel} · {section.name} ({section.enrolled ?? '—'}/{section.capacity})
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        <Field label={action?.kind === 'cancel' ? 'Cancellation reason' : 'Decision note'}>
          <textarea
            value={decisionNote}
            onChange={(event) => setDecisionNote(event.target.value)}
            maxLength={1000}
            rows={3}
            placeholder={action?.kind === 'cancel' ? 'Explain why this request is being cancelled.' : 'Record the reason for this office decision.'}
            className="w-full rounded-xl border border-hairline bg-white px-3 py-2.5 text-[14px] text-ink outline-none focus:border-ink-3"
          />
        </Field>
        {action?.kind === 'accept' && action.transfer.guardianConsentRequired && (
          <p className="mt-3 rounded-xl border border-hairline bg-surface/50 px-3 py-3 text-[12px] leading-5 text-ink-2">
            Parent acknowledgement is required for this learner. Acceptance will not complete the transfer; the parent receives a separate request in the Parent Portal.
          </p>
        )}
      </Modal>

      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title="Transfer timeline"
        sub={detail ? `${transferName(detail)} · ${STATUS_LABEL[detail.status]}` : undefined}
        width="max-w-2xl"
        footer={<Button onClick={() => setDetail(null)}>Done</Button>}
      >
        {detail && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><p className="text-[11px] text-ink-3">Source campus</p><p className="text-[13px] font-medium text-ink">{campusName(detail.sourceCampusNameSnapshot, detail.sourceCampusId)}</p></div>
              <div><p className="text-[11px] text-ink-3">Destination campus</p><p className="text-[13px] font-medium text-ink">{campusName(detail.destinationCampusNameSnapshot, detail.destinationCampusId)}</p></div>
            </div>
            <ol className="space-y-3">
              {detail.events.map((event) => (
                <li key={event.id} className="border-l-2 border-hairline pl-4">
                  <p className="text-[13px] font-semibold text-ink">{event.eventType.replaceAll('_', ' ')}</p>
                  <p className="mt-0.5 text-[12px] text-ink-3">{event.actorName} · {event.actorRole} · {formatDateTime(event.createdAt)}</p>
                  {event.note && <p className="mt-1 whitespace-pre-wrap text-[13px] text-ink-2">{event.note}</p>}
                </li>
              ))}
            </ol>
            {detail.status === 'READY_TO_FINALIZE' && (
              <p className="rounded-xl border border-success/20 bg-success/5 px-3 py-3 text-[12px] leading-5 text-ink-2">
                Approval stage complete. Finalization is disabled in this release; this timeline does not indicate that the student or enrollment was moved.
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
