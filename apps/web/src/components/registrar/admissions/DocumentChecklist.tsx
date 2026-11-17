'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  IconButton,
  Menu,
  Modal,
  Textarea,
} from '@/components/ui';
import {
  SCHOOL_REQUESTS_HINT,
  documentCounts,
  documentStatusLabel,
  documentStatusTone,
  formatFileSize,
  modeLabel,
  type ChecklistItem,
} from './types';

/**
 * The desk's per-document verdicts (Grok H7) — the statuses only a registrar
 * may set, and only through POST /admissions/applications/:id/documents/:id/status.
 *
 * CLIENT MIRROR of `DOCUMENT_STATUS_TRANSITIONS` in
 * `apps/api/src/modules/admissions/admissions.levels.ts`. The server is the
 * authority — an illegal transition is a 409 there — but the menu is built from
 * the same map so the desk is never offered a button the API would refuse, and
 * the two are unit-tested against each other's shape in the API suite.
 *
 *   UPLOADED → REJECTED | WAIVED | EXPECTED   (the three verdicts on a file)
 *   EXPECTED / REQUESTED / DEFERRED / REJECTED / WAIVED → UPLOADED   (mark received)
 *   REJECTED / WAIVED → EXPECTED              (undo a mistaken verdict)
 *
 * What the menu deliberately does NOT offer: DEFERRED (that is the FAMILY's own
 * act — the desk can only mark a deferred item received when the paper arrives)
 * and any verdict on a DECLARE / SCHOOL_REQUESTS line (a ticked declaration and
 * a school-to-school record are not the desk's to grade; the setter 400s there).
 */
const DESK_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  UPLOADED: ['REJECTED', 'WAIVED', 'EXPECTED'],
  EXPECTED: ['UPLOADED'],
  REQUESTED: ['UPLOADED'],
  DEFERRED: ['UPLOADED'],
  REJECTED: ['UPLOADED', 'EXPECTED'],
  WAIVED: ['UPLOADED', 'EXPECTED'],
};

function canSetStatus(from: string, to: string): boolean {
  return (DESK_TRANSITIONS[from] ?? []).includes(to);
}

/** The four statuses the desk endpoint accepts. */
export type DocumentStatusAction = 'UPLOADED' | 'REJECTED' | 'WAIVED' | 'EXPECTED';

/**
 * The overdue flag (H7): a REQUESTED document whose deadline — the
 * `deferredUntil` a REQUEST_DOCS decision promised the family — has passed.
 * Same formula the API applies when it stamps `isOverdue` on the payload; the
 * local copy only covers a payload that arrived without the stamp, so a stale
 * client can never hide an overdue item behind a missing field.
 */
function isOverdueItem(doc: ChecklistItem): boolean {
  if (doc.status !== 'REQUESTED' || !doc.deferredUntil) return false;
  const until = new Date(doc.deferredUntil).getTime();
  return Number.isFinite(until) && until < Date.now();
}

/**
 * A signed `documentUrl` is served by the API and may arrive relative; normalise
 * it for an `<a href>`. Mirrors `mediaUrl()` in `lib/api.ts` but tolerates
 * a URL that is already absolute, which the media helper does not.
 */
export function documentHref(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  // Same relative default as `mediaUrl()` in `lib/api.ts`: with
  // NEXT_PUBLIC_API_URL=/v1 the signed URL stays same-origin and the Next
  // rewrite (API_PROXY_TARGET) forwards it to the API.
  const API = process.env.NEXT_PUBLIC_API_URL ?? '/v1';
  const origin = API.replace(/\/v1$/, '');
  return url.startsWith('/v1/') ? `${origin}${url}` : `${API}${url}`;
}

/** "Deferred until 12 Nov 2026" / "Needed by …" — one date, one sentence. */
function dateSentence(iso: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * The applicant's document checklist, as the registrar reads it — now with the
 * desk's per-document verdict menu (Grok H7).
 *
 * Every line is a ROW, including the ones with nothing behind them: the schema
 * materialises an `ApplicationDocument` per applicable requirement so a missing
 * document is visible rather than inferred (schema.prisma, `ApplicantDocumentStatus`).
 * This component therefore never hides an EXPECTED line — a blank slot is the
 * information.
 *
 * The one rule it must not break: a `SCHOOL_REQUESTS` line shows no upload and
 * nothing the registrar could attach on the family's behalf. Under DepEd DO 54,
 * s. 2016 the permanent record moves school-to-school through the LIS and the
 * family may not hand-carry it, so the honest state here is "the school requests
 * this" — see `SCHOOL_REQUESTS_HINT`.
 *
 * THE VERDICT MENU is presentational on purpose: the component offers only the
 * transitions the API's map allows and hands the call up through
 * `onStatusChange`. The parent owns the endpoint, the error band, and the
 * reload; the one dialog here (reject) exists because a rejection REQUIRES a
 * note the family reads verbatim, and the note belongs next to the document it
 * condemns.
 */
export function DocumentChecklist({
  documents,
  loading,
  busyDocumentId,
  onStatusChange,
}: {
  documents: ChecklistItem[];
  loading?: boolean;
  /** The row a status call is in flight for — its menu is disabled meanwhile. */
  busyDocumentId?: string | null;
  /** Wire the desk endpoint here; omitted, the rows render without menus. */
  onStatusChange?: (
    doc: ChecklistItem,
    status: DocumentStatusAction,
    note?: string,
  ) => Promise<void>;
}) {
  const counts = documentCounts(documents);
  const overdueCount = documents.filter(isOverdueItem).length;

  return (
    <Card>
      <CardHeader
        title="Document checklist"
        sub={
          documents.length === 0
            ? 'Generated from the requirements for this level and applicant type.'
            : `${counts.received} of ${counts.total} in hand${
                counts.outstanding > 0
                  ? ` · ${counts.outstanding} still required`
                  : ' · nothing outstanding'
              }${overdueCount > 0 ? ` · ${overdueCount} overdue` : ''}`
        }
      />
      {documents.length === 0 ? (
        <div className="px-5 pb-5 text-[13px] text-ink-2">
          {loading
            ? 'Loading the checklist…'
            : 'No checklist rows were returned for this application.'}
        </div>
      ) : (
        <ul>
          {documents.map((doc) => (
            <ChecklistRow
              key={doc.id ?? doc.code}
              doc={doc}
              busy={!!busyDocumentId && busyDocumentId === (doc.id ?? doc.requirementId)}
              onStatusChange={onStatusChange}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ChecklistRow({
  doc,
  busy,
  onStatusChange,
}: {
  doc: ChecklistItem;
  busy: boolean;
  onStatusChange?: (
    doc: ChecklistItem,
    status: DocumentStatusAction,
    note?: string,
  ) => Promise<void>;
}) {
  const [rejectOpen, setRejectOpen] = useState(false);

  const deferred = doc.status === 'DEFERRED' && doc.deferredUntil;
  const requested = doc.status === 'REQUESTED';
  const overdue = isOverdueItem(doc);
  const hasFile = Boolean(doc.documentUrl);
  // The verdict menu exists for UPLOAD lines only — a DECLARE tick and a
  // SCHOOL_REQUESTS record have no file for the desk to judge (the endpoint
  // answers 400 for them, so the menu never offers the mistake).
  const actionable = !!onStatusChange && doc.mode === 'UPLOAD';

  const menuItems: Array<{
    label: string;
    icon?: 'check' | 'x' | 'shield' | 'refresh';
    danger?: boolean;
    run: () => void;
  }> = [];
  if (actionable) {
    if (canSetStatus(doc.status, 'UPLOADED')) {
      menuItems.push({
        label: 'Mark received',
        icon: 'check',
        run: () => void onStatusChange?.(doc, 'UPLOADED'),
      });
    }
    if (canSetStatus(doc.status, 'REJECTED')) {
      menuItems.push({
        label: 'Reject with note…',
        icon: 'x',
        danger: true,
        run: () => setRejectOpen(true),
      });
    }
    if (canSetStatus(doc.status, 'WAIVED')) {
      menuItems.push({
        label: 'Waive requirement',
        icon: 'shield',
        run: () => void onStatusChange?.(doc, 'WAIVED'),
      });
    }
    if (canSetStatus(doc.status, 'EXPECTED')) {
      menuItems.push({
        label: doc.status === 'UPLOADED' ? 'Reset to not received' : 'Clear verdict',
        icon: 'refresh',
        run: () => void onStatusChange?.(doc, 'EXPECTED'),
      });
    }
  }

  return (
    <li className="border-t border-hairline px-5 py-4 first:border-t-0">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-ink">
            {doc.label}
            {doc.required && <span className="ml-0.5 text-danger">*</span>}
          </p>
          {doc.description && <p className="mt-0.5 text-[12px] text-ink-3">{doc.description}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Badge tone="gray">{modeLabel(doc.mode)}</Badge>
          <Badge tone={documentStatusTone(doc.status)}>
            {documentStatusLabel(doc.status)}
          </Badge>
          {overdue && (
            // H7 — the follow-up flag: requested, promised by a date, past it.
            <Badge tone="red">Overdue</Badge>
          )}
          {menuItems.length > 0 && (
            <Menu
              items={menuItems.map((item) => ({
                label: item.label,
                icon: item.icon,
                danger: item.danger,
                onSelect: item.run,
              }))}
            >
              <IconButton
                icon="moreVertical"
                label={`Document actions for ${doc.label}`}
                disabled={busy}
                className="h-7 w-7"
              />
            </Menu>
          )}
        </div>
      </div>

      {doc.mode === 'SCHOOL_REQUESTS' && (
        <p className="mt-2.5 flex items-start gap-2 text-[12px] text-ink-2">
          <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
          <span>{SCHOOL_REQUESTS_HINT}</span>
        </p>
      )}

      {hasFile && (
        <a
          href={documentHref(doc.documentUrl as string)}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2.5 inline-flex max-w-full items-center gap-2 rounded-lg border border-hairline px-3 py-1.5 text-[12.5px] text-ink transition-colors duration-apple ease-apple hover:bg-surface"
        >
          <Icon name="paperclip" className="h-3.5 w-3.5 shrink-0 text-ink-3" />
          <span className="truncate">{doc.filename ?? 'Download document'}</span>
          {doc.byteSize !== null && (
            <span className="shrink-0 text-ink-3">{formatFileSize(doc.byteSize)}</span>
          )}
          <Icon name="download" className="h-3.5 w-3.5 shrink-0 text-ink-3" />
        </a>
      )}

      {deferred && (
        <p className="mt-2.5 flex items-center gap-2 text-[12px] text-ink-2">
          <Icon name="clock" className="h-3.5 w-3.5 shrink-0 text-ink-3" />
          The family deferred this until {dateSentence(doc.deferredUntil)}.
        </p>
      )}

      {requested && (
        <p
          className={`mt-2.5 flex items-center gap-2 text-[12px] ${overdue ? 'text-danger' : 'text-warning'}`}
        >
          <Icon name="alertCircle" className="h-3.5 w-3.5 shrink-0" />
          {overdue
            ? `Requested from the family — needed by ${dateSentence(doc.deferredUntil)}; the deadline has passed.`
            : `Requested from the family${doc.deferredUntil ? ` — needed by ${dateSentence(doc.deferredUntil)}` : ''}.`}
        </p>
      )}

      {busy && (
        <p className="mt-2.5 text-[12px] text-ink-3">Recording the verdict…</p>
      )}

      {/* The examiner's note (reviewerNote) — set by Reject with note / Waive,
          shown to the FAMILY verbatim on the status page, and echoed here so
          the next person at the desk reads the same words. */}
      {doc.reviewerNote && (
        <p className="mt-2.5 rounded-lg bg-surface/70 px-3 py-2 text-[12px] text-ink-2">
          <span className="font-medium text-ink">Note to the family: </span>
          {doc.reviewerNote}
        </p>
      )}

      <RejectDialog
        doc={doc}
        open={rejectOpen}
        busy={busy}
        onClose={() => setRejectOpen(false)}
        onConfirm={async (note) => {
          await onStatusChange?.(doc, 'REJECTED', note);
        }}
      />
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* Reject with note                                                           */
/* -------------------------------------------------------------------------- */

/**
 * A rejection without words is a door closed without a word — the API refuses
 * one (400) for the same reason this dialog refuses to send an empty note: the
 * family sees it verbatim on their status page.
 */
function RejectDialog({
  doc,
  open,
  busy,
  onClose,
  onConfirm,
}: {
  doc: ChecklistItem;
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (submitting) return;
    setNote('');
    setError(null);
    onClose();
  }

  async function confirm() {
    const trimmed = note.trim();
    if (!trimmed) {
      setError('A note is required — the family sees this word for word.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(trimmed);
      setNote('');
      onClose();
    } catch (e) {
      // The parent surfaces the API's message on its own error band; the dialog
      // stays open with the note intact so the words are not lost to a 409.
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Reject document"
      sub={`${doc.label} — the note is shown to the family verbatim.`}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={submitting || busy}
            onClick={() => void confirm()}
          >
            Reject document
          </Button>
        </>
      }
    >
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={4}
        maxLength={1000}
        placeholder="e.g. The scan is unreadable — please re-upload a clear copy of the report card."
        aria-label="Reason shown to the family"
      />
      {error && <p className="mt-2 text-[12.5px] text-danger">{error}</p>}
      <p className="mt-2 text-[12px] text-ink-3">
        The document moves to Rejected; the family can re-upload and the desk marks it received
        when the corrected copy arrives.
      </p>
    </Modal>
  );
}
