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
} from '@/components/ui';
import { api } from '@/lib/api';
import { LEVEL_SHORT, type LoadsPayload } from '@/components/registrar/types';
import { RetryButton } from '@/components/portal/retry';
import {
  monthStartIso,
  todayIso,
  type AttendanceSummaryPayload,
} from '@/components/faculty/types';

/** /faculty/students — read-only class roster with attendance totals. */
export function RosterTable() {
  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [loadId, setLoadId] = useState('');
  const [from, setFrom] = useState(monthStartIso());
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState<AttendanceSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The initial-load failure is kept apart from the roster's: only the first
   *  one blanks the page, and only the first one belongs in the early return. */
  const [loadError, setLoadError] = useState<string | null>(null);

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

  const reload = useCallback(async () => {
    if (!loadId) return;
    setRosterLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ loadId });
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      setData(await api<AttendanceSummaryPayload>(`/attendance/summary?${params}`));
    } catch (e) {
      setError((e as Error).message);
      setData(null);
    } finally {
      setRosterLoading(false);
    }
  }, [loadId, from, to]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const load = useMemo(
    () => loads?.loads.find((row) => row.id === loadId) ?? null,
    [loads, loadId],
  );

  if (loading) {
    return (
      <>
        <PageHeader title="Students" sub="Loading your classes…" />
        <Skeleton className="h-80 rounded-2xl" />
      </>
    );
  }

  if (loadError) {
    return (
      <>
        <PageHeader title="Students" />
        <ErrorNote>{loadError}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void loadLoads()} loading={loading} />
        </div>
      </>
    );
  }

  if (!loads || loads.loads.length === 0) {
    return (
      <>
        <PageHeader title="Students" />
        <Card>
          <EmptyState
            icon="users"
            title="No class list to show"
            body="Class lists follow the subjects the registrar assigns to you."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Students"
        sub={
          load
            ? `${load.subject.code} — ${load.section.gradeLevel} ${load.section.name} · ${load.enrolled} learners`
            : 'Pick a class'
        }
      />

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Class" className="w-[340px]">
          <Select value={loadId} onChange={(event) => setLoadId(event.target.value)}>
            {loads.loads.map((row) => (
              <option key={row.id} value={row.id}>
                {row.subject.code} — {row.section.gradeLevel} {row.section.name} · {row.term.code}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From" className="w-[170px]">
          <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label="To" className="w-[170px]">
          <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <Button variant="secondary" onClick={reload} disabled={rosterLoading}>
          <Icon name="refresh" className="h-4 w-4" />
          Apply
        </Button>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
          {!data && (
            <div className="mt-3">
              <RetryButton onClick={() => void reload()} loading={rosterLoading} />
            </div>
          )}
        </div>
      )}

      {rosterLoading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : !data ? null : (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard
              label="Learners"
              value={data.rows.length}
              icon="users"
              hint={load ? `${LEVEL_SHORT[load.section.levelType] ?? load.section.levelType}` : undefined}
            />
            <StatCard
              label="Attendance rate"
              value={data.totals.rate === null ? '—' : `${data.totals.rate.toFixed(1)}%`}
              icon="checkCircle"
              hint="Present or late"
            />
            <StatCard label="Present" value={data.totals.PRESENT} />
            <StatCard label="Late" value={data.totals.LATE} />
            <StatCard label="Absent" value={data.totals.ABSENT} hint={`${data.totals.EXCUSED} excused`} />
          </div>

          {data.rows.length === 0 ? (
            <Card>
              <EmptyState
                icon="users"
                title="Nobody is enrolled in this class"
                body="Learners appear here once the registrar enrols them into the section."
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
                    <TH align="right">Present</TH>
                    <TH align="right">Late</TH>
                    <TH align="right">Absent</TH>
                    <TH align="right">Excused</TH>
                    <TH align="right">Rate</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.rows.map((row) => (
                    <TR key={row.enrollmentId}>
                      <TD className="text-ink-3 tabular-nums">{row.no}</TD>
                      <TD>
                        <span className="font-medium text-ink">{row.name}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">{row.sex ?? '—'}</span>
                      </TD>
                      <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                      <TD align="right">{row.PRESENT}</TD>
                      <TD align="right">{row.LATE}</TD>
                      <TD align="right">{row.ABSENT}</TD>
                      <TD align="right">{row.EXCUSED}</TD>
                      <TD align="right">
                        {row.rate === null ? (
                          <span className="text-ink-3">—</span>
                        ) : (
                          <Badge tone={row.rate >= 90 ? 'green' : row.rate >= 75 ? 'amber' : 'red'}>
                            {row.rate.toFixed(1)}%
                          </Badge>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}

          <p className="mt-4 text-[12px] text-ink-3">
            Totals cover {data.from ?? 'the start of the record'} to {data.to ?? 'today'}. Attendance is
            recorded from the Attendance sheet; this view is read-only.
          </p>
        </>
      )}
    </>
  );
}
