import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Dependency-free fixed-window limiter shared by authenticated and public API
 * endpoints. It is deliberately process-local: a serverless deployment can
 * have multiple warm instances and a restart clears these counters. It is a
 * useful per-instance abuse brake, not a substitute for an edge/distributed
 * limiter. Keep limits generous enough not to lock out shared campus networks.
 */
interface Window {
  count: number;
  resetAt: number;
}

/** Expired keys are swept whenever the map grows beyond this ceiling. */
const SWEEP_THRESHOLD = 5_000;
const windows = new Map<string, Window>();

/**
 * Integration suites run several independent login-heavy matrices in one
 * disposable API process. GitHub Actions may shorten the duration, but never
 * the request count, only when both CI identity and an explicit bounded
 * override are present. Deployed processes retain the caller's full window.
 */
function effectiveWindowMs(windowMs: number): number {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.CI !== 'true') {
    return windowMs;
  }

  const configured = process.env.I_LEARN_CI_RATE_LIMIT_WINDOW_MS;
  if (!configured) return windowMs;
  const requested = Number(configured);
  if (!Number.isSafeInteger(requested) || requested < 1_000 || requested > 60_000) {
    return windowMs;
  }

  return Math.min(windowMs, requested);
}

export class RateLimiter {
  /** Count one request; call before database reads, bcrypt or other expensive work. */
  static check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    const duration = effectiveWindowMs(windowMs);
    if (windows.size > SWEEP_THRESHOLD) RateLimiter.sweep(now);

    const window = windows.get(key);
    if (!window || now >= window.resetAt) {
      windows.set(key, { count: 1, resetAt: now + duration });
      return;
    }
    if (window.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((window.resetAt - now) / 1000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: `Too many attempts. Try again in ${retryAfterSeconds}s.`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    window.count += 1;
  }

  private static sweep(now: number): void {
    for (const [key, window] of windows) {
      if (now >= window.resetAt) windows.delete(key);
    }
  }

  /** Deterministic reset for tests. */
  static reset(): void {
    windows.clear();
  }
}
