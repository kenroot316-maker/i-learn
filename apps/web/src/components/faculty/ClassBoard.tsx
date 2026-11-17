'use client';

import Link from 'next/link';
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
import { LEVEL_SHORT, scheduleText, type LoadsPayload } from '@/components/registrar/types';
import { RetryButton } from '@/components/portal/retry';

/** /faculty/classes — every load of the signed-in teacher, term by term. */
export function ClassBoard() {
  const [data, setData] = useState<LoadsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [termId, setTermId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await api<LoadsPayload>('/academic/loads?mine=true');
      setData(payload);
      setTermId(payload.activeTermId ?? '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(
    () => (data ? data.loads.filter((load) => !termId || load.term.id === termId) : []),
    [data, termId],
  );

  const learners = useMemo(() => {
    const seen = new Map<string, number>();
    for (const load of visible) {
      if (!seen.has(load.section.id)) seen.set(load.section.id, load.enrolled);
    }
    return [...seen.values()].reduce((sum, count) => sum + count, 0);
  }, [visible]);

  if (loading) {
    return (
      <>
        <PageHeader title="My classes" sub="Loading your teaching load…" />
        <Skeleton className="h-80 rounded-2xl" />
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title="My classes" />
        <ErrorNote>{error ?? 'Your teaching load could not be loaded.'}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void load()} loading={loading} />
        </div>
      </>
    );
  }

  const term = data.terms.find((row) => row.id === termId) ?? data.terms.find((row) => row.id === data.activeTermId) ?? null;

  return (
    <>
      <PageHeader
        title="My classes"
        sub={
          term
            ? `${term.code} · ${term.type.toLowerCase()} · ${visible.length} classes`
            : 'No term is active — showing every class on record'
        }
      />

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Term" className="w-[240px]">
          <Select value={termId} onChange={(event) => setTermId(event.target.value)}>
            <option value="">All terms</option>
            {data.terms.map((row) => (
              <option key={row.id} value={row.id}>
                {row.code}
                {row.active ? ' · active' : ''}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Classes" value={visible.length} icon="bookOpen" />
        <StatCard
          label="Sections"
          value={new Set(visible.map((load) => load.section.id)).size}
          icon="users"
        />
        <StatCard
          label="Learners"
          value={learners}
          icon="graduationCap"
          hint="Across the sections you teach"
        />
        <StatCard
          label="Subjects"
          value={new Set(visible.map((load) => load.subject.id)).size}
          icon="docText"
        />
      </div>

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            icon="bookOpen"
            title={data.loads.length === 0 ? 'No teaching load assigned yet' : 'No classes in this term'}
            body={
              data.loads.length === 0
                ? 'The registrar assigns your subjects and sections. They appear here as soon as they are set up.'
                : 'Pick another term, or ask the registrar to assign your subjects for this one.'
            }
          />
        </Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Subject</TH>
                <TH>Section</TH>
                <TH>Schedule</TH>
                <TH align="right">Learners</TH>
                <TH>
                  <span className="sr-only">Open</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {visible.map((load) => (
                <TR key={load.id}>
                  <TD>
                    <span className="font-medium text-ink">{load.subject.code}</span>
                    <span className="mt-0.5 block text-[12px] text-ink-3">
                      {load.subject.name}
                      {load.subject.units ? ` · ${load.subject.units} units` : ''}
                    </span>
                  </TD>
                  <TD>
                    <span className="text-ink">
                      {load.section.gradeLevel} · {load.section.name}
                    </span>
                    <span className="mt-0.5 block text-[12px] text-ink-3">
                      {LEVEL_SHORT[load.section.levelType] ?? load.section.levelType}
                      {load.section.program ? ` · ${load.section.program}` : ''}
                    </span>
                  </TD>
                  <TD className="max-w-[280px] text-[13px] text-ink-2">
                    {scheduleText(load.schedule)}
                    {load.today.length > 0 && (
                      <span className="mt-1 block">
                        <Badge tone="blue">Meets today</Badge>
                      </span>
                    )}
                  </TD>
                  <TD align="right">{load.enrolled}</TD>
                  <TD align="right">
                    <div className="flex justify-end gap-2">
                      <Link href={`/faculty/attendance?load=${load.id}`}>
                        <Button variant="secondary" size="sm">
                          <Icon name="checkCircle" className="h-3.5 w-3.5" />
                          Attendance
                        </Button>
                      </Link>
                      <Link href={`/faculty/gradebook?load=${load.id}`}>
                        <Button size="sm">
                          <Icon name="chartBar" className="h-3.5 w-3.5" />
                          Class record
                        </Button>
                      </Link>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </>
  );
}
