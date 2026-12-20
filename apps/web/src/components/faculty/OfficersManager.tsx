'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Spinner,
} from '@/components/ui';
import { api } from '@/lib/api';
import { RetryButton } from '@/components/portal/retry';
import { LEVEL_SHORT, type LoadsPayload, type LoadRow } from '@/components/registrar/types';
import { OFFICER_POSITIONS } from '@aass/shared';

/**
 * /faculty/officers — class officers (P39), the teacher-facing record of who
 * was elected in each class. The page lists the signed-in teacher's sections
 * (their loads), pulls a section's saved slate, and records/replaces it from
 * the class roster: pick students into the standard officer positions and
 * save — one call replaces the slate, so a re-election overwrites cleanly.
 * Deans and the registrar may also open this page; for them every campus
 * roster is readable, and they additionally record program-level and
 * department slates from the department view.
 */

interface OfficerRow {
  id: string;
  position: string;
  student: { id: string; name: string };
  recordedBy: { id: string; name: string } | null;
}

interface OfficersPayload {
  ready: boolean;
  officers: OfficerRow[];
}

interface RosterPayload {
  section: { id: string; name: string; gradeLevel: string; levelType: string; program: string | null };
  students: Array<{ enrollmentId: string; studentId: string; name: string; sex: string | null }>;
}

interface DraftEntry {
  position: string;
  studentId: string;
}

export function OfficersManager() {
  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The section currently under view — officers hang off sections, not loads. */
  const [sectionId, setSectionId] = useState('');
  const [roster, setRoster] = useState<RosterPayload | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [slate, setSlate] = useState<OfficersPayload | null>(null);
  const [slateLoading, setSlateLoading] = useState(false);
  const [slateError, setSlateError] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [draft, setDraft] = useState<DraftEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const loadLoads = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await api<LoadsPayload>('/academic/loads?mine=true');
      setLoads(payload);
      const uniqueSections = new Map<string, LoadRow>();
      for (const load of payload.loads) uniqueSections.set(load.section.id, load);
      const first = [...uniqueSections.keys()][0] ?? '';
      setSectionId(first);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLoads();
  }, [loadLoads]);

  const reloadRosterAndSlate = useCallback(async (id: string) => {
    if (!id) {
      setRoster(null);
      setSlate(null);
      return;
    }
    setRosterLoading(true);
    setSlateLoading(true);
    setRosterError(null);
    setSlateError(null);
    setNote(null);
    const [rosterResult, slateResult] = await Promise.allSettled([
      api<RosterPayload>(`/academic/sections/${id}/roster`),
      api<OfficersPayload>(`/academic/officers?scope=SECTION&sectionId=${encodeURIComponent(id)}`),
    ]);
    if (rosterResult.status === 'fulfilled') setRoster(rosterResult.value);
    else setRosterError((rosterResult.reason as Error).message);
    setRosterLoading(false);
    if (slateResult.status === 'fulfilled') setSlate(slateResult.value);
    else setSlateError((slateResult.reason as Error).message);
    setSlateLoading(false);
  }, []);

  useEffect(() => {
    void reloadRosterAndSlate(sectionId);
  }, [reloadRosterAndSlate, sectionId]);

  /** One entry per SECTION the teacher is attached to (loads repeat sections per subject). */
  const sections = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    for (const load of loads?.loads ?? []) {
      map.set(load.section.id, {
        id: load.section.id,
        label: `${load.section.name} · ${LEVEL_SHORT[load.section.levelType] ?? load.section.levelType}${
          load.section.program ? ` ${load.section.program}` : ''
        } · ${load.section.gradeLevel}`,
      });
    }
    return [...map.values()];
  }, [loads]);

  const sectionLabel = sections.find((s) => s.id === sectionId)?.label ?? '';

  function openModal() {
    setDraft(
      slate?.officers.map((o) => ({ position: o.position, studentId: o.student.id })) ?? [],
    );
    setModal(true);
  }

  async function save() {
    setSaving(true);
    setNote(null);
    try {
      const result = await api<{ count: number }>('/academic/officers', {
        method: 'POST',
        body: JSON.stringify({
          scope: 'SECTION',
          sectionId,
          officers: draft.filter((entry) => entry.position.trim() && entry.studentId),
        }),
      });
      setModal(false);
      setNote(
        result.count > 0
          ? `Slate saved — ${result.count} officer${result.count === 1 ? '' : 's'} recorded for ${sectionLabel || 'this class'}.`
          : `Slate cleared for ${sectionLabel || 'this class'}.`,
      );
      await reloadRosterAndSlate(sectionId);
    } catch (e) {
      // Keep the modal open with the honest error — a closed modal reads as saved.
      setSlateError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const takenPositions = new Set(draft.map((entry) => entry.position));

  if (loading) {
    return (
      <>
        <PageHeader title="Class officers" sub="Loading your classes…" />
        <Skeleton className="h-72 rounded-2xl" />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Class officers"
        sub="Record who was elected in each class — the slate follows the class list everywhere"
      />

      <div className="space-y-5">
        {loadError && (
          <>
            <ErrorNote>{loadError}</ErrorNote>
            <RetryButton onClick={() => void loadLoads()} loading={loading} />
          </>
        )}

        {note && !loadError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{note}</span>
          </div>
        )}

        {sections.length > 0 && (
          <Card>
            <CardHeader
              title="Pick a class"
              sub="Your sections this term — the slate is recorded per section"
              action={
                <Select
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="w-[280px]"
                  aria-label="Pick a class"
                >
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              }
            />
          </Card>
        )}

        {sections.length === 0 && !loadError ? (
          <Card>
            <EmptyState
              icon="userCheck"
              title="No classes to record officers for"
              body="Class officers are recorded against a section you teach or advise. Once you have loads this term, your sections appear here."
            />
          </Card>
        ) : (
          <Card>
            <CardHeader
              title={sectionLabel || 'Class officers'}
              sub={
                slateLoading
                  ? 'Loading the recorded slate…'
                  : slate && slate.officers.length
                    ? `${slate.officers.length} recorded for this class`
                    : 'Nobody recorded yet'
              }
              action={
                <Button variant="secondary" size="sm" onClick={openModal} disabled={!sectionId || slateLoading}>
                  <Icon name="pencil" className="h-3.5 w-3.5" />
                  {slate?.officers.length ? 'Edit officers' : 'Record officers'}
                </Button>
              }
            />
            {slateLoading ? (
              <div className="px-5 pb-5">
                <Skeleton className="h-20 rounded-xl" />
              </div>
            ) : slateError ? (
              <div className="px-5 pb-5">
                <ErrorNote>{slateError}</ErrorNote>
                <div className="mt-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void reloadRosterAndSlate(sectionId)}
                    disabled={!sectionId}
                  >
                    Try again
                  </Button>
                </div>
              </div>
            ) : slate && slate.officers.length ? (
              <div className="grid gap-2 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3">
                {slate.officers.map((officer) => (
                  <div
                    key={officer.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-hairline px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{officer.student.name}</p>
                      <p className="text-[12px] text-ink-3">{officer.position}</p>
                    </div>
                    <Badge tone="purple">Officer</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-5 pb-5">
                <p className="text-[13px] text-ink-3">
                  Record the students elected in {sectionLabel || 'this class'} — President, Vice
                  President, Secretary and the rest. They stay attached to this class list for every
                  teacher who opens it.
                </p>
              </div>
            )}
          </Card>
        )}
      </div>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={`Class officers — ${sectionLabel}`}
        width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(false)} disabled={saving}>
              Cancel
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              Save officers
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[13px] text-ink-2">
            Pick students from this class roster. A student can hold one position; saving replaces
            the whole slate (a re-election just overwrites).
          </p>
          {rosterLoading ? (
            <div className="flex justify-center py-6">
              <Spinner className="h-6 w-6" />
            </div>
          ) : rosterError ? (
            <ErrorNote>{rosterError}</ErrorNote>
          ) : (
            <>
              {draft.map((entry, index) => (
                <div key={index} className="grid grid-cols-[1fr_1.4fr_auto] items-end gap-2">
                  <Field label={index === 0 ? 'Position' : ''}>
                    <Select
                      value={entry.position}
                      onChange={(event) => {
                        const next = [...draft];
                        next[index] = { ...entry, position: event.target.value };
                        setDraft(next);
                      }}
                    >
                      <option value="">— Position —</option>
                      {OFFICER_POSITIONS.filter(
                        (position) => position === entry.position || !takenPositions.has(position),
                      ).map((position) => (
                        <option key={position} value={position}>
                          {position}
                        </option>
                      ))}
                      {!OFFICER_POSITIONS.includes(entry.position) && entry.position && (
                        <option value={entry.position}>{entry.position} (custom)</option>
                      )}
                    </Select>
                  </Field>
                  <Field label={index === 0 ? 'Student' : ''}>
                    <Select
                      value={entry.studentId}
                      onChange={(event) => {
                        const next = [...draft];
                        next[index] = { ...entry, studentId: event.target.value };
                        setDraft(next);
                      }}
                    >
                      <option value="">— Student —</option>
                      {(roster?.students ?? []).map((student) => (
                        <option key={student.studentId} value={student.studentId}>
                          {student.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Remove this officer entry"
                    onClick={() => setDraft(draft.filter((_, i) => i !== index))}
                  >
                    <Icon name="x" className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDraft([...draft, { position: '', studentId: '' }])}
              >
                <Icon name="plus" className="h-3.5 w-3.5" />
                Add position
              </Button>
              {draft.length === 0 && (
                <EmptyState
                  icon="users"
                  title="No positions yet"
                  body="Add a position, then pick the elected student from the class list."
                />
              )}
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
