'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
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
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { CandidatePhoto } from '@/components/vote/bits';
import { SCOPE_LABEL, scopeSuffix, type AdminPosition, type PositionScope } from '@/components/vote/types';
import { CandidateFormModal } from './CandidateForm';
import { useEligibilityOptions, type EligibilityOptions } from './helpers';

interface PositionDraft {
  title: string;
  description: string;
  scope: PositionScope;
  maxSelections: number;
  order: number;
  levelType: string;
  gradeLevel: string;
  program: string;
}

function positionDraft(position: AdminPosition | null): PositionDraft {
  if (!position) {
    return {
      title: '',
      description: '',
      scope: 'CAMPUS',
      maxSelections: 1,
      order: 0,
      levelType: '',
      gradeLevel: '',
      program: '',
    };
  }
  return {
    title: position.title,
    description: position.description ?? '',
    scope: position.scope,
    maxSelections: position.maxSelections,
    order: position.order,
    levelType: position.levelType ?? '',
    gradeLevel: position.gradeLevel ?? '',
    program: position.program ?? '',
  };
}

/**
 * The ballot: positions, and who is running for each.
 *
 * Every mutation here is refused by the API the moment the election is OPEN or
 * later, so the controls are disabled in step with `configurable` rather than
 * letting someone fill in a form that can only 409. The API remains the
 * authority — this only avoids the wasted round trip.
 */
export function PositionEditor({
  electionId,
  positions,
  configurable,
  onChanged,
}: {
  electionId: string;
  positions: AdminPosition[];
  configurable: boolean;
  onChanged: () => void;
}) {
  const { activeCampus } = useSession();
  const levelTypes = useMemo(() => activeCampus?.levelTypes ?? [], [activeCampus]);
  const options = useEligibilityOptions(true, levelTypes);

  const [positionModal, setPositionModal] = useState<{ open: boolean; editing: AdminPosition | null }>(
    { open: false, editing: null },
  );
  const [candidateModal, setCandidateModal] = useState<{
    positionId: string;
    positionTitle: string;
    editing: AdminPosition['candidates'][number] | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminPosition | null>(null);
  const [removeCandidate, setRemoveCandidate] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function removeCandidateNow() {
    if (!removeCandidate) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/elections/${electionId}/candidates/${removeCandidate.id}`, { method: 'DELETE' });
      setRemoveCandidate(null);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deletePositionNow() {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/elections/${electionId}/positions/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-ink-2">
          {positions.length === 0
            ? 'No positions yet.'
            : `${positions.length} position${positions.length === 1 ? '' : 's'} · ${positions.reduce(
                (sum, position) => sum + position.candidates.length,
                0,
              )} candidates`}
        </p>
        <Button
          size="sm"
          disabled={!configurable}
          title={configurable ? undefined : 'The ballot is fixed once voting opens.'}
          onClick={() => setPositionModal({ open: true, editing: null })}
        >
          <Icon name="plus" className="h-3.5 w-3.5" />
          Add position
        </Button>
      </div>

      {positions.length === 0 ? (
        <Card>
          <EmptyState
            icon="ballot"
            title="The ballot is empty"
            body="Add a position — President, Vice President, and so on — then put candidates on it. Every position needs at least one candidate before the election can open."
            action={
              <Button
                disabled={!configurable}
                onClick={() => setPositionModal({ open: true, editing: null })}
              >
                <Icon name="plus" className="h-4 w-4" />
                Add position
              </Button>
            }
          />
        </Card>
      ) : (
        positions.map((position) => (
          <Card key={position.id}>
            <CardHeader
              title={position.title}
              sub={
                <>
                  {position.maxSelections > 1
                    ? `Voters pick up to ${position.maxSelections}`
                    : 'Voters pick one'}
                  {scopeSuffix(position) ? ` · ${scopeSuffix(position)}` : ' · Campus-wide'}
                </>
              }
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {position.candidates.length === 0 && <Badge tone="amber">Needs a candidate</Badge>}
                  {configurable && (
                    <Menu
                      items={[
                        {
                          label: 'Edit position',
                          icon: 'pencil',
                          onSelect: () => setPositionModal({ open: true, editing: position }),
                        },
                        {
                          label: 'Delete position',
                          icon: 'trash',
                          danger: true,
                          onSelect: () => setDeleteTarget(position),
                        },
                      ]}
                    >
                      <IconButton icon="ellipsis" label="Position actions" />
                    </Menu>
                  )}
                </div>
              }
            />

            {position.description && (
              <p className="px-5 pb-4 text-[13px] leading-relaxed text-ink-2">
                {position.description}
              </p>
            )}

            <div className="divide-y divide-hairline border-t border-hairline">
              {position.candidates.length === 0 ? (
                <p className="px-5 py-4 text-[13px] text-ink-3">
                  Nobody is running for this position yet.
                </p>
              ) : (
                position.candidates.map((candidate) => (
                  <div key={candidate.id} className="flex items-center gap-3.5 px-5 py-3">
                    <span className="w-5 shrink-0 text-[12px] tabular-nums text-ink-3">
                      {candidate.order}
                    </span>
                    <CandidatePhoto
                      name={candidate.displayName}
                      assetId={candidate.photoAssetId}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[14px] font-medium text-ink">
                          {candidate.displayName}
                        </p>
                        {candidate.status !== 'ACTIVE' && (
                          <Badge tone={candidate.status === 'WITHDRAWN' ? 'amber' : 'red'}>
                            {candidate.status.toLowerCase()}
                          </Badge>
                        )}
                      </div>
                      {candidate.party && (
                        <p className="truncate text-[12px] text-ink-3">{candidate.party}</p>
                      )}
                    </div>
                    {configurable && (
                      <Menu
                        items={[
                          {
                            label: 'Edit candidate',
                            icon: 'pencil',
                            onSelect: () =>
                              setCandidateModal({
                                positionId: position.id,
                                positionTitle: position.title,
                                editing: candidate,
                              }),
                          },
                          {
                            label: 'Remove from ballot',
                            icon: 'trash',
                            danger: true,
                            onSelect: () =>
                              setRemoveCandidate({ id: candidate.id, name: candidate.displayName }),
                          },
                        ]}
                      >
                        <IconButton icon="ellipsis" label="Candidate actions" />
                      </Menu>
                    )}
                  </div>
                ))
              )}
              <div className="px-5 py-3">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!configurable}
                  title={configurable ? undefined : 'The ballot is fixed once voting opens.'}
                  onClick={() =>
                    setCandidateModal({
                      positionId: position.id,
                      positionTitle: position.title,
                      editing: null,
                    })
                  }
                >
                  <Icon name="plus" className="h-3.5 w-3.5" />
                  Add candidate
                </Button>
              </div>
            </div>
          </Card>
        ))
      )}

      {!configurable && positions.length > 0 && (
        <p className="text-[12px] leading-relaxed text-ink-3">
          The ballot is fixed — positions and candidates can only be changed while the election is
          a draft or scheduled. This is what makes the sealed roll meaningful: nobody can be added
          or removed after voting starts.
        </p>
      )}

      <PositionFormModal
        open={positionModal.open}
        editing={positionModal.editing}
        electionId={electionId}
        options={options}
        onClose={() => setPositionModal({ open: false, editing: null })}
        onSaved={onChanged}
      />

      {candidateModal && (
        <CandidateFormModal
          open
          electionId={electionId}
          positionId={candidateModal.positionId}
          positionTitle={candidateModal.positionTitle}
          existing={candidateModal.editing}
          onClose={() => setCandidateModal(null)}
          onSaved={onChanged}
        />
      )}

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete this position?"
        sub={deleteTarget?.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={deletePositionNow}>
              Delete position
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed text-ink-2">
          {deleteTarget?.candidates.length
            ? `${deleteTarget.candidates.length} candidate${
                deleteTarget.candidates.length === 1 ? '' : 's'
              } will be deleted with it. This cannot be undone.`
            : 'Nothing is running for it yet, so nothing else is lost.'}
        </p>
      </Modal>

      <Modal
        open={!!removeCandidate}
        onClose={() => setRemoveCandidate(null)}
        title="Remove this candidate?"
        sub={removeCandidate?.name}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveCandidate(null)}>
              Keep them
            </Button>
            <Button variant="danger" loading={busy} onClick={removeCandidateNow}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed text-ink-2">
          The candidate is deleted from this ballot. If they have simply stepped down, editing them
          to <strong>Withdrawn</strong> instead keeps the fact on the record.
        </p>
      </Modal>
    </div>
  );
}

/* ------------------------------- position form ---------------------------- */

function PositionFormModal({
  open,
  editing,
  electionId,
  options,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: AdminPosition | null;
  electionId: string;
  options: EligibilityOptions;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<PositionDraft>(() => positionDraft(editing));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(positionDraft(editing));
      setError(null);
    }
  }, [open, editing]);

  // Mirrors assertScopeConsistent() in the service, so the form fails before the
  // round trip rather than after it.
  const scopeIncomplete =
    (draft.scope === 'LEVEL' && !draft.levelType) ||
    (draft.scope === 'GRADE' && (!draft.levelType || !draft.gradeLevel)) ||
    (draft.scope === 'PROGRAM' && !draft.program);
  const canSave = draft.title.trim().length > 0 && !scopeIncomplete && !saving;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: draft.title.trim(),
        description: draft.description.trim(),
        scope: draft.scope,
        maxSelections: draft.maxSelections,
        order: draft.order,
        levelType: draft.scope === 'CAMPUS' || draft.scope === 'PROGRAM' ? '' : draft.levelType,
        gradeLevel: draft.scope === 'GRADE' ? draft.gradeLevel : '',
        program: draft.scope === 'PROGRAM' ? draft.program : '',
      };
      if (editing) {
        await api(`/elections/${electionId}/positions/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await api(`/elections/${electionId}/positions`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // Grades are scoped to the chosen level, so a GRADE position cannot be pointed
  // at a grade the campus does not run under that level.
  const gradeChoices =
    draft.levelType && options.gradeLevelsByType[draft.levelType]
      ? options.gradeLevelsByType[draft.levelType]
      : options.gradeLevels;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit position' : 'Add position'}
      sub="A position is one contest on the ballot — President, Treasurer, and so on."
      width="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button loading={saving} disabled={!canSave} onClick={save}>
            {editing ? 'Save position' : 'Add position'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <ErrorNote>{error}</ErrorNote>}

        <Field label="Title" required hint="As it appears on the ballot, e.g. President.">
          <Input
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            autoFocus
          />
        </Field>

        <Field label="Description" hint="Optional. What the office does, in one or two lines.">
          <Textarea
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            rows={2}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Who votes on it"
            hint="A level, grade or program position appears only to voters it applies to."
          >
            <Select
              value={draft.scope}
              onChange={(event) =>
                setDraft({ ...draft, scope: event.target.value as PositionScope })
              }
            >
              {(Object.keys(SCOPE_LABEL) as PositionScope[]).map((scope) => (
                <option key={scope} value={scope}>
                  {SCOPE_LABEL[scope]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Selections allowed"
            hint="1 is the usual 'vote for one'. More elects a block."
          >
            <Input
              type="number"
              min={1}
              max={50}
              value={draft.maxSelections}
              onChange={(event) =>
                setDraft({ ...draft, maxSelections: Math.max(1, Number(event.target.value) || 1) })
              }
            />
          </Field>
        </div>

        {draft.scope === 'LEVEL' && (
          <Field label="Level" required>
            <Select
              value={draft.levelType}
              onChange={(event) =>
                setDraft({ ...draft, levelType: event.target.value, gradeLevel: '' })
              }
            >
              <option value="">Choose a level…</option>
              {options.levelTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {draft.scope === 'GRADE' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Level" required>
              <Select
                value={draft.levelType}
                onChange={(event) =>
                  setDraft({ ...draft, levelType: event.target.value, gradeLevel: '' })
                }
              >
                <option value="">Choose a level…</option>
                {options.levelTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Grade level" required>
              <Select
                value={draft.gradeLevel}
                onChange={(event) => setDraft({ ...draft, gradeLevel: event.target.value })}
              >
                <option value="">Choose a grade…</option>
                {gradeChoices.map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}

        {draft.scope === 'PROGRAM' && (
          <Field label="Program" required hint="e.g. STEM, ABM, BSIT.">
            <Input
              value={draft.program}
              list="position-programs"
              onChange={(event) => setDraft({ ...draft, program: event.target.value })}
              placeholder="STEM"
            />
            <datalist id="position-programs">
              {options.programs.map((program) => (
                <option key={program} value={program} />
              ))}
            </datalist>
          </Field>
        )}

        <Field label="Ballot order" hint="Lower numbers appear first on the ballot.">
          <Input
            type="number"
            min={0}
            max={999}
            value={draft.order}
            onChange={(event) => setDraft({ ...draft, order: Number(event.target.value) || 0 })}
          />
        </Field>
      </div>
    </Modal>
  );
}
