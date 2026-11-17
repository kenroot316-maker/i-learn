'use client';

import { FormEvent, useState } from 'react';
import {
  Button,
  cn,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
  Tabs,
  Textarea,
  Toggle,
} from '@/components/ui';
import { Icon } from '@/components/icons';
import { api } from '@/lib/api';
import {
  ROLE_OPTIONS,
  type AnnouncementRow,
} from '@/components/admin/shared';

/**
 * Compose + publish an announcement — POST /announcements — or, in the
 * "Class suspension" mode, the typhoon broadcast — POST /announcements/suspension.
 * SUPER_ADMIN may publish network-wide or to a campus; CAMPUS_ADMIN is pinned
 * to their own campus (the API forces this as well).
 *
 * Delivery honesty: a suspension notice appears in all school portals — this
 * composer never claims an SMS or email was sent, because no such channel exists.
 */

type ComposerMode = 'notice' | 'suspension';

const SUSPENSION_API_ERROR = 'A suspension notice for this date already exists.';

export function AnnouncementComposerModal({
  open,
  onClose,
  onPublished,
  campuses,
  callerRole,
  activeCampusId,
}: {
  open: boolean;
  onClose: () => void;
  onPublished: (row: AnnouncementRow) => void;
  campuses: { id: string; name: string }[];
  callerRole: string;
  activeCampusId: string | null;
}) {
  const isSuperAdmin = callerRole === 'SUPER_ADMIN';

  const [mode, setMode] = useState<ComposerMode>('notice');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<string[]>(['ALL']);
  const [scopeCampusId, setScopeCampusId] = useState(''); // '' = network-wide
  const [pinned, setPinned] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);

  function reset() {
    setTitle('');
    setBody('');
    setAudience(['ALL']);
    setScopeCampusId('');
    setPinned(false);
    setDate('');
    setReason('');
    setError(null);
    setErrorHint(null);
  }

  function switchMode(next: ComposerMode) {
    if (next === mode) return;
    reset();
    setMode(next);
  }

  function toggleAll() {
    setAudience((prev) => (prev.includes('ALL') ? [] : ['ALL']));
  }

  function toggleRole(role: string) {
    setAudience((prev) => {
      const base = prev.filter((r) => r !== 'ALL');
      return base.includes(role) ? base.filter((r) => r !== role) : [...base, role];
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorHint(null);
    if (mode === 'notice' && audience.length === 0) {
      setError('Select at least one audience.');
      return;
    }
    setSaving(true);
    try {
      if (mode === 'suspension') {
        const created = await api<AnnouncementRow>('/announcements/suspension', {
          method: 'POST',
          body: JSON.stringify({
            date,
            reason: reason.trim(),
            campusId: isSuperAdmin ? scopeCampusId || null : undefined,
          }),
        });
        onPublished(created);
        reset();
        onClose();
        return;
      }
      const created = await api<AnnouncementRow>('/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          audience,
          campusId: isSuperAdmin ? scopeCampusId || null : activeCampusId,
          pinned,
        }),
      });
      onPublished(created);
      reset();
      onClose();
    } catch (err) {
      const message = (err as Error).message;
      if (/already been posted/i.test(message)) {
        setError(SUSPENSION_API_ERROR);
        setErrorHint('Review it in the announcements list — it is already showing in all school portals.');
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  const activeCampusName = campuses.find((c) => c.id === activeCampusId)?.name;
  const suspensionCampusLabel = isSuperAdmin
    ? scopeCampusId
      ? campuses.find((c) => c.id === scopeCampusId)?.name ?? 'the selected campus'
      : 'all campuses (network-wide)'
    : activeCampusName ?? 'your campus';

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) {
          reset();
          onClose();
        }
      }}
      title={mode === 'suspension' ? 'Post a class suspension notice' : 'New announcement'}
      sub={
        mode === 'suspension'
          ? 'Typhoon, flood and other emergency class suspensions.'
          : 'Publish to the network or a single campus, targeted by role.'
      }
      width="max-w-lg"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              reset();
              onClose();
            }}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" form="announcement-form" loading={saving}>
            {mode === 'suspension' ? 'Post suspension notice' : 'Publish'}
          </Button>
        </>
      }
    >
      <form id="announcement-form" onSubmit={onSubmit} className="space-y-4">
        <Tabs<ComposerMode>
          tabs={[
            { value: 'notice', label: 'Announcement' },
            { value: 'suspension', label: 'Class suspension' },
          ]}
          value={mode}
          onChange={switchMode}
          className="w-full [&>button]:flex-1"
        />

        {mode === 'notice' ? (
          <>
            <Field label="Title" required>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="First Quarter Examinations, Oct 26–30"
                required
              />
            </Field>
            <Field label="Message" required>
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="First quarter examinations for JHS and SHS run October 26–30…"
                required
              />
            </Field>

            <Field label="Scope" required>
              {isSuperAdmin ? (
                <Select value={scopeCampusId} onChange={(e) => setScopeCampusId(e.target.value)}>
                  <option value="">All campuses (network-wide)</option>
                  {campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <div className="rounded-apple border border-hairline bg-surface px-3.5 py-2.5 text-[14px] text-ink-2">
                  {activeCampusName ?? 'Your campus'}
                </div>
              )}
            </Field>

            <Field label="Audience" hint="Target specific roles, or all roles network-wide.">
              <div className="space-y-2">
                <label className="flex items-center gap-2.5 text-[14px] font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={audience.includes('ALL')}
                    onChange={toggleAll}
                    className="h-4 w-4 rounded border-hairline text-accent focus:ring-accent"
                  />
                  All roles
                </label>
                <div className="ml-6 grid grid-cols-2 gap-x-4 gap-y-2">
                  {ROLE_OPTIONS.map((o) => (
                    <label
                      key={o.value}
                      className={cn(
                        'flex items-center gap-2.5 text-[14px]',
                        audience.includes('ALL') ? 'text-ink-3' : 'text-ink',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={audience.includes('ALL') || audience.includes(o.value)}
                        disabled={audience.includes('ALL')}
                        onChange={() => toggleRole(o.value)}
                        className="h-4 w-4 rounded border-hairline text-accent focus:ring-accent disabled:opacity-40"
                      />
                      {o.label}
                    </label>
                  ))}
                </div>
              </div>
            </Field>

            <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
              <div>
                <p className="text-[14px] font-medium text-ink">Pin to top</p>
                <p className="mt-0.5 text-[12px] text-ink-3">Pinned announcements sort first.</p>
              </div>
              <Toggle checked={pinned} onChange={setPinned} label="Pin to top" />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning/5 px-4 py-3">
              <Icon name="hourglass" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p className="text-[13px] text-ink-2">
                An amber &ldquo;Classes suspended&rdquo; banner is shown to all portal users on{' '}
                {suspensionCampusLabel} until the end of the suspended day. This posts to the school
                portals — it is not sent by SMS or email.
              </p>
            </div>

            <Field label="Date" required hint="The suspended day (Philippine calendar).">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </Field>

            <Field label="Reason" required>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Tropical cyclone signal No. 3 is raised over Metro Manila and travel is unsafe…"
                required
              />
            </Field>

            {isSuperAdmin && (
              <Field label="Scope" required>
                <Select value={scopeCampusId} onChange={(e) => setScopeCampusId(e.target.value)}>
                  <option value="">All campuses (network-wide)</option>
                  {campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            <p className="text-[12px] text-ink-3">
              Every portal user on the selected scope sees the notice — no audience targeting needed.
            </p>
          </>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
        {errorHint && <p className="text-[12px] text-ink-2">{errorHint}</p>}
      </form>
    </Modal>
  );
}
