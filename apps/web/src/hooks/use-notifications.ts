'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/**
 * 30-second poll for the header notifications bell (task 1-d).
 *
 * Same contract as the vote boards' usePoll — one request in flight, pause
 * while the tab is hidden, refresh on return, keep the last good payload on a
 * transient error — with ONE deliberate difference: the in-flight guard is a
 * local of each effect run, not a shared ref. The shared-ref version loses the
 * very first read under React 18 StrictMode's dev double-mount (mount → tick
 * starts → cleanup cancels it → second tick sees the first still in flight and
 * drops itself), which left the badge empty for up to 30s after sign-in —
 * found on the 2026-10-16 browser walk. A per-run guard lets the second run's
 * tick through, so the badge is live immediately.
 */
export function useNotificationPoll<T>(
  path: string | null,
  intervalMs = 30_000,
): { data: T | null; error: string | null; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(path);
  latest.current = path;

  useEffect(() => {
    if (path === null) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    let inFlight = false;

    const tick = async () => {
      // Never two requests in flight, and none while the tab is hidden.
      if (inFlight) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const target = latest.current;
      if (!target) return;
      inFlight = true;
      try {
        const payload = await api<T>(target);
        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      } catch (e) {
        // Deliberately not clearing `data` — a stale badge beats a blank one.
        if (!cancelled) setError((e as Error).message);
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), intervalMs);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path, intervalMs, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, refresh };
}
