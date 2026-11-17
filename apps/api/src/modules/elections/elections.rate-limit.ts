import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A dependency-free, in-process rate limiter for the election hot paths.
 *
 * There is no throttler in this codebase: `@nestjs/throttler` is not installed
 * and the only shared infra is Redis, which is not wired into the API's request
 * path. Rather than add a package for two endpoints, this is a fixed-window
 * counter over a Map.
 *
 * WHAT THIS IS NOT: it is per-process. Running two API instances means the
 * effective limit is 2× the configured one, and a restart clears every window.
 * That is an acceptable ceiling for its actual job here — blunting an
 * accidental retry loop or a scripted brute-force of receipt codes against a
 * single voter account — and it is written down rather than implied. A real
 * distributed limiter belongs in front of the API (ingress), not in this file.
 *
 * Keys are always namespaced by an identifier the caller controls (a user id),
 * never by something a request supplies, so one caller cannot exhaust another's
 * budget by guessing their key.
 */
interface Window {
  count: number;
  resetAt: number;
}

/** Above this many live keys, expired ones are swept on the next check. */
const SWEEP_THRESHOLD = 5_000;

const windows = new Map<string, Window>();

export class RateLimiter {
  /**
   * Counts one hit against `key` and throws 429 when the window is full.
   *
   * Call it as the FIRST statement of a handler — a limiter that runs after the
   * expensive work has already happened is decoration.
   */
  static check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    if (windows.size > SWEEP_THRESHOLD) RateLimiter.sweep(now);

    const window = windows.get(key);
    if (!window || now >= window.resetAt) {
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

  /** Drops every expired window. Cheap, and only runs once the map is large. */
  private static sweep(now: number): void {
    for (const [key, window] of windows) {
      if (now >= window.resetAt) windows.delete(key);
    }
  }

  /** Test hook. A limiter that cannot be reset makes every later test flaky. */
  static reset(): void {
    windows.clear();
  }
}
