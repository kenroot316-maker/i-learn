'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/**
 * Polling reader for the election live views.
 *
 * 3 seconds was chosen over SSE deliberately: Nest's SSE observable does not
 * inherit the request's AsyncLocalStorage tenant scope, so every tick would have
 * to re-enter `withTenant()` by hand. At school scale (hundreds of voters) this
 * is a single indexed count query, and polling survives a flaky school wifi far
 * better than a long-lived connection.
 *
 * Three things this hook is careful about:
 *  1. **Never two requests in flight.** A slow tick must not queue up behind
 *     itself, so a tick that fires while one is outstanding is dropped.
 *  2. **Pause while hidden.** A background tab stops polling entirely, and
 *     refreshes immediately on return rather than waiting out the interval.
 *  3. **Keep the last good payload on a transient error.** A dropped packet must
 *     not blank a live board; the error is surfaced alongside the stale data.
 */
export function usePoll<T>(
  path: string | null,
  intervalMs = 3000,
): { data: T | null; error: string | null; refreshing: boolean; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nonce, setNonce] = useState(0);

  const inFlight = useRef(false);
  const latest = useRef(path);
  latest.current = path;

  useEffect(() => {
    if (path === null) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;

    const tick = async () => {
      if (inFlight.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const target = latest.current;
      if (!target) return;
      inFlight.current = true;
      setRefreshing(true);
      try {
        const payload = await api<T>(target);
        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      } catch (e) {
        // Deliberately not clearing `data` — a stale board beats a blank one.
        if (!cancelled) setError((e as Error).message);
      } finally {
        inFlight.current = false;
        if (!cancelled) setRefreshing(false);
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

  return { data, error, refreshing, refresh: () => setNonce((n) => n + 1) };
}
