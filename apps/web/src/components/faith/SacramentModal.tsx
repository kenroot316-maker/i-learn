'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { sacramentLabel, SACRAMENT_TYPES } from '@/components/faith/status';
import type { SacramentRecord } from '@/components/faith/types';
import type { StudentLite } from '@/components/finance/types';

/** Create/edit a sacramental record. Student is fixed once the record exists. */
export function SacramentModal({
  open,
  onClose,
  record,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  record?: SacramentRecord | null;
  onSaved: () => void;
}) {
  const [students, setStudents] = useState<StudentLite[]>([]);
  const [studentId, setStudentId] = useState('');
  const [type, setType] = useState<string>('BAPTISM');
  const [churchName, setChurchName] = useState('');
  const [date, setDate] = useState('');
  const [officiant, setOfficiant] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStudentId(record?.studentId ?? '');
    setType(record?.type ?? 'BAPTISM');
    setChurchName(record?.churchName ?? '');
    setDate(record?.date ? record.date.slice(0, 10) : '');
    setOfficiant(record?.officiant ?? '');
    setNotes(record?.notes ?? '');
    setError(null);
    setBusy(false);
    if (!record) {
      api<StudentLite[]>('/students')
        .then(setStudents)
        .catch((e) => setError((e as Error).message));
    }
  }, [open, record]);

  async function submit() {
    if (!record && !studentId) {
      setError('Select a student.');
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      type,
      churchName: churchName.trim() || undefined,
      date: date || undefined,
      officiant: officiant.trim() || undefined,
      notes: notes.trim() || undefined,
    };
    try {
      if (record) {
        await api(`/faith/sacraments/${record.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await api('/faith/sacraments', {
          method: 'POST',
          body: JSON.stringify({ ...body, studentId }),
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

  const studentName = record
    ? `${record.student.person.firstName} ${record.student.person.lastName}`
    : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={record ? 'Edit sacramental record' : 'Record sacrament'}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {record ? 'Save changes' : 'Record sacrament'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {record ? (
          <Field label="Student">
            <Input value={studentName ?? ''} disabled />
          </Field>
        ) : (
          <Field label="Student" required>
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
              <option value="">Select a student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.person.lastName}, {s.person.firstName}
                  {s.lrn ? ` — ${s.lrn}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <Field label="Sacrament" required>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {SACRAMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {sacramentLabel(t)}
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Church">
            <Input
              value={churchName}
              onChange={(e) => setChurchName(e.target.value)}
              placeholder="e.g. San Roque Parish"
            />
          </Field>
        </div>

        <Field label="Officiant">
          <Input
            value={officiant}
            onChange={(e) => setOfficiant(e.target.value)}
            placeholder="e.g. Fr. Antonio Cruz"
          />
        </Field>

        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
