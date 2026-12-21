'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  IconButton,
  Input,
  Modal,
  Skeleton,
  Table,
  TableWrap,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/components/admin/shared';
import {
  StudentPicker,
  directoryLabel,
  type DirectoryStudent,
} from '@/components/common/StudentPicker';

/**
 * The NFC ID-card registry (admin /admin/attendance → "ID cards" tab).
 *
 * Backed by the attendance cards endpoints — GET/POST /attendance/cards and
 * DELETE /attendance/cards/:id — which until now had NO web UI (the Android
 * gate scanner is the only consumer of their resolve side). Roles: reads ride
 * ATTENDANCE_READ, writes ATTENDANCE_OVERSIGHT (the API enforces); the issue
 * and revoke controls are offered to the registrar-desk roles only — the same
 * SA/CA/REG set every other admin-console mutation uses — so leadership and
 * HR never see a button that would 403.
 *
 * POST is an UPSERT on (campusId, cardUid): re-issuing a known card moves it
 * to the new learner and reactivates it — the modal says so, because "it
 * already exists" is the expected outcome there, not an error.
 *
 * Port adaptations (named, item #14 C14): this repo ships no ConfirmDialog and
 * no useToast primitive, so the legacy revoke dialog renders as a Modal and
 * the legacy toasts render as the console's success-note row (ErrorNote's
 * sibling idiom). StudentPicker ports verbatim; everything else — the
 * registry's shapes, states and copy — is the legacy component unchanged.
 */

/** One row of GET /attendance/cards (the service's exact select). */
interface IdCardRow {
  id: string;
  cardUid: string;
  label: string | null;
  active: boolean;
  createdAt: string;
  studentId: string;
  student: {
    person: {
      firstName: string;
      lastName: string;
    };
  };
}

/** Registrar-desk roles for the write side (SA/CA/REG — mirrors the API's
 * ATTENDANCE_OVERSIGHT ring minus leadership, which reads but never mutates). */
const CARD_WRITE_ROLES: ReadonlyArray<string> = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

export function IdCardsTab() {
  const { user, activeCampus } = useSession();
  // Tenant-scoped fetches — the chip's campus must re-arm the query or a
  // switch would keep the previous campus's cards (AdminAttendance's rule).
  const activeCampusId = activeCampus?.id ?? '';
  const canWrite = !!user?.role && (CARD_WRITE_ROLES as ReadonlyArray<string>).includes(user.role);

  const [cards, setCards] = useState<IdCardRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The legacy component toasted; this repo's idiom is the note row (the
  // EnrollmentConsole's checkCircle + dismiss-x pattern) — same information,
  // same placement, one primitive fewer.
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!activeCampusId) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const qs = debouncedQuery.trim()
        ? `?query=${encodeURIComponent(debouncedQuery.trim())}`
        : '';
      const rows = await api<IdCardRow[]>(`/attendance/cards${qs}`);
      if (requestId.current === id) setCards(Array.isArray(rows) ? rows : []);
    } catch (e) {
      if (requestId.current === id) setError((e as Error).message);
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, [activeCampusId, debouncedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  // Issue + revoke state.
  const [issueOpen, setIssueOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<IdCardRow | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function revokeCard() {
    if (!revokeTarget) return;
    setRevokeBusy(true);
    setActionError(null);
    try {
      await api<{ revoked: number }>(`/attendance/cards/${revokeTarget.id}`, {
        method: 'DELETE',
      });
      setNote(`Card ${revokeTarget.cardUid} revoked — the gate no longer resolves it.`);
      setRevokeTarget(null);
      await load();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setRevokeBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="mb-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {actionError && (
        <div className="mb-2">
          <ErrorNote>{actionError}</ErrorNote>
        </div>
      )}
      {note && (
        <div className="mb-2 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
          <IconButton
            icon="x"
            label="Dismiss note"
            onClick={() => setNote(null)}
            className="ml-auto shrink-0"
          />
        </div>
      )}

      <Card>
        <CardHeader
          title="ID cards"
          sub="The NFC card registry behind the gate scanners — one card per learner."
          action={
            canWrite ? (
              <Button onClick={() => setIssueOpen(true)} disabled={!activeCampusId}>
                <Icon name="idCard" className="h-4 w-4" />
                Issue card
              </Button>
            ) : undefined
          }
        />
        <div className="px-5 pb-4">
          <div className="relative w-full max-w-xs">
            <Icon
              name="search"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search card UID or learner name"
              aria-label="Search cards by UID or learner name"
              className="pl-9"
            />
          </div>
        </div>

        {!activeCampusId ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon="mapPin"
              title="No campus selected"
              body="Select a campus in the top-right switcher to view its card registry."
            />
          </div>
        ) : loading && cards === null ? (
          <Skeleton className="mx-5 mb-5 h-48 rounded-2xl" />
        ) : error ? null : !cards || cards.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon="idCard"
              title={debouncedQuery.trim() ? 'No cards match that search' : 'No cards issued yet'}
              body={
                debouncedQuery.trim()
                  ? 'Try a different UID or learner name.'
                  : canWrite
                    ? 'Issue the first card to a learner — the gate scanner resolves cards from this registry.'
                    : 'Cards issued by the registrar\u2019s desk will appear here.'
              }
            />
          </div>
        ) : (
          <TableWrap className="rounded-none border-x-0 border-b-0">
            <Table>
              <THead>
                <TR>
                  <TH>Card UID</TH>
                  <TH>Learner</TH>
                  <TH>Label</TH>
                  <TH>Status</TH>
                  <TH>Issued</TH>
                  {canWrite && (
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  )}
                </TR>
              </THead>
              <TBody>
                {cards.map((card) => (
                  <TR key={card.id}>
                    <TD className="font-mono text-[12px] text-ink">{card.cardUid}</TD>
                    <TD className="text-[14px] text-ink">
                      {card.student?.person
                        ? `${card.student.person.lastName}, ${card.student.person.firstName}`
                        : '—'}
                    </TD>
                    <TD className="text-[13px] text-ink-2">{card.label ?? '—'}</TD>
                    <TD>
                      <Badge tone={card.active ? 'green' : 'gray'}>
                        {card.active ? 'Active' : 'Revoked'}
                      </Badge>
                    </TD>
                    <TD className="whitespace-nowrap text-[13px] text-ink-2">
                      {formatDate(card.createdAt)}
                    </TD>
                    {canWrite && (
                      <TD align="right">
                        {card.active ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setRevokeTarget(card)}
                            aria-label={`Revoke card ${card.cardUid}`}
                          >
                            Revoke
                          </Button>
                        ) : (
                          <span className="text-ink-4">—</span>
                        )}
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      <IssueCardModal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        onIssued={(message) => {
          setNote(message);
          void load();
        }}
      />

      {/* The legacy revoke dialog was a ConfirmDialog; this repo's equivalent
          is a plain Modal with a danger confirm — same words, same flow. */}
      <Modal
        open={!!revokeTarget}
        onClose={() => {
          if (!revokeBusy) setRevokeTarget(null);
        }}
        title="Revoke this card?"
        width="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={revokeBusy} onClick={() => setRevokeTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={revokeBusy} onClick={revokeCard}>
              Revoke card
            </Button>
          </>
        }
      >
        {revokeTarget && (
          <div className="space-y-2 text-[13px] text-ink-2">
            <p>
              Card <span className="font-mono">{revokeTarget.cardUid}</span>
              {revokeTarget.student?.person
                ? ` (${revokeTarget.student.person.firstName} ${revokeTarget.student.person.lastName})`
                : ''}{' '}
              stops resolving at every gate immediately.
            </p>
            <p className="text-ink-3">
              The row stays in the registry as revoked. A replacement card for the same learner
              is issued as a new card.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

/* ------------------------------ issue modal -------------------------------- */

/** The POST /attendance/cards body. */
interface IssuedCard {
  id: string;
  cardUid: string;
  studentId: string;
  label: string | null;
  active: boolean;
}

function IssueCardModal({
  open,
  onClose,
  onIssued,
}: {
  open: boolean;
  onClose: () => void;
  onIssued: (message: string) => void;
}) {
  const [picked, setPicked] = useState<DirectoryStudent | null>(null);
  const [cardUid, setCardUid] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh form per open — the picker re-arms itself on `open`.
  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setCardUid('');
    setLabel('');
    setError(null);
  }, [open]);

  function pickStudent(row: DirectoryStudent) {
    setPicked(row);
    // A sensible default label; the registrar can retype it (the DTO is
    // free-text ≤80 chars, e.g. "replacement for L-0042").
    setLabel((current) => current || directoryLabel(row));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) {
      setError('Pick the learner this card belongs to.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await api<IssuedCard>('/attendance/cards', {
        method: 'POST',
        body: JSON.stringify({
          // Hardware UIDs are read uppercase — normalize here so the registry
          // matches what the scanner sends (the API uppercases too).
          cardUid: cardUid.trim().toUpperCase(),
          studentId: picked.id,
          ...(label.trim() ? { label: label.trim() } : {}),
        }),
      });
      onIssued(
        `Card ${created.cardUid} issued to ${directoryLabel(picked)} — the gate resolves it now.`,
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Issue ID card"
      sub="Register (or re-issue) a physical NFC card onto a learner."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="issue-card-form" loading={saving} disabled={!picked}>
            Issue card
          </Button>
        </>
      }
    >
      <form id="issue-card-form" onSubmit={onSubmit} className="space-y-4">
        <Field label="Learner" required>
          <StudentPicker
            open={open}
            picked={picked}
            onPick={pickStudent}
            onClear={() => setPicked(null)}
            disabled={saving}
          />
        </Field>
        <Field
          label="Card UID"
          required
          hint="The hardware UID exactly as the scanner reads it (letters and digits)."
        >
          <Input
            value={cardUid}
            onChange={(e) => setCardUid(e.target.value)}
            placeholder="04:A2:1B:7F"
            autoComplete="off"
            required
            maxLength={64}
            className="font-mono"
          />
        </Field>
        <Field label="Label" hint="Optional — a note for the registry, e.g. “G7 - Sofia Reyes”.">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
            autoComplete="off"
          />
        </Field>
        <p className="text-[12px] text-ink-3">
          Re-reading a UID that is already registered moves that card to the learner picked here
          and reactivates it — a lost card simply gets re-issued, no delete needed.
        </p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}
