'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, ErrorNote, Modal, cn } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import {
  isAccepting,
  levelTypeLabel,
  windowStatusLabel,
  windowStatusTone,
  type AdmissionWindow,
} from './types';

/** `POST /admissions/campus-code/rotate` — the new code, under whichever name. */
function rotatedCode(raw: unknown): string | null {
  const body = (raw ?? {}) as Record<string, unknown>;
  const campus = (body.campus ?? {}) as Record<string, unknown>;
  const value = body.admissionCode ?? body.code ?? campus.admissionCode;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function dayLabel(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * The window the queue reports against, and the one credential a registrar has
 * to hand out.
 *
 * The campus code is deliberately shown in clear — docs/08 §4.1: it is a shared
 * speed bump, not a credential. It gates who may START an application and it
 * gates nothing else, so it belongs on a poster and in this card. Rotating is
 * one click, and the confirmation states the asymmetry that makes rotating
 * safe: the code on the poster stops working immediately, while every family
 * already holding a tracking code is untouched.
 */
export function WindowBanner({
  win,
  onRefresh,
}: {
  win: AdmissionWindow | null;
  /** Called after a successful rotation so the queue re-reads its window. */
  onRefresh: () => void;
}) {
  const { user } = useSession();
  const canRotateCode = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'].includes(user?.role ?? '');
  const [confirming, setConfirming] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justRotated, setJustRotated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const code = justRotated ?? win?.campusCode ?? null;
  const accepting = win ? isAccepting(win) : false;

  async function rotate() {
    if (!canRotateCode || rotating) return;
    setRotating(true);
    setError(null);
    try {
      const result = await api<unknown>('/admissions/campus-code/rotate', { method: 'POST' });
      const next = rotatedCode(result);
      setJustRotated(next);
      setConfirming(false);
      onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRotating(false);
    }
  }

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // A blocked clipboard is not an error worth a banner — the code is on screen.
      setCopied(false);
    }
  }

  return (
    <Card className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              {win ? win.name : 'Admission window'}
            </h2>
            <Badge tone={windowStatusTone(win)}>{windowStatusLabel(win)}</Badge>
          </div>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {win
              ? `${dayLabel(win.opensAt)} – ${dayLabel(win.closesAt)}${
                  win.academicYearCode ? ` · SY ${win.academicYearCode}` : ''
                }`
              : 'Intake is closed everywhere until a window exists — the public form derives its state from this table, never from a hardcoded date.'}
          </p>
        </div>
        {win && (
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
            {win.levelTypes.length > 0 && (
              <span className="text-[12px] text-ink-3">
                {win.levelTypes.map((level) => levelTypeLabel(level)).join(' · ')}
              </span>
            )}
          </div>
        )}
      </div>

      {win && (
        <div className="border-t border-hairline px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-[12px] text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <Icon name="users" className="h-3.5 w-3.5 text-ink-3" />
              <span className="tabular-nums">
                {win.submissions ?? 0}
                {win.submissionCap ? ` / ${win.submissionCap}` : ''} submissions
              </span>
            </span>
            {win.privacyNoticeVersion && (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="shield" className="h-3.5 w-3.5 text-ink-3" />
                Privacy notice {win.privacyNoticeVersion}
              </span>
            )}
            {win.documentsDeleteAfterDays ? (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="hourglass" className="h-3.5 w-3.5 text-ink-3" />
                Files deleted {win.documentsDeleteAfterDays} days after a decision
              </span>
            ) : null}
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-0">
              <p className="mb-1.5 text-[12px] font-medium text-ink-3 uppercase tracking-[0.06em]">
                Campus admission code
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code
                  className={cn(
                    'inline-flex max-w-full items-center truncate rounded-lg border border-hairline bg-surface px-3 py-1.5',
                    'font-mono text-[14px] tracking-[0.08em] text-ink',
                  )}
                >
                  {code ?? 'Not shown by the server'}
                </code>
                {code && (
                  <Button variant="secondary" size="sm" onClick={copy}>
                    <Icon name={copied ? 'check' : 'clipboard'} className="h-3.5 w-3.5" />
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                )}
                {canRotateCode && (
                  <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
                    <Icon name="refresh" className="h-3.5 w-3.5" />
                    Rotate
                  </Button>
                )}
              </div>
              <p className="mt-1.5 text-[12px] text-ink-3">
                Share this with families. It only lets someone start an application — it is not a
                password and never appears in a link.
              </p>
            </div>
          </div>

          {!accepting && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-warning/20 bg-warning/5 px-3.5 py-3 text-[12.5px] text-warning">
              <Icon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                This window is not taking applications right now. The public form is closed, and no
                new application can be started regardless of the code above.
              </span>
            </p>
          )}

          {error && (
            <div className="mt-4">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}

          {justRotated && (
            <p className="mt-4 flex items-center gap-2 text-[12.5px] text-success">
              <Icon name="checkCircle" className="h-4 w-4 shrink-0" />
              The code was rotated. The old one no longer starts an application.
            </p>
          )}
        </div>
      )}

      <Modal
        open={canRotateCode && confirming}
        onClose={() => !rotating && setConfirming(false)}
        title="Rotate the admission code?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={rotating}>
              Cancel
            </Button>
            <Button variant="danger" loading={rotating} onClick={rotate}>
              Rotate code
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px] text-ink-2">
          <p>
            Anyone holding the current code will no longer be able to start a new application. The
            code on a poster, a letter, or a Facebook post stops working immediately.
          </p>
          <p>
            Families who have already submitted are unaffected: a tracking code is not the campus
            code, and every application already in the queue keeps working exactly as before.
          </p>
        </div>
      </Modal>
    </Card>
  );
}
