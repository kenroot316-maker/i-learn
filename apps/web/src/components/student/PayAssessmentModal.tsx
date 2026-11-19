'use client';

import { useEffect, useRef, useState } from 'react';
import { Badge, Button, ErrorNote, Field, Input, Modal, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { formatPeso } from '@/lib/format';
import { paymentLabel, paymentTone } from '@/components/student/status';
import { methodLabel } from '@/components/finance/status';
import type { FinancePayment } from '@/components/student/portal-types';

export interface PayTarget {
  id: string;
  label: string;
  balance: number;
}

type Step = 'form' | 'pending' | 'done';

/**
 * MOCK GCash/Maya payment. Creates a PENDING payment via `mockReference()`,
 * then a second call flips it to CONFIRMED — the copy never implies a real
 * charge (see DESIGN-SYSTEM §5 and SHARED-MEMORY "mock gateway").
 */
export function PayAssessmentModal({
  open,
  onClose,
  target,
  studentName,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  target: PayTarget | null;
  studentName?: string;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>('form');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'GCASH' | 'MAYA'>('GCASH');
  const [payment, setPayment] = useState<FinancePayment | null>(null);
  const [busy, setBusy] = useState(false);
  const mutationInFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep('form');
      setAmount(target ? String(target.balance) : '');
      setMethod('GCASH');
      setPayment(null);
      setError(null);
      setBusy(false);
    }
  }, [open, target]);

  if (!target) return null;
  const numericAmount = Number(amount);

  async function createPayment() {
    if (!target || mutationInFlightRef.current) return;
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (numericAmount > target.balance) {
      setError('The payment amount cannot exceed the outstanding balance.');
      return;
    }
    mutationInFlightRef.current = true;
    const submittedTargetId = target.id;
    const submittedAmount = numericAmount;
    const submittedMethod = method;
    setBusy(true);
    setError(null);
    try {
      const created = await api<FinancePayment>('/portal/me/payments', {
        method: 'POST',
        body: JSON.stringify({
          assessmentId: submittedTargetId,
          amount: submittedAmount,
          method: submittedMethod,
        }),
      });
      setPayment(created);
      setStep('pending');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusy(false);
    }
  }

  async function confirmPayment() {
    if (!payment || mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    const paymentId = payment.id;
    setBusy(true);
    setError(null);
    try {
      const confirmed = await api<FinancePayment>(`/portal/me/payments/${paymentId}/confirm`, {
        method: 'POST',
      });
      setPayment(confirmed);
      setStep('done');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mutationInFlightRef.current = false;
      setBusy(false);
    }
  }

  function closeModal() {
    if (!mutationInFlightRef.current) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title="Pay fee (demo)"
      sub={studentName ? `For ${studentName}` : target.label}
      footer={
        step === 'form' ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={createPayment} loading={busy} disabled={busy}>
              Continue
            </Button>
          </>
        ) : step === 'pending' ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Close
            </Button>
            <Button onClick={confirmPayment} loading={busy} disabled={busy}>
              Confirm payment
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Done</Button>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
          <span className="mt-0.5">Demo gateway</span>
          <span className="text-ink-2">
            No real GCash or Maya transaction is processed. This flow creates a simulated payment
            for training purposes only.
          </span>
        </div>

        {step === 'form' && (
          <>
            <Field label="Outstanding balance" hint={`${target.label} · ${formatPeso(target.balance)} due`}>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                max={target.balance}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="tabular-nums"
                required
              />
            </Field>
            <Field label="Channel">
              <Tabs
                value={method}
                onChange={(v) => setMethod(v)}
                tabs={[
                  { value: 'GCASH', label: 'GCash' },
                  { value: 'MAYA', label: 'Maya' },
                ]}
              />
            </Field>
            <p className="text-[13px] text-ink-2">
              Amount to pay <span className="font-medium text-ink tabular-nums">{formatPeso(Number.isFinite(numericAmount) ? numericAmount : 0)}</span>
            </p>
          </>
        )}

        {step === 'pending' && payment && (
          <dl className="space-y-3">
            <Row label="Simulated OR number" value={payment.orNumber} />
            <Row label="Channel" value={methodLabel(payment.method)} />
            <Row label="Amount" value={formatPeso(payment.amount)} />
            <Row label="Gateway reference" value={payment.reference ?? '—'} />
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-ink-2">Status</span>
              <Badge tone={paymentTone(payment.status)}>{paymentLabel(payment.status)}</Badge>
            </div>
            <p className="text-[13px] text-ink-2">
              Confirm to complete the simulated payment. The balance updates only after confirmation.
            </p>
          </dl>
        )}

        {step === 'done' && payment && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
              <span className="mt-0.5">Payment recorded</span>
              <span className="text-ink-2">
                A simulated payment of {formatPeso(payment.amount)} was confirmed under OR{' '}
                {payment.orNumber}.
              </span>
            </div>
            <dl className="space-y-3">
              <Row label="OR number" value={payment.orNumber} />
              <Row label="Channel" value={methodLabel(payment.method)} />
              <Row label="Reference" value={payment.reference ?? '—'} />
            </dl>
          </div>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="text-[14px] font-medium tabular-nums text-ink">{value}</dd>
    </div>
  );
}
