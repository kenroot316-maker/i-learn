'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Select,
  Skeleton,
  Tabs,
  cn,
} from '@/components/ui';
import { api } from '@/lib/api';
import { usePoll } from '@/components/vote/use-poll';
import { AttendanceStatusBadge, ScanResultBadge, SessionStatusBadge } from '@/components/attendance/bits';
import {
  RESULT_HINTS,
  clockOf,
  sessionLabel,
  windowLabel,
  type BoardPayload,
  type RecentPayload,
  type ScanReply,
  type SessionListPayload,
} from '@/components/attendance/types';

type StationMode = 'session' | 'gate';

/**
 * The scan station.
 *
 * ## Why the input is a text box, not a camera
 *
 * A USB barcode/QR reader presents itself to the operating system as a
 * **keyboard**: it types the decoded string at whatever has focus and sends a
 * terminator (Enter, sometimes Tab) afterwards. So the primary path here is a
 * permanently-focused text input — it works with every cheap wedge reader on
 * the market, needs no browser permission, and has no decode latency.
 *
 * The camera is the *backup*, behind an explicit button, and it feeds the
 * identical `submit()` path. One code path, two input devices: a decode bug and
 * a wedge bug cannot produce two different kinds of attendance record.
 *
 * ## Scanning is a queue, not a click
 *
 * Readers fire faster than a network round-trip. A station that dropped a read
 * while one was in flight would silently lose the second learner in a pair
 * walking in together, so reads are serialised through a queue and never
 * dropped. Order is preserved, which is what makes the ledger readable
 * afterwards.
 *
 * ## A refusal is a normal answer
 *
 * `DUPLICATE`, `WRONG_SECTION` and `TOO_EARLY` are outcomes, not errors, and the
 * station renders them through the same card as `ACCEPTED` with a different
 * tone. That is deliberate: the operator's job is to *act* on the answer, and an
 * error toast is something to dismiss.
 */
export function ScanStation() {
  const [mode, setMode] = useState<StationMode>('session');
  const [list, setList] = useState<SessionListPayload | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [sessionId, setSessionId] = useState('');
  const [last, setLast] = useState<ScanReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const queue = useRef<string[]>([]);
  const draining = useRef(false);
  const modeRef = useRef(mode);
  const sessionRef = useRef(sessionId);
  modeRef.current = mode;
  sessionRef.current = sessionId;

  /* ------------------------------- the sessions ----------------------------- */

  const loadSessions = useCallback(async () => {
    setListLoading(true);
    try {
      const payload = await api<SessionListPayload>('/attendance/sessions');
      setList(payload);
      setError(null);
      setSessionId((current) => {
        if (current && payload.sessions.some((s) => s.id === current)) return current;
        return payload.sessions.find((s) => s.status === 'OPEN')?.id ?? payload.sessions[0]?.id ?? '';
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
    // A station sits open all day, so the day rolls over underneath it.
    const rollover = window.setInterval(() => void loadSessions(), 5 * 60_000);
    return () => window.clearInterval(rollover);
  }, [loadSessions]);

  // A station can be opened for a specific class from the faculty board.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const requested = new URLSearchParams(window.location.search).get('session');
    if (requested) setSessionId(requested);
  }, []);

  const board = usePoll<BoardPayload>(
    mode === 'session' && sessionId ? `/attendance/sessions/${sessionId}` : null,
    3000,
  );
  const gateLog = usePoll<RecentPayload>(mode === 'gate' ? '/attendance/scans/recent?limit=12' : null, 3000);

  const selectedSession = useMemo(
    () => list?.sessions.find((s) => s.id === sessionId) ?? null,
    [list, sessionId],
  );

  /* --------------------------------- the queue ------------------------------ */

  const keepFocus = useCallback(() => {
    // Only steal focus when nothing else is being used — a station operator who
    // is picking a session from the select must not have it yanked away.
    const active = document.activeElement;
    const typing =
      active instanceof HTMLInputElement ||
      active instanceof HTMLSelectElement ||
      active instanceof HTMLTextAreaElement;
    if (!typing) inputRef.current?.focus();
  }, []);

  useEffect(() => {
    keepFocus();
    const onFocus = () => keepFocus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [keepFocus]);

  const drain = useCallback(async () => {
    if (draining.current) return;
    draining.current = true;
    try {
      while (queue.current.length > 0) {
        const value = queue.current.shift()!;
        const target = modeRef.current;
        const targetSession = sessionRef.current;
        if (target === 'session' && !targetSession) {
          setError('Pick a session before scanning.');
          continue;
        }
        try {
          const reply = await api<ScanReply>(
            target === 'gate' ? '/attendance/staff/scan' : '/attendance/scan',
            {
              method: 'POST',
              body: JSON.stringify(
                target === 'gate'
                  ? { ...(value ? { idValue: value } : {}), kind: 'IN', ...(deviceLabel ? { deviceLabel } : {}) }
                  : { sessionId: targetSession, idValue: value, kind: 'IN', ...(deviceLabel ? { deviceLabel } : {}) },
              ),
            },
          );
          setLast(reply);
          setError(null);
          blip(reply.applied, soundOn);
          if (reply.applied) board.refresh();
        } catch (e) {
          setError((e as Error).message);
          blip(false, soundOn);
        } finally {
          setPending((n) => Math.max(0, n - 1));
        }
      }
    } finally {
      draining.current = false;
    }
  }, [board, deviceLabel, soundOn]);

  const submit = useCallback(
    (raw: string) => {
      const value = raw.trim();
      // An empty submit is a real thing on a staff gate: the reader has no badge
      // and the operator is timing *themselves* in. The API resolves the caller.
      if (!value && modeRef.current === 'session') return;
      queue.current.push(value);
      setPending((n) => n + 1);
      void drain();
    },
    [drain],
  );

  /* ---------------------------------- camera -------------------------------- */

  const onCameraDecode = useCallback((value: string) => submit(value), [submit]);

  /* ---------------------------------- view ---------------------------------- */

  const unlocked = mode === 'gate' || !!selectedSession;
  const closed = selectedSession?.status === 'CLOSED';

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Station">
            <Tabs<StationMode>
              value={mode}
              onChange={(next) => {
                queue.current = [];
                setLast(null);
                setMode(next);
              }}
              tabs={[
                { value: 'session', label: 'Class session' },
                { value: 'gate', label: 'Staff gate' },
              ]}
            />
          </Field>

          {mode === 'session' && (
            <Field label="Session" className="w-[320px]">
              <Select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                {(list?.sessions ?? []).length === 0 && (
                  <option value="">No session open today</option>
                )}
                {(list?.sessions ?? []).map((session) => (
                  <option key={session.id} value={session.id}>
                    {sessionLabel(session)} · {session.status}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {mode === 'gate' && (
            <Field label="Gate label" hint="Optional — appears in the scan log." className="w-[220px]">
              <input
                className="h-9 w-full rounded-[9px] border border-hairline bg-white px-3 text-[14px] outline-none focus:border-accent/40"
                value={deviceLabel}
                placeholder="Main gate"
                onChange={(e) => setDeviceLabel(e.target.value)}
              />
            </Field>
          )}
        </div>

        <div className="flex items-center gap-2 pb-0.5">
          <Button variant="ghost" onClick={() => setSoundOn((v) => !v)}>
            <Icon name={soundOn ? 'radio' : 'x'} className="h-4 w-4" />
            {soundOn ? 'Sound on' : 'Sound off'}
          </Button>
          <Button variant="secondary" onClick={() => setCameraOpen((v) => !v)}>
            <Icon name="camera" className="h-4 w-4" />
            {cameraOpen ? 'Hide camera' : 'Camera backup'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void loadSessions()}
            aria-label="Reload sessions"
            title="Reload sessions"
          >
            <Icon name="refresh" className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {/* ------------------------- the scan input ------------------------- */}
          <Card
            className={cn(
              'p-5',
              !unlocked && 'opacity-60',
            )}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const input = inputRef.current;
                if (!input) return;
                submit(input.value);
                input.value = '';
              }}
            >
              <label htmlFor="scan-input" className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">
                Ready for a card
              </label>
              <div className="mt-2 flex items-center gap-3">
                <Icon name="qrCode" className="h-7 w-7 shrink-0 text-ink-3" />
                <input
                  id="scan-input"
                  ref={inputRef}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="text"
                  disabled={!unlocked}
                  placeholder={
                    !unlocked
                      ? 'Open a session first'
                      : mode === 'gate'
                        ? 'Scan a staff badge, or press Enter to time yourself in'
                        : 'Scan a learner ID card…'
                  }
                  className={cn(
                    'h-14 w-full rounded-[10px] border bg-white px-4 font-mono text-[20px] tracking-wide',
                    'outline-none transition-colors duration-apple',
                    'border-hairline focus:border-accent/50 focus:ring-4 focus:ring-accent/10',
                  )}
                  onKeyDown={(e) => {
                    // Enter is the wedge terminator. Tab is sent by some readers
                    // configured for spreadsheet-style entry, so it is accepted
                    // too — otherwise those readers silently do nothing.
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      const input = e.currentTarget;
                      submit(input.value);
                      input.value = '';
                    }
                  }}
                />
              </div>
              <div className="mt-3 flex items-center justify-between text-[12px] text-ink-3">
                <span>
                  {pending > 0 ? `${pending} read${pending === 1 ? '' : 's'} in flight…` : 'Idle'}
                </span>
                <span>Keyboard-wedge readers type here automatically.</span>
              </div>
            </form>
          </Card>

          {cameraOpen && (
            <CameraPanel onDecode={onCameraDecode} disabled={!unlocked} />
          )}

          {/* ------------------------- the last answer ------------------------ */}
          <LastScanCard reply={last} />

          {mode === 'session' && selectedSession && (
            <Card>
              <CardHeader
                title={sessionLabel(selectedSession)}
                sub={`${selectedSession.sectionName} · ${windowLabel(selectedSession)}`}
                action={<SessionStatusBadge status={selectedSession.status} />}
              />
              {closed && (
                <div className="px-5 pb-5">
                  <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
                    <Icon name="lock" className="mt-px h-4 w-4 shrink-0" />
                    <span>
                      This session is closed — every read will be refused as{' '}
                      <strong>Session closed</strong>. Open a new session for this
                      class from the faculty attendance page.
                    </span>
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>

        {/* --------------------------- the ticker --------------------------- */}
        <div className="min-w-0 space-y-5">
          {mode === 'session' ? (
            <LiveRoster board={board.data} loading={!board.data && !board.error} stale={board.error} />
          ) : (
            <RecentTicker payload={gateLog.data} label="Recent gate reads" />
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ last scan card ----------------------------- */

/**
 * The one thing the operator looks at.
 *
 * Sized to be read from two metres away, because a station is operated at
 * arm's length by someone who is also watching a doorway — a 13px toast is
 * useless there.
 */
function LastScanCard({ reply }: { reply: ScanReply | null }) {
  if (!reply) {
    return (
      <Card className="p-8">
        <div className="flex flex-col items-center gap-3 text-center text-ink-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-surface">
            <Icon name="scan" className="h-7 w-7" />
          </div>
          <p className="text-[15px]">Waiting for the first card</p>
          <p className="max-w-md text-[13px]">
            Nothing has been read yet. The last result appears here, large enough
            to read before the next person steps up.
          </p>
        </div>
      </Card>
    );
  }

  const ok = reply.applied;
  return (
    <Card
      className={cn(
        'p-8 transition-colors duration-apple',
        ok ? 'border-success/20 bg-success/[0.03]' : 'border-warning/20 bg-warning/[0.03]',
      )}
      aria-live="polite"
    >
      <div className="flex items-start gap-5">
        <div
          className={cn(
            'flex h-16 w-16 shrink-0 items-center justify-center rounded-full',
            ok ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning',
          )}
        >
          <Icon name={ok ? 'checkCircle' : 'alertCircle'} className="h-9 w-9" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ScanResultBadge result={reply.result} />
            <span className="text-[12px] tabular-nums text-ink-3">
              {clockOf(reply.scannedAt)} · {reply.kind === 'IN' ? 'time in' : 'time out'}
            </span>
          </div>

          <p className="mt-2 truncate text-[30px] leading-tight font-semibold tracking-tight text-ink">
            {reply.person?.name || 'Unknown ID'}
          </p>

          <p className="mt-1 text-[15px] text-ink-2">
            {reply.person?.reference ? (
              <span className="font-mono">{reply.person.reference}</span>
            ) : (
              <span className="font-mono text-ink-3">{RESULT_HINTS[reply.result]}</span>
            )}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {reply.mark ? (
              <>
                <AttendanceStatusBadge status={reply.mark.status} />
                <span className="text-[13px] tabular-nums text-ink-2">
                  in {clockOf(reply.mark.timeIn)}
                  {reply.mark.timeOut ? ` · out ${clockOf(reply.mark.timeOut)}` : ''}
                </span>
                {reply.mark.minutesLate ? (
                  <Badge tone="amber">{reply.mark.minutesLate} min late</Badge>
                ) : null}
              </>
            ) : (
              <span className="text-[13px] text-ink-3">{RESULT_HINTS[reply.result]}</span>
            )}
          </div>

          {reply.session.sectionName && (
            <p className="mt-3 text-[12px] text-ink-3">
              {reply.session.subjectCode ? `${reply.session.subjectCode} · ` : ''}
              {reply.session.sectionName}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------- live roster ------------------------------- */

function LiveRoster({
  board,
  loading,
  stale,
}: {
  board: BoardPayload | null;
  loading: boolean;
  stale: string | null;
}) {
  if (loading) return <Skeleton className="h-80 w-full" />;
  if (!board) {
    return (
      <Card>
        <EmptyState
          icon="radio"
          title="No session selected"
          body="Choose a session to see its class list fill in as learners scan."
        />
      </Card>
    );
  }

  const waiting = board.rows.filter((row) => !row.scanned);
  const arrived = board.rows.filter((row) => row.scanned);

  return (
    <>
      <Card>
        <CardHeader
          title="In the room"
          sub={`${board.summary.marked} of ${board.summary.total} marked`}
        />
        {arrived.length === 0 ? (
          <div className="px-5 pb-5 text-[13px] text-ink-3">Nobody has scanned in yet.</div>
        ) : (
          <ul className="max-h-[320px] divide-y divide-hairline overflow-y-auto px-5 pb-2">
            {arrived.map((row) => (
              <li key={row.enrollmentId} className="flex items-center gap-3 py-2.5">
                <span className="w-[46px] shrink-0 text-[13px] tabular-nums text-ink-3">
                  {clockOf(row.scannedAt)}
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] text-ink">
                  {row.lastName}, {row.firstName}
                </span>
                <AttendanceStatusBadge status={row.status} />
              </li>
            ))}
          </ul>
        )}
        {stale && (
          <p className="px-5 pb-4 text-[12px] text-warning">Showing the last good reading — {stale}</p>
        )}
      </Card>

      <Card>
        <CardHeader title="Still outstanding" sub={`${waiting.length} not yet in`} />
        {waiting.length === 0 ? (
          <div className="flex items-center gap-2 px-5 pb-5 text-[13px] text-success">
            <Icon name="checkCircle" className="h-4 w-4" />
            Everyone is accounted for.
          </div>
        ) : (
          <ul className="max-h-[280px] divide-y divide-hairline overflow-y-auto px-5 pb-2">
            {waiting.map((row) => (
              <li key={row.enrollmentId} className="py-2.5 text-[14px] text-ink-2">
                {row.lastName}, {row.firstName}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/* ------------------------------ recent ticker ------------------------------ */

function RecentTicker({ payload, label }: { payload: RecentPayload | null; label: string }) {
  if (!payload) return <Skeleton className="h-80 w-full" />;
  return (
    <Card>
      <CardHeader title={label} sub="Newest first, refusals included." />
      {payload.scans.length === 0 ? (
        <div className="px-5 pb-5 text-[13px] text-ink-3">Nothing read yet.</div>
      ) : (
        <ul className="divide-y divide-hairline px-5 pb-2">
          {payload.scans.map((scan) => (
            <li key={scan.id} className="flex items-center gap-3 py-2.5">
              <span className="w-[46px] shrink-0 text-[13px] tabular-nums text-ink-3">
                {clockOf(scan.scannedAt)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px] text-ink">
                {scan.personName ?? <span className="font-mono text-[13px]">{scan.idValue}</span>}
              </span>
              <ScanResultBadge result={scan.result} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* --------------------------------- camera ---------------------------------- */

/**
 * Camera decode, as the documented backup to the wedge reader.
 *
 * Uses the browser's own `BarcodeDetector` rather than shipping a decoder
 * bundle: it is present in Chromium-based browsers, costs nothing when absent,
 * and the fallback message says plainly what to do instead. A station is
 * expected to have a working USB reader; this exists for the day it breaks.
 */
function CameraPanel({ onDecode, disabled }: { onDecode: (value: string) => void; disabled: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'starting' | 'live' | 'unsupported' | 'denied'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;

    (async () => {
      if (typeof window === 'undefined') return;
      const Detector = (window as unknown as { BarcodeDetector?: new (init?: { formats?: string[] }) => { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      if (!Detector) {
        setState('unsupported');
        return;
      }
      setState('starting');
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
      } catch {
        if (!cancelled) setState('denied');
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setState('live');

      const detector = new Detector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] });
      let lastValue = '';
      let lastAt = 0;
      timer = window.setInterval(async () => {
        if (!video || video.readyState < 2) return;
        try {
          const codes = await detector.detect(video);
          const value = codes[0]?.rawValue?.trim();
          if (!value) return;
          // The same card stays in frame for several ticks; only a new read (or
          // the same card after two seconds) is forwarded.
          const now = Date.now();
          if (value === lastValue && now - lastAt < 2000) return;
          lastValue = value;
          lastAt = now;
          onDecode(value);
        } catch (e) {
          setMessage((e as Error).message);
        }
      }, 400);

      stop.current = () => {
        if (timer !== null) window.clearInterval(timer);
        stream?.getTracks().forEach((t) => t.stop());
      };
    })();

    return () => {
      cancelled = true;
      stop.current?.();
      stop.current = null;
    };
  }, [disabled, onDecode]);

  return (
    <Card>
      <CardHeader
        title="Camera backup"
        sub="Used only if the USB reader is unavailable — both feed the same record."
      />
      <div className="px-5 pb-5">
        {state === 'unsupported' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface px-4 py-3 text-[13px] text-ink-2">
            <Icon name="infoCircle" className="mt-px h-4 w-4 shrink-0 text-ink-3" />
            <span>
              This browser has no built-in barcode decoder, so the camera cannot
              read cards here. Type the ID into the box above, or use the USB
              reader. Chrome or Edge on the same machine will decode.
            </span>
          </div>
        )}
        {state === 'denied' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
            <Icon name="alertCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>
              Camera permission was refused. Allow it for this site, or use the
              USB reader — it needs no permission at all.
            </span>
          </div>
        )}
        {disabled && (
          <p className="text-[13px] text-ink-3">Open a session before using the camera.</p>
        )}
        {(state === 'starting' || state === 'live') && (
          <div className="overflow-hidden rounded-[10px] border border-hairline bg-black">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video ref={videoRef} muted playsInline className="h-52 w-full object-cover" />
          </div>
        )}
        {message && <p className="mt-2 text-[12px] text-ink-3">{message}</p>}
        <p className="mt-3 text-[12px] leading-relaxed text-ink-3">
          The camera requires a secure context (https or localhost) and decodes
          QR, Code 128, Code 39 and EAN-13. Nothing is recorded from the video —
          only the decoded string reaches the API.
        </p>
      </div>
    </Card>
  );
}

/* ---------------------------------- sound ---------------------------------- */

/**
 * Two tones, created lazily on the first read so the browser's autoplay policy
 * is satisfied by the interaction that triggered it. A station with the sound
 * off is still fully usable — the visual card carries the same information.
 */
let audio: AudioContext | null = null;

function blip(ok: boolean, enabled: boolean): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio = audio ?? new Ctor();
    if (audio.state === 'suspended') void audio.resume();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = ok ? 880 : 320;
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, audio.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (ok ? 0.14 : 0.3));
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + (ok ? 0.16 : 0.32));
  } catch {
    // Audio is a courtesy; a station must never fail because a speaker did.
  }
}
