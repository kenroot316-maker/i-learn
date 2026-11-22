import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  AdmissionsPublicService,
  APPLICANT_DOCUMENT_MAX_BYTES,
} from './admissions.public.service';
import type { UploadedDocument } from './admissions.documents';
import { AdmissionsRateLimiter } from './admissions.rate-limit';
import {
  CampusCodeBodyDto,
  LookupPublicDto,
  PatchDraftValuesDto,
  SubmitPublicDto,
} from './admissions.dto';

/** Multer gets a ceiling above our own so the friendly 413 usually wins. */
const MULTER_LIMIT = APPLICANT_DOCUMENT_MAX_BYTES + 1024 * 1024;

/**
 * Fixed-window ceilings, per source. These blunt an accidental retry loop and a
 * scripted enumeration of campus or tracking codes; the window's own
 * `submissionCap` is the aggregate bound (docs/08 §4.6). Keys are namespaced per
 * surface so a burst on one route cannot starve another.
 */
const RATE = {
  resolve: { limit: 30, windowMs: 60_000 },
  draftStart: { limit: 10, windowMs: 60_000 },
  draftReadWrite: { limit: 120, windowMs: 60_000 },
  document: { limit: 30, windowMs: 60_000 },
  submit: { limit: 10, windowMs: 60_000 },
  claim: { limit: 30, windowMs: 60_000 },
  documentServe: { limit: 120, windowMs: 60_000 },
} as const;

/**
 * The applicant portal's HTTP edge — the one surface in the product reachable
 * with NO account, and therefore deliberately mounted WITHOUT JwtAuthGuard.
 * The credentials here ARE the credentials:
 *   - the campus code gates who may START an application (docs/08 §4.1),
 *   - `x-draft-token` gates everything about an unfinished draft,
 *   - `x-tracking-code` gates everything about a submitted one.
 * Neither token ever rides a URL, so neither can reach an access log. Every
 * miss — wrong code, closed window, wrong token — is the service's ONE 404, so
 * this edge adds no oracle of its own.
 */
@Controller('admissions/public')
export class AdmissionsPublicController {
  constructor(private readonly admissions: AdmissionsPublicService) {}

  /* ------------------------------ resolution ------------------------------- */

  /** The campus landing payload. Unknown code → the shared 404. */
  @Get('campuses/:code')
  resolve(@Param('code') code: string, @Req() req: Request) {
    this.limit('resolve', req);
    return this.admissions.resolve({ code: (code ?? '').trim() });
  }

  /* ---------------------------- draft lifecycle ---------------------------- */

  /** Start a draft. Body `{ campusCode }`; reference + token come back once. */
  @Post('applications')
  async createDraft(@Body() dto: CampusCodeBodyDto, @Req() req: Request) {
    this.limit('draftStart', req);
    const created = await this.admissions.createDraft(
      { code: dto.campusCode.trim() },
      this.clientIp(req),
      req.headers['user-agent'] ?? null,
    );
    // The wizard's `CreateDraftResponse` — a fresh draft is a DRAFT by definition.
    return { reference: created.reference, draftToken: created.draftToken, status: 'DRAFT' as const };
  }

  /** A resuming family's draft, addressed by reference + `x-draft-token`. */
  @Get('applications/:reference')
  draft(
    @Param('reference') reference: string,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Req() req: Request,
  ) {
    this.limit('draftReadWrite', req);
    return this.admissions.draftView(reference, draftToken ?? null);
  }

  /** Save-as-you-go. The wizard PATCHes the whole form every 1.5s it changes. */
  @Patch('applications/:reference')
  patchDraft(
    @Param('reference') reference: string,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Body() dto: PatchDraftValuesDto,
    @Req() req: Request,
  ) {
    this.limit('draftReadWrite', req);
    return this.admissions.saveDraftValues(reference, draftToken ?? null, dto.values ?? {});
  }

  /* ------------------------------- documents ------------------------------- */

  /** The family's own upload. `file` is the multipart part; the token is the header. */
  @Post('applications/:reference/documents/:requirementCode')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTER_LIMIT } }))
  async uploadDocument(
    @Param('reference') reference: string,
    @Param('requirementCode') requirementCode: string,
    @UploadedFile() file: UploadedDocument | undefined,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Headers('x-tracking-code') trackingCode: string | undefined,
    @Req() req: Request,
  ) {
    this.limit('document', req);
    const document = await this.admissions.uploadForApplicant(
      reference,
      requirementCode,
      { draftToken, trackingCode },
      file,
      this.clientIp(req),
    );
    return { document };
  }

  /** "I don't have it yet" — the conditional-enrollment deferral (docs/08 §2.4). */
  @Post('applications/:reference/documents/:requirementCode/defer')
  @HttpCode(200)
  async deferDocument(
    @Param('reference') reference: string,
    @Param('requirementCode') requirementCode: string,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Headers('x-tracking-code') trackingCode: string | undefined,
    @Req() req: Request,
  ) {
    this.limit('document', req);
    const document = await this.admissions.deferForApplicant(
      reference,
      requirementCode,
      { draftToken, trackingCode },
      this.clientIp(req),
    );
    return { document };
  }

  /** Record the tick on a DECLARE item — nothing crosses the wire but the fact. */
  @Post('applications/:reference/documents/:requirementCode/declare')
  @HttpCode(200)
  async declareDocument(
    @Param('reference') reference: string,
    @Param('requirementCode') requirementCode: string,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Headers('x-tracking-code') trackingCode: string | undefined,
    @Req() req: Request,
  ) {
    this.limit('document', req);
    const document = await this.admissions.declareForApplicant(
      reference,
      requirementCode,
      { draftToken, trackingCode },
      this.clientIp(req),
    );
    return { document };
  }

  /* --------------------------------- submit -------------------------------- */

  /**
   * The one-way door. The tracking code in the response is shown exactly once;
   * the idempotency key is minted HERE, per request, because the retry that
   * needs idempotency is the one whose response was lost — and a retry after a
   * lost response re-runs this handler, not the browser's old closure.
   */
  @Post('applications/:reference/submit')
  async submit(
    @Param('reference') reference: string,
    @Headers('x-draft-token') draftToken: string | undefined,
    @Body() dto: SubmitPublicDto,
    @Req() req: Request,
  ) {
    this.limit('submit', req);
    const result = await this.admissions.submitForApplicant(
      reference,
      draftToken ?? null,
      dto.consentName.trim(),
      randomUUID(),
      this.clientIp(req),
    );
    return {
      reference: result.reference,
      trackingCode: result.trackingCode ?? '',
      status: result.status,
      learnerName: result.learnerName,
    };
  }

  /* ------------------------------ the claim -------------------------------- */

  /** The status form's claim pair, answered with the reference or the one 404. */
  @Post('lookup')
  @HttpCode(200)
  lookup(@Body() dto: LookupPublicDto, @Req() req: Request) {
    this.limit('claim', req);
    return this.admissions.lookup(dto.reference.trim(), dto.code.trim(), this.clientIp(req));
  }

  /** Status under `x-tracking-code` — the applicant's home base. */
  @Get('applications/:reference/status')
  status(
    @Param('reference') reference: string,
    @Headers('x-tracking-code') trackingCode: string | undefined,
    @Req() req: Request,
  ) {
    this.limit('claim', req);
    return this.admissions.statusForApplicant(reference, trackingCode ?? null, this.clientIp(req));
  }

  /* ---------------------------- serving a file ----------------------------- */

  /**
   * Serves one applicant document (and a window's banner art) to whoever holds
   * its signed, short-TTL token — the same pattern as the media route, for the
   * same reason: an `<img>`/`<a href>` cannot carry a header. A wrong or
   * expired token is the same 404 as an unknown asset.
   */
  @Get('documents/:assetId')
  async serveDocument(
    @Param('assetId') assetId: string,
    @Query('token') token: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    this.limit('documentServe', req);
    const served = await this.admissions.serveDocument(assetId, token);
    const safeName = served.fileName.replace(/["\\\r\n]/g, '_');
    res.set({
      'Content-Type': served.mimeType,
      'Content-Length': String(served.bytes.length),
      // The sniffed type is authoritative; forbid the browser from re-guessing.
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${served.disposition}; filename="${safeName}"`,
      'Cache-Control': 'private, max-age=900',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return new StreamableFile(served.bytes);
  }

  /* -------------------------------- helpers -------------------------------- */

  /** Throws 429 when this source has spent its window on this surface. */
  private limit(surface: keyof typeof RATE, req: Request): void {
    const { limit, windowMs } = RATE[surface];
    AdmissionsRateLimiter.check(`${surface}:${this.clientIp(req) ?? 'unknown'}`, limit, windowMs);
  }

  /**
   * Express-resolved client IP. Never parse x-forwarded-for here: that header
   * is trustworthy only when Express has been configured with the exact
   * trusted-proxy topology. The Vercel entrypoint trusts one platform hop;
   * the ordinary Nest entrypoint trusts none by default, so a client cannot
   * spoof this value by supplying its own forwarded header. Never stored raw —
   * the service HMACs it before it touches the database.
   */
  private clientIp(req: Request): string | null {
    const ip = req.ip || req.socket?.remoteAddress || null;
    return ip && ip.length > 0 ? ip : null;
  }
}
