'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { feeCategoryLabel } from '@/components/finance/status';
import type { FeeItem } from '@/components/finance/types';

const CATEGORIES = ['TUITION', 'MISC', 'LAB', 'OTHER'] as const;

export function FeeItemModal({
  open,
  onClose,
  item,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  item?: FeeItem | null;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>('TUITION');
  const [gradeLevel, setGradeLevel] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? '');
    setAmount(item ? String(item.amount) : '');
    setCategory(item?.category ?? 'TUITION');
    setGradeLevel(item?.gradeLevel ?? '');
    setActive(item?.active ?? true);
    setError(null);
    setBusy(false);
  }, [open, item]);

  async function submit() {
    if (!name.trim()) {
      setError('Enter a fee name.');
      return;
    }
    const numeric = Number(amount);
    if (!Number.isFinite(numeric) || numeric < 0) {
      setError('Enter a valid amount.');
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      name: name.trim(),
      amount: numeric,
      category,
      gradeLevel: gradeLevel.trim() || null,
      active,
    };
    try {
      if (item) {
        await api<FeeItem>(`/finance/fee-items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await api<FeeItem>('/finance/fee-items', {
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
      title={item ? 'Edit fee item' : 'New fee item'}
      sub={item ? item.name : 'Adds to this campus fee structure'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {item ? 'Save changes' : 'Create fee item'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Tuition — Grade 7"
            required
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount" required>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="tabular-nums"
              required
            />
          </Field>
          <Field label="Category" required>
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {feeCategoryLabel(c)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Grade level" hint="Leave blank to apply to every grade level on this campus.">
          <Input
            value={gradeLevel}
            onChange={(e) => setGradeLevel(e.target.value)}
            placeholder="e.g. G7, G11, 1st Year"
          />
        </Field>

        <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
          <div>
            <p className="text-[14px] font-medium text-ink">Active</p>
            <p className="text-[12px] text-ink-2">Inactive items are hidden from new fee charges.</p>
          </div>
          <Toggle checked={active} onChange={setActive} label="Active" />
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
