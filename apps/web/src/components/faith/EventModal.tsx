'use client';

import { useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { eventKindLabel, EVENT_KINDS } from '@/components/faith/status';
import type { FormationEvent } from '@/components/faith/types';

/** ISO string → value usable by <input type="datetime-local">. */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}`;
}

/** Create/edit a formation event (retreat, recollection, mass, talk, service). */
export function EventModal({
  open,
  onClose,
  event,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  event?: FormationEvent | null;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<string>('RETREAT');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(event?.title ?? '');
    setKind(event?.kind ?? 'RETREAT');
    setStartsAt(toLocalInput(event?.startsAt));
    setEndsAt(toLocalInput(event?.endsAt));
    setLocation(event?.location ?? '');
    setDescription(event?.description ?? '');
    setError(null);
    setBusy(false);
  }, [open, event]);

  async function submit() {
    if (!title.trim()) {
      setError('A title is required.');
      return;
    }
    if (!startsAt) {
      setError('A start date and time is required.');
      return;
    }
    if (endsAt && new Date(endsAt) < new Date(startsAt)) {
      setError('The end time cannot be before the start time.');
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      title: title.trim(),
      kind,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: endsAt ? new Date(endsAt).toISOString() : undefined,
      location: location.trim() || undefined,
      description: description.trim() || undefined,
    };
    try {
      if (event) {
        await api(`/faith/events/${event.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await api('/faith/events', { method: 'POST', body: JSON.stringify(body) });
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
      title={event ? 'Edit event' : 'New formation event'}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {event ? 'Save changes' : 'Create event'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Title" required>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Grade 10 Recollection"
            required
          />
        </Field>

        <Field label="Kind" required>
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            {EVENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {eventKindLabel(k)}
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" required>
            <Input
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              required
            />
          </Field>
          <Field label="Ends">
            <Input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </Field>
        </div>

        <Field label="Location">
          <Input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Sacred Heart Chapel"
          />
        </Field>

        <Field label="Description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
