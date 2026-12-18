'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import {
  discountAppliesToLabel,
  discountKindLabel,
  discountValueLabel,
} from '@/components/finance/status';
import type { Discount } from '@/components/finance/types';

const KINDS = ['PERCENT', 'FIXED'] as const;
const APPLIES_TO = ['TUITION', 'ALL'] as const;

/**
 * Creates or edits one campus discount definition (Track B §3, G3).
 * PERCENT comes off tuition first; FIXED amounts are how ESC grants and SHS
 * vouchers enter the system ("ESC Grant", "SHS Voucher"). Assessments snapshot
 * name + amount at issue time, so editing a definition never rewrites
 * assessments that already exist.
 */
export function DiscountModal({
  open,
  onClose,
  discount,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  discount?: Discount | null;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<string>('PERCENT');
  const [value, setValue] = useState('');
  const [appliesTo, setAppliesTo] = useState<string>('TUITION');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(discount?.name ?? '');
    setKind(discount?.kind ?? 'PERCENT');
    setValue(discount ? String(discount.value) : '');
    setAppliesTo(discount?.appliesTo ?? 'TUITION');
    setActive(discount?.active ?? true);
    setError(null);
    setBusy(false);
  }, [open, discount]);

  const parsedValue = Number(value);

  async function submit() {
    if (!name.trim()) {
      setError('Enter a discount name.');
      return;
    }
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
      setError(
        kind === 'PERCENT' ? 'Enter a percent greater than 0.' : 'Enter an amount greater than 0.',
      );
      return;
    }
    if (kind === 'PERCENT' && parsedValue > 100) {
      setError('A percent discount cannot exceed 100%.');
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      name: name.trim(),
      kind,
      value: Math.round(parsedValue * 100) / 100,
      appliesTo,
      active,
    };
    // `kind` is create-only (absent from UpdateDiscountDto) — sending it on
    // PATCH relied on the global pipe silently stripping unknown fields.
    const payload = discount
      ? (({ kind: _kind, ...rest }) => rest)(body)
      : body;
    try {
      if (discount) {
        await api<Discount>(`/finance/discounts/${discount.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await api<Discount>('/finance/discounts', {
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
      title={discount ? 'Edit discount' : 'New discount'}
      sub={
        discount
          ? `${discount.name} · ${discountValueLabel(discount.kind, discount.value)}`
          : 'Definitions assessments snapshot at issue time'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {discount ? 'Save changes' : 'Create discount'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sibling discount, ESC Grant, SHS Voucher"
            required
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Kind"
            required
            hint="PERCENT applies to tuition first. FIXED is a peso amount off — the shape of ESC / voucher grants."
          >
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {discountKindLabel(k)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={kind === 'PERCENT' ? 'Percent value' : 'Amount (₱)'}
            required
            hint={
              kind === 'PERCENT'
                ? 'Whole or decimal percent, up to 100.'
                : 'Peso amount, 2 decimals.'
            }
          >
            <Input
              type="number"
              min="0"
              step={kind === 'PERCENT' ? '0.5' : '0.01'}
              max={kind === 'PERCENT' ? '100' : undefined}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
        </div>

        <Field label="Applies to" required hint="Which fee lines the discount can come off.">
          <Select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
            {APPLIES_TO.map((a) => (
              <option key={a} value={a}>
                {discountAppliesToLabel(a)}
              </option>
            ))}
          </Select>
        </Field>

        <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
          <div>
            <p className="text-[14px] font-medium text-ink">Active</p>
            <p className="text-[12px] text-ink-2">
              Inactive discounts stay off new assessments. Assessments already issued keep the
              snapshot taken when they were created.
            </p>
          </div>
          <Toggle checked={active} onChange={setActive} label="Active" />
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
