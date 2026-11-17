'use client';

import { useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Badge, Button, Card, Spinner, cn } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { formatMB, prepareDocumentFile } from '../_lib/downscale';
import type { DocumentStatus, DocumentView, RequirementMode } from '../_lib/types';

/**
 * The document checklist — one component, two callers.
 *
 * The wizard renders it before submit (a draft token is the credential); the
 * status page renders it after (a tracking code is). They must not diverge: the
 * family sees the same list, in the same order, with the same wording, on the
 * screen where they first answer it and on the screen they come back to. So the
 * *rendering* lives here and the *transport* is injected — `onUpload` and
 * `onDefer` are the only things the callers supply, and they differ only in
 * which credential they carry.
 *
 * The load-bearing rule of this module is enforced here and nowhere else: a
 * `SCHOOL_REQUESTS` requirement — SF10 / Form 137 — renders with **no upload slot
 * and no control of any kind**. DepEd Order No. 54, s. 2016 requires the
 * permanent record to move school-to-school through the LIS and forbids a
 * parent or guardian hand-carrying it. If a future change gives this branch an
 * `<input type="file">`, the family is being asked to do the one thing the order
 * prohibits, and the module's central regulatory claim is broken. The branch
 * below is deliberately the shortest one in the file.
 */

const STATUS_META: Record<
  DocumentStatus,
  { label: string; tone: 'gray' | 'green' | 'amber' | 'blue' | 'red' }
> = {
  EXPECTED: { label: 'Still needed', tone: 'gray' },
  UPLOADED: { label: 'Received', tone: 'green' },
  REJECTED: { label: 'Needs another look', tone: 'red' },
  DEFERRED: { label: "You'll bring it", tone: 'amber' },
  REQUESTED: { label: 'School will request', tone: 'blue' },
  WAIVED: { label: 'Not required', tone: 'gray' },
};

/** The status a requirement takes before anything has happened to it. */
export function defaultStatus(mode: RequirementMode): DocumentStatus {
  if (mode === 'DECLARE') return 'WAIVED'; // ticked on the form; never materialises as a row
  if (mode === 'SCHOOL_REQUESTS') return 'REQUESTED';
  return 'EXPECTED';
}

const MODE_ICON: Record<RequirementMode, IconName> = {
  UPLOAD: 'upload',
  DECLARE: 'clipboardCheck',
  SCHOOL_REQUESTS: 'building',
};

export interface DocumentChecklistProps {
  items: DocumentView[];
  /** Codes with a request in flight, so the right row shows the spinner. */
  busyCode?: string | null;
  onUpload?: (code: string, file: File) => Promise<void>;
  onDefer?: (code: string) => Promise<void>;
  /** Registry mode: no controls, just the list and its states. */
  readOnly?: boolean;
}

export function DocumentChecklist({
  items,
  busyCode = null,
  onUpload,
  onDefer,
  readOnly = false,
}: DocumentChecklistProps) {
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-hairline bg-surface/60 px-4 py-3.5 text-[13px] text-ink-2">
        Nothing to prepare yet — the checklist appears once a level is chosen.
      </p>
    );
  }

  const required = items.filter((item) => item.required && item.mode === 'UPLOAD');
  const outstanding = required.filter(
    (item) => !['UPLOADED', 'DEFERRED', 'WAIVED'].includes(item.status),
  ).length;

  return (
    <div className="space-y-3">
      {outstanding > 0 && !readOnly && (
        <p className="text-[13px] leading-relaxed text-ink-2">
          {outstanding === 1
            ? 'One required document is still outstanding. Upload the photo, or tell us you will bring it and enrol conditionally.'
            : `${outstanding} required documents are still outstanding. Upload each one, or tell us you will bring it and enrol conditionally.`}
        </p>
      )}
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.code}>
            <DocumentRow
              item={item}
              busy={busyCode === item.code}
              disabled={busyCode !== null && busyCode !== item.code}
              onUpload={onUpload}
              onDefer={onDefer}
              readOnly={readOnly}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function DocumentRow({
  item,
  busy,
  disabled,
  onUpload,
  onDefer,
  readOnly,
}: {
  item: DocumentView;
  busy: boolean;
  disabled: boolean;
  onUpload?: (code: string, file: File) => Promise<void>;
  onDefer?: (code: string) => Promise<void>;
  readOnly: boolean;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const meta = STATUS_META[item.status];

  async function pick(file: File) {
    if (!onUpload) return;
    setError(null);
    setNote(null);
    const prepared = await prepareDocumentFile(file);
    if (!prepared.ok) {
      setError(prepared.message);
      return;
    }
    if (prepared.shrunkFrom !== null) {
      // Say it out loud rather than silently altering a family's document.
      setNote(`That photo was ${formatMB(prepared.shrunkFrom)} — we shrank it for you. It stays readable.`);
    }
    try {
      await onUpload(item.code, prepared.file);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The upload did not go through. Please try again.');
    }
  }

  async function defer() {
    if (!onDefer) return;
    setError(null);
    try {
      await onDefer(item.code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not save that. Please try again.');
    }
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
          <Icon name={MODE_ICON[item.mode]} className="h-[18px] w-[18px]" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[15px] font-medium text-ink">{item.label}</h3>
            {item.required && <Badge tone="gray">Needed</Badge>}
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </div>

          {item.description && (
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{item.description}</p>
          )}
          {item.guidance && (
            <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{item.guidance}</p>
          )}

          {item.reviewerNote && (
            <p className="mt-2.5 rounded-xl border border-hairline bg-surface/60 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink-2">
              <span className="font-medium text-ink">From the registrar: </span>
              {item.reviewerNote}
            </p>
          )}

          {/* ── SCHOOL_REQUESTS: no upload slot, ever. DO 54, s. 2016. ───────── */}
          {item.mode === 'SCHOOL_REQUESTS' ? (
            <p className="mt-2.5 flex items-start gap-2 text-[13px] leading-relaxed text-ink-2">
              <Icon name="building" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              <span className="min-w-0">
                We will request this directly from your previous school. You do not need to bring it
                — the permanent record moves from school to school, and DepEd does not allow a
                parent or guardian to hand-carry it.
              </span>
            </p>
          ) : item.mode === 'DECLARE' ? (
            <DeclareLine item={item} readOnly={readOnly} />
          ) : (
            /* ── UPLOAD: the only branch with a file control ──────────────────── */
            <div className="mt-3 space-y-2.5">
              {item.status === 'UPLOADED' && item.fileName && (
                <p className="flex items-start gap-2 text-[13px] text-ink-2">
                  <Icon name="paperclip" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
                  <span className="min-w-0 break-all">{item.fileName}</span>
                </p>
              )}
              {item.status === 'DEFERRED' && (
                <p className="text-[13px] leading-relaxed text-ink-2">
                  {item.deferredUntil
                    ? `You will bring this by ${formatDate(item.deferredUntil)}. You can still enrol — the school records this as a document you owe.`
                    : 'You will bring this later. You can still enrol — the school records this as a document you owe.'}
                </p>
              )}

              {!readOnly && (onUpload || onDefer) && (
                <div className="flex flex-wrap items-center gap-2">
                  {onUpload && (
                    <FilePicker
                      label={item.status === 'UPLOADED' ? 'Replace' : undefined}
                      busy={busy}
                      disabled={disabled}
                      onFile={(file) => void pick(file)}
                    />
                  )}
                  {onDefer &&
                    (item.status === 'DEFERRED' ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled || busy}
                        onClick={() => void defer()}
                      >
                        I don&rsquo;t have it yet
                      </Button>
                    ))}
                  {busy && <Spinner className="h-4 w-4 text-ink-3" />}
                </div>
              )}

              {!readOnly && (
                <p className="text-[12px] leading-relaxed text-ink-3">
                  A photo or a scan is fine. Files up to 5 MB — we can shrink a large photo for you.
                </p>
              )}
            </div>
          )}

          {note && <p className="mt-2 text-[12px] leading-relaxed text-ink-3">{note}</p>}
          {error && <p className="mt-2 text-[13px] leading-relaxed text-danger">{error}</p>}
        </div>
      </div>
    </Card>
  );
}

/**
 * A `DECLARE` item is presented on site — a 2x2 photo, a physical report card a
 * clerk checks. Nothing crosses the wire, so the tick is local state and the
 * server never learns about it. (The API's `declareDocument` exists for a
 * caller that wants the tick recorded; the form does not need it, and not
 * calling it keeps a checkbox from being a network dependency.)
 */
function DeclareLine({ item, readOnly }: { item: DocumentView; readOnly: boolean }) {
  const [ticked, setTicked] = useState(false);
  return (
    <div className="mt-3">
      <p className="text-[13px] leading-relaxed text-ink-2">
        Bring this on enrolment day — it is checked at the counter, not uploaded here.
      </p>
      {!readOnly && (
        <button
          type="button"
          role="checkbox"
          aria-checked={ticked}
          onClick={() => setTicked((t) => !t)}
          className="mt-2.5 inline-flex items-center gap-2.5 rounded-xl border border-hairline bg-white px-3.5 py-2 text-left transition-colors hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <span
            aria-hidden="true"
            className={cn(
              'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors',
              ticked ? 'border-ink bg-ink text-white' : 'border-hairline bg-white',
            )}
          >
            {ticked && <Icon name="check" className="h-3 w-3" />}
          </span>
          <span className="text-[13px] font-medium text-ink">
            {ticked ? 'Ready to bring' : 'I have this ready'}
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * The file control.
 *
 * A `<button>` that clicks a `display:none` `<input type="file">`, never a bare
 * file input. A native file widget sizes itself to the widest filename it is
 * ever given and refuses to shrink below it — the ordinary way a mobile form
 * acquires a horizontal scrollbar. `hidden` (not `sr-only`) matters too:
 * `sr-only` is `position: absolute`, and an absolutely-positioned box escapes an
 * ancestor's `overflow` clip, which is the bug `TableWrap` documents at length.
 */
function FilePicker({
  label = 'Choose a file',
  busy,
  disabled,
  onFile,
}: {
  label?: string;
  busy: boolean;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        className="hidden"
        accept="image/*,application/pdf"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset so choosing the same file twice fires `change` the second time.
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
      <Button
        type="button"
        variant={label === undefined ? 'primary' : 'secondary'}
        size="sm"
        loading={busy}
        disabled={disabled}
        onClick={() => ref.current?.click()}
      >
        {!busy && <Icon name="camera" className="h-3.5 w-3.5" />}
        {label ?? 'Take a photo or choose a file'}
      </Button>
    </>
  );
}
