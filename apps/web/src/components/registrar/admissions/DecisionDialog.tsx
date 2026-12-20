'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea, Toggle, cn } from '@/components/ui';
import type { DecisionAction } from './types';

export interface DecisionPayload {
  reason?: string;
  note?: string;
  dueAt?: string;
  requirementCodes?: string[];
  /** Wave 6 — ACCEPT: the registrar's explicit section for this learner. */
  sectionId?: string;
  /** Wave 6 — ACCEPT: build the enrollment-fee assessment from the fee items. */
  createAssessment?: boolean;
}

/** A section option for the accept-time placement picker. */
export interface SectionOption {
  id: string;
  name: string;
  gradeLevel: string;
  enrolled: number;
  capacity: number;
}

export interface RequirementOption {
  code: string;
  label: string;
}

interface Copy {
  title: string;
  confirm: string;
  body: string;
  /** Rendered as a standing caution under the body — for consequences. */
  caution?: string;
  danger?: boolean;
}

/**
 * One dialog, four decisions. The wording states the consequence and nothing
 * more: what leaves the queue, what the family is told, and that it can be
 * undone. Accept is the only decision that is not destructive, so it is the only
 * one that is not red — but accept is also the only one that CREATES a record,
 * which is why it carries a caution and the destructive ones do not.
 */
function copyFor(action: DecisionAction, who: string, context: string): Copy {
  const subject = context ? `${who} (${context})` : who;
  switch (action) {
    case 'ACCEPT':
      return {
        title: 'Accept this applicant?',
        confirm: 'Accept and create student',
        body: `${subject} is given a place. This is not only a status change: a Student record is created from this application, and the learner appears in the directory from that moment. The family is told they are accepted.`,
        caution:
          'Accepting twice creates one student, not two. Reopening the application later does not remove the student record.',
      };
    case 'WAITLIST':
      return {
        title: 'Put this applicant on the waitlist?',
        confirm: 'Waitlist applicant',
        body: `${subject} keeps their application and stays in the running, but without a place yet. They leave the queue and are told they are waitlisted. A place that frees up can be given to them later.`,
        caution: 'The reason you give is recorded on the application.',
      };
    case 'REJECT':
      return {
        title: 'Reject this application?',
        confirm: 'Reject application',
        danger: true,
        body: `${subject} is told there is no place this year, and the application leaves the queue. The record is kept and the decision can be reopened.`,
        caution:
          'The reason you give is shown to the family WORD FOR WORD on their status page, so it cannot be empty and must read as a sentence they can accept.',
      };
    case 'REQUEST_DOCS':
      return {
        title: 'Request a missing document',
        confirm: 'Send request',
        body: 'The family is asked for what is still outstanding. The application moves to Needs documents and stays in the queue until everything arrives.',
        caution: 'Anything you write is shown to the family verbatim.',
      };
  }
}

/** The four decision modals, shared by the queue's row menu and the review desk. */
export function DecisionDialog({
  open,
  action,
  name,
  context,
  requirements,
  loading,
  /** Wave 6 — ACCEPT: the campus's sections for the applicant's grade. */
  sections,
  sectionsLoading,
  onClose,
  onConfirm,
}: {
  open: boolean;
  action: DecisionAction | null;
  name: string;
  context?: string;
  /** Missing items, when the caller knows them — they become the request's list. */
  requirements?: RequirementOption[];
  /** True while the caller is still fetching the outstanding list. */
  loading?: boolean;
  /** Wave 6 — ACCEPT: sections to offer (same grade + window year). */
  sections?: SectionOption[];
  /** True while the caller is still fetching those sections. */
  sectionsLoading?: boolean;
  onClose: () => void;
  /** Must throw on failure; the dialog keeps itself open and shows the message. */
  onConfirm: (payload: DecisionPayload) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  // Wave 6 — accept-time placement: empty string = "assign later" (the
  // pre-Wave-6 behavior); a value = place the learner in that section NOW.
  const [sectionId, setSectionId] = useState('');
  const [createAssessment, setCreateAssessment] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setNote('');
    setDueAt('');
    setCodes([]);
    setSectionId('');
    setCreateAssessment(true);
    setError(null);
    setBusy(false);
  }, [open, action]);

  if (!action) return null;

  const copy = copyFor(action, name || 'This applicant', context ?? '');
  const needsReason = action === 'WAITLIST' || action === 'REJECT';
  const ready = !needsReason || reason.trim().length > 0;
  const options = action === 'REQUEST_DOCS' ? (requirements ?? []) : [];

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm({
        reason: reason.trim() || undefined,
        note: note.trim() || undefined,
        dueAt: action === 'REQUEST_DOCS' && dueAt ? dueAt : undefined,
        requirementCodes: codes.length ? codes : undefined,
        sectionId: action === 'ACCEPT' && sectionId ? sectionId : undefined,
        createAssessment: action === 'ACCEPT' ? createAssessment : undefined,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={copy.title}
      sub={name || undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={copy.danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={!ready}
            onClick={submit}
          >
            {copy.confirm}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-ink-2">{copy.body}</p>

        {copy.caution && (
          <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface/60 px-3.5 py-3 text-[12.5px] text-ink-2">
            <Icon
              name={action === 'ACCEPT' ? 'userCheck' : 'infoCircle'}
              className="mt-0.5 h-4 w-4 shrink-0 text-ink-3"
            />
            <span>{copy.caution}</span>
          </div>
        )}

        {action === 'REQUEST_DOCS' && loading && (
          <p className="text-[12px] text-ink-3">Reading the outstanding checklist…</p>
        )}

        {options.length > 0 && (
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink">What is still outstanding</p>
            <ul className="space-y-1.5">
              {options.map((option) => {
                const on = codes.includes(option.code);
                return (
                  <li key={option.code}>
                    <button
                      type="button"
                      onClick={() =>
                        setCodes((current) =>
                          current.includes(option.code)
                            ? current.filter((code) => code !== option.code)
                            : [...current, option.code],
                        )
                      }
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-[13px]',
                        'transition-colors duration-apple ease-apple',
                        on ? 'border-ink bg-surface text-ink' : 'border-hairline text-ink-2 hover:bg-surface/60',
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
                      {option.label}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[12px] text-ink-3">
              Leave all unticked to ask for everything still outstanding.
            </p>
          </div>
        )}

        {action === 'ACCEPT' && (
          <div className="space-y-3">
            {sectionsLoading ? (
              <p className="text-[12px] text-ink-3">Reading this grade's sections…</p>
            ) : (
              <Field
                label="Assign a section now"
                hint={
                  (sections ?? []).length === 0
                    ? 'No sections for this grade yet — the learner can be placed later in the enrollment console.'
                    : 'Optional. A choice enrolls the learner immediately and is capacity-checked; a full section is refused so you can waitlist instead.'
                }
              >
                <Select
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                >
                  <option value="">Assign later in the enrollment console</option>
                  {(sections ?? []).map((section) => (
                    <option key={section.id} value={section.id}>
                      {section.name} · {section.enrolled}/{section.capacity} seated
                      {section.enrolled >= section.capacity ? ' (full)' : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="flex items-center justify-between rounded-xl border border-hairline px-3.5 py-3">
              <div className="pr-4">
                <p className="text-[13px] font-medium text-ink">Prepare the fee assessment</p>
                <p className="mt-0.5 text-[12px] text-ink-3">
                  Copies this campus's published fee items for the grade. No items, no assessment.
                </p>
              </div>
              <Toggle
                checked={createAssessment}
                onChange={setCreateAssessment}
                label="Fee assessment"
              />
            </div>
          </div>
        )}

        {action === 'REQUEST_DOCS' && (
          <Field label="Needed by" hint="Optional. The family sees this date.">
            <Input type="date" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
          </Field>
        )}

        {needsReason ? (
          <Field
            label={action === 'REJECT' ? 'Reason for rejection' : 'Reason for the waitlist'}
            required
            hint={
              action === 'REJECT'
                ? 'Shown to the family word for word. It cannot be empty.'
                : 'Recorded on the application.'
            }
          >
            <Textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={
                action === 'REJECT'
                  ? 'e.g. No places left in Grade 11 STEM for this school year'
                  : 'e.g. Section is full; hold for a place that frees up'
              }
            />
          </Field>
        ) : (
          <Field label="Note" hint="Optional. Recorded on the application only.">
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={
                action === 'REQUEST_DOCS'
                  ? 'e.g. Report card and good moral certificate are still missing'
                  : 'Anything the next person to open this should know'
              }
            />
          </Field>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
