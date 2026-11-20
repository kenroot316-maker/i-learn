import { RateLimiter } from '../../common/rate-limiter';

/**
 * Public admissions uses the same bounded, process-local fixed-window limiter
 * as the rest of the API. Keeping this small module preserves the admissions
 * import boundary while sharing the hard key ceiling and throttled expiry
 * sweeps; a separate Map here would reintroduce an unbounded attacker-controlled
 * key space beside the hardened common limiter.
 *
 * This remains per-process, not distributed. Production ingress should provide
 * a shared edge limit across serverless instances.
 */
export class AdmissionsRateLimiter {
  static check(key: string, limit: number, windowMs: number): void {
    RateLimiter.check(`admissions:${key}`, limit, windowMs);
  }
}
