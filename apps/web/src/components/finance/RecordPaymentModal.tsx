'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { formatPeso } from '@/lib/format';
import { methodLabel, orLabel } from '@/components/finance/status';
import type { AdminAssessment, RecordedPayment, StudentLite } from '@/components/finance/types';

const METHODS = ['CASH', 'GCASH', 'MAYA', 'BANK_TRANSFER'] as const;

function outstandingOf(a: AdminAssessment): number {
  const paid = a.payments
    .filter((p) => p.status === 'CONFIRMED')
    .reduce((s, p) => s + p.amount, 0);
  return Math.round((a.total - paid) * 100) / 100;
}

/** The VOIDED receipt a replacement payment re-issues (H5). */
export interface ReissueContext {
  /** Sent to POST /finance/payments as reissueOfId. */
  paymentId: string;
  orNumber: string;
  studentId?: string;
  assessmentId?: string | null;
  amount?: number;
}

export function RecordPaymentModal({
  open,
  onClose,
  onRecorded,
  reissue,
}: {
  open: boolean;
  onClose: () => void;
  onRecorded: (payment: RecordedPayment, studentName: string) => void;
  reissue?: ReissueContext | null;
}) {
  const [students, setStudents] = useState<StudentLite[]>([]);
  const [studentId, setStudentId] = useState('');
  const [assessments, setAssessments] = useState<AdminAssessment[]>([]);
  const [assessmentId, setAssessmentId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('CASH');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [advance, setAdvance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studentsError, setStudentsError] = useState<string | null>(null);
  const [assessmentsError, setAssessmentsError] = useState<string | null>(null);
  const [studentsReloadKey, setStudentsReloadKey] = useState(0);
  const [assessmentsReloadKey, setAssessmentsReloadKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStudentId(reissue?.studentId ?? '');
    setAssessmentId('');
    setAssessments([]);
    setAmount(reissue?.amount != null ? String(reissue.amount) : '');
    setMethod('CASH');
    setReference('');
    setNote(
      reissue ? `Replacement for voided ${orLabel(reissue.orNumber)}.` : '',
    );
    setAdvance(false);
    setError(null);
    setStudentsError(null);
    setAssessmentsError(null);
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStudentsError(null);
    api<StudentLite[]>('/students')
      .then((rows) => {
        if (!cancelled) setStudents(rows);
      })
      .catch((e) => {
        if (!cancelled) setStudentsError((e as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, studentsReloadKey]);

  useEffect(() => {
    if (!open || !studentId) {
      setAssessments([]);
      setAssessmentId('');
      return;
    }
    let cancelled = false;
    setAssessmentsError(null);
    api<AdminAssessment[]>(`/finance/assessments?studentId=${encodeURIComponent(studentId)}`)
      .then((rows) => {
        if (!cancelled) {
          setAssessments(rows);
          // A reissue re-links to the original charge when it still exists.
          setAssessmentId(
            reissue?.assessmentId && rows.some((a) => a.id === reissue.assessmentId)
              ? reissue.assessmentId
              : '',
          );
        }
      })
      .catch((e) => {
        if (!cancelled) setAssessmentsError((e as Error).message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, studentId, assessmentsReloadKey]);

  const selectedStudent = students.find((s) => s.id === studentId) ?? null;

  function chooseAssessment(id: string) {
    setAssessmentId(id);
    const a = assessments.find((x) => x.id === id);
    if (a) setAmount(String(outstandingOf(a)));
  }

  const selectedAssessment = assessments.find((x) => x.id === assessmentId) ?? null;
  const numericAmount = Number(amount);
  const overBalance =
    !!selectedAssessment &&
    Number.isFinite(numericAmount) &&
    numericAmount > outstandingOf(selectedAssessment) + 0.005;

  async function submit() {
    if (!studentId) {
      setError('Select a student.');
      return;
    }
    const numeric = Number(amount);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payment = await api<RecordedPayment>('/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          assessmentId: assessmentId || undefined,
          amount: numeric,
          method,
          reference: reference || undefined,
          note: note || undefined,
          // An amount above the balance is refused unless declared an advance —
          // the API's guard against a mistyped peso figure settling money early.
          allowOverpayment: advance || undefined,
          // Reissue (H5): links this receipt to the voided one it replaces.
          reissueOfId: reissue?.paymentId || undefined,
        }),
      });
      onRecorded(
        payment,
        selectedStudent
          ? `${selectedStudent.person.firstName} ${selectedStudent.person.lastName}`
          : 'Student',
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={reissue ? 'Record replacement payment' : 'Record payment'}
      sub={
        reissue
          ? `Re-issues ${orLabel(reissue.orNumber)} — the voided receipt stays on file`
          : 'Issues the next OR number for this campus'
      }
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {reissue ? 'Record replacement' : 'Record payment'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Student" required>
          <Select
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            disabled={!!reissue}
            required
          >
            <option value="">Select a student…</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.person.lastName}, {s.person.firstName}
                {s.lrn ? ` — ${s.lrn}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        {studentsError && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ErrorNote>{studentsError}</ErrorNote>
            <Button variant="secondary" size="sm" onClick={() => setStudentsReloadKey((key) => key + 1)}>
              Retry student list
            </Button>
          </div>
        )}

        <Field label="Fee charge" hint="Link the payment to a fee charge, or leave unlinked.">
          <Select
            value={assessmentId}
            onChange={(e) => chooseAssessment(e.target.value)}
            disabled={!studentId}
          >
            <option value="">Unlinked</option>
            {assessments.map((a) => (
              <option key={a.id} value={a.id}>
                SY {a.academicYearCode ?? '—'} · balance {formatPeso(outstandingOf(a))}
              </option>
            ))}
          </Select>
        </Field>
        {assessmentsError && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ErrorNote>{assessmentsError}</ErrorNote>
            <Button variant="secondary" size="sm" onClick={() => setAssessmentsReloadKey((key) => key + 1)}>
              Retry fee charges
            </Button>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Amount"
            required
            error={
              overBalance && !advance
                ? 'More than the outstanding balance — declare it an advance if deliberate.'
                : undefined
            }
          >
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
          <Field label="Method" required>
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {methodLabel(m)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Reference" hint="GCash/Maya ref no. or bank slip no.">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>

        {overBalance && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-warning/25 bg-warning/5 px-4 py-3">
            <input
              type="checkbox"
              checked={advance}
              onChange={(e) => setAdvance(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-hairline accent-[#0071e3]"
            />
            <span>
              <span className="block text-[13px] font-medium text-ink">
                Record as advance payment
              </span>
              <span className="mt-0.5 block text-[12px] text-ink-2">
                The amount exceeds the outstanding balance. Tick only when the family is
                deliberately paying ahead — the extra posts as credit against their account.
              </span>
            </span>
          </label>
        )}

        <Field label="Note">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
