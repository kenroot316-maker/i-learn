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
/** Hard ceiling prevents attacker-controlled unique keys from growing memory without bound. */
const MAX_WINDOWS = 10_000;
/** Avoid scanning the entire key map on every request during a high-cardinality burst. */
const SWEEP_INTERVAL_MS = 30_000;
const windows = new Map<string, Window>();

export class RateLimiter {
  private static lastSweepAt = 0;

  /** Count one request; call before database reads, bcrypt or other expensive work. */
  static check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    if (
      windows.size > SWEEP_THRESHOLD &&
      now - RateLimiter.lastSweepAt >= SWEEP_INTERVAL_MS
    ) {
      RateLimiter.sweep(now);
      RateLimiter.lastSweepAt = now;
    }

    const window = windows.get(key);
    if (!window || now >= window.resetAt) {
      if (window) windows.delete(key);
      if (windows.size >= MAX_WINDOWS) {
        // Fail closed rather than allocate another attacker-controlled key.
        // Expired entries have already been swept above when the map is large.
        const earliestReset = Math.min(...Array.from(windows.values(), (entry) => entry.resetAt));
        const retryAfterSeconds = Math.max(1, Math.ceil((earliestReset - now) / 1000));
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            error: 'Too Many Requests',
            message: 'The request limiter is at capacity. Try again shortly.',
            retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      windows.set(key, { count: 1, resetAt: now + windowMs });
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
    RateLimiter.lastSweepAt = 0;
  }
}
