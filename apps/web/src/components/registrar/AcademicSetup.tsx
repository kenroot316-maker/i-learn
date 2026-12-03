'use client';

import { useCallback, useEffect, useState } from 'react';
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
  IconButton,
  Input,
  Menu,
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
  Tabs,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDate } from '@/lib/format';
import {
  GRADE_LEVELS,
  LEVEL_LABELS,
  LEVEL_TYPES,
  LEVEL_SHORT,
  TERM_TYPE_LABELS,
  scheduleText,
  type FacultyRef,
  type LoadsPayload,
  type ScheduleEntry,
  type SectionRow,
  type SubjectRow,
  type YearsPayload,
} from '@/components/registrar/types';

type Tab = 'years' | 'sections' | 'subjects' | 'loads';

const TERM_TYPES = ['QUARTER', 'SEMESTER', 'SUMMER'] as const;
const DAY_OPTIONS = ['M', 'T', 'W', 'TH', 'F', 'SA', 'SU', 'MWF', 'TTH', 'MW', 'TF', 'WF'];

interface ScheduleDraft extends ScheduleEntry {
  room: string;
}

const emptyEntry = (): ScheduleDraft => ({ day: 'MWF', start: '07:30', end: '08:30', room: '' });

/** /registrar/academic — school years & terms, sections, subjects, faculty loads. */
export function AcademicSetup() {
  const { user } = useSession();
  const canManage = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'].includes(user?.role ?? '');
  const [tab, setTab] = useState<Tab>('years');
  const [years, setYears] = useState<YearsPayload | null>(null);
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  /** Unfiltered catalogue — the load pickers must not inherit the tab's filters. */
  const [subjectOptions, setSubjectOptions] = useState<SubjectRow[]>([]);
  const [faculty, setFaculty] = useState<FacultyRef[]>([]);
  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [yearId, setYearId] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [subjectQuery, setSubjectQuery] = useState('');
  const [termFilter, setTermFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [facultyFilter, setFacultyFilter] = useState('');

  const [yearModal, setYearModal] = useState(false);
  const [yearForm, setYearForm] = useState({ code: '', startsAt: '', endsAt: '' });
  const [termFor, setTermFor] = useState<string | null>(null);
  const [termForm, setTermForm] = useState({
    type: 'QUARTER' as (typeof TERM_TYPES)[number],
    code: '',
    startsAt: '',
    endsAt: '',
  });
  const [sectionModal, setSectionModal] = useState(false);
  const [sectionEdit, setSectionEdit] = useState<SectionRow | null>(null);
  const [sectionForm, setSectionForm] = useState({
    name: '',
    gradeLevel: 'G7',
    levelType: 'JHS',
    program: '',
    adviserId: '',
    capacity: '40',
  });
  const [subjectModal, setSubjectModal] = useState(false);
  const [subjectForm, setSubjectForm] = useState({
    code: '',
    name: '',
    levelType: 'JHS',
    gradeLevel: 'G7',
    units: '',
  });
  const [loadModal, setLoadModal] = useState(false);
  const [loadForm, setLoadForm] = useState({
    sectionId: '',
    subjectId: '',
    termId: '',
    facultyId: '',
  });
  const [schedule, setSchedule] = useState<ScheduleDraft[]>([emptyEntry()]);
  const [loadEdit, setLoadEdit] = useState<string | null>(null);

  /* --------------------------------- loaders -------------------------------- */

  const reloadYears = useCallback(async () => {
    const payload = await api<YearsPayload>('/academic/years');
    setYears(payload);
    setYearId((current) => current || payload.activeYearId || payload.years[0]?.id || '');
    return payload;
  }, []);

  const reloadSections = useCallback(async () => {
    const rows = await api<SectionRow[]>(
      yearId ? `/academic/sections?academicYearId=${yearId}` : '/academic/sections',
    );
    setSections(rows);
  }, [yearId]);

  const reloadSubjects = useCallback(async () => {
    const params = new URLSearchParams();
    if (levelFilter) params.set('levelType', levelFilter);
    if (gradeFilter) params.set('gradeLevel', gradeFilter);
    if (subjectQuery.trim()) params.set('q', subjectQuery.trim());
    setSubjects(await api<SubjectRow[]>(`/academic/subjects${params.toString() ? `?${params}` : ''}`));
  }, [levelFilter, gradeFilter, subjectQuery]);

  const reloadLoads = useCallback(async () => {
    const params = new URLSearchParams();
    if (termFilter) params.set('termId', termFilter);
    if (sectionFilter) params.set('sectionId', sectionFilter);
    if (facultyFilter) params.set('facultyId', facultyFilter);
    setLoads(await api<LoadsPayload>(`/academic/loads${params.toString() ? `?${params}` : ''}`));
  }, [termFilter, sectionFilter, facultyFilter]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [yearsPayload, facultyList, subjectList] = await Promise.all([
          api<YearsPayload>('/academic/years'),
          api<FacultyRef[]>('/academic/faculty'),
          api<SubjectRow[]>('/academic/subjects'),
        ]);
        if (cancelled) return;
        setYears(yearsPayload);
        setFaculty(facultyList);
        setSubjectOptions(subjectList);
        setYearId(yearsPayload.activeYearId ?? yearsPayload.years[0]?.id ?? '');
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
        if (!cancelled) setSections(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yearId]);

  useEffect(() => {
    if (tab !== 'subjects') return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (levelFilter) params.set('levelType', levelFilter);
        if (gradeFilter) params.set('gradeLevel', gradeFilter);
        if (subjectQuery.trim()) params.set('q', subjectQuery.trim());
        const rows = await api<SubjectRow[]>(
          `/academic/subjects${params.toString() ? `?${params}` : ''}`,
        );
        if (!cancelled) setSubjects(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, levelFilter, gradeFilter, subjectQuery]);

  useEffect(() => {
    if (tab !== 'loads') return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (termFilter) params.set('termId', termFilter);
        if (sectionFilter) params.set('sectionId', sectionFilter);
        if (facultyFilter) params.set('facultyId', facultyFilter);
        const payload = await api<LoadsPayload>(
          `/academic/loads${params.toString() ? `?${params}` : ''}`,
        );
        if (!cancelled) setLoads(payload);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, termFilter, sectionFilter, facultyFilter]);

  const terms = years?.years.flatMap((year) =>
    year.terms.map((term) => ({ ...term, yearCode: year.code })),
  ) ?? [];

  const sectionOptions = sections;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /* -------------------------------- mutations ------------------------------- */

  async function createYear() {
    if (!canManage) return;
    await run('year', async () => {
      await api('/academic/years', { method: 'POST', body: JSON.stringify(yearForm) });
      await reloadYears();
      setYearModal(false);
      setYearForm({ code: '', startsAt: '', endsAt: '' });
      setNote(`School year ${yearForm.code} created.`);
    });
  }

  async function createTerm() {
    if (!canManage || !termFor) return;
    await run('term', async () => {
      await api(`/academic/years/${termFor}/terms`, {
        method: 'POST',
        body: JSON.stringify(termForm),
      });
      await reloadYears();
      setTermFor(null);
      setTermForm({ type: 'QUARTER', code: '', startsAt: '', endsAt: '' });
      setNote(`${TERM_TYPE_LABELS[termForm.type] ?? termForm.type} ${termForm.code} added.`);
    });
  }

  async function saveSection() {
    if (!canManage) return;
    const body = {
      name: sectionForm.name.trim(),
      gradeLevel: sectionForm.gradeLevel,
      levelType: sectionForm.levelType,
      program: sectionForm.program.trim() || null,
      adviserId: sectionForm.adviserId || null,
      capacity: Number(sectionForm.capacity) || 40,
    };
    await run('section', async () => {
      if (sectionEdit) {
        const { name, gradeLevel, levelType, program, adviserId, capacity } = body;
        await api(`/academic/sections/${sectionEdit.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name, gradeLevel, levelType, program, adviserId, capacity }),
        });
        setNote(`Section ${body.name} updated.`);
      } else {
        await api('/academic/sections', {
          method: 'POST',
          body: JSON.stringify({ ...body, academicYearId: yearId }),
        });
        setNote(`Section ${body.name} created.`);
      }
      await reloadSections();
      setSectionModal(false);
      setSectionEdit(null);
    });
  }

  async function createSubject() {
    if (!canManage) return;
    await run('subject', async () => {
      await api('/academic/subjects', {
        method: 'POST',
        body: JSON.stringify({
          code: subjectForm.code.trim(),
          name: subjectForm.name.trim(),
          levelType: subjectForm.levelType,
          gradeLevel: subjectForm.gradeLevel,
          units: subjectForm.units ? Number(subjectForm.units) : null,
        }),
      });
      await reloadSubjects();
      setSubjectOptions(await api<SubjectRow[]>('/academic/subjects'));
      setSubjectModal(false);
      setSubjectForm({ code: '', name: '', levelType: 'JHS', gradeLevel: 'G7', units: '' });
      setNote(`Subject ${subjectForm.code} created.`);
    });
  }

  async function createLoad() {
    if (!canManage) return;
    await run('load', async () => {
      await api('/academic/loads', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: loadForm.sectionId,
          subjectId: loadForm.subjectId,
          termId: loadForm.termId,
          facultyId: loadForm.facultyId || null,
          schedule: schedule.map((entry) => ({
            day: entry.day,
            start: entry.start,
            end: entry.end,
            ...(entry.room ? { room: entry.room } : {}),
          })),
        }),
      });
      await reloadLoads();
      setLoadModal(false);
      setSchedule([emptyEntry()]);
      setNote('Teaching load created.');
    });
  }

  async function saveLoadSchedule(loadId: string) {
    if (!canManage) return;
    await run('load-edit', async () => {
      await api(`/academic/loads/${loadId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          schedule: schedule.map((entry) => ({
            day: entry.day,
            start: entry.start,
            end: entry.end,
            ...(entry.room ? { room: entry.room } : {}),
          })),
        }),
      });
      await reloadLoads();
      setLoadEdit(null);
      setNote('Schedule saved.');
    });
  }

  async function assignFaculty(loadId: string, facultyId: string) {
    if (!canManage) return;
    await run(`faculty-${loadId}`, async () => {
      await api(`/academic/loads/${loadId}`, {
        method: 'PATCH',
        body: JSON.stringify({ facultyId: facultyId || null }),
      });
      await reloadLoads();
      setNote('Faculty assignment saved.');
    });
  }

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <>
        <PageHeader title="Academic setup" sub="Loading the school years…" />
        <Skeleton className="h-64 rounded-2xl" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Academic setup"
        sub="School years and terms, sections, subjects, and the faculty load board"
        actions={
          canManage ? (
            tab === 'years' ? (
              <Button onClick={() => setYearModal(true)}>
                <Icon name="plus" className="h-4 w-4" />
                New school year
              </Button>
            ) : tab === 'sections' ? (
              <Button onClick={() => setSectionModal(true)} disabled={!yearId}>
                <Icon name="plus" className="h-4 w-4" />
                New section
              </Button>
            ) : tab === 'subjects' ? (
              <Button onClick={() => setSubjectModal(true)}>
                <Icon name="plus" className="h-4 w-4" />
                New subject
              </Button>
            ) : (
              <Button
                onClick={() => {
                  setLoadForm({
                    sectionId: sectionFilter || '',
                    subjectId: '',
                    termId: termFilter || '',
                    facultyId: facultyFilter || '',
                  });
                  setSchedule([emptyEntry()]);
                  setLoadModal(true);
                }}
              >
                <Icon name="plus" className="h-4 w-4" />
                New load
              </Button>
            )
          ) : undefined
        }
      />

      {!canManage && (
        <div className="mb-4 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
          Read-only view: school years, sections, subjects, and teaching loads are visible. Changes to academic setup and faculty assignments are restricted to the registrar and campus administrator.
        </div>
      )}

      <div className="mb-5">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'years', label: 'Years & terms' },
            { value: 'sections', label: 'Sections' },
            { value: 'subjects', label: 'Subjects' },
            { value: 'loads', label: 'Faculty loads' },
          ]}
        />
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

      {/* ------------------------------- years tab ------------------------------ */}
      {tab === 'years' &&
        (!years || years.years.length === 0 ? (
          <Card>
            <EmptyState
              icon="calendar"
              title="No school year yet"
              body="Start with the school year, then add its quarters or semesters, sections and subjects."
              action={canManage ? (
                <Button onClick={() => setYearModal(true)}>
                  <Icon name="plus" className="h-4 w-4" />
                  New school year
                </Button>
              ) : undefined}
            />
          </Card>
        ) : (
          <div className="space-y-5">
            {years.years.map((year) => (
              <Card key={year.id}>
                <CardHeader
                  title={`SY ${year.code}`}
                  sub={`${formatDate(year.startsAt)} – ${formatDate(year.endsAt)}`}
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      {year.isActive && <Badge tone="green">Active</Badge>}
                      {canManage && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setTermFor(year.id);
                            setTermForm({ type: 'QUARTER', code: '', startsAt: '', endsAt: '' });
                          }}
                        >
                          <Icon name="plus" className="h-3.5 w-3.5" />
                          Add term
                        </Button>
                      )}
                    </div>
                  }
                />
                <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
                  <StatCard label="Sections" value={year.sections} icon="bookOpen" />
                  <StatCard label="Enrollments" value={year.enrollments} icon="users" />
                </div>
                <div className="border-t border-hairline px-5 py-4">
                  {year.terms.length === 0 ? (
                    <p className="text-[13px] text-ink-2">
                      No terms yet — add the quarters (Basic Ed) or semesters (College) this year runs
                      on.
                    </p>
                  ) : (
                    <ul className="divide-y divide-hairline">
                      {year.terms.map((term) => (
                        <li key={term.id} className="flex items-center justify-between gap-3 py-2.5">
                          <div className="min-w-0">
                            <p className="text-[14px] font-medium text-ink">
                              {term.code}
                              <span className="ml-2 text-[12px] font-normal text-ink-3">
                                {TERM_TYPE_LABELS[term.type] ?? term.type}
                              </span>
                            </p>
                            <p className="mt-0.5 text-[12px] text-ink-2">
                              {formatDate(term.startsAt)} – {formatDate(term.endsAt)}
                            </p>
                          </div>
                          {term.containsToday && <Badge tone="blue">Current</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            ))}
          </div>
        ))}

      {/* ------------------------------ sections tab ---------------------------- */}
      {tab === 'sections' && (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="School year" className="w-[200px]">
              <Select value={yearId} onChange={(event) => setYearId(event.target.value)}>
                {years?.years.map((year) => (
                  <option key={year.id} value={year.id}>
                    SY {year.code}
                  </option>
                ))}
              </Select>
            </Field>
            <span className="pb-2.5 text-[13px] text-ink-3">{sections.length} sections</span>
          </div>
          {sections.length === 0 ? (
            <Card>
              <EmptyState
                icon="bookOpen"
                title="No sections in this school year"
                body="Create the class sections first — enrollment and the faculty loads hang off them."
                action={canManage ? (
                  <Button onClick={() => setSectionModal(true)}>
                    <Icon name="plus" className="h-4 w-4" />
                    New section
                  </Button>
                ) : undefined}
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Section</TH>
                    <TH>Level</TH>
                    <TH>Adviser</TH>
                    <TH align="right">Seated</TH>
                    <TH align="right">Loads</TH>
                    {canManage && (
                      <TH>
                        <span className="sr-only">Actions</span>
                      </TH>
                    )}
                  </TR>
                </THead>
                <TBody>
                  {sections.map((row) => (
                    <TR key={row.id}>
                      <TD>
                        <span className="font-medium text-ink">{row.name}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {row.gradeLevel}
                          {row.program ? ` · ${row.program}` : ''}
                        </span>
                      </TD>
                      <TD>
                        <Badge tone="gray">{LEVEL_SHORT[row.levelType] ?? row.levelType}</Badge>
                      </TD>
                      <TD className="text-ink-2">{row.adviser?.name ?? 'Unassigned'}</TD>
                      <TD align="right">
                        {row.enrolled} / {row.capacity}
                      </TD>
                      <TD align="right">{row.loads}</TD>
                      {canManage && (
                      <TD align="right">
                        <div className="flex justify-end">
                          <Menu
                            items={[
                              {
                                label: 'Edit section',
                                icon: 'pencil',
                                onSelect: () => {
                                  setSectionEdit(row);
                                  setSectionForm({
                                    name: row.name,
                                    gradeLevel: row.gradeLevel,
                                    levelType: row.levelType,
                                    program: row.program ?? '',
                                    adviserId: row.adviser?.id ?? '',
                                    capacity: String(row.capacity),
                                  });
                                  setSectionModal(true);
                                },
                              },
                              {
                                label: 'Move to Faculty loads',
                                icon: 'arrowRight',
                                onSelect: () => {
                                  setSectionFilter(row.id);
                                  setTab('loads');
                                },
                              },
                            ]}
                          >
                            <IconButton icon="moreVertical" label={`Actions for ${row.name}`} />
                          </Menu>
                        </div>
                      </TD>
                      )}
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}

      {/* ------------------------------ subjects tab ---------------------------- */}
      {tab === 'subjects' && (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Level" className="w-[190px]">
              <Select
                value={levelFilter}
                onChange={(event) => {
                  setLevelFilter(event.target.value);
                  setGradeFilter('');
                }}
              >
                <option value="">All levels</option>
                {LEVEL_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {LEVEL_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Grade level" className="w-[190px]">
              <Select value={gradeFilter} onChange={(event) => setGradeFilter(event.target.value)}>
                <option value="">All grade levels</option>
                {(levelFilter
                  ? GRADE_LEVELS[levelFilter] ?? []
                  : Object.values(GRADE_LEVELS).flat()
                ).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Search" className="w-[240px]">
              <Input
                value={subjectQuery}
                onChange={(event) => setSubjectQuery(event.target.value)}
                placeholder="Code or title"
              />
            </Field>
          </div>
          {subjects.length === 0 ? (
            <Card>
              <EmptyState
                icon="docText"
                title="No subjects match"
                body="Subjects are the catalogue the load board draws from — add them per level and grade level."
                action={canManage ? (
                  <Button onClick={() => setSubjectModal(true)}>
                    <Icon name="plus" className="h-4 w-4" />
                    New subject
                  </Button>
                ) : undefined}
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Code</TH>
                    <TH>Title</TH>
                    <TH>Level</TH>
                    <TH>Grade level</TH>
                    <TH align="right">Units</TH>
                    <TH align="right">Loads</TH>
                  </TR>
                </THead>
                <TBody>
                  {subjects.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium text-ink">{row.code}</TD>
                      <TD className="text-ink-2">{row.name}</TD>
                      <TD>
                        <Badge tone="gray">{LEVEL_SHORT[row.levelType] ?? row.levelType}</Badge>
                      </TD>
                      <TD className="text-ink-2">{row.gradeLevel}</TD>
                      <TD align="right">{row.units ?? '—'}</TD>
                      <TD align="right">{row.loads}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}

      {/* -------------------------------- loads tab ----------------------------- */}
      {tab === 'loads' && (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Term" className="w-[230px]">
              <Select value={termFilter} onChange={(event) => setTermFilter(event.target.value)}>
                <option value="">All terms</option>
                {terms.map((term) => (
                  <option key={term.id} value={term.id}>
                    SY {term.yearCode} · {term.code}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Section" className="w-[230px]">
              <Select
                value={sectionFilter}
                onChange={(event) => setSectionFilter(event.target.value)}
              >
                <option value="">All sections</option>
                {sectionOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.gradeLevel} · {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Faculty" className="w-[230px]">
              <Select
                value={facultyFilter}
                onChange={(event) => setFacultyFilter(event.target.value)}
              >
                <option value="">All faculty</option>
                {faculty.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {!loads || loads.loads.length === 0 ? (
            <Card>
              <EmptyState
                icon="briefcase"
                title="No teaching loads match"
                body="A load ties a subject, a section, a term and a teacher together — it is what the class record and attendance sheets run on."
                action={canManage ? (
                  <Button
                    onClick={() => {
                      setLoadForm({
                        sectionId: sectionFilter,
                        subjectId: '',
                        termId: termFilter,
                        facultyId: facultyFilter,
                      });
                      setSchedule([emptyEntry()]);
                      setLoadModal(true);
                    }}
                  >
                    <Icon name="plus" className="h-4 w-4" />
                    New load
                  </Button>
                ) : undefined}
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Subject</TH>
                    <TH>Section</TH>
                    <TH>Faculty</TH>
                    <TH>Schedule</TH>
                    <TH align="right">Seated</TH>
                    {canManage && (
                      <TH>
                        <span className="sr-only">Actions</span>
                      </TH>
                    )}
                  </TR>
                </THead>
                <TBody>
                  {loads.loads.map((load) => (
                    <TR key={load.id}>
                      <TD>
                        <span className="font-medium text-ink">{load.subject.code}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {load.subject.name} · {load.term.code}
                        </span>
                      </TD>
                      <TD className="text-ink-2">
                        {load.section.gradeLevel} · {load.section.name}
                      </TD>
                      <TD>
                        {canManage ? (
                          <Select
                            value={load.faculty?.id ?? ''}
                            disabled={busy === `faculty-${load.id}`}
                            onChange={(event) => assignFaculty(load.id, event.target.value)}
                            className="h-9 max-w-[200px] text-[13px]"
                          >
                            <option value="">Unassigned</option>
                            {faculty.map((person) => (
                              <option key={person.id} value={person.id}>
                                {person.name}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span className="text-ink-2">{load.faculty?.name ?? 'Unassigned'}</span>
                        )}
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
                      {canManage && (
                      <TD align="right">
                        <div className="flex justify-end">
                          <Menu
                            items={[
                              {
                                label: 'Edit schedule',
                                icon: 'clock',
                                onSelect: () => {
                                  setLoadEdit(load.id);
                                  setSchedule(
                                    load.schedule.length
                                      ? load.schedule.map((entry) => ({
                                          ...entry,
                                          room: entry.room ?? '',
                                        }))
                                      : [emptyEntry()],
                                  );
                                },
                              },
                              {
                                label: 'Open class record',
                                icon: 'chartBar',
                                onSelect: () => {
                                  window.location.href = `/faculty/gradebook?load=${load.id}`;
                                },
                              },
                            ]}
                          >
                            <IconButton
                              icon="moreVertical"
                              label={`Actions for ${load.subject.code}`}
                            />
                          </Menu>
                        </div>
                      </TD>
                      )}
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}

      {/* -------------------------------- modals -------------------------------- */}

      <Modal
        open={yearModal}
        onClose={() => setYearModal(false)}
        title="New school year"
        sub="DepEd school years run June to March; College years usually August to May."
        footer={
          <>
            <Button variant="secondary" onClick={() => setYearModal(false)} disabled={busy === 'year'}>
              Cancel
            </Button>
            <Button
              loading={busy === 'year'}
              disabled={!yearForm.code.trim() || !yearForm.startsAt || !yearForm.endsAt}
              onClick={createYear}
            >
              Create year
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Code" required hint="e.g. 2026-2027">
            <Input
              value={yearForm.code}
              onChange={(event) => setYearForm({ ...yearForm, code: event.target.value })}
              placeholder="2026-2027"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts" required>
              <Input
                type="date"
                value={yearForm.startsAt}
                onChange={(event) => setYearForm({ ...yearForm, startsAt: event.target.value })}
              />
            </Field>
            <Field label="Ends" required>
              <Input
                type="date"
                value={yearForm.endsAt}
                onChange={(event) => setYearForm({ ...yearForm, endsAt: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(termFor)}
        onClose={() => setTermFor(null)}
        title="Add a term"
        sub="Basic Ed runs on quarters; College on semesters."
        footer={
          <>
            <Button variant="secondary" onClick={() => setTermFor(null)} disabled={busy === 'term'}>
              Cancel
            </Button>
            <Button
              loading={busy === 'term'}
              disabled={!termForm.code.trim() || !termForm.startsAt || !termForm.endsAt}
              onClick={createTerm}
            >
              Add term
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Term type" required>
            <Select
              value={termForm.type}
              onChange={(event) =>
                setTermForm({ ...termForm, type: event.target.value as (typeof TERM_TYPES)[number] })
              }
            >
              {TERM_TYPES.map((value) => (
                <option key={value} value={value}>
                  {TERM_TYPE_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Code" required hint="e.g. Q1, Q2, 1st Sem">
            <Input
              value={termForm.code}
              onChange={(event) => setTermForm({ ...termForm, code: event.target.value })}
              placeholder="Q1"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts" required>
              <Input
                type="date"
                value={termForm.startsAt}
                onChange={(event) => setTermForm({ ...termForm, startsAt: event.target.value })}
              />
            </Field>
            <Field label="Ends" required>
              <Input
                type="date"
                value={termForm.endsAt}
                onChange={(event) => setTermForm({ ...termForm, endsAt: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={sectionModal}
        onClose={() => {
          setSectionModal(false);
          setSectionEdit(null);
        }}
        title={sectionEdit ? `Edit ${sectionEdit.name}` : 'New section'}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setSectionModal(false);
                setSectionEdit(null);
              }}
              disabled={busy === 'section'}
            >
              Cancel
            </Button>
            <Button
              loading={busy === 'section'}
              disabled={!sectionForm.name.trim()}
              onClick={saveSection}
            >
              {sectionEdit ? 'Save section' : 'Create section'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Section name" required hint="e.g. Sampaguita, St. Joseph, BSIT 1-A">
            <Input
              value={sectionForm.name}
              onChange={(event) => setSectionForm({ ...sectionForm, name: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Level" required>
              <Select
                value={sectionForm.levelType}
                onChange={(event) => {
                  const levelType = event.target.value;
                  setSectionForm({
                    ...sectionForm,
                    levelType,
                    gradeLevel: GRADE_LEVELS[levelType]?.[0] ?? sectionForm.gradeLevel,
                  });
                }}
              >
                {LEVEL_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {LEVEL_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Grade level" required>
              <Select
                value={sectionForm.gradeLevel}
                onChange={(event) => setSectionForm({ ...sectionForm, gradeLevel: event.target.value })}
              >
                {(GRADE_LEVELS[sectionForm.levelType] ?? []).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Program / strand" hint="SHS strand or College program — leave blank for JHS.">
            <Input
              value={sectionForm.program}
              onChange={(event) => setSectionForm({ ...sectionForm, program: event.target.value })}
              placeholder="STEM, ABM, BSIT"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Adviser">
              <Select
                value={sectionForm.adviserId}
                onChange={(event) => setSectionForm({ ...sectionForm, adviserId: event.target.value })}
              >
                <option value="">Unassigned</option>
                {faculty.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Capacity" hint="DepEd class ceiling is 45–50.">
              <Input
                type="number"
                min={1}
                max={200}
                value={sectionForm.capacity}
                onChange={(event) => setSectionForm({ ...sectionForm, capacity: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={subjectModal}
        onClose={() => setSubjectModal(false)}
        title="New subject"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setSubjectModal(false)}
              disabled={busy === 'subject'}
            >
              Cancel
            </Button>
            <Button
              loading={busy === 'subject'}
              disabled={!subjectForm.code.trim() || !subjectForm.name.trim()}
              onClick={createSubject}
            >
              Create subject
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code" required hint="e.g. MAT-G7">
              <Input
                value={subjectForm.code}
                onChange={(event) => setSubjectForm({ ...subjectForm, code: event.target.value })}
              />
            </Field>
            <Field label="Units" hint="College only.">
              <Input
                type="number"
                min={0}
                max={24}
                step="0.5"
                value={subjectForm.units}
                onChange={(event) => setSubjectForm({ ...subjectForm, units: event.target.value })}
              />
            </Field>
          </div>
          <Field label="Title" required>
            <Input
              value={subjectForm.name}
              onChange={(event) => setSubjectForm({ ...subjectForm, name: event.target.value })}
              placeholder="Mathematics 7"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Level" required>
              <Select
                value={subjectForm.levelType}
                onChange={(event) => {
                  const levelType = event.target.value;
                  setSubjectForm({
                    ...subjectForm,
                    levelType,
                    gradeLevel: GRADE_LEVELS[levelType]?.[0] ?? subjectForm.gradeLevel,
                  });
                }}
              >
                {LEVEL_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {LEVEL_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Grade level" required>
              <Select
                value={subjectForm.gradeLevel}
                onChange={(event) => setSubjectForm({ ...subjectForm, gradeLevel: event.target.value })}
              >
                {(GRADE_LEVELS[subjectForm.levelType] ?? []).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={loadModal}
        onClose={() => setLoadModal(false)}
        title="New teaching load"
        sub="A load binds a subject to a section, a term and a teacher."
        width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLoadModal(false)} disabled={busy === 'load'}>
              Cancel
            </Button>
            <Button
              loading={busy === 'load'}
              disabled={!loadForm.sectionId || !loadForm.subjectId || !loadForm.termId}
              onClick={createLoad}
            >
              Create load
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Section" required>
              <Select
                value={loadForm.sectionId}
                onChange={(event) => setLoadForm({ ...loadForm, sectionId: event.target.value })}
              >
                <option value="">Select a section</option>
                {sectionOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.gradeLevel} · {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Term" required>
              <Select
                value={loadForm.termId}
                onChange={(event) => setLoadForm({ ...loadForm, termId: event.target.value })}
              >
                <option value="">Select a term</option>
                {terms.map((term) => (
                  <option key={term.id} value={term.id}>
                    SY {term.yearCode} · {term.code}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subject" required>
              <Select
                value={loadForm.subjectId}
                onChange={(event) => setLoadForm({ ...loadForm, subjectId: event.target.value })}
              >
                <option value="">Select a subject</option>
                {subjectOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} — {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Faculty">
              <Select
                value={loadForm.facultyId}
                onChange={(event) => setLoadForm({ ...loadForm, facultyId: event.target.value })}
              >
                <option value="">Unassigned</option>
                {faculty.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <ScheduleFields entries={schedule} onChange={setSchedule} />
        </div>
      </Modal>

      <Modal
        open={Boolean(loadEdit)}
        onClose={() => setLoadEdit(null)}
        title="Edit schedule"
        width="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLoadEdit(null)} disabled={busy === 'load-edit'}>
              Cancel
            </Button>
            <Button
              loading={busy === 'load-edit'}
              onClick={() => loadEdit && saveLoadSchedule(loadEdit)}
            >
              Save schedule
            </Button>
          </>
        }
      >
        <ScheduleFields entries={schedule} onChange={setSchedule} />
      </Modal>
    </>
  );
}

/** Repeating day/time/room rows — the SectionSubject schedule Json. */
function ScheduleFields({
  entries,
  onChange,
}: {
  entries: ScheduleDraft[];
  onChange: (next: ScheduleDraft[]) => void;
}) {
  const update = (index: number, patch: Partial<ScheduleDraft>) =>
    onChange(entries.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  const remove = (index: number) => onChange(entries.filter((_, i) => i !== index));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-medium text-ink">Schedule</span>
        <Button variant="ghost" size="sm" onClick={() => onChange([...entries, emptyEntry()])}>
          <Icon name="plus" className="h-3.5 w-3.5" />
          Add meeting
        </Button>
      </div>
      <div className="space-y-2">
        {entries.map((entry, index) => (
          <div key={index} className="flex items-end gap-2">
            <div className="w-[110px]">
              <Select
                value={entry.day}
                onChange={(event) => update(index, { day: event.target.value })}
                className="h-9 text-[13px]"
              >
                {DAY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </div>
            <Input
              type="time"
              value={entry.start}
              onChange={(event) => update(index, { start: event.target.value })}
              className="h-9 w-[120px] text-[13px]"
            />
            <Input
              type="time"
              value={entry.end}
              onChange={(event) => update(index, { end: event.target.value })}
              className="h-9 w-[120px] text-[13px]"
            />
            <Input
              value={entry.room}
              onChange={(event) => update(index, { room: event.target.value })}
              placeholder="Room"
              className="h-9 max-w-[160px] text-[13px]"
            />
            {entries.length > 1 && (
              <IconButton
                icon="trash"
                label="Remove meeting"
                onClick={() => remove(index)}
                className="h-9 w-9"
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
