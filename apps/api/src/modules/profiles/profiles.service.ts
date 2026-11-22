import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { MEDIA_TOKEN_TTL_SECONDS, signMediaToken } from '../media/media-signing';

/** Roles allowed to edit the official (registrar-managed) identity block. */
const OFFICIAL_EDITORS: readonly Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

/**
 * Roles allowed to read someone else's profile. Faculty are included because an
 * adviser has to know their own advisees; the campus scoping below is what stops
 * that from becoming "any teacher can read any student".
 */
const STAFF_READERS: readonly Role[] = [
  Role.SUPER_ADMIN,
  Role.HR_OFFICER,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
];

export interface ProfileView {
  userId: string | null;
  personId: string | null;
  studentId: string | null;
  guardianId: string | null;
  role: string;
  campusId: string | null;
  /** What to render on a card: `First Last` for a Person, `name` for staff. */
  displayName: string;
  photoAssetId: string | null;
  photoUrl: string | null;
  /** Self-service fields — the person may change these themselves. */
  contact: { email: string | null; phone: string | null; address: string | null };
  /** Registrar-managed fields — read-only unless `officialEditable`. */
  official: {
    firstName: string | null;
    middleName: string | null;
    lastName: string | null;
    sex: string | null;
    birthDate: string | null;
    lrn: string | null;
  };
  /** Whether the *caller* may write the official block. Drives the UI badge. */
  officialEditable: boolean;
  /** True when this is the caller's own profile, so the page can offer editing. */
  isSelf: boolean;
  status?: string | null;
}

interface PersonRow {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  sex: string | null;
  birthDate: Date | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  photoAssetId: string | null;
}

@Injectable()
export class ProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Only fields actually supplied by the caller belong in the audit record. */
  private changedFields(dto: object): string[] {
    return Object.entries(dto)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }

  private async assertAvatarAsset(
    tx: Prisma.TransactionClient,
    campusId: string,
    assetId: string,
    uploadedById?: string,
  ): Promise<void> {
    // Coordinate assignment with MediaController.remove(), which takes FOR
    // UPDATE on this same row before checking references and deleting it.
    await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "MediaAsset" WHERE "id" = ${assetId} AND "campusId" = ${campusId} FOR KEY SHARE`;
    return tx.mediaAsset.findFirst({
      where: {
        id: assetId,
        campusId,
        kind: 'AVATAR',
        ...(uploadedById ? { uploadedById } : {}),
      },
      select: { id: true },
    }).then((asset) => {
      if (!asset) {
        throw new BadRequestException(
          'Profile photos must be valid AVATAR uploads belonging to this campus and, for self-service, uploaded by the account owner.',
        );
      }
    });
  }

  /* --------------------------------- read --------------------------------- */

  /**
   * The caller's own profile.
   *
   * Deliberately does NOT call requireTenantCampusId(): a network-scoped account
   * (SUPER_ADMIN / HR_OFFICER) with no campus selected must still be able to see
   * its own name and role. The tenant used for the Person lookup is the caller's
   * OWN campus from their account row — never the request header.
   */
  async findSelf(caller: AuthUser): Promise<ProfileView> {
    const user = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        campusId: true,
        photoAssetId: true,
      },
    });
    if (!user) throw new NotFoundException('Your account no longer exists.');

    // Captured as a local const: TypeScript does not carry a property narrowing
    // into the withTenant callback, but it does carry a const's.
    const campusId = user.campusId;
    if (!campusId) {
      // Staff identity lives on User alone — no Person row, no official block.
      return this.staffView(user, user.photoAssetId, caller);
    }

    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { userId: user.id },
        include: { person: true },
      });
      const guardian = student
        ? null
        : await tx.guardian.findUnique({ where: { userId: user.id }, include: { person: true } });

      const person = student?.person ?? guardian?.person ?? null;
      const candidatePhotoAssetId = person?.photoAssetId ?? user.photoAssetId;
      // Validate on reads as well as writes so any legacy/bad reference cannot
      // keep minting a signed URL after the authorization fix is deployed.
      const validAvatar = candidatePhotoAssetId
        ? await tx.mediaAsset.findFirst({
            where: { id: candidatePhotoAssetId, campusId, kind: 'AVATAR' },
            select: { id: true },
          })
        : null;
      const photoAssetId = validAvatar?.id ?? null;

      return this.view({
        user,
        person,
        studentId: student?.id ?? null,
        guardianId: guardian?.id ?? null,
        lrn: student?.lrn ?? null,
        status: student?.status ?? null,
        photoAssetId,
        campusId,
        isSelf: true,
        caller,
      });
    });
  }

  /**
   * Someone else's profile.
   *
   * Person carries no campusId and is not RLS-scoped (it is reached through
   * Student/Guardian), so `person.findUnique` would happily return a person from
   * any campus. The campus-scoped Student/Guardian lookup below is therefore the
   * real gate: it resolves to nothing for another campus, which surfaces as 404.
   * Reading is then allowed only for staff, the account's own profile, or a
   * parent reading their own child.
   */
  async findPerson(personId: string, caller: AuthUser): Promise<ProfileView> {
    const campusId = this.requireCampus();

    return withTenant(this.prisma, campusId, async (tx) => {
      const person = await tx.person.findUnique({ where: { id: personId } });
      if (!person) throw new NotFoundException('Profile not found');

      const student = await tx.student.findUnique({ where: { personId }, include: { user: true } });
      const guardian = student
        ? null
        : await tx.guardian.findUnique({ where: { personId }, include: { user: true } });
      if (!student && !guardian) throw new NotFoundException('Profile not found');

      const user = student?.user ?? guardian?.user ?? null;
      const isSelf = !!user && user.id === caller.sub;

      if (!isSelf && caller.role === Role.FACULTY) {
        // Faculty may inspect only learners assigned through an active
        // enrollment in a section they advise or a subject load they teach.
        // They do not receive access to guardian profiles through this route.
        const assignedEnrollment = student
          ? await tx.enrollment.findFirst({
              where: {
                studentId: student.id,
                campusId,
                status: 'ENROLLED',
                section: {
                  OR: [
                    { adviserId: caller.sub },
                    { loads: { some: { facultyId: caller.sub } } },
                  ],
                },
              },
              select: { id: true },
            })
          : null;
        if (!assignedEnrollment) throw new NotFoundException('Profile not found');
      }

      if (!isSelf && !STAFF_READERS.includes(caller.role as Role)) {
        // A parent may read their own child's profile, and nobody else's.
        let isParent = false;
        if (caller.role === Role.PARENT && student) {
          // GuardianStudent has no RLS policy. Verify the guardian's campus
          // explicitly and keep the relationship locked until this profile
          // read completes, so a concurrent unlink cannot race authorization.
          const [link] = await tx.$queryRaw<Array<{ guardianId: string }>>`
            SELECT gs."guardianId"
            FROM "GuardianStudent" gs
            INNER JOIN "Guardian" g ON g."id" = gs."guardianId"
            WHERE gs."studentId" = ${student.id}
              AND g."userId" = ${caller.sub}
              AND g."campusId" = ${campusId}
            FOR SHARE OF gs, g`;
          isParent = Boolean(link);
        }
        if (!isParent) throw new NotFoundException('Profile not found');
      }

      const validAvatar = person.photoAssetId
        ? await tx.mediaAsset.findFirst({
            where: { id: person.photoAssetId, campusId, kind: 'AVATAR' },
            select: { id: true },
          })
        : null;

      return this.view({
        user: user
          ? {
              id: user.id,
              email: user.email,
              name: user.name,
              role: user.role as string,
              campusId: user.campusId,
              photoAssetId: user.photoAssetId,
            }
          : null,
        person,
        studentId: student?.id ?? null,
        guardianId: guardian?.id ?? null,
        lrn: student?.lrn ?? null,
        status: student?.status ?? null,
        photoAssetId: validAvatar?.id ?? null,
        campusId,
        isSelf,
        caller,
      });
    });
  }

  /* -------------------------------- self edit ------------------------------ */

  /**
   * The limited self-service edit: contact details and your own photo.
   *
   * `name`, `sex`, `birthDate` and `lrn` are NOT reachable here — those are
   * official identity fields, and the registrar owns them (the user's "clean
   * default profile managed by the registrar"). For staff accounts, whose
   * identity is the User row, only the photo is self-editable: User.email is the
   * login credential, so changing it belongs in the users module, not here.
   */
  async updateSelf(
    caller: AuthUser,
    dto: { email?: string; phone?: string; address?: string; photoAssetId?: string | null },
  ): Promise<ProfileView> {
    const current = await this.findSelf(caller);
    // Staff profiles only support photo changes; ignore contact fields that
    // are not written by this endpoint so the audit trail never claims them.
    const touched = current.personId
      ? this.changedFields(dto)
      : this.changedFields({ photoAssetId: dto.photoAssetId });
    if (touched.length === 0) return current;

    const auditEntry = {
      campusId: current.campusId,
      userId: caller.sub,
      actorName: current.displayName,
      action: 'profile.self.update',
      entity: 'Person',
      entityId: current.personId ?? caller.sub,
      meta: { fields: touched },
    };

    if (current.personId) {
      // Bind the write to the campus resolved from the caller's own account,
      // never to a caller-controlled tenant header. Person has no campus RLS;
      // verify the owning account and Student/Guardian relation inside the
      // tenant transaction before updating it.
      const campusId = current.campusId;
      const personId = current.personId;
      if (!campusId) throw new NotFoundException('Profile not found');

      await withTenant(this.prisma, campusId, async (tx) => {
        const account = await tx.user.findFirst({
          where: { id: caller.sub, campusId, active: true },
          select: { id: true },
        });
        if (!account) throw new NotFoundException('Profile not found');

        const student = await tx.student.findFirst({
          where: { userId: caller.sub, personId, campusId },
          select: { id: true },
        });
        const guardian = student
          ? null
          : await tx.guardian.findFirst({
              where: { userId: caller.sub, personId, campusId },
              select: { id: true },
            });
        if (!student && !guardian) throw new NotFoundException('Profile not found');

        if (dto.photoAssetId) {
          await this.assertAvatarAsset(tx, campusId, dto.photoAssetId, caller.sub);
        }
        await tx.person.update({
          where: { id: personId },
          data: {
            ...(dto.email !== undefined ? { email: dto.email } : {}),
            ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
            ...(dto.address !== undefined ? { address: dto.address } : {}),
            ...(dto.photoAssetId !== undefined ? { photoAssetId: dto.photoAssetId } : {}),
          },
        });
        await this.audit.writeInTransaction(tx, auditEntry);
      });
    } else if (dto.photoAssetId !== undefined) {
      const campusId = current.campusId;
      if (campusId) {
        // Keep the asset lock, user reference write, and audit record in one
        // transaction so neither the avatar reference nor its evidence can
        // commit independently.
        await withTenant(this.prisma, campusId, async (tx) => {
          const account = await tx.user.findFirst({
            where: { id: caller.sub, campusId, active: true },
            select: { id: true },
          });
          if (!account) throw new NotFoundException('Profile not found');
          if (dto.photoAssetId) {
            await this.assertAvatarAsset(tx, campusId, dto.photoAssetId, caller.sub);
          }
          await tx.user.update({
            where: { id: caller.sub },
            data: { photoAssetId: dto.photoAssetId },
          });
          await this.audit.writeInTransaction(tx, auditEntry);
        });
      } else {
        if (dto.photoAssetId) {
          throw new BadRequestException('A campus-owned avatar is required for this profile.');
        }
        // Network-scoped accounts can only clear a legacy campus-owned photo.
        // Keep the update and network audit append in the same transaction.
        await this.prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: caller.sub },
            data: { photoAssetId: null },
          });
          await this.audit.writeInTransaction(tx, auditEntry);
        });
      }
    }

    return this.findSelf(caller);
  }

  /* ------------------------------ official edit ---------------------------- */

  /** The registrar-managed edit. Caller must be an official editor. */
  async updatePerson(
    personId: string,
    caller: AuthUser,
    dto: {
      firstName?: string;
      middleName?: string | null;
      lastName?: string;
      sex?: string | null;
      birthDate?: string | null;
      address?: string | null;
      lrn?: string | null;
      photoAssetId?: string | null;
    },
  ): Promise<ProfileView> {
    const campusId = this.requireCampus();
    const suppliedFields = this.changedFields(dto);
    if (suppliedFields.length === 0) return this.findPerson(personId, caller);

    await withTenant(this.prisma, campusId, async (tx) => {
      const person = await tx.person.findUnique({ where: { id: personId } });
      if (!person) throw new NotFoundException('Profile not found');
      const student = await tx.student.findUnique({ where: { personId } });
      const guardian = student ? null : await tx.guardian.findUnique({ where: { personId } });
      if (!student && !guardian) throw new NotFoundException('Profile not found');
      if (dto.photoAssetId) {
        await this.assertAvatarAsset(tx, campusId, dto.photoAssetId);
      }

      await tx.person.update({
        where: { id: personId },
        data: {
          ...(dto.firstName !== undefined ? { firstName: dto.firstName } : {}),
          ...(dto.middleName !== undefined ? { middleName: dto.middleName } : {}),
          ...(dto.lastName !== undefined ? { lastName: dto.lastName } : {}),
          ...(dto.sex !== undefined ? { sex: dto.sex } : {}),
          ...(dto.birthDate !== undefined
            ? { birthDate: dto.birthDate ? utcMidnight(dto.birthDate) : null }
            : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.photoAssetId !== undefined ? { photoAssetId: dto.photoAssetId } : {}),
        },
      });

      if (dto.lrn !== undefined && student) {
        // Student.lrn is @unique and nullable. NULLs do not collide, so only a
        // real value can conflict — check explicitly and answer 409 rather than
        // letting a P2002 surface as a 500.
        if (dto.lrn) {
          const clash = await tx.student.findFirst({
            where: { lrn: dto.lrn, id: { not: student.id } },
            select: { id: true },
          });
          if (clash) throw new ConflictException('That LRN is already recorded for another student.');
        }
        try {
          await tx.student.update({ where: { id: student.id }, data: { lrn: dto.lrn } });
        } catch (error) {
          // LRN is globally unique, while this transaction is campus-scoped.
          // RLS can hide a conflicting learner in another campus, and a
          // concurrent registrar can win after the preflight query. Treat the
          // database constraint as authoritative and return a stable 409.
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          ) {
            throw new ConflictException('That LRN is already recorded for another student.');
          }
          throw error;
        }
      }

      // LRN is not writable for a guardian record; do not claim it changed.
      const auditedFields = this.changedFields({
        ...dto,
        ...(student ? {} : { lrn: undefined }),
      });
      if (auditedFields.length > 0) {
        await this.audit.writeInTransaction(tx, {
          campusId,
          userId: caller.sub,
          actorName: caller.name ?? caller.email,
          action: 'profile.official.update',
          entity: 'Person',
          entityId: personId,
          meta: {
            fields: auditedFields,
            subject: [dto.firstName ?? person.firstName, dto.lastName ?? person.lastName]
              .filter(Boolean)
              .join(' '),
          },
        });
      }
    });

    return this.findPerson(personId, caller);
  }

  /* -------------------------------- helpers -------------------------------- */

  private requireCampus(): string {
    const campusId = tenantStorage.getStore()?.campusId;
    if (!campusId) {
      throw new NotFoundException('No campus selected.');
    }
    return campusId;
  }

  private staffView(
    user: {
      id: string;
      email: string;
      name: string;
      role: Role;
      campusId: string | null;
      photoAssetId: string | null;
    },
    photoAssetId: string | null,
    caller: AuthUser,
  ): ProfileView {
    return {
      userId: user.id,
      personId: null,
      studentId: null,
      guardianId: null,
      role: user.role,
      campusId: user.campusId,
      displayName: user.name,
      photoAssetId: user.campusId ? photoAssetId : null,
      photoUrl: this.photoUrl(user.campusId ? photoAssetId : null, user.campusId),
      contact: { email: user.email, phone: null, address: null },
      official: {
        firstName: null,
        middleName: null,
        lastName: null,
        sex: null,
        birthDate: null,
        lrn: null,
      },
      officialEditable: false,
      isSelf: user.id === caller.sub,
    };
  }

  private view(input: {
    user: {
      id: string;
      email: string;
      name: string;
      role: string;
      campusId: string | null;
      photoAssetId: string | null;
    } | null;
    person: PersonRow | null;
    studentId: string | null;
    guardianId: string | null;
    lrn: string | null;
    status: string | null;
    photoAssetId: string | null;
    campusId: string;
    isSelf: boolean;
    caller: AuthUser;
  }): ProfileView {
    const { person } = input;
    const displayName = person
      ? [person.firstName, person.lastName].filter(Boolean).join(' ')
      : (input.user?.name ?? 'Unknown');

    return {
      userId: input.user?.id ?? null,
      personId: person?.id ?? null,
      studentId: input.studentId,
      guardianId: input.guardianId,
      role: input.user?.role ?? 'STUDENT',
      campusId: input.campusId,
      displayName,
      photoAssetId: input.photoAssetId,
      photoUrl: this.photoUrl(input.photoAssetId, input.campusId),
      contact: {
        email: person?.email ?? input.user?.email ?? null,
        phone: person?.phone ?? null,
        address: person?.address ?? null,
      },
      official: {
        firstName: person?.firstName ?? null,
        middleName: person?.middleName ?? null,
        lastName: person?.lastName ?? null,
        sex: person?.sex ?? null,
        birthDate: person?.birthDate ? person.birthDate.toISOString().slice(0, 10) : null,
        lrn: input.lrn,
      },
      officialEditable: input.isSelf
        ? false // nobody edits their own official identity, not even a registrar
        : OFFICIAL_EDITORS.includes(input.caller.role as Role),
      isSelf: input.isSelf,
      status: input.status,
    };
  }

  /**
   * Mints a short-lived read URL for an avatar. Returns null when there is no
   * photo, or when the owner has no campus (a network account cannot have
   * uploaded one — MediaAsset is campus-owned).
   */
  private photoUrl(assetId: string | null, campusId: string | null): string | null {
    if (!assetId || !campusId) return null;
    const token = signMediaToken({ assetId, campusId }, MEDIA_TOKEN_TTL_SECONDS);
    return `/v1/media/${assetId}?token=${encodeURIComponent(token)}`;
  }
}

/** `YYYY-MM-DD` -> that day's UTC midnight, matching academic.util's convention. */
function utcMidnight(isoDate: string): Date {
  return new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
}
