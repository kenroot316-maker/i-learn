'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { planCodeLabel } from '@/components/finance/status';
import {
  PAYMENT_PLAN_CODES,
  type PaymentPlan,
  type PaymentPlanCode,
} from '@/components/finance/types';

/** The suggested human name per code — applied only while the name is untouched. */
const CODE_NAME_SUGGESTIONS: Record<PaymentPlanCode, string> = {
  ANNUAL: 'Full payment',
  SEMESTRAL: 'Semestral',
  QUARTERLY: 'Quarterly',
  MONTHLY: 'Monthly (10 installments)',
};

/**
 * Creates or edits one campus payment plan (Track B §3, G2). The API
 * validates the same ranges — installmentCount ≥ 1, gapMonths ≥ 0,
 * dueDay 1–28 — and the seed shapes (ANNUAL 1/0, SEMESTRAL 2/6, QUARTERLY
 * 4/3, MONTHLY 10/1) are what the numeric fields describe.
 */
export function PaymentPlanModal({
  open,
  onClose,
  plan,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  plan?: PaymentPlan | null;
  onSaved: () => void;
}) {
  const [code, setCode] = useState<string>('MONTHLY');
  const [name, setName] = useState('');
  const [installmentCount, setInstallmentCount] = useState('');
  const [gapMonths, setGapMonths] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode(plan?.code ?? 'MONTHLY');
    setName(plan?.name ?? '');
    setInstallmentCount(plan ? String(plan.installmentCount) : '');
    setGapMonths(plan ? String(plan.gapMonths) : '');
    setDueDay(plan ? String(plan.dueDay) : '');
    setDescription(plan?.description ?? '');
    setActive(plan?.active ?? true);
    setError(null);
    setBusy(false);
  }, [open, plan]);

  function pickCode(next: string) {
    setCode(next);
    // Suggest the conventional name only while the field is blank — an
    // existing name is never silently overwritten.
    if (!name.trim()) {
      const suggestion = CODE_NAME_SUGGESTIONS[next as PaymentPlanCode];
      if (suggestion) setName(suggestion);
    }
  }

  async function submit() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a plan name.');
      return;
    }
    const count = Number(installmentCount);
    if (!Number.isInteger(count) || count < 1 || count > 24) {
      setError('Installments must be a whole number between 1 and 24.');
      return;
    }
    const gap = Number(gapMonths === '' ? '0' : gapMonths);
    if (!Number.isInteger(gap) || gap < 0 || gap > 12) {
      setError('Gap months must be a whole number between 0 and 12.');
      return;
    }
    const day = Number(dueDay);
    if (!Number.isInteger(day) || day < 1 || day > 28) {
      setError('Due day must be between 1 and 28.');
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      code,
      name: trimmedName,
      installmentCount: count,
      gapMonths: gap,
      dueDay: day,
      description: description.trim() || null,
      active,
    };
    // `code` is create-only (absent from UpdatePaymentPlanDto) — sending it on
    // PATCH would rely on the global pipe silently stripping unknown fields.
    const payload = plan
      ? (({ code: _code, ...rest }) => rest)(body)
      : body;
    try {
      if (plan) {
        await api<PaymentPlan>(`/finance/payment-plans/${plan.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await api<PaymentPlan>('/finance/payment-plans', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      onSaved();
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
      title={plan ? 'Edit payment plan' : 'New payment plan'}
      sub={
        plan
          ? `${planCodeLabel(plan.code)} · ${plan.installmentCount} installment${plan.installmentCount === 1 ? '' : 's'}`
          : 'Adds a scheme to the menu families pick at assessment time'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {plan ? 'Save changes' : 'Create plan'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" required>
            <Select value={code} onChange={(e) => pickCode(e.target.value)}>
              {PAYMENT_PLAN_CODES.map((c) => (
                <option key={c} value={c}>
                  {planCodeLabel(c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Name" required>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Monthly (10 installments)"
              required
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Installments" required hint="1 = full payment.">
            <Input
              type="number"
              min="1"
              max="24"
              step="1"
              value={installmentCount}
              onChange={(e) => setInstallmentCount(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
          <Field label="Gap months" required hint="Months between installments.">
            <Input
              type="number"
              min="0"
              max="12"
              step="1"
              value={gapMonths}
              onChange={(e) => setGapMonths(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
          <Field label="Due day" required hint="Day of month, 1–28.">
            <Input
              type="number"
              min="1"
              max="28"
              step="1"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
        </div>

        <Field label="Description" hint="Shown to the office when picking a plan.">
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Ten monthly installments, first due at enrollment"
          />
        </Field>

        <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
          <div>
            <p className="text-[14px] font-medium text-ink">Active</p>
            <p className="text-[12px] text-ink-2">
              Inactive plans stay off the picker. Changing a plan only affects NEW assessments —
              schedules already issued keep their due dates.
            </p>
          </div>
          <Toggle checked={active} onChange={setActive} label="Active" />
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
