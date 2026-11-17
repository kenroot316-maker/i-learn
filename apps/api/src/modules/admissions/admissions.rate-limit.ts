import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A dependency-free, in-process rate limiter for the public admissions surface.
 *
 * The admissions endpoints are the ONLY routes in this product reachable without
 * an account, so they are the only ones an anonymous script can hammer. There is
 * no `@nestjs/throttler` in this codebase (it is not installed) and the only
 * shared infra is Redis, which is not wired into the request path, so this is a
 * fixed-window counter over a Map — the same shape as
 * `modules/elections/elections.rate-limit.ts`, copied rather than imported so the
 * admissions module does not depend on a sibling feature module for a generic
 * utility.
 *
 * WHAT THIS IS NOT: it is per-process. Two API instances mean an effective 2x
 * limit, and a restart clears every window. That is an acceptable ceiling for its
 * job here — blunting an accidental retry loop and a scripted enumeration of
 * admission codes or tracking codes — and it is written down rather than implied.
 * A real distributed limiter belongs in front of the API (ingress).
 *
 * Keys are namespaced by something the server derived (a client IP hash), never
 * by an identifier a caller could choose, so one caller cannot exhaust another's
 * budget by guessing a key.
 */
interface Window {
  count: number;
  resetAt: number;
}

/** Above this many live keys, expired ones are swept on the next check. */
const SWEEP_THRESHOLD = 5_000;

const windows = new Map<string, Window>();

export class AdmissionsRateLimiter {
  /**
   * Counts one hit against `key` and throws 429 when the window is full.
   *
   * Call it as the FIRST statement of a handler — a limiter that runs after the
   * expensive work is decoration.
   */
  static check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    if (windows.size > SWEEP_THRESHOLD) AdmissionsRateLimiter.sweep(now);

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
