import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma, Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { RateLimiter } from '../../common/rate-limiter';
import { requireTenantCampusId } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { MAX_IMAGE_BYTES, type UploadedImage } from './image-file';
import { BadImageError, MediaService } from './media.service';
import { MEDIA_TOKEN_TTL_SECONDS, signMediaToken, verifyMediaToken } from './media-signing';

type MediaKind =
  | 'AVATAR'
  | 'CANDIDATE_PHOTO'
  | 'ELECTION_BANNER'
  | 'TASK_ATTACHMENT'
  | 'TASK_SUBMISSION';

const ALL_KINDS: readonly MediaKind[] = [
  'AVATAR',
  'CANDIDATE_PHOTO',
  'ELECTION_BANNER',
  'TASK_ATTACHMENT',
  'TASK_SUBMISSION',
];

/** Kinds an administrator may upload. Everything except a student's own submission. */
const ADMIN_ROLES: readonly Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];

/** Multer gets a ceiling above our own so the friendly message usually wins. */
const MULTER_LIMIT = MAX_IMAGE_BYTES + 1024 * 1024;

/**
 * Media pipeline. Upload is always authenticated; reading is by short-lived
 * signed URL, because an <img> tag cannot carry a bearer token.
 *
 * Every branch that reads or writes tenant data runs inside withTenant(), so
 * MediaAsset's RLS policy applies even to the token-authenticated read — the
 * campus in the token is the one that was HMAC-verified, not one from a header.
 */
@Controller('media')
export class MediaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  /* -------------------------------- upload --------------------------------- */

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTER_LIMIT } }))
  async upload(
    @UploadedFile() file: UploadedImage | undefined,
    @Query('kind') kind: string | undefined,
    @Req() req: { user: AuthUser },
  ) {
    const campusId = requireTenantCampusId();
    const resolvedKind = this.resolveKind(kind, req.user);

    try {
      return await this.media.withAssetCleanup((registerAsset) =>
        withTenant(this.prisma, campusId, async (tx) => {
          const asset = await this.media.createAsset(tx, campusId, file, resolvedKind, req.user.sub);
          registerAsset({ campusId, storageKey: asset.storageKey });
          return asset;
        }),
      );
    } catch (error) {
      if (error instanceof BadImageError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  /**
   * AVATAR is open to every role — a person's own picture. TASK_SUBMISSION is
   * the learner's own coursework: it belongs to whoever is answering, so a
   * student must be able to upload it or "attach your lab report" is a dead end
   * for the only person who has the report. Everything else is staff-only.
   *
   * Known limitation, stated rather than implied: upload is not task-scoped, so
   * it cannot check that the learner is enrolled in the task the file will be
   * attached to. Nothing is exposed by that — an unreserved asset is a file no
   * submission points at, and every read still goes through the campus RLS
   * policy and `assertVisible`. The task endpoints that actually LINK an asset
   * to a submission do check enrollment.
   */
  private resolveKind(kind: string | undefined, caller: AuthUser): MediaKind {
    const requested = (kind ?? 'AVATAR').toUpperCase() as MediaKind;
    if (!ALL_KINDS.includes(requested)) {
      throw new BadRequestException(`Unknown media kind: ${kind}`);
    }
    if (requested === 'AVATAR') return requested;
    if (requested === 'TASK_SUBMISSION') {
      if (caller.role === Role.STUDENT) {
        return requested;
      }
      throw new BadRequestException('Only the submitting learner may upload a task submission.');
    }
    if (!ADMIN_ROLES.includes(caller.role as Role)) {
      throw new BadRequestException(
        `Your role may only upload an AVATAR, not ${requested}.`,
      );
    }
    return requested;
  }

  /* -------------------------------- delete --------------------------------- */

  /**
   * Deletes one asset: the person who uploaded it, or a campus administrator.
   * The lookup, the ownership decision and the row delete all run inside
   * withTenant(), so another campus's asset is simply "not found" — RLS is the
   * boundary, not the guard. 204 with no body; bytes are removed afterwards so
   * a failed row delete can never leave the classic orphan (a file without a
   * row is recoverable; the reverse is not).
   */
  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @Req() req: { user: AuthUser }): Promise<void> {
    const campusId = requireTenantCampusId();
    const asset = await withTenant(this.prisma, campusId, async (tx) => {
      // Serialize deletion against task submission attachment checks. The
      // submission service takes the same row locks before linking an asset.
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "MediaAsset" WHERE "id" = ${id} FOR UPDATE`;
      const found = await this.media.findInTenant(tx, id);
      if (!found || found.kind === 'APPLICANT_DOCUMENT') {
        throw new NotFoundException('Media not found');
      }

      const isOwner = found.uploadedById !== null && found.uploadedById === req.user.sub;
      if (!isOwner && !ADMIN_ROLES.includes(req.user.role as Role)) {
        // Phrase a refusal as absence — existence of someone else's upload is
        // not information a non-owner non-admin needs.
        throw new NotFoundException('Media not found');
      }

      if (found.kind === 'TASK_SUBMISSION') {
        const [submissionAttachment, answerAttachment] = await Promise.all([
          tx.taskSubmission.findFirst({
            where: { attachments: { array_contains: [found.id] } },
            select: { id: true },
          }),
          tx.taskAnswer.findFirst({
            where: { fileAssetIds: { has: found.id } },
            select: { id: true },
          }),
        ]);
        if (submissionAttachment || answerAttachment) {
          throw new ConflictException('This coursework file is attached to a submission and cannot be deleted.');
        }
      }

      // A media row may be referenced by profile, election, or admissions
      // configuration records as well as coursework. Never leave those
      // records pointing at deleted bytes. Applicant documents are already
      // denied above because their lifecycle is managed by admissions.
      const [
        personAvatar,
        userAvatar,
        electionBanner,
        candidatePhoto,
        admissionWindowBanner,
      ] = await Promise.all([
        tx.person.findFirst({ where: { photoAssetId: found.id }, select: { id: true } }),
        tx.user.findFirst({ where: { photoAssetId: found.id }, select: { id: true } }),
        tx.election.findFirst({ where: { bannerAssetId: found.id }, select: { id: true } }),
        tx.electionCandidate.findFirst({ where: { photoAssetId: found.id }, select: { id: true } }),
        tx.admissionWindow.findFirst({ where: { bannerAssetId: found.id }, select: { id: true } }),
      ]);
      if (personAvatar || userAvatar || electionBanner || candidatePhoto || admissionWindowBanner) {
        throw new ConflictException('This media file is in use and cannot be deleted.');
      }

      await tx.mediaAsset.delete({ where: { id: found.id } });
      return found;
    });
    await this.media.removeBytes([asset]);
  }

  /* ------------------------------ signed url ------------------------------- */

  /**
   * Mints a 15-minute URL for one asset, after checking the caller may see it.
   * This is the only place visibility is decided for a read; the signed route
   * below trusts the signature.
   */
  @Get(':id/url')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async signedUrl(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const campusId = requireTenantCampusId();
    const asset = await withTenant(this.prisma, campusId, async (tx) => {
      const found = await this.media.findInTenant(tx, id);
      if (!found) return null;
      await this.assertVisible(found, req.user, tx);
      return found;
    });
    if (!asset) throw new NotFoundException('Media not found');

    const token = signMediaToken({ assetId: asset.id, campusId: asset.campusId });
    return {
      id: asset.id,
      url: `/v1/media/${asset.id}?token=${encodeURIComponent(token)}`,
      expiresInSeconds: MEDIA_TOKEN_TTL_SECONDS,
      width: asset.width,
      height: asset.height,
    };
  }

  /**
   * Serves the bytes. Deliberately NOT behind JwtAuthGuard: the signature is
   * the credential. The campus inside the token becomes the RLS tenant, so a
   * forged or cross-campus token simply finds no row.
   */
  @Get(':id')
  async serve(
    @Param('id') id: string,
    @Query('token') token: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    // Signed URLs are bearer credentials, but the serving route is still
    // internet-reachable. Apply a generous per-source ceiling before HMAC,
    // database, or byte-read work; edge/distributed enforcement is separate.
    const sourceIp = req.ip || req.socket?.remoteAddress || 'unknown';
    RateLimiter.check(`media:serve:${sourceIp}`, 300, 60_000);
    const payload = verifyMediaToken(token);
    if (!payload || payload.assetId !== id) {
      throw new NotFoundException('Media not found');
    }

    // Lookup and byte-read share one tenant transaction: under the db driver
    // the bytes are columns of the row, and RLS hides the row from any client
    // without app.tenant_id set (see MediaService.readBytes).
    const found = await withTenant(this.prisma, payload.campusId, async (tx) => {
      const asset = await this.media.findInTenant(tx, id);
      if (!asset || asset.kind === 'APPLICANT_DOCUMENT') return null;
      return { asset, bytes: await this.media.readBytes(asset, tx) };
    });
    if (!found) throw new NotFoundException('Media not found');
    const { asset, bytes } = found;

    res.set({
      'Content-Type': asset.mimeType,
      'Content-Length': String(bytes.length),
      // The sniffed type is authoritative; forbid the browser from re-guessing.
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=900',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return new StreamableFile(bytes);
  }

  /* ------------------------------- visibility ------------------------------ */

  private async assertVisible(
    asset: { id: string; kind: string; uploadedById: string | null },
    caller: AuthUser,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    // Applicant records have a separate, record-bound download route.
    if (asset.kind === 'APPLICANT_DOCUMENT') throw new NotFoundException('Media not found');
    if (asset.kind === 'AVATAR' || asset.kind === 'CANDIDATE_PHOTO' || asset.kind === 'ELECTION_BANNER') {
      // Campus members may see these. RLS has already confined us to the campus.
      return;
    }
    // The uploader may always retrieve their own file.
    if (asset.uploadedById && asset.uploadedById === caller.sub) return;

    // Task APIs admit only the assigned faculty member and campus/network
    // oversight. Media retrieval must enforce the same boundary rather than
    // treating every staff role as a reader of every learner submission.
    if (caller.role === Role.SUPER_ADMIN || caller.role === Role.CAMPUS_ADMIN) return;
    if (asset.kind === 'TASK_SUBMISSION' && caller.role === Role.FACULTY) {
      const [submissionAttachment, answerAttachment] = await Promise.all([
        tx.taskSubmission.findFirst({
          where: {
            task: { load: { facultyId: caller.sub } },
            attachments: { array_contains: [asset.id] },
          },
          select: { id: true },
        }),
        tx.taskAnswer.findFirst({
          where: {
            fileAssetIds: { has: asset.id },
            submission: { task: { load: { facultyId: caller.sub } } },
          },
          select: { id: true },
        }),
      ]);
      if (submissionAttachment || answerAttachment) return;
    }
    throw new NotFoundException('Media not found');
  }
}
