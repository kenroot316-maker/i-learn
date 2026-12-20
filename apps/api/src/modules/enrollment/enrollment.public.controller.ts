import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { EnrollmentPublicService } from './enrollment.public.service';
import { RateLimiter } from '../../common/rate-limiter';

/**
 * Fixed-window ceilings, per source. The /enroll pages are reachable with NO
 * account, so an anonymous crawler is the threat model; the limits mirror the
 * admissions public edge (admissions.public.controller.ts).
 */
const RATE = {
  campuses: { limit: 60, windowMs: 60_000 },
  campus: { limit: 60, windowMs: 60_000 },
} as const;

/**
 * The public enrollment edge — mounted WITHOUT JwtAuthGuard, like
 * AdmissionsPublicController, because it serves the anonymous /enroll pages.
 * It exposes READS ONLY: campus marketing facts, open-season state, requirement
 * labels, fee amounts and seat counts. No applicant PII ever crosses it, and an
 * unknown slug is the same shared 404 body the admissions surface throws, so
 * the route adds no existence oracle of its own.
 *
 * Rate limiting rides i-learn's shared process-local limiter
 * (common/rate-limiter.ts) — a per-instance abuse brake, not a distributed
 * one; the real ceiling belongs in front of the API (ingress). Keys are
 * namespaced by the client IP the server derived, never by anything a caller
 * could choose.
 */
@Controller('enrollment/public')
export class EnrollmentPublicController {
  constructor(private readonly enrollment: EnrollmentPublicService) {}

  /** The network landing's campus cards. */
  @Get('campuses')
  async campuses(@Req() req: Request) {
    await this.limit('campuses', req);
    return this.enrollment.campuses();
  }

  /** One campus's enroll payload. Unknown slug → the shared 404. */
  @Get('campuses/:slug')
  async campus(@Param('slug') slug: string, @Req() req: Request) {
    await this.limit('campus', req);
    return this.enrollment.campusBySlug((slug ?? '').trim());
  }

  /* -------------------------------- helpers -------------------------------- */

  /** Throws 429 when this source has spent its window on this surface. */
  private async limit(surface: keyof typeof RATE, req: Request): Promise<void> {
    const { limit, windowMs } = RATE[surface];
    RateLimiter.check(`enroll-public:${surface}:${this.clientIp(req) ?? 'unknown'}`, limit, windowMs);
  }

  /** The FIRST x-forwarded-for address, else the socket peer. */
  private clientIp(req: Request): string | null {
    const forwarded = req.headers['x-forwarded-for'];
    const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
    const ip = first?.trim() || req.ip || req.socket?.remoteAddress || null;
    return ip && ip.length > 0 ? ip : null;
  }
}
