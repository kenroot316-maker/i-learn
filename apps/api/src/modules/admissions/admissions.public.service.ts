import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { MediaService } from '../media/media.service';
import { MEDIA_TOKEN_TTL_SECONDS, signMediaToken, verifyMediaToken } from '../media/media-signing';
import {
  MAX_DOCUMENT_BYTES,
  type ApplicantDocumentMime,
  type SniffedDocument,
  type UploadedDocument,
  type WrittenDocument,
  validateDocumentUpload,
  writeDocumentBytes,
  cleanupDocumentBytesOnFailure,
} from './admissions.documents';
import {
  assertLevelShape,
  duplicateKeyOf,
  isSubmitBlocker,
  isoDay,
  nextActionFor,
  requirementApplies,
  SATISFIED_STATUSES,
} from './admissions.levels';
import {
  ApplicationDataDto,
  CreateDraftDto,
  DocumentDecisionDto,
  DocumentUploadDto,
  PatchDraftDto,
  ResolveDto,
  StatusDto,
  SubmitDto,
} from './admissions.dto';

type Tx = Prisma.TransactionClient;

/* -------------------------------------------------------------------------- */
/* Secrets                                                                    */
/* -------------------------------------------------------------------------- */

function secret(): string {
  return process.env.ADMISSIONS_IP_SECRET ?? process.env.JWT_SECRET ?? 'dev-secret-change-me';
}

/** The tracking code and the draft token are both 256-bit randoms. */
function mintSecret(): string {
  return randomBytes(32).toString('base64url');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(value: string): string {
  return createHmac('sha256', secret()).update(value).digest('hex');
}

/* -------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* -------------------------------------------------------------------------- */

/** One checklist line, exactly as the frozen contract renders it. */
export interface ChecklistItem {
  code: string;
  label: string;
  description: string | null;
  mode: string;
  required: boolean;
  guidance: string | null;
  order: number;
  status: string;
  deferredUntil: string | null;
  reviewerNote: string | null;
  filename: string | null;
  byteSize: number | null;
  /**
   * ADDITIVE to the frozen shape. Without it the checklist could say a document
   * was uploaded but could never let anyone look at it. Signed and short-TTL,
   * exactly like a media URL, and null whenever there is no file.
   */
  documentUrl: string | null;
  /* ── ADDITIVE (M4 registrar desk) ────────────────────────────────────────
   * The desk's checklist reader (components/registrar/admissions/types.ts,
   * `toChecklistItem`) wants the row identity and the receive timestamp so it
   * can key a line and show "received when". Null `id` = the requirement has
   * no ApplicationDocument row yet (the pre-material state). */
  id: string | null;
  requirementId: string;
  receivedAt: string | null;
}

/**
 * The display status of an item that has no `ApplicationDocument` row yet —
 * which is every item before submit. A DECLARE item is presented on site and is
 * therefore already "declared"; a SCHOOL_REQUESTS item is one the school will
 * request; an UPLOAD item is simply still expected.
 */
function preMaterialStatus(mode: string): string {
  if (mode === 'DECLARE') return 'DECLARED';
  if (mode === 'SCHOOL_REQUESTS') return 'REQUESTED';
  return 'EXPECTED';
}

/** Status a requirement takes when it is materialised at submit time. */
function materialStatus(mode: string): string {
  // A DECLARE item is ticked, so we record it as satisfied. A SCHOOL_REQUESTS
  // item is one the school now requests from the previous school — it is
  // visible to the registrar and never blocks the family (DO 54, s. 2016).
  if (mode === 'DECLARE') return 'UPLOADED';
  if (mode === 'SCHOOL_REQUESTS') return 'REQUESTED';
  return 'EXPECTED';
}

/**
 * Checklist line → the applicant-facing `DocumentView` the (apply) web half
 * merges over its locally-derived list. Only the changed fields matter to that
 * merge, but the whole mapped shape is returned so the payload is honest on
 * its own.
 */
export function toDocumentView(item: ChecklistItem): {
  code: string;
  label: string;
  description: string | null;
  guidance: string | null;
  mode: string;
  required: boolean;
  status: string;
  reviewerNote: string | null;
  deferredUntil: string | null;
  fileName: string | null;
  uploadedAt: string | null;
} {
  return {
    code: item.code,
    label: item.label,
    description: item.description,
    guidance: item.guidance,
    mode: item.mode,
    required: item.required,
    status: item.status,
    reviewerNote: item.reviewerNote,
    deferredUntil: item.deferredUntil,
    fileName: item.filename,
    uploadedAt: item.receivedAt,
  };
}

/**
 * The applicant-facing fetch layer (apps/web/src/lib/public-api.ts) rides
 * credentials in HEADERS, not in the body:
 *   - `x-draft-token`  — the browser-local token for an unfinished draft,
 *   - `x-tracking-code` — the one-time code shown at submit.
 * Neither request therefore carries the campus code the service's own DTOs
 * ask for, and the tenant cannot be resolved the way `resolveCampus` does it.
 * What CAN be done without a tenant is list the campuses (`Campus` has no
 * RLS — that is the whole reason the admission code lives there), probe each
 * one inside `withTenant` for THE application the presented credential names,
 * and stop at the first hit. A credential is a 256-bit secret, so the probe
 * selects at most one row in at most one campus; every miss raises the same
 * `notFound()` as every other miss, so the probe leaks no more than a single
 * campus lookup would.
 */
interface LocatedApplication {
  campusId: string;
  applicationId: string;
}

/**
 * The public admissions surface.
 *
 * HOW TENANCY WORKS HERE
 * The caller is anonymous and supplies only a campus code. That code is turned
 * into a campus id SERVER-SIDE (`Campus.admissionCode`), and the resolved id —
 * never anything from the body — becomes the tenant for every subsequent read
 * and write via `withTenant`. `Campus` carries no RLS, so the resolution itself
 * runs outside a tenant transaction; the five admission tables do, and every
 * statement touching them is inside the transaction. On the applicant-header
 * routes (draft token / tracking code in a header) the tenant is found by the
 * cross-campus probe above — still server-side, still never from the body.
 *
 * NO ORACLE
 * A wrong code, a code whose campus has no open window, and a wrong tracking
 * code all raise the SAME 404 from the SAME helper, so the response cannot be
 * used to tell "campus exists" from "campus does not".
 *
 * NO PERSON AT INTAKE
 * Nothing here writes a `Person`. Applicant data lives on `Application` until a
 * registrar accepts it, at which point the registrar-side service provisions the
 * Person + Student in one transaction.
 */
@Injectable()
export class AdmissionsPublicService {
  private readonly logger = new Logger(AdmissionsPublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  /* ------------------------------- resolve -------------------------------- */

  /**
   * The campus landing payload (`PublicCampusPayload` in the (apply) half).
   *
   * A campus with a code but no open window is NOT a 404: the landing page
   * renders the honest "not accepting right now" state from `window: null`,
   * and the closed/coming-soon card from the window that is nearest in time.
   * Only an unknown code is a 404 — the one thing the page cannot render.
   */
  async resolve(dto: ResolveDto) {
    // Campus has no RLS, so the landing read needs no tenant — the same
    // property that lets an anonymous family resolve a code at all.
    const campus = await this.prisma.campus.findUnique({
      where: { admissionCode: dto.code },
      select: { id: true, name: true, slug: true, levelTypes: true },
    });
    if (!campus) this.notFound();

    const { window, nextWindow, requirements } = await withTenant(this.prisma, campus.id, async (tx) => {
      const now = new Date();
      const windows = await tx.admissionWindow.findMany({
        where: { campusId: campus.id },
        orderBy: { opensAt: 'desc' },
      });

      // The window the landing page shows, in priority order: open now, then
      // the next one still to open, then the most recent one that ran. The
      // state is evaluated SERVER-SIDE (§4.6) — a phone with a wrong clock
      // must not see a form the server will refuse.
      const hasCapacity = (w: (typeof windows)[number]) =>
        w.submissionCap === null || w.submissions < w.submissionCap;
      const openNow = windows.find(
        (w) => w.status === 'OPEN' && w.opensAt <= now && w.closesAt >= now && hasCapacity(w),
      );
      const opensLater = windows
        .filter((w) => w.status === 'OPEN' && w.opensAt > now && hasCapacity(w))
        .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime())[0];
      const ran = windows
        .filter((w) => w.status !== 'OPEN' || w.closesAt < now || !hasCapacity(w))
        .sort((a, b) => b.closesAt.getTime() - a.closesAt.getTime())[0];

      const current = openNow ?? opensLater ?? ran ?? null;
      const state = openNow ? 'OPEN' : opensLater ? 'NOT_YET_OPEN' : current ? 'CLOSED' : null;

      // "There is a later window to point a family at" — the next thing that
      // opens, whenever that is not the window already on screen.
      const next = windows
        .filter((w) => w.opensAt > now && w.id !== current?.id && hasCapacity(w))
        .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime())[0];

      const requirementRows = current
        ? await tx.admissionRequirement.findMany({
            where: { windowId: current.id },
            orderBy: [{ order: 'asc' }, { code: 'asc' }],
          })
        : [];

      return {
        window:
          current && state
            ? {
                id: current.id,
                name: current.name,
                state,
                opensAt: current.opensAt,
                closesAt: current.closesAt,
                blurb: current.blurb,
                bannerUrl: current.bannerAssetId
                  ? this.documentUrl(current.bannerAssetId, campus.id)
                  : null,
                levelTypes: current.levelTypes,
                privacyNoticeVersion: current.privacyNoticeVersion,
                documentsDeleteAfterDays: current.documentsDeleteAfterDays,
              }
            : null,
        nextWindow: next ? { name: next.name, opensAt: next.opensAt } : null,
        requirements: requirementRows.map((requirement) => ({
          code: requirement.code,
          label: requirement.label,
          description: requirement.description,
          guidance: requirement.guidance,
          mode: requirement.mode,
          required: requirement.required,
          order: requirement.order,
          levelTypes: requirement.levelTypes,
          applicantTypes: requirement.applicantTypes,
        })),
      };
    });

    return {
      campus: {
        name: campus.name,
        code: dto.code,
        slug: campus.slug,
        intro: null,
        levelTypes: campus.levelTypes,
        contact: {},
        // The landing card's optional art. The URL is signed and short-TTL and
        // loads directly in an <img> — the applicant never mints anything.
        bannerUrl: window?.bannerUrl ?? null,
      },
      window,
      nextWindow,
      requirements,
    };
  }

  /* ---------------------------- draft lifecycle --------------------------- */

  async createDraft(dto: CreateDraftDto, ip: string | null, userAgent: string | null) {
    const campus = await this.resolveCampus(dto.code);

    return withTenant(this.prisma, campus.id, async (tx) => {
      const window = await this.openWindow(tx, campus.id);
      if (!window) this.notFound();

      const applicationNo = await this.allocateApplicationNo(tx, campus.id, window.academicYearId);
      const draftToken = mintSecret();
      // The tracking code is minted NOW so `codeHash` is never null, but it is
      // not disclosed until submit. It is shown exactly once, at submit.
      const trackingCode = mintSecret();

      const application = await tx.application.create({
        data: {
          campusId: campus.id,
          windowId: window.id,
          applicationNo,
          codeHash: sha256(trackingCode),
          draftTokenHash: sha256(draftToken),
          status: 'DRAFT',
          // Non-nullable columns need a starting value; the applicant supplies
          // the real ones as they fill the form, and submit re-validates them.
          applicantType: 'NEW_STUDENT',
          levelType: window.levelTypes[0],
          gradeLevel: '',
          firstName: '',
          lastName: '',
        },
        select: { id: true, applicationNo: true },
      });

      await tx.admissionEvent.create({
        data: {
          campusId: campus.id,
          applicationId: application.id,
          kind: 'DRAFT_STARTED',
          ipHash: this.ipHash(ip),
          userAgent: userAgent?.slice(0, 300) ?? null,
        },
      });

      return { reference: application.applicationNo, draftToken, windowId: window.id };
    });
  }

  async patchDraft(reference: string, dto: PatchDraftDto) {
    const campus = await this.resolveCampus(dto.code);
    return this.patchInTenant(campus.id, reference, dto.draftToken, dto.data);
  }

  /** The field-mapping half of a draft PATCH, shared by every caller. */
  private async patchInTenant(
    campusId: string,
    reference: string,
    draftToken: string,
    incoming: ApplicationDataDto,
  ): Promise<{ reference: string; status: string }> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const located = await this.draftBy(reference, draftToken, campusId, tx);
      if (!located) this.notFound();
      await this.assertWindowActive(tx, campusId, located.windowId);
      // Serialize draft edits with submission and registrar decisions.
      const [locked] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status" FROM "Application" WHERE "id" = ${located.id} AND "campusId" = ${campusId} FOR UPDATE`;
      if (!locked) this.notFound();
      if (locked.status !== 'DRAFT') throw new ConflictException('This application has already been submitted.');
      const application = await this.draftBy(reference, draftToken, campusId, tx);
      if (!application) this.notFound();

      const data: Prisma.ApplicationUncheckedUpdateInput = {};
      if (incoming.applicantType !== undefined) data.applicantType = incoming.applicantType as never;
      if (incoming.levelType !== undefined) data.levelType = incoming.levelType as never;
      if (incoming.gradeLevel !== undefined) data.gradeLevel = incoming.gradeLevel;
      if (incoming.program !== undefined) data.program = incoming.program;
      if (incoming.track !== undefined) data.track = incoming.track;
      if (incoming.alternateProgram !== undefined) data.alternateProgram = incoming.alternateProgram;
      if (incoming.department !== undefined) data.department = incoming.department;
      if (incoming.priorStrand !== undefined) data.priorStrand = incoming.priorStrand;
      if (incoming.firstName !== undefined) data.firstName = incoming.firstName;
      if (incoming.lastName !== undefined) data.lastName = incoming.lastName;
      if (incoming.middleName !== undefined) data.middleName = incoming.middleName;
      if (incoming.sex !== undefined) data.sex = incoming.sex;
      if (incoming.birthDate !== undefined) data.birthDate = new Date(incoming.birthDate);
      if (incoming.birthPlace !== undefined) data.birthPlace = incoming.birthPlace;
      if (incoming.nationality !== undefined) data.nationality = incoming.nationality;
      if (incoming.religion !== undefined) data.religion = incoming.religion;
      if (incoming.lrn !== undefined) data.lrn = incoming.lrn;
      if (incoming.addressStreet !== undefined) data.addressStreet = incoming.addressStreet;
      if (incoming.addressBarangay !== undefined) data.addressBarangay = incoming.addressBarangay;
      if (incoming.addressCity !== undefined) data.addressCity = incoming.addressCity;
      if (incoming.addressProvince !== undefined) data.addressProvince = incoming.addressProvince;
      if (incoming.guardianName !== undefined) data.guardianName = incoming.guardianName;
      if (incoming.guardianRelation !== undefined) data.guardianRelation = incoming.guardianRelation;
      if (incoming.guardianPhone !== undefined) data.guardianPhone = incoming.guardianPhone;
      if (incoming.guardianEmail !== undefined) data.guardianEmail = incoming.guardianEmail;
      if (incoming.previousSchool !== undefined) data.previousSchool = incoming.previousSchool;
      if (incoming.previousSchoolAddress !== undefined) {
        data.previousSchoolAddress = incoming.previousSchoolAddress;
      }
      if (incoming.lastGradeCompleted !== undefined) {
        data.lastGradeCompleted = incoming.lastGradeCompleted;
      }
      if (incoming.consentName !== undefined) data.consentName = incoming.consentName;

      const updated = await tx.application.update({
        where: { id: application.id },
        data,
        select: { applicationNo: true, status: true },
      });
      return { reference: updated.applicationNo, status: updated.status };
    });
  }

  /* ------------------------------ checklist ------------------------------- */

  async requirements(reference: string, dto: { code: string; draftToken: string }) {
    const campus = await this.resolveCampus(dto.code);

    return withTenant(this.prisma, campus.id, async (tx) => {
      const application = await this.draftBy(reference, dto.draftToken, campus.id, tx);
      if (!application) this.notFound();
      await this.assertWindowActive(tx, campus.id, application.windowId);

      const items = await this.checklist(tx, campus.id, application);
      return {
        levelType: application.levelType,
        applicantType: application.applicantType,
        items,
      };
    });
  }

  /* -------------------------------- submit -------------------------------- */

  async submit(reference: string, dto: SubmitDto, ip: string | null) {
    const campus = await this.resolveCampus(dto.code);

    return withTenant(this.prisma, campus.id, async (tx) => {
      const located = await this.draftBy(reference, dto.draftToken, campus.id, tx);
      if (!located) this.notFound();
      const window = await this.windowForApplication(tx, campus.id, located.windowId);

      return this.submitTx(tx, campus.id, located.id, located.applicationNo, window, dto, ip);
    });
  }

  /** Everything a submit writes, from the FOR UPDATE lock to the event. */
  private async submitTx(
    tx: Tx,
    campusId: string,
    applicationId: string,
    applicationNo: string,
    window: { id: string; submissionCap: number | null; submissions: number; privacyNoticeVersion: string },
    dto: Pick<SubmitDto, 'idempotencyKey' | 'consentName'>,
    ip: string | null,
  ) {
    // Serialise submissions on this one application. Without the lock, a
    // double-click racers two materialisation passes and two sequence bumps.
    const [locked] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "Application" WHERE "id" = ${applicationId} FOR UPDATE`;
    if (!locked) this.notFound();

    /* ---------------------- idempotent re-submit ---------------------- */
    if (locked.status !== 'DRAFT') {
      const prior = await tx.admissionEvent.findFirst({
        where: { applicationId, kind: 'SUBMITTED' },
        orderBy: { createdAt: 'desc' },
      });
      const meta = (prior?.meta ?? null) as { idempotencyKey?: string } | null;
      if (meta?.idempotencyKey && meta.idempotencyKey === dto.idempotencyKey) {
        // Same key, already submitted: a retry after a lost response. The
        // tracking code was shown once and is not recoverable, so it is not
        // re-issued — the applicant uses the one they were given.
        return { applicationNo, trackingCode: null, firstName: null, lastName: null };
      }
      throw new ConflictException('This application has already been submitted.');
    }
    const application = await tx.application.findUniqueOrThrow({ where: { id: applicationId } });

    /* --------------------- level shape + consent ---------------------- */
    assertLevelShape(application);
    // The parent/guardian acknowledgement is required under RA 10173, but it
    // may have been captured on the draft (the form's consent step) rather
    // than repeated on the submit body. Accept either, and refuse only when
    // NEITHER carries a name — a submit with no acknowledger is not a valid
    // consent and must not be recorded as one.
    const consentName = (dto.consentName ?? '').trim() || (application.consentName ?? '').trim();
    if (!consentName) {
      throw new BadRequestException(
        'The name of the parent or guardian giving consent is required to submit.',
      );
    }
    const consentAt = new Date();
    const duplicateKey = duplicateKeyOf({
      campusId,
      levelType: application.levelType,
      lastName: application.lastName,
      firstName: application.firstName,
      birthDate: application.birthDate,
    });

    /* ------------------ materialise the checklist --------------------- */
    const requirements = await this.applicableRequirements(tx, application);
    const existing = await tx.applicationDocument.findMany({
      where: { applicationId },
      select: { requirementId: true },
    });
    const have = new Set(existing.map((row) => row.requirementId));

    for (const requirement of requirements) {
      if (have.has(requirement.id)) continue; // an upload may precede submit
      await tx.applicationDocument.create({
        data: {
          campusId,
          applicationId,
          requirementId: requirement.id,
          status: materialStatus(requirement.mode) as never,
        },
      });
    }

    /* ------------------------- the submit gate ------------------------ */
    // `isSubmitBlocker` reads mode/required off the REQUIREMENT and status off
    // the document row — the two live on different objects, so the shape is
    // assembled here rather than passed the row whole (which would read an
    // undefined `mode` and never block anything).
    const docs = await this.documentRows(tx, applicationId);
    const blockers = docs
      .filter((doc) => requirementApplies(doc.requirement, application.levelType, application.applicantType))
      .filter((doc) =>
        isSubmitBlocker({
          mode: doc.requirement.mode,
          required: doc.requirement.required,
          status: doc.status,
        }),
      )
      .map((doc) => doc.requirement.code);
    if (blockers.length > 0) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: `Missing required documents: ${blockers.join(', ')}. Upload them, or defer them.`,
        missing: blockers,
      });
    }

    /* --------------------------- the cap ------------------------------ */
    // The per-application lock above does not serialize different applicants.
    // Lock and re-read the shared window so concurrent submissions cannot
    // both pass a stale remaining-capacity check.
    const [windowLock] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "AdmissionWindow"
      WHERE "id" = ${window.id} AND "campusId" = ${campusId}
      FOR UPDATE`;
    if (!windowLock) this.notFound();
    const currentWindow = await tx.admissionWindow.findUniqueOrThrow({
      where: { id: window.id },
    });
    const now = new Date();
    if (
      currentWindow.status !== 'OPEN' ||
      now < currentWindow.opensAt ||
      now > currentWindow.closesAt
    ) {
      throw new ConflictException('This admission window is no longer accepting submissions.');
    }
    if (
      currentWindow.submissionCap !== null &&
      currentWindow.submissions >= currentWindow.submissionCap
    ) {
      throw new HttpException(
        {
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'This admission window has reached its submission limit.',
        },
        HttpStatus.CONFLICT,
      );
    }

    /* ------------------------- commit submit -------------------------- */
    const trackingCode = mintSecret();
    const updated = await tx.application.update({
      where: { id: application.id },
      data: {
        status: 'SUBMITTED',
        submittedAt: consentAt,
        consentVersion: currentWindow.privacyNoticeVersion,
        consentAt,
        consentName,
        duplicateKey,
        codeHash: sha256(trackingCode),
        codeIssuedAt: consentAt,
        // The draft token has done its job; retiring it means the reference
        // alone can no longer move the application.
        draftTokenHash: null,
      },
      select: { applicationNo: true, firstName: true, lastName: true },
    });
    await tx.admissionWindow.update({
      where: { id: window.id },
      data: { submissions: { increment: 1 } },
    });
    await tx.admissionEvent.create({
      data: {
        campusId,
        applicationId,
        kind: 'SUBMITTED',
        ipHash: this.ipHash(ip),
        meta: {
          idempotencyKey: dto.idempotencyKey,
          documents: docs.length,
          duplicateKey,
        } as Prisma.InputJsonValue,
      },
    });

    return {
      applicationNo: updated.applicationNo,
      trackingCode,
      firstName: updated.firstName,
      lastName: updated.lastName,
    };
  }

  /* -------------------------------- status -------------------------------- */

  async status(dto: StatusDto, ip: string | null) {
    const located = await this.locatePublic(dto.reference, dto.code, undefined);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const application = await this.applicationFor(tx, located.campusId, located.applicationId);
      return this.statusPayload(tx, located.campusId, application, ip);
    });
  }

  /** Application + window + campus, the shape every status read needs. */
  private async applicationFor(tx: Tx, campusId: string, applicationId: string) {
    // NOTE: status does NOT require an open window. A submitted application
    // must stay readable with its tracking code after intake closes — that is
    // the entire point of the code.
    const application = await tx.application.findFirst({
      where: { id: applicationId, campusId },
      include: {
        window: true,
        campus: { select: { name: true, admissionCode: true } },
      },
    });
    if (!application) this.notFound();
    return application;
  }

  /** The status payload, shared by the campus-code and tracking-code routes. */
  private async statusPayload(
    tx: Tx,
    campusId: string,
    application: Awaited<ReturnType<AdmissionsPublicService['applicationFor']>>,
    ip: string | null,
  ) {
    const items = await this.checklist(tx, campusId, application);
    await tx.admissionEvent.create({
      data: {
        campusId,
        applicationId: application.id,
        kind: 'VIEWED',
        ipHash: this.ipHash(ip),
      },
    });

    const fullName = [application.firstName, application.middleName, application.lastName]
      .filter((part) => part && part.trim().length > 0)
      .join(' ');

    return {
      // Both keys carry the same number: `reference` is the applicant-facing
      // name, `applicationNo` the one the older callers read.
      reference: application.applicationNo,
      applicationNo: application.applicationNo,
      status: application.status,
      levelType: application.levelType,
      gradeLevel: application.gradeLevel,
      program: application.program,
      track: application.track,
      applicantType: application.applicantType,
      learner: {
        fullName: fullName || 'Applicant',
        levelType: application.levelType,
        gradeLevel: application.gradeLevel,
        program: application.program,
        applicantType: application.applicantType,
      },
      submittedAt: application.submittedAt,
      decisionNote: application.decisionNote,
      campus: {
        name: application.campus.name,
        code: application.campus.admissionCode ?? '',
        contact: {},
      },
      documentsDeleteAfter: application.documentsDeleteAfter,
      documents: items,
      nextAction: nextActionFor(
        application.status,
        items.map((item) => ({
          mode: item.mode,
          required: item.required,
          status: item.status,
        })),
      ),
      // Exam scheduling is a later slice (docs/08 §7); the key exists so the
      // status page renders the same shape either way.
      exam: null,
    };
  }

  /* ------------------------------- uploads -------------------------------- */

  async uploadDocument(
    reference: string,
    requirementCode: string,
    dto: DocumentUploadDto,
    file: UploadedDocument | undefined,
    ip: string | null,
  ) {
    const sniffed = this.sniffOrThrow(file);
    const located = await this.locatePublic(reference, dto.code, dto.draftToken);
    if (!located) this.notFound();

    return cleanupDocumentBytesOnFailure((registerWritten) =>
      withTenant(this.prisma, located.campusId, async (tx) => {
        const application = await tx.application.findFirst({
          where: { id: located.applicationId, campusId: located.campusId },
        });
        if (!application) this.notFound();
        await this.assertWindowActive(tx, located.campusId, application.windowId);

        return this.uploadTx(
          tx,
          located.campusId,
          application.id,
          requirementCode,
          sniffed,
          file,
          ip,
          registerWritten,
        );
      }),
    );
  }

  /** Size + magic-byte gate, failing on the cheapest check first. */
  private sniffOrThrow(file: UploadedDocument | undefined): SniffedDocument {
    const validation = validateDocumentUpload(file);
    if ('reason' in validation) {
      if (validation.tooLarge) {
        throw new HttpException(
          { statusCode: 413, error: 'Payload Too Large', message: validation.reason },
          HttpStatus.PAYLOAD_TOO_LARGE,
        );
      }
      throw new HttpException(
        { statusCode: 415, error: 'Unsupported Media Type', message: validation.reason },
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    return validation.document;
  }

  /** The upload write, from the requirement lookup to the UPLOADED event. */
  private async uploadTx(
    tx: Tx,
    campusId: string,
    applicationId: string,
    requirementCode: string,
    sniffed: SniffedDocument,
    file: UploadedDocument | undefined,
    ip: string | null,
    registerWritten: (written: WrittenDocument) => void,
  ) {
    // An upload must finish before submit or fail after it; never attach a
    // late document to an already-submitted application.
    const [locked] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "Application" WHERE "id" = ${applicationId} AND "campusId" = ${campusId} FOR UPDATE`;
    if (!locked) this.notFound();
    if (locked.status !== 'DRAFT') throw new ConflictException('This application has already been submitted.');
    const application = await tx.application.findFirst({
      where: { id: applicationId, campusId },
      select: { id: true, windowId: true },
    });
    if (!application) this.notFound();

    const requirement = await tx.admissionRequirement.findFirst({
      where: { windowId: application.windowId, code: requirementCode },
    });
    if (!requirement) this.notFound();
    if (requirement.mode !== 'UPLOAD') {
      throw new BadRequestException(
        requirement.mode === 'SCHOOL_REQUESTS'
          ? 'This document is requested by the school and has no upload slot.'
          : 'This requirement is declared on the form and has no upload slot.',
      );
    }

    const written = await writeDocumentBytes(campusId, file!.buffer, sniffed.extension);
    registerWritten(written);

    // The outer cleanup wrapper surrounds withTenant() itself, so it also
    // compensates if Prisma rejects while committing after this callback returns.
    const asset = await tx.mediaAsset.create({
      data: {
        campusId,
        kind: 'APPLICANT_DOCUMENT',
        mimeType: sniffed.mimeType,
        byteSize: written.byteSize,
        width: sniffed.width,
        height: sniffed.height,
        checksum: written.checksum,
        storageKey: written.storageKey,
        bytes: written.bytes,
        originalName: file!.originalname?.slice(0, 255) ?? null,
      },
      select: { id: true },
    });

    // Read first, then create or update — never upsert on a nullable-keyed
    // unique. Here the key is (applicationId, requirementId), both non-null.
    const existingRow = await tx.applicationDocument.findFirst({
      where: { applicationId: application.id, requirementId: requirement.id },
      select: { id: true },
    });
    const row = existingRow
      ? await tx.applicationDocument.update({
          where: { id: existingRow.id },
          data: {
            status: 'UPLOADED',
            assetId: asset.id,
            receivedAt: new Date(),
            deferredUntil: null,
            reviewerNote: null,
          },
        })
      : await tx.applicationDocument.create({
          data: {
            campusId,
            applicationId: application.id,
            requirementId: requirement.id,
            status: 'UPLOADED',
            assetId: asset.id,
            receivedAt: new Date(),
          },
        });

    await tx.admissionEvent.create({
      data: {
        campusId,
        applicationId: application.id,
        kind: 'UPLOADED',
        ipHash: this.ipHash(ip),
        meta: {
          requirementCode,
          mimeType: sniffed.mimeType,
          byteSize: written.byteSize,
        } as Prisma.InputJsonValue,
      },
    });

    return {
      requirementCode,
      status: row.status,
      filename: file!.originalname ?? written.storageKey,
      byteSize: written.byteSize,
    };
  }

  async decideDocument(
    reference: string,
    requirementCode: string,
    dto: DocumentDecisionDto,
    ip: string | null,
  ) {
    const located = await this.locatePublic(reference, dto.code, dto.draftToken);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const application = await tx.application.findFirst({
        where: { id: located.applicationId, campusId: located.campusId },
      });
      if (!application) this.notFound();
      await this.assertWindowActive(tx, located.campusId, application.windowId);

      return this.decideTx(
        tx,
        located.campusId,
        application.id,
        requirementCode,
        dto.action,
        dto.deferredUntil ?? null,
        ip,
      );
    });
  }

  /**
   * The family's own answer to one document: DEFER ("I will bring it later" —
   * the Affidavit-of-Undertaking path, docs/08 §2.4) or UNDEFER (back to
   * "still expected", unless a file is already attached).
   */
  private async decideTx(
    tx: Tx,
    campusId: string,
    applicationId: string,
    requirementCode: string,
    action: 'DEFER' | 'UNDEFER',
    deferredUntil: string | null,
    ip: string | null,
  ) {
    // Family deferrals are draft-only and must serialize with submission.
    const [locked] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "Application" WHERE "id" = ${applicationId} AND "campusId" = ${campusId} FOR UPDATE`;
    if (!locked) this.notFound();
    if (locked.status !== 'DRAFT') throw new ConflictException('This application has already been submitted.');
    const application = await tx.application.findFirst({
      where: { id: applicationId, campusId },
      select: { id: true, windowId: true },
    });
    if (!application) this.notFound();

    const requirement = await tx.admissionRequirement.findFirst({
      where: { windowId: application.windowId, code: requirementCode },
    });
    if (!requirement || requirement.mode !== 'UPLOAD') this.notFound();

    // A missing row is materialised here: deferral is allowed before submit
    // even though the row would otherwise be created at submit.
    const existing = await tx.applicationDocument.findFirst({
      where: { applicationId: application.id, requirementId: requirement.id },
      select: { id: true, status: true },
    });

    if (action === 'DEFER') {
      const windowRow = await tx.admissionWindow.findFirstOrThrow({
        where: { id: application.windowId },
        select: { closesAt: true },
      });
      const until = deferredUntil ? new Date(deferredUntil) : windowRow.closesAt;
      const row = existing
        ? await tx.applicationDocument.update({
            where: { id: existing.id },
            data: { status: 'DEFERRED', deferredUntil: until },
          })
        : await tx.applicationDocument.create({
            data: {
              campusId,
              applicationId: application.id,
              requirementId: requirement.id,
              status: 'DEFERRED',
              deferredUntil: until,
            },
          });
      await tx.admissionEvent.create({
        data: {
          campusId,
          applicationId: application.id,
          kind: 'DOC_DEFERRED',
          ipHash: this.ipHash(ip),
          meta: { requirementCode, deferredUntil: until.toISOString() } as Prisma.InputJsonValue,
        },
      });
      return {
        requirementCode,
        status: row.status,
        deferredUntil: row.deferredUntil,
      };
    }

    // UNDEFER — back to "still expected", unless a file is already attached.
    if (!existing) {
      return { requirementCode, status: preMaterialStatus(requirement.mode), deferredUntil: null };
    }
    const row = await tx.applicationDocument.update({
      where: { id: existing.id },
      data: {
        status: existing.status === 'UPLOADED' ? 'UPLOADED' : 'EXPECTED',
        deferredUntil: null,
      },
    });
    return { requirementCode, status: row.status, deferredUntil: row.deferredUntil };
  }

  /**
   * Records the applicant's tick on a DECLARE item ("presented on site").
   * Nothing crosses the wire, so the write is the row and nothing else — and a
   * DECLARE item materialised as UPLOADED is exactly what submit does with it
   * (`materialStatus`), so declaring early cannot disagree with submitting.
   */
  private async declareTx(
    tx: Tx,
    campusId: string,
    applicationId: string,
    requirementCode: string,
    ip: string | null,
  ) {
    // A tracking code remains valid for read-only status access after submit.
    // Declaration is a draft mutation: lock and re-check the parent so it
    // serializes with submit and cannot change checklist evidence afterward.
    const [locked] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "Application"
      WHERE "id" = ${applicationId} AND "campusId" = ${campusId}
      FOR UPDATE`;
    if (!locked) this.notFound();
    if (locked.status !== 'DRAFT') {
      throw new ConflictException('This application has already been submitted.');
    }
    const application = await tx.application.findFirst({
      where: { id: applicationId, campusId, status: 'DRAFT' },
      select: { id: true, windowId: true },
    });
    if (!application) this.notFound();

    const requirement = await tx.admissionRequirement.findFirst({
      where: { windowId: application.windowId, code: requirementCode },
    });
    if (!requirement) this.notFound();
    if (requirement.mode !== 'DECLARE') {
      throw new BadRequestException(
        requirement.mode === 'SCHOOL_REQUESTS'
          ? 'This document is requested by the school and has no declaration to tick.'
          : 'This requirement is uploaded, not declared on the form.',
      );
    }

    const existing = await tx.applicationDocument.findFirst({
      where: { applicationId: application.id, requirementId: requirement.id },
      select: { id: true, status: true },
    });
    const status = materialStatus('DECLARE');
    const row = existing
      ? await tx.applicationDocument.update({
          where: { id: existing.id },
          data: { status: status as never },
        })
      : await tx.applicationDocument.create({
          data: {
            campusId,
            applicationId: application.id,
            requirementId: requirement.id,
            status: status as never,
          },
        });

    await tx.admissionEvent.create({
      data: {
        campusId,
        applicationId: application.id,
        kind: 'DECLARED',
        ipHash: this.ipHash(ip),
        meta: { requirementCode } as Prisma.InputJsonValue,
      },
    });

    return { requirementCode, status: row.status, deferredUntil: row.deferredUntil };
  }

  /* ---------------------------- serve a file ------------------------------ */

  /**
   * Serves one applicant document. Signed and short-TTL, like the media route.
   *
   * A PDF is ALWAYS `attachment`, never `inline`: a PDF is a script-bearing
   * container and this pipeline does not parse or sanitise one, so a browser
   * must not get the chance to render it inside the origin. Images are inline.
   */
  async serveDocument(assetId: string, token: string | undefined) {
    const payload = verifyMediaToken(token);
    if (!payload || payload.assetId !== assetId) this.notFound();

    // Lookup and byte-read share one tenant transaction — under the db driver
    // the bytes sit on the MediaAsset row, and RLS hides that row from any
    // read outside withTenant() (see MediaService.readBytes).
    const found = await withTenant(this.prisma, payload.campusId, async (tx) => {
      // A valid signed media token is not, by itself, proof that this is an
      // applicant document. Bind this route to a live ApplicationDocument row
      // and the dedicated APPLICANT_DOCUMENT media kind.
      const document = await tx.applicationDocument.findFirst({
        where: { campusId: payload.campusId, assetId },
        select: { id: true },
      });
      if (!document) return null;
      const asset = await this.media.findInTenant(tx, assetId);
      if (!asset || asset.kind !== 'APPLICANT_DOCUMENT') return null;
      return { asset, bytes: await this.media.readBytes(asset, tx) };
    });
    if (!found) this.notFound();
    const { asset, bytes } = found;

    const isPdf = asset.mimeType === 'application/pdf' || hasPdfMagic(bytes);
    return {
      bytes,
      mimeType: isPdf ? 'application/pdf' : asset.mimeType,
      fileName: asset.originalName ?? asset.storageKey,
      disposition: (isPdf ? 'attachment' : 'inline') as 'attachment' | 'inline',
    };
  }

  /* ======================================================================== */
  /* The applicant-header surface.                                            */
  /*                                                                          */
  /* The web half's fetch layer sends the campus code ONLY when starting or   */
  /* resolving; every per-application request carries the credential in a     */
  /* header instead (`x-draft-token` / `x-tracking-code`). These methods      */
  /* locate the tenant by probing campuses for the credential's hash, then    */
  /* reuse the exact same tenant-scoped writes as the campus-code surface.    */
  /* ======================================================================== */

  /**
   * One cross-campus probe: run `match` inside each campus's tenant scope and
   * stop at the first hit. Campuses are few and the credential is a 256-bit
   * secret, so this is one indexed lookup per campus and selects at most one
   * row in the whole network.
   */
  private async probe<T extends { id: string }>(
    match: (tx: Tx) => Promise<T | null>,
  ): Promise<{ campusId: string; row: T } | null> {
    const campuses = await this.prisma.campus.findMany({ select: { id: true } });
    for (const campus of campuses) {
      const row = await withTenant(this.prisma, campus.id, match);
      if (row) return { campusId: campus.id, row };
    }
    return null;
  }

  /** A DRAFT addressed by (applicationNo, draft token) — both must match. */
  private probeByDraftToken(reference: string, draftToken: string) {
    return this.probe((tx) =>
      tx.application.findFirst({
        where: {
          applicationNo: reference,
          draftTokenHash: sha256(draftToken),
          status: 'DRAFT',
        },
      }),
    );
  }

  /** Any application addressed by its one-time tracking code (hashed at rest). */
  private probeByTrackingCode(trackingCode: string) {
    return this.probe((tx) =>
      tx.application.findFirst({ where: { codeHash: sha256(trackingCode) } }),
    );
  }

  /** Picks the credential a request presented; the caller has already 404'd on none. */
  private async probeByCredential(
    reference: string,
    credential: { draftToken?: string | null; trackingCode?: string | null },
  ) {
    if (credential.draftToken) {
      const draft = await this.probeByDraftToken(reference, credential.draftToken);
      if (draft) return draft;
    }
    if (credential.trackingCode) {
      const tracked = await this.probeByTrackingCode(credential.trackingCode);
      if (tracked) return tracked;
    }
    return null;
  }

  /**
   * `GET /admissions/public/applications/:reference` with `x-draft-token` —
   * the draft a resuming family left behind, in the `ApplicationView` shape
   * the wizard's types publish.
   */
  async draftView(reference: string, draftToken: string | null) {
    if (!draftToken) this.notFound();
    const located = await this.probeByDraftToken(reference, draftToken);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const application = await tx.application.findFirst({
        where: { id: located.row.id, campusId: located.campusId },
        include: { window: true, campus: { select: { name: true, admissionCode: true } } },
      });
      if (!application) this.notFound();
      return this.draftPayload(tx, located.campusId, application);
    });
  }

  /** `PATCH /admissions/public/applications/:reference` — save-as-you-go. */
  async saveDraftValues(
    reference: string,
    draftToken: string | null,
    data: ApplicationDataDto,
  ) {
    if (!draftToken) this.notFound();
    const located = await this.probeByDraftToken(reference, draftToken);
    if (!located) this.notFound();

    await this.patchInTenant(located.campusId, reference, draftToken, data);

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const application = await tx.application.findFirst({
        where: { id: located.row.id, campusId: located.campusId },
        include: { window: true, campus: { select: { name: true, admissionCode: true } } },
      });
      if (!application) this.notFound();
      return this.draftPayload(tx, located.campusId, application);
    });
  }

  /** The `ApplicationView` the wizard renders a resuming draft from. */
  private async draftPayload(
    tx: Tx,
    campusId: string,
    application: Prisma.ApplicationGetPayload<{
      include: { window: true; campus: { select: { name: true; admissionCode: true } } };
    }>,
  ) {
    const items = await this.checklist(tx, campusId, application);

    return {
      reference: application.applicationNo,
      status: application.status,
      campus: {
        name: application.campus.name,
        code: application.campus.admissionCode ?? '',
        contact: {},
      },
      window: {
        name: application.window.name,
        opensAt: application.window.opensAt,
        closesAt: application.window.closesAt,
        privacyNoticeVersion: application.window.privacyNoticeVersion,
        documentsDeleteAfterDays: application.window.documentsDeleteAfterDays,
      },
      // What the applicant has typed so far, in the wizard's own field names.
      // A `Date` becomes the `YYYY-MM-DD` an <input type="date"> accepts.
      values: {
        applicantType: application.applicantType,
        levelType: application.levelType,
        gradeLevel: application.gradeLevel ?? '',
        program: application.program ?? '',
        track: application.track ?? '',
        alternateProgram: application.alternateProgram ?? '',
        department: application.department ?? '',
        priorStrand: application.priorStrand ?? '',
        firstName: application.firstName ?? '',
        lastName: application.lastName ?? '',
        middleName: application.middleName ?? '',
        sex: application.sex ?? '',
        birthDate: application.birthDate ? isoDay(application.birthDate) : '',
        birthPlace: application.birthPlace ?? '',
        nationality: application.nationality ?? '',
        religion: application.religion ?? '',
        lrn: application.lrn ?? '',
        addressStreet: application.addressStreet ?? '',
        addressBarangay: application.addressBarangay ?? '',
        addressCity: application.addressCity ?? '',
        addressProvince: application.addressProvince ?? '',
        guardianName: application.guardianName ?? '',
        guardianRelation: application.guardianRelation ?? '',
        guardianPhone: application.guardianPhone ?? '',
        guardianEmail: application.guardianEmail ?? '',
        previousSchool: application.previousSchool ?? '',
        previousSchoolAddress: application.previousSchoolAddress ?? '',
        lastGradeCompleted: application.lastGradeCompleted ?? '',
      },
      documents: items.map(toDocumentView),
      submittedAt: application.submittedAt,
    };
  }

  /** Upload with a header credential (draft token before submit, tracking code after). */
  async uploadForApplicant(
    reference: string,
    requirementCode: string,
    credential: { draftToken?: string | null; trackingCode?: string | null },
    file: UploadedDocument | undefined,
    ip: string | null,
  ) {
    const sniffed = this.sniffOrThrow(file);
    const located = await this.probeByCredential(reference, credential);
    if (!located) this.notFound();

    return cleanupDocumentBytesOnFailure((registerWritten) =>
      withTenant(this.prisma, located.campusId, async (tx) => {
        await this.assertWindowActive(tx, located.campusId, located.row.windowId);

        const result = await this.uploadTx(
          tx,
          located.campusId,
          located.row.id,
          requirementCode,
          sniffed,
          file,
          ip,
          registerWritten,
        );
        const application = await tx.application.findFirst({
          where: { id: located.row.id, campusId: located.campusId },
          select: { id: true, windowId: true, levelType: true, applicantType: true },
        });
        if (!application) this.notFound();
        const items = await this.checklist(tx, located.campusId, application);
        const item = items.find((entry) => entry.code === requirementCode);

        return toDocumentView(
          item ?? {
            code: requirementCode,
            label: requirementCode,
            description: null,
            mode: 'UPLOAD',
            required: true,
            guidance: null,
            order: 0,
            status: result.status,
            deferredUntil: null,
            reviewerNote: null,
            filename: result.filename,
            byteSize: result.byteSize,
            documentUrl: null,
            id: null,
            requirementId: '',
            receivedAt: null,
          },
        );
      }),
    );
  }

  /** Defer with a header credential. No date → the window's close, as always. */
  async deferForApplicant(
    reference: string,
    requirementCode: string,
    credential: { draftToken?: string | null; trackingCode?: string | null },
    ip: string | null,
  ) {
    const located = await this.probeByCredential(reference, credential);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      await this.assertWindowActive(tx, located.campusId, located.row.windowId);

      const result = await this.decideTx(
        tx,
        located.campusId,
        located.row.id,
        requirementCode,
        'DEFER',
        null,
        ip,
      );
      const application = await tx.application.findFirst({
        where: { id: located.row.id, campusId: located.campusId },
        select: { id: true, windowId: true, levelType: true, applicantType: true },
      });
      if (!application) this.notFound();
      const items = await this.checklist(tx, located.campusId, application);
      const item = items.find((entry) => entry.code === requirementCode);
      return toDocumentView(
        item ?? {
          code: requirementCode,
          label: requirementCode,
          description: null,
          mode: 'UPLOAD',
          required: true,
          guidance: null,
          order: 0,
          status: result.status,
          deferredUntil: result.deferredUntil ? result.deferredUntil.toISOString() : null,
          reviewerNote: null,
          filename: null,
          byteSize: null,
          documentUrl: null,
          id: null,
          requirementId: '',
          receivedAt: null,
        },
      );
    });
  }

  /** Record the tick on a DECLARE item ("presented on site"). */
  async declareForApplicant(
    reference: string,
    requirementCode: string,
    credential: { draftToken?: string | null; trackingCode?: string | null },
    ip: string | null,
  ) {
    const located = await this.probeByCredential(reference, credential);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      await this.assertWindowActive(tx, located.campusId, located.row.windowId);

      const result = await this.declareTx(
        tx,
        located.campusId,
        located.row.id,
        requirementCode,
        ip,
      );
      const application = await tx.application.findFirst({
        where: { id: located.row.id, campusId: located.campusId },
        select: { id: true, windowId: true, levelType: true, applicantType: true },
      });
      if (!application) this.notFound();
      const items = await this.checklist(tx, located.campusId, application);
      const item = items.find((entry) => entry.code === requirementCode);
      return toDocumentView(
        item ?? {
          code: requirementCode,
          label: requirementCode,
          description: null,
          mode: 'DECLARE',
          required: true,
          guidance: null,
          order: 0,
          status: result.status,
          deferredUntil: null,
          reviewerNote: null,
          filename: null,
          byteSize: null,
          documentUrl: null,
          id: null,
          requirementId: '',
          receivedAt: null,
        },
      );
    });
  }

  /** Submit with the draft token from the header. */
  async submitForApplicant(
    reference: string,
    draftToken: string | null,
    consentName: string,
    idempotencyKey: string,
    ip: string | null,
  ) {
    if (!draftToken) this.notFound();
    const located = await this.probeByDraftToken(reference, draftToken);
    if (!located) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const window = await this.windowForApplication(tx, located.campusId, located.row.windowId);

      const result = await this.submitTx(
        tx,
        located.campusId,
        located.row.id,
        located.row.applicationNo,
        window,
        { idempotencyKey, consentName },
        ip,
      );
      const learnerName = [result.firstName, result.lastName].filter(Boolean).join(' ').trim();
      return {
        reference: result.applicationNo,
        applicationNo: result.applicationNo,
        trackingCode: result.trackingCode,
        status: 'SUBMITTED' as const,
        learnerName: learnerName || undefined,
      };
    });
  }

  /**
   * `POST /admissions/public/lookup` with `{ reference, code }` — the claim
   * pair the status form asks for, answered with the reference alone (the
   * claim either works or is the same 404 as every other miss).
   */
  async lookup(reference: string, trackingCode: string, ip: string | null) {
    const located = await this.probeByTrackingCode(trackingCode);
    if (!located || located.row.applicationNo !== reference) this.notFound();
    return { reference: located.row.applicationNo };
  }

  /** Status with the tracking code from the header. */
  async statusForApplicant(reference: string, trackingCode: string | null, ip: string | null) {
    if (!trackingCode) this.notFound();
    const located = await this.probeByTrackingCode(trackingCode);
    if (!located || located.row.applicationNo !== reference) this.notFound();

    return withTenant(this.prisma, located.campusId, async (tx) => {
      const application = await this.applicationFor(tx, located.campusId, located.row.id);
      return this.statusPayload(tx, located.campusId, application, ip);
    });
  }

  /* ------------------------------- helpers -------------------------------- */

  private notFound(): never {
    // ONE message for every miss. The body is therefore identical whether the
    // campus code was wrong, the window was shut, or the tag was wrong.
    throw new NotFoundException('Not found');
  }

  /** The campus for a code, resolved server-side. Never trusts a body campus id. */
  private async resolveCampus(code: string): Promise<{ id: string; name: string }> {
    const campus = await this.prisma.campus.findUnique({
      where: { admissionCode: code },
      select: { id: true, name: true },
    });
    if (!campus) this.notFound();
    return campus;
  }

  /** Load the exact intake window attached to an existing application. */
  private async windowForApplication(tx: Tx, campusId: string, windowId: string) {
    const window = await tx.admissionWindow.findFirst({
      where: { id: windowId, campusId },
    });
    if (!window) this.notFound();
    return window;
  }

  /**
   * Existing drafts may still be edited and have checklist items completed
   * while their window is active, even if the aggregate submission cap is full.
   * The cap is enforced only at final submit under the window row lock.
   */
  private async assertWindowActive(tx: Tx, campusId: string, windowId: string): Promise<void> {
    const window = await this.windowForApplication(tx, campusId, windowId);
    const now = new Date();
    if (window.status !== 'OPEN' || now < window.opensAt || now > window.closesAt) {
      this.notFound();
    }
  }

  /** The one window that is open right now. Effective openness is status AND dates. */
  private async openWindow(tx: Tx, campusId: string) {
    const now = new Date();
    const windows = await tx.admissionWindow.findMany({
      where: {
        campusId,
        status: 'OPEN',
        opensAt: { lte: now },
        closesAt: { gte: now },
      },
      orderBy: { opensAt: 'desc' },
    });
    // A date-valid window is not accepting applications once its cap is full.
    // Submission rechecks under the window row lock; this prevents new drafts
    // from being created against a window that cannot accept a submission.
    return windows.find((window) =>
      window.submissionCap === null || window.submissions < window.submissionCap,
    ) ?? null;
  }

  /** A DRAFT addressed by (applicationNo, draftToken). Both must match. */
  private async draftBy(reference: string, draftToken: string, campusId: string, tx: Tx) {
    return tx.application.findFirst({
      where: {
        campusId,
        applicationNo: reference,
        draftTokenHash: sha256(draftToken),
        status: 'DRAFT',
      },
    });
  }

  /**
   * Locate an application for a write.
   *
   * Two legitimate credentials reach these routes:
   *   - a DRAFT, addressed by (applicationNo, draftToken) — this is how an
   *     upload precedes submit;
   *   - a SUBMITTED application, addressed by its tracking code in `reference`,
   *     which is hashed into `codeHash`.
   * A miss on both is the same 404.
   */
  private async locateForWrite(
    reference: string,
    draftToken: string | undefined,
    campusId: string,
    tx: Tx,
  ) {
    if (draftToken) {
      const draft = await this.draftBy(reference, draftToken, campusId, tx);
      if (draft) return draft;
    }
    return tx.application.findFirst({
      where: { campusId, codeHash: sha256(reference) },
    });
  }

  /**
   * Locate an application from OUTSIDE any tenant, for the routes that carry
   * the campus code: the campus is resolved from `code`, and the application
   * is then found inside that one tenant — by draft token, or by the tracking
   * code presented as the reference. A miss anywhere is the same 404, so the
   * answer still confirms nothing.
   */
  private async locatePublic(
    reference: string,
    code: string,
    draftToken: string | undefined,
  ): Promise<LocatedApplication | null> {
    const campus = await this.resolveCampus(code);
    return withTenant(this.prisma, campus.id, async (tx) => {
      const application = await this.locateForWrite(reference, draftToken, campus.id, tx);
      if (!application) return null;
      return { campusId: campus.id, applicationId: application.id };
    });
  }

  /**
   * Allocates the next campus-scoped application number.
   *
   * READ COMMITTED is the default isolation level, so a bare `MAX+1` races: two
   * concurrent drafts read the same maximum and one loses to the unique index.
   * The Campus row is locked FOR UPDATE first, which serialises allocation for
   * the campus for the life of this transaction. `@@unique([campusId,
   * applicationNo])` is the second line of defence.
   */
  private async allocateApplicationNo(
    tx: Tx,
    campusId: string,
    academicYearId: string | null,
  ): Promise<string> {
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Campus" WHERE "id" = ${campusId} FOR UPDATE`;
    if (!locked) throw new Error(`Campus ${campusId} vanished during allocation`);

    let year = String(new Date().getUTCFullYear());
    if (academicYearId) {
      const year_ = await tx.academicYear.findFirst({
        where: { id: academicYearId },
        select: { code: true },
      });
      if (year_?.code) year = year_.code;
    }

    const rows = await tx.application.findMany({
      where: { campusId },
      select: { applicationNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const match = /-(\d+)$/.exec(row.applicationNo);
      if (match) max = Math.max(max, Number(match[1]));
    }
    const seq = String(max + 1).padStart(6, '0');
    return `AASS-${year}-${seq}`;
  }

  /** Requirements that apply to this application's level and applicant type. */
  private async applicableRequirements(
    tx: Tx,
    application: { windowId: string; levelType: string; applicantType: string },
  ) {
    const requirements = await tx.admissionRequirement.findMany({
      where: { windowId: application.windowId },
      orderBy: [{ order: 'asc' }, { code: 'asc' }],
    });
    return requirements.filter((requirement) =>
      requirementApplies(requirement, application.levelType, application.applicantType),
    );
  }

  private documentRows(tx: Tx, applicationId: string) {
    return tx.applicationDocument.findMany({
      where: { applicationId },
      include: { requirement: true, asset: true },
    });
  }

  /**
   * The checklist for an application: every APPLICABLE requirement, whether or
   * not it has been materialised as a row yet. This is what makes the draft
   * form and the status page show the same list. (The registrar desk reads the
   * same lines through `checklistFor`.)
   */
  private async checklist(
    tx: Tx,
    campusId: string,
    application: { id: string; windowId: string; levelType: string; applicantType: string },
  ): Promise<ChecklistItem[]> {
    const requirements = await this.applicableRequirements(tx, application);
    const rows = await tx.applicationDocument.findMany({
      where: { applicationId: application.id },
      include: { asset: true },
    });
    const byRequirement = new Map(rows.map((row) => [row.requirementId, row]));

    return requirements.map((requirement) => {
      const row = byRequirement.get(requirement.id);
      const asset = row?.asset ?? null;
      return {
        code: requirement.code,
        label: requirement.label,
        description: requirement.description,
        mode: requirement.mode,
        required: requirement.required,
        guidance: requirement.guidance,
        order: requirement.order,
        status: row ? row.status : preMaterialStatus(requirement.mode),
        deferredUntil: row?.deferredUntil ? row.deferredUntil.toISOString() : null,
        reviewerNote: row?.reviewerNote ?? null,
        filename: asset?.originalName ?? null,
        byteSize: asset?.byteSize ?? null,
        documentUrl: asset ? this.documentUrl(asset.id, campusId) : null,
        id: row?.id ?? null,
        requirementId: requirement.id,
        receivedAt: row?.receivedAt ? row.receivedAt.toISOString() : null,
      };
    });
  }

  /** The same checklist, for the registrar-side desk in this module. */
  async checklistFor(
    tx: Tx,
    campusId: string,
    application: { id: string; windowId: string; levelType: string; applicantType: string },
  ): Promise<ChecklistItem[]> {
    return this.checklist(tx, campusId, application);
  }

  private documentUrl(assetId: string, campusId: string): string {
    const token = signMediaToken({ assetId, campusId }, MEDIA_TOKEN_TTL_SECONDS);
    return `/v1/admissions/public/documents/${assetId}?token=${encodeURIComponent(token)}`;
  }

  /** HMAC of the client IP. Never the raw IP — a flood signal, not a visitor log. */
  private ipHash(ip: string | null): string | null {
    return ip ? hmac(ip) : null;
  }
}

/* -------------------------------------------------------------------------- */
/* Local PDF sniff for the serve path                                          */
/* -------------------------------------------------------------------------- */

/** True when the bytes begin `%PDF-`. Used to force an attachment regardless of the stored MIME. */
function hasPdfMagic(buffer: Buffer): boolean {
  const magic = [0x25, 0x50, 0x44, 0x46, 0x2d];
  if (buffer.length < magic.length) return false;
  return magic.every((byte, index) => buffer[index] === byte);
}

/** Re-exported so the module can size its multer ceiling to the same limit. */
export const APPLICANT_DOCUMENT_MAX_BYTES = MAX_DOCUMENT_BYTES;

/** Narrow helper kept next to its only use site. */
export function documentMimeType(document: SniffedDocument): ApplicantDocumentMime {
  return document.mimeType;
}
