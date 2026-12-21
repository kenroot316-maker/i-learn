'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Modal,
  Select,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useDebounced } from '@/components/admin/shared';
import { useSession, type Campus } from '@/lib/session';
import { RetryButton } from '@/components/portal/retry';
import { enrollmentLabel, enrollmentTone } from '@/components/registrar/types';

/**
 * /admin/learners — the network learner directory (SFC-CSR parity, item #9).
 * SUPER_ADMIN only (the layout admits the other admin roles; this page says
 * so honestly to anyone else): the one place that answers "where is this
 * learner enrolled across the whole network" and the one affordance that can
 * move a learner between campuses — POST /users/network/learners/:id/transfer,
 * gated by the same SUPER_ADMIN role on the API.
 *
 * PORT NOTES (from legacy): legacy rendered filters inside a DataToolbar and
 * announced the move with a toast; this repo has neither primitive yet, so the
 * filters are a plain wrapping row of Input + Selects (the /admin/users page
 * pattern) and the success lands as an inline note above the table. The legacy
 * Campus.status defensive read is dropped — this repo's Campus carries no
 * status column.
 */

/** Shape of GET /users/network/learners — see users.network-learners.ts. */
interface LearnerRow {
  id: string;
  name: string;
  lrn: string | null;
  campusId: string;
  campusName: string | null;
  gradeLevel: string | null;
  levelType: string | null;
  sectionName: string | null;
  enrollmentStatus: string | null;
  studentStatus: string;
  academicYearCode: string | null;
  userId: string | null;
}

/** Response of POST /users/network/learners/:id/transfer. */
interface TransferResult {
  learner: LearnerRow;
  closedEnrollments: number;
}

const ENROLLMENT_STATUS_OPTIONS = [
  { value: 'ENROLLED', label: 'Enrolled' },
  { value: 'DROPPED', label: 'Dropped' },
  { value: 'TRANSFERRED_OUT', label: 'Transferred out' },
  { value: 'GRADUATED', label: 'Graduated' },
] as const;

export default function NetworkLearnersPage() {
  const { user, campuses } = useSession();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [learners, setLearners] = useState<LearnerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query);
  const [campusFilter, setCampusFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [gradeInput, setGradeInput] = useState('');
  const debouncedGrade = useDebounced(gradeInput);

  // Transfer modal state.
  const [transferTarget, setTransferTarget] = useState<LearnerRow | null>(null);
  const [transferCampusId, setTransferCampusId] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferSuccess, setTransferSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
        if (campusFilter) params.set('campusId', campusFilter);
        if (statusFilter) params.set('status', statusFilter);
        if (debouncedGrade.trim()) params.set('grade', debouncedGrade.trim());
        const qs = params.toString();
        const rows = await api<LearnerRow[]>(`/users/network/learners${qs ? `?${qs}` : ''}`);
        if (!cancelled) setLearners(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, debouncedQuery, campusFilter, statusFilter, debouncedGrade, nonce]);

  /** Transfer destinations: every campus other than the learner's current one. */
  const transferTargets = useMemo(
    () => campuses.filter((c: Campus) => !transferTarget || c.id !== transferTarget.campusId),
    [campuses, transferTarget],
  );

  const hasFilters = !!query.trim() || !!campusFilter || !!statusFilter || !!gradeInput.trim();

  async function submitTransfer() {
    if (!transferTarget || !transferCampusId) return;
    setTransferBusy(true);
    setTransferError(null);
    try {
      const result = await api<TransferResult>(
        `/users/network/learners/${transferTarget.id}/transfer`,
        {
          method: 'POST',
          body: JSON.stringify({ targetCampusId: transferCampusId }),
        },
      );
      setTransferSuccess(
        `${result.learner.name} moved to ${result.learner.campusName}` +
          (result.closedEnrollments > 0
            ? ` — ${result.closedEnrollments} active enrollment${result.closedEnrollments === 1 ? '' : 's'} closed as transferred out.`
            : '.'),
      );
      setTransferTarget(null);
      setTransferCampusId('');
      setNonce((n) => n + 1); // refetch — the row changed campus
    } catch (e) {
      setTransferError((e as Error).message);
    } finally {
      setTransferBusy(false);
    }
  }

  // The route sits in the (admin) layout, which admits CAMPUS_ADMIN/HR too —
  // the API gates the feed to SUPER_ADMIN, so the page states that plainly
  // instead of leaving them on a table that can only 403.
  if (user && !isSuperAdmin) {
    return (
      <>
        <PageHeader title="Learners" />
        <Card>
          <EmptyState
            icon="users"
            title="Network learner directory is a super-admin view"
            body="Your role manages learners inside its own registrar desk. Ask the network office for access."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Learners"
        sub="Every learner across the network — search, filter, and transfer campuses."
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={() => setNonce((n) => n + 1)} loading={loading} />
        </div>
      )}

      {transferSuccess && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-hairline px-4 py-3">
          <Badge tone="green">Moved</Badge>
          <span className="text-[14px] text-ink-2">{transferSuccess}</span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or LRN"
          className="w-64"
          aria-label="Search learners"
        />
        <div className="w-48">
          <Select
            value={campusFilter}
            onChange={(e) => setCampusFilter(e.target.value)}
            aria-label="Filter by campus"
          >
            <option value="">All campuses</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-44">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by enrollment status"
          >
            <option value="">All statuses</option>
            {ENROLLMENT_STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-36">
          <Select
            value={gradeInput}
            onChange={(e) => setGradeInput(e.target.value)}
            aria-label="Filter by grade level"
          >
            <option value="">All grades</option>
            {Array.from(new Set(learners.map((l) => l.gradeLevel).filter((g): g is string => !!g)))
              .sort()
              .map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
          </Select>
        </div>
        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('');
              setCampusFilter('');
              setStatusFilter('');
              setGradeInput('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : error ? null : learners.length === 0 ? (
        <Card>
          <EmptyState
            icon="users"
            title={hasFilters ? 'No matching learners' : 'No learners on the network yet'}
            body={
              hasFilters
                ? 'Try a different search or filter.'
                : 'Learners appear here once a campus enrolls them.'
            }
            action={
              hasFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setCampusFilter('');
                    setStatusFilter('');
                    setGradeInput('');
                  }}
                >
                  Clear filters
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
                <TH>Learner</TH>
                <TH>LRN</TH>
                <TH>Grade</TH>
                <TH>Section</TH>
                <TH>Campus</TH>
                <TH>Status</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {learners.map((row) => (
                <TR key={row.id}>
                  <TD>
                    <span className="font-medium text-ink">{row.name}</span>
                    {row.studentStatus !== 'ACTIVE' && (
                      <span className="mt-0.5 block text-[12px] text-ink-3">
                        Record {row.studentStatus.toLowerCase()}
                      </span>
                    )}
                  </TD>
                  <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                  <TD className="text-ink-2">{row.gradeLevel ?? '—'}</TD>
                  <TD className="text-ink-2">{row.sectionName ?? '—'}</TD>
                  <TD className="whitespace-nowrap text-ink-2">{row.campusName ?? '—'}</TD>
                  <TD>
                    <Badge tone={enrollmentTone(row.enrollmentStatus)}>
                      {row.enrollmentStatus ? enrollmentLabel(row.enrollmentStatus) : '—'}
                    </Badge>
                  </TD>
                  <TD align="right">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="min-h-[44px]"
                      onClick={() => {
                        setTransferTarget(row);
                        setTransferCampusId('');
                        setTransferError(null);
                      }}
                    >
                      <Icon name="arrowRight" className="h-4 w-4" />
                      Transfer campus
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      <Modal
        open={!!transferTarget}
        onClose={() => {
          if (!transferBusy) setTransferTarget(null);
        }}
        title="Transfer campus"
        sub={transferTarget ? transferTarget.name : undefined}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setTransferTarget(null)}
              disabled={transferBusy}
            >
              Cancel
            </Button>
            <Button loading={transferBusy} disabled={!transferCampusId} onClick={submitTransfer}>
              Move learner
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-[14px] text-ink-2">
            The learner record moves to the target campus. Active enrollments on{' '}
            <span className="font-medium text-ink">{transferTarget?.campusName}</span> are closed
            as transferred out (their history is kept), and the learner&apos;s portal login follows
            them. The move is recorded in the audit log.
          </p>
          <div className="text-[13px]">
            <div className="flex items-center justify-between gap-4">
              <span className="text-ink-2">Current campus</span>
              <span className="font-medium text-ink">{transferTarget?.campusName ?? '—'}</span>
            </div>
            {transferTarget?.enrollmentStatus === 'ENROLLED' && (
              <div className="mt-1.5 flex items-center justify-between gap-4">
                <span className="text-ink-2">Seated in</span>
                <span className="font-medium text-ink">
                  {transferTarget.sectionName ?? '—'} · {transferTarget.gradeLevel ?? '—'}
                </span>
              </div>
            )}
          </div>
          <Select
            value={transferCampusId}
            onChange={(e) => setTransferCampusId(e.target.value)}
            aria-label="Destination campus"
          >
            <option value="" disabled>
              Select destination campus
            </option>
            {transferTargets.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          {transferTargets.length === 0 && (
            <ErrorNote>No other campus is available as a destination.</ErrorNote>
          )}
          {transferError && <ErrorNote>{transferError}</ErrorNote>}
        </div>
      </Modal>
    </>
  );
}
