'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Modal, Textarea } from '@/components/ui';

/**
 * Reopening a decided application.
 *
 * The status change is one-way from the registrar's seat — once an application
 * is Approved, Rejected or Waitlisted the queue stops offering decisions — so
 * reopening is the only way back, and it is why the DecisionDialog's copy can
 * honestly promise that a decision "can be reopened".
 *
 * The reason is REQUIRED and `@IsNotEmpty` on the server (`ReopenDto`), so the
 * button stays disabled until something is typed. One thing the copy must not
 * get wrong: reopening does NOT undo an acceptance's consequences. The Student
 * that ACCEPT provisioned stays, because `provisionedStudentId` is set once and
 * is never cleared. Saying otherwise would be the lie.
 */
export function ReopenDialog({
  open,
  name,
  alreadyProvisioned,
  onClose,
  onConfirm,
}: {
  open: boolean;
  name: string;
  /** True when ACCEPT has already run — the student record is not coming back. */
  alreadyProvisioned: boolean;
  onClose: () => void;
  /** Must throw on failure; the dialog keeps itself open and shows the message. */
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setError(null);
    setBusy(false);
  }, [open]);

  const ready = reason.trim().length > 0;

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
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
      title="Reopen this application?"
      sub={name || undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={submit}>
            Reopen application
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-ink-2">
          The application goes back into the queue and can be decided again.
        </p>

        {alreadyProvisioned && (
          <div className="rounded-xl border border-hairline bg-surface/60 px-3.5 py-3 text-[12.5px] text-ink-2">
            A Student record was already created when this application was accepted. Reopening does
            not remove it — the learner stays in the directory and any enrolment built on them is
            unaffected.
          </div>
        )}

        <Field label="Reason for reopening" required hint="Recorded on the application.">
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. A place opened up; the registrar asked for a fresh look"
          />
        </Field>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
