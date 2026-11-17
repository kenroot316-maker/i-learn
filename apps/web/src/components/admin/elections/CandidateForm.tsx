'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
  Spinner,
  Tabs,
  Textarea,
  cn,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useDebounced, shortRole, type UserRow } from '@/components/admin/shared';
import type { AdminCandidate, CandidateStatus } from '@/components/vote/types';
import { ImagePicker } from './ImagePicker';

/** `GET /students` — the only endpoint that exposes a student's `personId`. */
interface StudentRow {
  id: string;
  personId: string;
  lrn: string | null;
  person: {
    id: string;
    firstName: string;
    middleName: string | null;
    lastName: string;
  };
}

/** `GET /students` pages at 100 with no search parameter. */
const STUDENT_PAGE = 100;

type Source = 'student' | 'staff';

interface Identity {
  source: Source;
  /** personId for a student, userId for staff — exactly one reaches the API. */
  id: string;
  label: string;
  hint: string;
}

interface Draft {
  displayName: string;
  party: string;
  slogan: string;
  bio: string;
  photoAssetId: string | null;
  order: number;
  status: CandidateStatus;
}

const EMPTY_DRAFT: Draft = {
  displayName: '',
  party: '',
  slogan: '',
  bio: '',
  photoAssetId: null,
  order: 0,
  status: 'ACTIVE',
};

/**
 * Add or edit one candidate on a position.
 *
 * The person on the ballot is immutable once set: the API's update DTO has no
 * identity field, because swapping who a candidate *is* would silently rewrite
 * something voters were already shown. Correcting that means withdrawing the
 * candidate and adding the right one, which leaves both facts in the audit trail.
 */
export function CandidateFormModal({
  open,
  onClose,
  onSaved,
  electionId,
  positionId,
  positionTitle,
  existing,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  electionId: string;
  positionId: string;
  positionTitle: string;
  /** Null adds; a candidate edits its display fields and status. */
  existing: AdminCandidate | null;
}) {
  const { hasFeature } = useSession();
  const advanced = hasFeature('elections.advanced');

  const [source, setSource] = useState<Source>('student');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /* ------------------------------ people source ----------------------------- */

  const [students, setStudents] = useState<StudentRow[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query, 250);

  const loadStudents = useCallback(async () => {
    setStudentsLoading(true);
    setStudentsError(null);
    try {
      setStudents(await api<StudentRow[]>('/students'));
    } catch (e) {
      setStudentsError((e as Error).message);
    } finally {
      setStudentsLoading(false);
    }
  }, []);

  const loadStaff = useCallback(async (q: string) => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      setUsers(await api<UserRow[]>(`/users${qs}`));
    } catch (e) {
      // REGISTRAR and PRINCIPAL may administer elections but cannot read the
      // account directory, so this degrades to student candidates rather than
      // failing the whole form.
      setUsersError((e as Error).message);
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || existing) return;
    if (source === 'student' && students.length === 0 && !studentsError) void loadStudents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing, source]);

  useEffect(() => {
    if (!open || existing || source !== 'staff') return;
    void loadStaff(debouncedQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existing, source, debouncedQuery]);

  /* --------------------------------- reset --------------------------------- */

  useEffect(() => {
    if (!open) return;
    setError(null);
    setQuery('');
    if (existing) {
      setIdentity(null);
      setDraft({
        displayName: existing.displayName,
        party: existing.party ?? '',
        slogan: existing.slogan ?? '',
        bio: existing.bio ?? '',
        photoAssetId: existing.photoAssetId,
        order: existing.order,
        status: existing.status,
      });
    } else {
      setIdentity(null);
      setDraft(EMPTY_DRAFT);
    }
  }, [open, existing]);

  const studentMatches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return students;
    return students.filter((student) => {
      const name = `${student.person.firstName} ${student.person.middleName ?? ''} ${
        student.person.lastName
      }`.toLowerCase();
      return name.includes(term) || (student.lrn ?? '').toLowerCase().includes(term);
    });
  }, [students, query]);

  function pickStudent(student: StudentRow) {
    const label = `${student.person.firstName} ${student.person.lastName}`.trim();
    setIdentity({
      source: 'student',
      id: student.personId,
      label,
      hint: student.lrn ? `LRN ${student.lrn}` : 'Student',
    });
    setDraft((prev) => ({ ...prev, displayName: prev.displayName || label }));
  }

  function pickStaff(user: UserRow) {
    setIdentity({
      source: 'staff',
      id: user.id,
      label: user.name,
      hint: `${shortRole(user.role)} · ${user.email}`,
    });
    setDraft((prev) => ({ ...prev, displayName: prev.displayName || user.name }));
  }

  /* ---------------------------------- save --------------------------------- */

  const canSave =
    draft.displayName.trim().length > 0 && (!!existing || !!identity) && !saving;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const shared = {
        displayName: draft.displayName.trim(),
        party: draft.party.trim(),
        slogan: draft.slogan.trim(),
        bio: draft.bio.trim(),
        order: draft.order,
        ...(advanced || draft.photoAssetId ? { photoAssetId: draft.photoAssetId } : {}),
      };
      if (existing) {
        await api(`/elections/${electionId}/candidates/${existing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...shared, status: draft.status }),
        });
      } else {
        await api(`/elections/${electionId}/candidates`, {
          method: 'POST',
          body: JSON.stringify({
            ...shared,
            positionId,
            ...(identity?.source === 'student'
              ? { personId: identity.id }
              : { userId: identity?.id }),
          }),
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={existing ? 'Edit candidate' : 'Add candidate'}
      sub={`Running for ${positionTitle}`}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button loading={saving} disabled={!canSave} onClick={save}>
            {existing ? 'Save candidate' : 'Add to ballot'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <ErrorNote>{error}</ErrorNote>}

        {existing ? (
          <div className="rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] leading-relaxed text-ink-2">
            The person on the ballot cannot be swapped — voters may already have seen this name.
            To change who is running, set this candidate to <strong>Withdrawn</strong> and add the
            correct one.
          </div>
        ) : identity ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface/60 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-[14px] font-medium text-ink">{identity.label}</p>
              <p className="truncate text-[12px] text-ink-3">{identity.hint}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setIdentity(null)}>
              Change
            </Button>
          </div>
        ) : (
          <div>
            <Tabs
              tabs={[
                { value: 'student', label: 'Student' },
                { value: 'staff', label: 'Staff' },
              ]}
              value={source}
              onChange={(next) => {
                setSource(next);
                setQuery('');
              }}
            />

            <div className="relative mt-3">
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={source === 'student' ? 'Search name or LRN' : 'Search name or email'}
                className="pl-9"
              />
            </div>

            <div className="mt-3 max-h-60 overflow-y-auto rounded-xl border border-hairline">
              {source === 'student' ? (
                studentsLoading ? (
                  <div className="flex items-center justify-center py-10">
                    <Spinner className="h-5 w-5" />
                  </div>
                ) : studentsError ? (
                  <div className="p-3">
                    <ErrorNote>{studentsError}</ErrorNote>
                  </div>
                ) : studentMatches.length === 0 ? (
                  <EmptyState
                    icon="graduationCap"
                    title={query.trim() ? 'No student matches' : 'No students yet'}
                    body={
                      query.trim()
                        ? 'Check the spelling, or try the learner reference number.'
                        : 'Students appear here once the registrar has admitted them.'
                    }
                  />
                ) : (
                  <ul className="divide-y divide-hairline">
                    {studentMatches.map((student) => (
                      <li key={student.id}>
                        <PersonButton
                          onClick={() => pickStudent(student)}
                          title={`${student.person.firstName} ${student.person.lastName}`}
                          subtitle={student.lrn ? `LRN ${student.lrn}` : 'Student'}
                        />
                      </li>
                    ))}
                  </ul>
                )
              ) : usersLoading && users.length === 0 ? (
                <div className="flex items-center justify-center py-10">
                  <Spinner className="h-5 w-5" />
                </div>
              ) : usersError ? (
                <div className="p-3">
                  <p className="text-[13px] leading-relaxed text-ink-2">
                    The staff directory is not readable by your role ({usersError}). Student
                    candidates can still be added; ask a campus administrator to add staff
                    candidates.
                  </p>
                </div>
              ) : users.length === 0 ? (
                <EmptyState
                  icon="users"
                  title="No account matches"
                  body="Staff candidates must have an account on this campus."
                />
              ) : (
                <ul className="divide-y divide-hairline">
                  {users.map((user) => (
                    <li key={user.id}>
                      <PersonButton
                        onClick={() => pickStaff(user)}
                        title={user.name}
                        subtitle={user.email}
                        badge={shortRole(user.role)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {source === 'student' && students.length >= STUDENT_PAGE && (
              <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
                Showing the {STUDENT_PAGE} most recently admitted students. If the candidate is
                not listed, confirm with the registrar that the learner record exists.
              </p>
            )}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name on the ballot" required hint="What voters read on the ballot.">
            <Input
              value={draft.displayName}
              onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
              placeholder="Juan D. Dela Cruz"
            />
          </Field>
          <Field label="Party" hint="Optional. A slate or ticket name.">
            <Input
              value={draft.party}
              onChange={(event) => setDraft({ ...draft, party: event.target.value })}
              placeholder="Tinagong Boses"
            />
          </Field>
        </div>

        <Field label="Slogan" hint="Optional. One line, shown under the name.">
          <Input
            value={draft.slogan}
            onChange={(event) => setDraft({ ...draft, slogan: event.target.value })}
            placeholder="Serbisyo, hindi posisyon."
          />
        </Field>

        <Field label="Statement" hint="Optional. Shown on the candidate's card.">
          <Textarea
            value={draft.bio}
            onChange={(event) => setDraft({ ...draft, bio: event.target.value })}
            rows={3}
            placeholder="What they stand for, and what they would change."
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ballot order" hint="Lower numbers appear first.">
            <Input
              type="number"
              min={0}
              max={999}
              value={draft.order}
              onChange={(event) => setDraft({ ...draft, order: Number(event.target.value) || 0 })}
            />
          </Field>
          {existing && (
            <Field
              label="Status"
              hint="A withdrawn candidate keeps their history but leaves the live ballot."
            >
              <Select
                value={draft.status}
                onChange={(event) =>
                  setDraft({ ...draft, status: event.target.value as CandidateStatus })
                }
              >
                <option value="ACTIVE">Active — on the ballot</option>
                <option value="WITHDRAWN">Withdrawn</option>
                <option value="DISQUALIFIED">Disqualified</option>
              </Select>
            </Field>
          )}
        </div>

        {advanced ? (
          <ImagePicker
            kind="CANDIDATE_PHOTO"
            assetId={draft.photoAssetId}
            onChange={(photoAssetId) => setDraft({ ...draft, photoAssetId })}
            label="Candidate photo"
            hint="Square crops best. JPEG, PNG or WebP, up to 5 MB. Without one, the ballot shows initials."
          />
        ) : (
          <p className="text-[12px] leading-relaxed text-ink-3">
            Candidate photos are part of Advanced Elections. The ballot shows initials instead.
          </p>
        )}
      </div>
    </Modal>
  );
}

function PersonButton({
  onClick,
  title,
  subtitle,
  badge,
}: {
  onClick: () => void;
  title: string;
  subtitle: string;
  badge?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-3 px-4 py-3 text-left',
        'transition-colors duration-apple ease-apple hover:bg-surface',
      )}
    >
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-ink">{title}</span>
        <span className="block truncate text-[12px] text-ink-3">{subtitle}</span>
      </span>
      {badge && <Badge tone="gray">{badge}</Badge>}
    </button>
  );
}
