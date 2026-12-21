'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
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
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import {
  LEVEL_SHORT,
  enrollmentLabel,
  enrollmentTone,
  useDebounced,
  type CandidateRow,
  type EnrollmentRow,
  type SectionRow,
  type YearsPayload,
} from '@/components/registrar/types';
import { SeasonsPanel } from '@/components/registrar/SeasonsPanel';
import { EnrollmentStatsView, MasterlistView } from '@/components/registrar/SeasonsViews';
import { PromoteWizard } from '@/components/registrar/PromoteWizard';
import { StudentImport } from './StudentImport';

type Tab = 'roster' | 'add' | 'seasons' | 'stats' | 'masterlist';

/** Full enrollment movement — mirrors the API's ENROLLMENT_WRITE. */
const ENROLLMENT_WRITE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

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
  const canWrite = !!user && ENROLLMENT_WRITE_ROLES.includes(user.role);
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
  const [promoteOpen, setPromoteOpen] = useState(false);
  // WP-E bulk import (C13, item #14): the Add-learners tab's paste-CSV wizard.
  const [importOpen, setImportOpen] = useState(false);
  const debounced = useDebounced(query);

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
        if (!cancelled) setRoster(rows);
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
        if (!cancelled) setCandidates(payload.candidates);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yearId, debounced, tab]);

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
            <Button size="sm" onClick={() => setPromoteOpen(true)}>
              <Icon name="arrowRight" className="h-4 w-4" />
              Promote
            </Button>
          ) : undefined
        }
      />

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
        <div className="ml-auto">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'roster', label: `Class list (${roster.length})` },
              ...(canWrite ? [{ value: 'add' as const, label: 'Add learners' }] : []),
              { value: 'seasons', label: 'Seasons' },
              { value: 'stats', label: 'Stats' },
              { value: 'masterlist', label: 'Masterlist' },
            ]}
          />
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
        </div>
      )}

      {tab === 'seasons' ? (
        <SeasonsPanel years={years} />
      ) : tab === 'stats' ? (
        <EnrollmentStatsView years={years} yearId={yearId} />
      ) : tab === 'masterlist' ? (
        <MasterlistView years={years} yearId={yearId} />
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
                body="Use Add learners to enrol candidates from the campus register in one pass."
                action={
                  <Button onClick={() => setTab('add')}>
                    <Icon name="plus" className="h-4 w-4" />
                    Add learners
                  </Button>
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
                          <Menu
                            items={[
                              ...MOVES.filter((move) => move.status !== row.status).map((move) => ({
                                label: move.label,
                                icon: move.icon,
                                danger: move.status !== 'ENROLLED',
                                onSelect: () => setPending({ row, status: move.status }),
                              })),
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
                            <IconButton icon="moreVertical" label={`Actions for ${row.student.name}`} />
                          </Menu>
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

      {/* --------------------------- bulk import wizard --------------------------- */}
      {canWrite && (
        <StudentImport
          open={importOpen}
          onClose={() => setImportOpen(false)}
          academicYearId={yearId}
          academicYearCode={years.find((y) => y.id === yearId)?.code ?? ''}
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

      {/* ------------------------------ promote wizard ---------------------------- */}
      <PromoteWizard
        open={promoteOpen}
        onClose={() => setPromoteOpen(false)}
        years={years}
        fromYearId={yearId}
        onPromoted={() => {
          // The console's own feeds (sections fill, roster) refresh via their
          // year/section effects; a fresh sections fetch keeps fill counts true.
          if (yearId) {
            void api<SectionRow[]>(`/academic/sections?academicYearId=${yearId}`).then(setSections);
          }
        }}
      />
    </>
  );
}
