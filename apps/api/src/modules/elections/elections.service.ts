import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CandidateStatus,
  ElectionKind,
  ElectionStatus,
  OfficerRole,
  PositionScope,
  Prisma,
  Role,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { isoDay, manilaDayOf } from '../academic/academic.util';
import { RateLimiter } from '../../common/rate-limiter';
import {
  BallotError,
  ballotHash,
  canonicalSelections,
  emptyChainHead,
  generateReceipt,
  HASH_RECIPE,
  matchesLearnerScope,
  personKey,
  sha256,
  userKey,
  validateSelections,
  verifyChain,
  type BallotPosition,
  type BallotSelection,
} from './elections.integrity';

/**
 * Elections (M16) — the service.
 *
 * Read docs/agents/SESSION-STATE.md (election-integrity note) before editing.
 * Four rules in here are load-bearing and were each arrived at deliberately:
 *
 *   1. The cast transaction opens with `SELECT ... FOR UPDATE` on the election
 *      row. withTenant() runs at PostgreSQL's default READ COMMITTED with no
 *      isolation override, so without that lock two concurrent casts would read
 *      the same head hash and the same ballotsCast, and one would die on
 *      @@unique([electionId, seq]) with a P2002 — correct data, spurious failure.
 *   2. Every eligibility decision is derived SERVER-SIDE from the sealed roll.
 *      No request ever supplies its own entitlements.
 *   3. ElectionBallot has no voter column and this file must not imply one.
 *   4. Nothing here ever reads x-tenant-id. The campus comes from
 *      requireTenantCampusId(), which reconciles the header against the caller.
 */

/** Roles that may administer ANY election on their campus without being an officer. */
const MANAGER_ROLES: readonly Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
];

/** Reactions a page accepts. Keys, not glyphs — the client picks the emoji. */
export const REACTION_EMOJIS = ['clap', 'heart', 'tada', 'fire', 'star'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/** Turnout is "live" over this trailing window. */
const LIVE_WINDOW_MINUTES = 15;

/** Statuses worth showing a voter: past the draft stage, not cancelled. */
const VOTER_VISIBLE_STATUSES: readonly ElectionStatus[] = [
  ElectionStatus.OPEN,
  ElectionStatus.CLOSED,
  ElectionStatus.PUBLISHED,
];

/** Roles the roll builder can source voters from. */
const ROLL_ROLES = ['STUDENT', 'FACULTY', 'PARENT'] as const;
type RollRole = (typeof ROLL_ROLES)[number];

interface RollEntry {
  voterKey: string;
  voterUserId: string | null;
  personId: string | null;
  role: string;
  levelType: string;
  gradeLevel: string;
  program: string;
}

export interface CreateElectionInput {
  title: string;
  description?: string;
  kind?: ElectionKind;
  bannerAssetId?: string | null;
  startsAt: string;
  endsAt: string;
  resultsVisibility?: string;
  eligibleRoles?: string[];
  eligibleLevelTypes?: string[];
  eligibleGradeLevels?: string[];
  eligiblePrograms?: string[];
}

export interface UpdateElectionInput extends Partial<CreateElectionInput> {}

export interface PositionInput {
  title: string;
  description?: string | null;
  scope?: PositionScope;
  order?: number;
  maxSelections?: number;
  levelType?: string | null;
  gradeLevel?: string | null;
  program?: string | null;
}

export interface CandidateInput {
  positionId: string;
  /** Exactly one of personId / userId. */
  personId?: string | null;
  userId?: string | null;
  displayName: string;
  party?: string | null;
  slogan?: string | null;
  bio?: string | null;
  photoAssetId?: string | null;
  order?: number;
  /** Update-only: ACTIVE | WITHDRAWN | DISQUALIFIED. Validated before use. */
  status?: string;
}

@Injectable()
export class ElectionsService {
  /**
   * AuditService is deliberately NOT injected here, unlike every other feature
   * service. Its `write()` opens its own transaction, so using it from inside
   * these handlers would commit an audit row separately from the mutation it
   * describes — and for a rolled-back cast, leave an entry claiming a vote that
   * never happened. `auditIn()` below writes through the caller's own tx.
   */
  constructor(private readonly prisma: PrismaService) {}

  /* ======================================================================= */
  /* Shared plumbing                                                         */
  /* ======================================================================= */

  private isManager(caller: AuthUser): boolean {
    return MANAGER_ROLES.includes(caller.role as Role);
  }

  /** Resolves an election inside the tenant, or 404 — never leaks a foreign id. */
  private async requireElection(tx: Prisma.TransactionClient, electionId: string) {
    const election = await tx.election.findUnique({ where: { id: electionId } });
    if (!election) throw new NotFoundException('Election not found');
    return election;
  }

  /**
   * Image relations are not authorization. Validate the tenant and intended
   * media kind before attaching an asset to an election record.
   */
  private async assertElectionImageAsset(
    tx: Prisma.TransactionClient,
    campusId: string,
    assetId: string | null | undefined,
    kind: 'ELECTION_BANNER' | 'CANDIDATE_PHOTO',
  ): Promise<void> {
    if (!assetId) return;
    // Deletion takes FOR UPDATE before checking references; this key-share
    // lock prevents a concurrent election update from attaching an asset
    // after the deletion check has already passed.
    await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "MediaAsset" WHERE "id" = ${assetId} AND "campusId" = ${campusId} FOR KEY SHARE`;
    const asset = await tx.mediaAsset.findFirst({
      where: { id: assetId, campusId, kind },
      select: { id: true },
    });
    if (!asset) {
      throw new NotFoundException('Image asset not found for this campus and media type');
    }
  }

  /**
   * Row-level administration check.
   *
   * @Roles() is static metadata and cannot express "is an officer of THIS
   * election", so that half lives here, inside the tenant transaction — the same
   * shape as resolveScope() in attendance/grading. Officers get election
   * administration WITHOUT campus administration.
   */
  private async assertCanManage(
    tx: Prisma.TransactionClient,
    electionId: string,
    caller: AuthUser,
  ): Promise<void> {
    if (this.isManager(caller)) return;
    const officer = await tx.electionOfficer.findFirst({
      where: {
        electionId,
        userId: caller.sub,
        user: {
          is: {
            active: true,
            role: {
              in: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.FACULTY],
            },
          },
        },
      },
      select: { id: true },
    });
    if (!officer) {
      throw new ForbiddenException('You do not administer this election');
    }
  }

  private async canManage(
    tx: Prisma.TransactionClient,
    electionId: string,
    caller: AuthUser,
  ): Promise<boolean> {
    if (this.isManager(caller)) return true;
    const officer = await tx.electionOfficer.findFirst({
      where: {
        electionId,
        userId: caller.sub,
        user: {
          is: {
            active: true,
            role: {
              in: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.FACULTY],
            },
          },
        },
      },
      select: { id: true },
    });
    return !!officer;
  }

  /**
   * Audit inside the caller's transaction, not through AuditService.
   *
   * Deliberate: AuditService.write() opens its OWN transaction, which for the
   * cast would mean an audit row committed separately from the ballot — and for
   * a rolled-back cast, an audit entry claiming a vote that never happened. Here
   * the entry commits or rolls back with the thing it describes.
   */
  private async auditIn(
    tx: Prisma.TransactionClient,
    campusId: string,
    caller: AuthUser,
    action: string,
    entityId: string | null,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        campusId,
        userId: caller.sub,
        actorName: caller.name ?? caller.email ?? caller.sub,
        action,
        entity: 'Election',
        entityId,
        meta: meta as Prisma.InputJsonValue | undefined,
      },
    });
  }

  /** `null` in the database is `""` for scope discriminators. See the schema note. */
  private scopeValue(value: string | null | undefined): string {
    return value ?? '';
  }

  private scopeOut(value: string): string | null {
    return value === '' ? null : value;
  }

  /**
   * The one place a caller's entitlement to vote is decided.
   *
   * Returns the roll entry or throws. Note it matches on voterUserId — the
   * authenticated account — so a roll row with no login (voterUserId null) is
   * unreachable by construction, which is the correct fail-closed behaviour.
   */
  private async requireRollEntry(
    tx: Prisma.TransactionClient,
    electionId: string,
    caller: AuthUser,
  ) {
    const entry = await tx.electionVoter.findFirst({
      where: { electionId, voterUserId: caller.sub },
    });
    if (!entry) {
      throw new ForbiddenException('You are not on the roll for this election');
    }
    return entry;
  }

  private assertWindowOpen(election: { startsAt: Date; endsAt: Date }, now: Date): void {
    if (now < election.startsAt) {
      throw new ForbiddenException('Voting has not opened yet');
    }
    if (now > election.endsAt) {
      throw new ForbiddenException('Voting has closed');
    }
  }

  /** Results are public once PUBLISHED, or while OPEN when the election says LIVE. */
  private resultsArePublic(election: {
    status: ElectionStatus;
    resultsVisibility: string;
  }): boolean {
    if (election.status === ElectionStatus.PUBLISHED) return true;
    return (
      election.resultsVisibility === 'LIVE' &&
      (election.status === ElectionStatus.OPEN || election.status === ElectionStatus.CLOSED)
    );
  }

  /* ======================================================================= */
  /* The roll                                                                */
  /* ======================================================================= */

  /**
   * Materialises the eligibility roll from the election's criteria.
   *
   * De-duplicated by voterKey, first-wins. That matters for a real edge case: a
   * person who is BOTH a student and a guardian produces the same `p:<personId>`
   * key from two sources, and @@unique([electionId, voterKey]) would reject the
   * second row anyway — better to collapse it here than to fail the open.
   *
   * Learners are narrowed by level/grade/program; faculty and parents are
   * included on role alone (see matchesLearnerScope).
   */
  private async buildRoll(
    tx: Prisma.TransactionClient,
    election: {
      campusId: string;
      eligibleRoles: string[];
      eligibleLevelTypes: string[];
      eligibleGradeLevels: string[];
      eligiblePrograms: string[];
    },
  ): Promise<RollEntry[]> {
    const wanted: RollRole[] = election.eligibleRoles.length
      ? (election.eligibleRoles.filter((role) =>
          (ROLL_ROLES as readonly string[]).includes(role),
        ) as RollRole[])
      : ['STUDENT'];

    const scope = {
      eligibleLevelTypes: election.eligibleLevelTypes,
      eligibleGradeLevels: election.eligibleGradeLevels,
      eligiblePrograms: election.eligiblePrograms,
    };

    const byKey = new Map<string, RollEntry>();
    const add = (entry: RollEntry) => {
      if (!byKey.has(entry.voterKey)) byKey.set(entry.voterKey, entry);
    };

    if (wanted.includes('STUDENT')) {
      // Newest enrollment per student. Ordering by academic year start and
      // collapsing keeps a re-enrolled student from appearing twice.
      const enrollments = await tx.enrollment.findMany({
        where: { campusId: election.campusId, status: 'ENROLLED' },
        select: {
          studentId: true,
          student: { select: { personId: true, userId: true } },
          section: { select: { levelType: true, gradeLevel: true, program: true } },
          academicYear: { select: { startsAt: true } },
        },
        orderBy: { academicYear: { startsAt: 'desc' } },
      });

      const seenStudents = new Set<string>();
      for (const enrollment of enrollments) {
        if (seenStudents.has(enrollment.studentId)) continue;
        seenStudents.add(enrollment.studentId);

        const axis = {
          levelType: enrollment.section.levelType,
          gradeLevel: enrollment.section.gradeLevel,
          program: enrollment.section.program,
        };
        if (!matchesLearnerScope(axis, scope)) continue;

        add({
          voterKey: personKey(enrollment.student.personId),
          voterUserId: enrollment.student.userId,
          personId: enrollment.student.personId,
          role: 'STUDENT',
          levelType: axis.levelType,
          gradeLevel: axis.gradeLevel,
          program: axis.program ?? '',
        });
      }
    }

    if (wanted.includes('FACULTY')) {
      const staff = await tx.user.findMany({
        where: { campusId: election.campusId, role: Role.FACULTY, active: true },
        select: { id: true },
      });
      for (const user of staff) {
        add({
          voterKey: userKey(user.id),
          voterUserId: user.id,
          personId: null,
          role: 'FACULTY',
          levelType: '',
          gradeLevel: '',
          program: '',
        });
      }
    }

    if (wanted.includes('PARENT')) {
      const guardians = await tx.guardian.findMany({
        where: { campusId: election.campusId, userId: { not: null } },
        select: { personId: true, userId: true },
      });
      for (const guardian of guardians) {
        add({
          voterKey: personKey(guardian.personId),
          voterUserId: guardian.userId,
          personId: guardian.personId,
          role: 'PARENT',
          levelType: '',
          gradeLevel: '',
          program: '',
        });
      }
    }

    return [...byKey.values()].sort((a, b) => (a.voterKey < b.voterKey ? -1 : 1));
  }

  /* ======================================================================= */
  /* Admin: elections                                                        */
  /* ======================================================================= */

  async create(caller: AuthUser, campusId: string, input: CreateElectionInput) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');

    // Creating is the ONE election mutation with no row to own, so it cannot go
    // through assertCanManage — there is no election yet to be an officer of.
    // Commission membership is therefore a campus-level appointment power.
    if (!this.isManager(caller)) {
      throw new ForbiddenException('Only a campus administrator may create an election');
    }

    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException('startsAt and endsAt must be valid dates');
    }
    if (endsAt <= startsAt) {
      throw new BadRequestException('endsAt must be after startsAt');
    }

    return withTenant(this.prisma, campusId, async (tx) => {
      await this.assertElectionImageAsset(tx, campusId, input.bannerAssetId, 'ELECTION_BANNER');
      const election = await tx.election.create({
        data: {
          campusId,
          title: input.title.trim(),
          description: input.description?.trim() || null,
          kind: input.kind ?? ElectionKind.SSG,
          bannerAssetId: input.bannerAssetId ?? null,
          startsAt,
          endsAt,
          resultsVisibility: input.resultsVisibility === 'LIVE' ? 'LIVE' : 'AFTER_CLOSE',
          eligibleRoles: input.eligibleRoles ?? ['STUDENT'],
          eligibleLevelTypes: input.eligibleLevelTypes ?? [],
          eligibleGradeLevels: input.eligibleGradeLevels ?? [],
          eligiblePrograms: input.eligiblePrograms ?? [],
          createdById: caller.sub,
        },
      });
      await this.auditIn(tx, campusId, caller, 'election.create', election.id, {
        title: election.title,
      });
      return this.adminView(tx, election.id);
    });
  }

  async update(caller: AuthUser, campusId: string, electionId: string, input: UpdateElectionInput) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);

      // Eligibility is frozen once the roll is sealed, or the whole point of
      // sealing — nobody added after voting starts — is lost.
      const touchesEligibility =
        input.eligibleRoles !== undefined ||
        input.eligibleLevelTypes !== undefined ||
        input.eligibleGradeLevels !== undefined ||
        input.eligiblePrograms !== undefined;
      if (touchesEligibility && election.rollSealedAt) {
        throw new ConflictException(
          'The roll is sealed — eligibility cannot change after the election opens',
        );
      }

      // The voting window is part of the sealed election contract. Changing it
      // after OPEN could extend or prematurely truncate an election while
      // ballots are being cast, so only descriptive metadata remains editable.
      if (
        election.rollSealedAt &&
        (input.startsAt !== undefined || input.endsAt !== undefined)
      ) {
        throw new ConflictException(
          'The voting window is sealed — start and end times cannot change after the election opens',
        );
      }

      // Result visibility is also part of the sealed election contract.
      // Switching AFTER_CLOSE to LIVE once voting begins would expose a running
      // tally and could influence voters who have not cast their ballots yet.
      if (
        election.rollSealedAt &&
        input.resultsVisibility !== undefined &&
        input.resultsVisibility !== election.resultsVisibility
      ) {
        throw new ConflictException(
          'Results visibility is sealed — it cannot change after the election opens',
        );
      }

      const data: Prisma.ElectionUpdateInput = {};
      if (input.bannerAssetId !== undefined) {
        await this.assertElectionImageAsset(tx, campusId, input.bannerAssetId, 'ELECTION_BANNER');
      }
      if (input.title !== undefined) data.title = input.title.trim();
      if (input.description !== undefined) data.description = input.description?.trim() || null;
      if (input.kind !== undefined) data.kind = input.kind;
      if (input.bannerAssetId !== undefined) {
        data.banner = input.bannerAssetId
          ? { connect: { id: input.bannerAssetId } }
          : { disconnect: true };
      }
      if (input.startsAt !== undefined) {
        const startsAt = new Date(input.startsAt);
        if (Number.isNaN(startsAt.getTime())) throw new BadRequestException('startsAt is invalid');
        data.startsAt = startsAt;
      }
      if (input.endsAt !== undefined) {
        const endsAt = new Date(input.endsAt);
        if (Number.isNaN(endsAt.getTime())) throw new BadRequestException('endsAt is invalid');
        data.endsAt = endsAt;
      }
      if (input.resultsVisibility !== undefined) {
        data.resultsVisibility = input.resultsVisibility === 'LIVE' ? 'LIVE' : 'AFTER_CLOSE';
      }
      if (input.eligibleRoles !== undefined) data.eligibleRoles = input.eligibleRoles;
      if (input.eligibleLevelTypes !== undefined) data.eligibleLevelTypes = input.eligibleLevelTypes;
      if (input.eligibleGradeLevels !== undefined) {
        data.eligibleGradeLevels = input.eligibleGradeLevels;
      }
      if (input.eligiblePrograms !== undefined) data.eligiblePrograms = input.eligiblePrograms;

      const nextStart = (data.startsAt as Date | undefined) ?? election.startsAt;
      const nextEnd = (data.endsAt as Date | undefined) ?? election.endsAt;
      if (nextEnd <= nextStart) {
        throw new BadRequestException('endsAt must be after startsAt');
      }

      await tx.election.update({ where: { id: electionId }, data });
      await this.auditIn(tx, campusId, caller, 'election.update', electionId, {
        fields: Object.keys(data),
      });
      return this.adminView(tx, electionId);
    });
  }

  async listAdmin(caller: AuthUser, campusId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const elections = await tx.election.findMany({
        orderBy: [{ createdAt: 'desc' }],
        include: {
          _count: { select: { positions: true, candidates: true, voters: true, ballots: true } },
        },
      });
      const manageable: typeof elections = [];
      for (const election of elections) {
        if (await this.canManage(tx, election.id, caller)) manageable.push(election);
      }
      const votedCounts = await tx.electionVoter.groupBy({
        by: ['electionId'],
        where: { hasVoted: true },
        _count: { _all: true },
      });
      const votedBy = new Map(votedCounts.map((row) => [row.electionId, row._count._all]));

      return manageable.map((election) => ({
        id: election.id,
        title: election.title,
        kind: election.kind,
        status: election.status,
        startsAt: election.startsAt,
        endsAt: election.endsAt,
        resultsVisibility: election.resultsVisibility,
        positions: election._count.positions,
        candidates: election._count.candidates,
        eligible: election._count.voters,
        voted: votedBy.get(election.id) ?? 0,
        ballotsCast: election.ballotsCast,
        createdAt: election.createdAt,
      }));
    });
  }

  async getAdmin(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      return this.adminView(tx, electionId);
    });
  }

  /**
   * The officer's full view of one election: configuration, positions with their
   * candidates, the roll summary, and the live tally.
   */
  private async adminView(tx: Prisma.TransactionClient, electionId: string) {
    const election = await tx.election.findUniqueOrThrow({
      where: { id: electionId },
      include: {
        positions: {
          orderBy: [{ order: 'asc' }, { title: 'asc' }],
          include: {
            candidates: {
              orderBy: [{ order: 'asc' }, { displayName: 'asc' }],
            },
          },
        },
        officers: {
          select: { id: true, userId: true, role: true, user: { select: { name: true, email: true } } },
        },
      },
    });

    const [eligible, voted] = await Promise.all([
      tx.electionVoter.count({ where: { electionId } }),
      tx.electionVoter.count({ where: { electionId, hasVoted: true } }),
    ]);

    return {
      id: election.id,
      title: election.title,
      description: election.description,
      kind: election.kind,
      status: election.status,
      bannerAssetId: election.bannerAssetId,
      startsAt: election.startsAt,
      endsAt: election.endsAt,
      resultsVisibility: election.resultsVisibility,
      eligibility: {
        roles: election.eligibleRoles,
        levelTypes: election.eligibleLevelTypes,
        gradeLevels: election.eligibleGradeLevels,
        programs: election.eligiblePrograms,
      },
      lifecycle: {
        rollSealedAt: election.rollSealedAt,
        openedAt: election.openedAt,
        closedAt: election.closedAt,
        publishedAt: election.publishedAt,
        tallyHash: election.tallyHash,
      },
      turnout: { eligible, voted, ballotsCast: election.ballotsCast },
      positions: election.positions.map((position) => ({
        id: position.id,
        title: position.title,
        description: position.description,
        scope: position.scope,
        order: position.order,
        maxSelections: position.maxSelections,
        levelType: this.scopeOut(position.levelType),
        gradeLevel: this.scopeOut(position.gradeLevel),
        program: this.scopeOut(position.program),
        candidates: position.candidates.map((candidate) => ({
          id: candidate.id,
          displayName: candidate.displayName,
          party: candidate.party,
          status: candidate.status,
          photoAssetId: candidate.photoAssetId,
          order: candidate.order,
        })),
      })),
      officers: election.officers.map((officer) => ({
        id: officer.id,
        userId: officer.userId,
        role: officer.role,
        name: officer.user.name,
        email: officer.user.email,
      })),
      createdAt: election.createdAt,
    };
  }

  /* ======================================================================= */
  /* Admin: positions                                                        */
  /* ======================================================================= */

  async addPosition(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    input: PositionInput,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'add positions');

      const maxSelections = input.maxSelections ?? 1;
      if (maxSelections < 1) {
        throw new BadRequestException('maxSelections must be at least 1');
      }
      this.assertScopeConsistent(input.scope ?? PositionScope.CAMPUS, input);

      try {
        const position = await tx.electionPosition.create({
          data: {
            campusId,
            electionId,
            title: input.title.trim(),
            description: input.description?.trim() || null,
            scope: input.scope ?? PositionScope.CAMPUS,
            order: input.order ?? 0,
            maxSelections,
            levelType: this.scopeValue(input.levelType),
            gradeLevel: this.scopeValue(input.gradeLevel),
            program: this.scopeValue(input.program),
          },
        });
        await this.auditIn(tx, campusId, caller, 'election.position.create', electionId, {
          positionId: position.id,
          title: position.title,
        });
        return position;
      } catch (error) {
        throw this.translateUnique(error, `"${input.title}" already exists on this ballot`);
      }
    });
  }

  async updatePosition(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    positionId: string,
    input: Partial<PositionInput>,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'edit positions');

      const existing = await tx.electionPosition.findFirst({
        where: { id: positionId, electionId },
      });
      if (!existing) throw new NotFoundException('Position not found');

      const data: Prisma.ElectionPositionUpdateInput = {};
      if (input.title !== undefined) data.title = input.title.trim();
      if (input.description !== undefined) data.description = input.description?.trim() || null;
      if (input.scope !== undefined) data.scope = input.scope;
      if (input.order !== undefined) data.order = input.order;
      if (input.maxSelections !== undefined) {
        if (input.maxSelections < 1) {
          throw new BadRequestException('maxSelections must be at least 1');
        }
        data.maxSelections = input.maxSelections;
      }
      if (input.levelType !== undefined) data.levelType = this.scopeValue(input.levelType);
      if (input.gradeLevel !== undefined) data.gradeLevel = this.scopeValue(input.gradeLevel);
      if (input.program !== undefined) data.program = this.scopeValue(input.program);

      // The same consistency addPosition enforces, evaluated against the pair
      // the update would LEAVE BEHIND — otherwise a position could be switched
      // to scope=LEVEL while its levelType stays empty, which the ballot and
      // the tally cannot place anywhere.
      this.assertScopeConsistent(
        (data.scope as PositionScope | undefined) ?? existing.scope,
        {
          levelType:
            input.levelType !== undefined ? input.levelType : this.scopeOut(existing.levelType),
          gradeLevel:
            input.gradeLevel !== undefined ? input.gradeLevel : this.scopeOut(existing.gradeLevel),
          program: input.program !== undefined ? input.program : this.scopeOut(existing.program),
        },
      );

      try {
        const position = await tx.electionPosition.update({ where: { id: positionId }, data });
        await this.auditIn(tx, campusId, caller, 'election.position.update', electionId, {
          positionId,
        });
        return position;
      } catch (error) {
        throw this.translateUnique(error, 'Another position already uses that title and scope');
      }
    });
  }

  async deletePosition(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    positionId: string,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'delete positions');

      const existing = await tx.electionPosition.findFirst({
        where: { id: positionId, electionId },
      });
      if (!existing) throw new NotFoundException('Position not found');

      // Cascade takes ElectionCandidate with it — that is intended while the
      // ballot is still being built, and impossible once it has opened.
      await tx.electionPosition.delete({ where: { id: positionId } });
      await this.auditIn(tx, campusId, caller, 'election.position.delete', electionId, {
        positionId,
        title: existing.title,
      });
      return { deleted: true };
    });
  }

  /* ======================================================================= */
  /* Admin: candidates                                                       */
  /* ======================================================================= */

  async addCandidate(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    input: CandidateInput,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'add candidates');

      const position = await tx.electionPosition.findFirst({
        where: { id: input.positionId, electionId },
      });
      if (!position) throw new NotFoundException('Position not found on this election');

      const identity = await this.resolveCandidateIdentity(tx, campusId, input);
      await this.assertElectionImageAsset(tx, campusId, input.photoAssetId, 'CANDIDATE_PHOTO');

      try {
        const candidate = await tx.electionCandidate.create({
          data: {
            campusId,
            electionId,
            positionId: input.positionId,
            personId: identity.personId,
            userId: identity.userId,
            candidateKey: identity.candidateKey,
            displayName: input.displayName.trim(),
            party: input.party?.trim() || null,
            slogan: input.slogan?.trim() || null,
            bio: input.bio?.trim() || null,
            photoAssetId: input.photoAssetId ?? null,
            order: input.order ?? 0,
          },
        });
        await this.auditIn(tx, campusId, caller, 'election.candidate.create', electionId, {
          candidateId: candidate.id,
          positionId: input.positionId,
          displayName: candidate.displayName,
        });
        return candidate;
      } catch (error) {
        throw this.translateUnique(error, 'That person is already running for this position');
      }
    });
  }

  /**
   * Resolves exactly one of personId / userId and derives the non-nullable
   * candidateKey that the unique index actually enforces.
   */
  private async resolveCandidateIdentity(
    tx: Prisma.TransactionClient,
    campusId: string,
    input: { personId?: string | null; userId?: string | null },
  ): Promise<{ personId: string | null; userId: string | null; candidateKey: string }> {
    const hasPerson = !!input.personId;
    const hasUser = !!input.userId;
    if (hasPerson === hasUser) {
      throw new BadRequestException('Provide exactly one of personId or userId');
    }

    if (hasPerson) {
      const personId = input.personId as string;
      // A student candidate must belong to THIS campus. Person has no campusId
      // and is not RLS-scoped, so the campus-scoped Student/Guardian lookup is
      // the real gate here — the same pattern modules/profiles uses.
      const student = await tx.student.findFirst({
        where: { personId, campusId },
        select: { id: true },
      });
      const guardian = student
        ? null
        : await tx.guardian.findFirst({ where: { personId, campusId }, select: { id: true } });
      if (!student && !guardian) {
        throw new NotFoundException('That person is not a student or guardian on this campus');
      }
      return { personId, userId: null, candidateKey: personKey(personId) };
    }

    const userId = input.userId as string;
    // User-backed candidates represent faculty. Students and guardians use
    // personId above; accepting an arbitrary campus account here could put an
    // administrator or disabled account on a ballot despite not being an
    // eligible faculty voter.
    const user = await tx.user.findFirst({
      where: { id: userId, campusId, role: Role.FACULTY, active: true },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException('That account is not an active faculty member on this campus');
    }
    return { personId: null, userId, candidateKey: userKey(userId) };
  }

  async updateCandidate(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    candidateId: string,
    input: Partial<CandidateInput>,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'edit candidates');

      const existing = await tx.electionCandidate.findFirst({
        where: { id: candidateId, electionId },
      });
      if (!existing) throw new NotFoundException('Candidate not found');

      const data: Prisma.ElectionCandidateUpdateInput = {};
      if (input.displayName !== undefined) data.displayName = input.displayName.trim();
      if (input.party !== undefined) data.party = input.party?.trim() || null;
      if (input.slogan !== undefined) data.slogan = input.slogan?.trim() || null;
      if (input.bio !== undefined) data.bio = input.bio?.trim() || null;
      if (input.order !== undefined) data.order = input.order;
      if (input.photoAssetId !== undefined) {
        await this.assertElectionImageAsset(tx, campusId, input.photoAssetId, 'CANDIDATE_PHOTO');
        data.photo = input.photoAssetId
          ? { connect: { id: input.photoAssetId } }
          : { disconnect: true };
      }
      if (input.status !== undefined) {
        if (!Object.values(CandidateStatus).includes(input.status as CandidateStatus)) {
          throw new BadRequestException('Unknown candidate status');
        }
        data.status = input.status as CandidateStatus;
      }

      await tx.electionCandidate.update({ where: { id: candidateId }, data });
      await this.auditIn(tx, campusId, caller, 'election.candidate.update', electionId, {
        candidateId,
      });
      return tx.electionCandidate.findUniqueOrThrow({ where: { id: candidateId } });
    });
  }

  async deleteCandidate(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    candidateId: string,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      this.assertConfigurable(election.status, 'delete candidates');

      const existing = await tx.electionCandidate.findFirst({
        where: { id: candidateId, electionId },
      });
      if (!existing) throw new NotFoundException('Candidate not found');

      await tx.electionCandidate.delete({ where: { id: candidateId } });
      await this.auditIn(tx, campusId, caller, 'election.candidate.delete', electionId, {
        candidateId,
        displayName: existing.displayName,
      });
      return { deleted: true };
    });
  }

  /* ======================================================================= */
  /* Admin: officers                                                         */
  /* ======================================================================= */

  async addOfficer(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    input: { userId: string; role?: OfficerRole },
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      await this.requireElection(tx, electionId);
      // Only a campus-level manager may appoint officers — an officer must not
      // be able to grow the commission that supervises them.
      if (!this.isManager(caller)) {
        throw new ForbiddenException('Only a campus administrator may appoint election officers');
      }
      const user = await tx.user.findFirst({
        where: {
          id: input.userId,
          campusId,
          active: true,
          role: {
            in: [
              Role.SUPER_ADMIN,
              Role.CAMPUS_ADMIN,
              Role.REGISTRAR,
              Role.PRINCIPAL,
              Role.DEAN,
              Role.FACULTY,
            ],
          },
        },
        select: { id: true },
      });
      if (!user) {
        throw new NotFoundException('Election officers must be active staff accounts on this campus');
      }

      try {
        const officer = await tx.electionOfficer.create({
          data: {
            campusId,
            electionId,
            userId: input.userId,
            role: input.role ?? OfficerRole.MEMBER,
          },
        });
        await this.auditIn(tx, campusId, caller, 'election.officer.add', electionId, {
          officerUserId: input.userId,
          role: officer.role,
        });
        return officer;
      } catch (error) {
        throw this.translateUnique(error, 'That account already administers this election');
      }
    });
  }

  async removeOfficer(caller: AuthUser, campusId: string, electionId: string, officerId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      await this.requireElection(tx, electionId);
      if (!this.isManager(caller)) {
        throw new ForbiddenException('Only a campus administrator may remove election officers');
      }
      const officer = await tx.electionOfficer.findFirst({ where: { id: officerId, electionId } });
      if (!officer) throw new NotFoundException('Officer not found');
      await tx.electionOfficer.delete({ where: { id: officerId } });
      await this.auditIn(tx, campusId, caller, 'election.officer.remove', electionId, {
        officerUserId: officer.userId,
      });
      return { deleted: true };
    });
  }

  /* ======================================================================= */
  /* Admin: roll preview and lifecycle                                       */
  /* ======================================================================= */

  /** Who WOULD be on the roll, without sealing anything. */
  async previewRoll(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);

      const sealed = election.status !== ElectionStatus.DRAFT &&
        election.status !== ElectionStatus.SCHEDULED;
      if (sealed) {
        const [eligible, voted, byRole] = await Promise.all([
          tx.electionVoter.count({ where: { electionId } }),
          tx.electionVoter.count({ where: { electionId, hasVoted: true } }),
          tx.electionVoter.groupBy({
            by: ['role'],
            where: { electionId },
            _count: { _all: true },
          }),
        ]);
        return {
          sealed: true,
          total: eligible,
          voted,
          withoutLogin: await tx.electionVoter.count({
            where: { electionId, voterUserId: null },
          }),
          byRole: byRole.map((row) => ({ role: row.role, count: row._count._all })),
          byLevel: await this.rollByLevel(tx, electionId),
        };
      }

      const entries = await this.buildRoll(tx, election);
      return {
        sealed: false,
        total: entries.length,
        voted: 0,
        withoutLogin: entries.filter((entry) => !entry.voterUserId).length,
        byRole: this.countBy(entries, (entry) => entry.role),
        byLevel: this.countBy(
          entries.filter((entry) => entry.role === 'STUDENT'),
          (entry) => entry.levelType,
        ),
        sample: entries.slice(0, 25).map((entry) => ({
          role: entry.role,
          levelType: entry.levelType || null,
          gradeLevel: entry.gradeLevel || null,
          canVote: !!entry.voterUserId,
        })),
      };
    });
  }

  private async rollByLevel(tx: Prisma.TransactionClient, electionId: string) {
    const rows = await tx.electionVoter.groupBy({
      by: ['levelType'],
      where: { electionId, role: 'STUDENT' },
      _count: { _all: true },
    });
    return rows.map((row) => ({ levelType: row.levelType || null, count: row._count._all }));
  }

  private countBy<T>(items: T[], key: (item: T) => string) {
    const map = new Map<string, number>();
    for (const item of items) {
      const k = key(item);
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return [...map.entries()]
      .map(([value, count]) => ({ key: value || null, count }))
      .sort((a, b) => b.count - a.count);
  }

  /**
   * OPEN — seal the roll and start accepting votes.
   *
   * The seal is the whole anti-fraud mechanism for eligibility: once the roll is
   * materialised, no account can be added, so nobody can be given a vote after
   * seeing how the election is going.
   */
  async open(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);

      if (election.status !== ElectionStatus.DRAFT && election.status !== ElectionStatus.SCHEDULED) {
        throw new ConflictException(`An election that is ${election.status} cannot be opened`);
      }
      if (new Date() >= election.endsAt) {
        throw new ConflictException('This election has already passed its end time and cannot be opened');
      }

      const positions = await tx.electionPosition.findMany({
        where: { electionId },
        include: {
          candidates: {
            where: { status: CandidateStatus.ACTIVE },
            select: { id: true },
          },
        },
      });
      if (!positions.length) {
        throw new BadRequestException('Add at least one position before opening the election');
      }
      // A position populated only by withdrawn/disqualified candidates is
      // effectively empty: voters would have no valid selection for it.
      const empty = positions.filter((position) => position.candidates.length === 0);
      if (empty.length) {
        throw new BadRequestException(
          `Every position needs at least one active candidate: "${empty.map((p) => p.title).join('", "')}"`,
        );
      }

      const entries = await this.buildRoll(tx, election);
      if (!entries.length) {
        throw new BadRequestException(
          'The eligibility criteria match nobody — check the roles and level/grade/program narrowing',
        );
      }
      const votable = entries.filter((entry) => entry.voterUserId);
      if (!votable.length) {
        throw new BadRequestException(
          'None of the eligible people have a portal login, so nobody could vote',
        );
      }

      // Only reachable from DRAFT/SCHEDULED, so no votes can exist yet and there
      // is nothing to lose by rebuilding. Never allow a re-open from a state
      // that has ballots — see the status guard above.
      await tx.electionBallot.deleteMany({ where: { electionId } });
      await tx.electionVoter.deleteMany({ where: { electionId } });
      await tx.electionVoter.createMany({
        data: entries.map((entry) => ({
          campusId,
          electionId,
          voterKey: entry.voterKey,
          voterUserId: entry.voterUserId,
          personId: entry.personId,
          role: entry.role,
          levelType: entry.levelType,
          gradeLevel: entry.gradeLevel,
          program: entry.program,
        })),
      });

      const now = new Date();
      await tx.election.update({
        where: { id: electionId },
        data: {
          status: ElectionStatus.OPEN,
          rollSealedAt: now,
          openedAt: now,
          ballotsCast: 0,
        },
      });
      await this.auditIn(tx, campusId, caller, 'election.open', electionId, {
        eligible: entries.length,
        votable: votable.length,
      });
      return this.adminView(tx, electionId);
    });
  }

  /**
   * CLOSE — stop accepting votes and seal the head of the chain.
   *
   * Locks the election row first so a cast in flight cannot land between the
   * consistency check and the seal.
   */
  async close(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Election" WHERE "id" = ${electionId} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Election not found');

      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      if (election.status !== ElectionStatus.OPEN) {
        throw new ConflictException(`An election that is ${election.status} cannot be closed`);
      }

      const head = await tx.electionBallot.findFirst({
        where: { electionId },
        orderBy: { seq: 'desc' },
        select: { seq: true, hash: true },
      });

      // A gap here means a ballot was removed between open and close. Refuse to
      // seal a chain we already know is broken.
      const expectedSeq = head?.seq ?? 0;
      if (expectedSeq !== election.ballotsCast) {
        throw new ConflictException(
          `Ballot chain is inconsistent (head #${expectedSeq}, counter ${election.ballotsCast}) — investigate before closing`,
        );
      }

      const now = new Date();
      const tallyHash = head?.hash ?? emptyChainHead(electionId);
      await tx.election.update({
        where: { id: electionId },
        data: { status: ElectionStatus.CLOSED, closedAt: now, tallyHash },
      });
      await this.auditIn(tx, campusId, caller, 'election.close', electionId, {
        ballots: expectedSeq,
        tallyHash,
      });
      return this.adminView(tx, electionId);
    });
  }

  async publish(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      if (election.status !== ElectionStatus.CLOSED && election.status !== ElectionStatus.OPEN) {
        throw new ConflictException(`An election that is ${election.status} cannot be published`);
      }
      // Publishing from OPEN would expose results while people can still vote.
      if (election.status === ElectionStatus.OPEN) {
        throw new ConflictException('Close the election before publishing its results');
      }

      await tx.election.update({
        where: { id: electionId },
        data: { status: ElectionStatus.PUBLISHED, publishedAt: new Date() },
      });
      await this.auditIn(tx, campusId, caller, 'election.publish', electionId);
      return this.adminView(tx, electionId);
    });
  }

  async cancel(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.lockElection(tx, electionId);
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);
      if (election.status === ElectionStatus.CANCELLED) {
        throw new ConflictException('That election is already cancelled');
      }
      if (election.status === ElectionStatus.PUBLISHED) {
        throw new ConflictException('A published election cannot be cancelled');
      }

      await tx.election.update({
        where: { id: electionId },
        data: { status: ElectionStatus.CANCELLED },
      });
      // Ballots are never deleted — cancellation stops the election, it does not
      // erase what was cast. Any that exist stay verifiable via the chain.
      await this.auditIn(tx, campusId, caller, 'election.cancel', electionId, {
        ballotsCast: election.ballotsCast,
      });
      return this.adminView(tx, electionId);
    });
  }

  /* ======================================================================= */
  /* Voter                                                                   */
  /* ======================================================================= */

  /** Elections this caller may vote in, or has voted in. */
  async listMine(caller: AuthUser, campusId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const entries = await tx.electionVoter.findMany({
        where: { voterUserId: caller.sub },
        include: {
          election: {
            select: {
              id: true,
              title: true,
              description: true,
              kind: true,
              status: true,
              bannerAssetId: true,
              startsAt: true,
              endsAt: true,
              resultsVisibility: true,
            },
          },
        },
        orderBy: { election: { startsAt: 'desc' } },
      });

      return entries
        .filter((entry) => VOTER_VISIBLE_STATUSES.includes(entry.election.status))
        .map((entry) => ({
          ...entry.election,
          hasVoted: entry.hasVoted,
          votedAt: entry.votedAt,
          myRole: entry.role,
          resultsPublic: this.resultsArePublic(entry.election),
        }));
    });
  }

  /** The branded election page's data — description, imagery, rules, no results. */
  async getPublic(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      const manager = await this.canManage(tx, electionId, caller);
      const entry = await tx.electionVoter.findFirst({
        where: { electionId, voterUserId: caller.sub },
        select: { hasVoted: true, role: true, votedAt: true },
      });

      if (
        !manager &&
        !entry &&
        election.status !== ElectionStatus.PUBLISHED
      ) {
        // Not on the roll and not managing: treat the election as absent rather
        // than confirming it exists.
        throw new NotFoundException('Election not found');
      }

      const positions = await tx.electionPosition.findMany({
        where: { electionId },
        orderBy: [{ order: 'asc' }, { title: 'asc' }],
        include: {
          candidates: {
            where: { status: CandidateStatus.ACTIVE },
            orderBy: [{ order: 'asc' }, { displayName: 'asc' }],
            select: {
              id: true,
              displayName: true,
              party: true,
              slogan: true,
              bio: true,
              photoAssetId: true,
              order: true,
            },
          },
        },
      });

      return {
        id: election.id,
        title: election.title,
        description: election.description,
        kind: election.kind,
        status: election.status,
        bannerAssetId: election.bannerAssetId,
        startsAt: election.startsAt,
        endsAt: election.endsAt,
        resultsVisibility: election.resultsVisibility,
        resultsPublic: this.resultsArePublic(election),
        canManage: manager,
        myBallot: entry ? { hasVoted: entry.hasVoted, votedAt: entry.votedAt, role: entry.role } : null,
        positions: positions.map((position) => ({
          id: position.id,
          title: position.title,
          description: position.description,
          scope: position.scope,
          maxSelections: position.maxSelections,
          levelType: this.scopeOut(position.levelType),
          gradeLevel: this.scopeOut(position.gradeLevel),
          program: this.scopeOut(position.program),
          candidates: position.candidates,
        })),
      };
    });
  }

  /**
   * The ballot itself: positions and candidates, and explicitly NO results.
   *
   * Returns 403 rather than an empty ballot when the caller is not on the roll —
   * an empty ballot would look like "you have nothing to vote for".
   */
  async getBallot(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      if (election.status === ElectionStatus.DRAFT || election.status === ElectionStatus.SCHEDULED) {
        throw new ConflictException('This election has not opened yet');
      }
      const entry = await this.requireRollEntry(tx, electionId, caller);

      const positions = await tx.electionPosition.findMany({
        where: { electionId },
        orderBy: [{ order: 'asc' }, { title: 'asc' }],
        include: {
          candidates: {
            where: { status: CandidateStatus.ACTIVE },
            orderBy: [{ order: 'asc' }, { displayName: 'asc' }],
            select: {
              id: true,
              displayName: true,
              party: true,
              slogan: true,
              bio: true,
              photoAssetId: true,
              order: true,
            },
          },
        },
      });

      const now = new Date();
      const open =
        election.status === ElectionStatus.OPEN &&
        now >= election.startsAt &&
        now <= election.endsAt;

      return {
        election: {
          id: election.id,
          title: election.title,
          status: election.status,
          startsAt: election.startsAt,
          endsAt: election.endsAt,
        },
        open,
        hasVoted: entry.hasVoted,
        voterRole: entry.role,
        positions: positions.map((position) => ({
          id: position.id,
          title: position.title,
          description: position.description,
          maxSelections: position.maxSelections,
          scope: position.scope,
          // The discriminators travel with the ballot for the same reason they
          // travel with the page: a campus-wide "President" and a Grade 7
          // "President" are two different choices, and the ballot must be able
          // to say which one a voter is marking. They carry no tally
          // information, so this stays a "no results" payload.
          levelType: this.scopeOut(position.levelType),
          gradeLevel: this.scopeOut(position.gradeLevel),
          program: this.scopeOut(position.program),
          candidates: position.candidates,
        })),
      };
    });
  }

  /**
   * CAST — the hot path, and the only place a ballot comes into existence.
   *
   * Order matters and is not arbitrary:
   *   lock → status → window → roll → validate → claim → chain → write
   * The row lock is taken first so the head hash and ballotsCast that this
   * transaction reads are still true when it writes.
   */
  async cast(
    caller: AuthUser,
    campusId: string,
    electionId: string,
    rawSelections: unknown,
  ) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    RateLimiter.check(`cast:${caller.sub}`, 10, 60_000);

    return withTenant(this.prisma, campusId, async (tx) => {
      // 1. Serialise casts for this election only. This is what makes concurrent
      //    voting correct; removing it reintroduces P2002 on @@unique([electionId, seq]).
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Election" WHERE "id" = ${electionId} FOR UPDATE`;
      // An empty result also means "this election belongs to another campus" —
      // the RLS policy hid the row — so the lock doubles as a tenancy check.
      if (!locked) throw new NotFoundException('Election not found');

      const election = await this.requireElection(tx, electionId);

      // 2. Server-enforced state and window. The page countdown is cosmetic.
      if (election.status !== ElectionStatus.OPEN) {
        throw new ForbiddenException(
          election.status === ElectionStatus.CLOSED ||
            election.status === ElectionStatus.PUBLISHED
            ? 'Voting has closed'
            : 'Voting is not open for this election',
        );
      }
      const now = new Date();
      this.assertWindowOpen(election, now);

      // 3. Entitlement, derived from the sealed roll — never from the request.
      const entry = await this.requireRollEntry(tx, electionId, caller);
      if (entry.hasVoted) {
        throw new ConflictException('You have already voted in this election');
      }

      // 4. Validate against the live ballot.
      const positions = await tx.electionPosition.findMany({
        where: { electionId },
        select: {
          id: true,
          title: true,
          maxSelections: true,
          candidates: { select: { id: true, status: true } },
        },
      });
      if (!positions.length) {
        throw new ConflictException('This election has no positions');
      }
      const ballotPositions: BallotPosition[] = positions.map((position) => ({
        id: position.id,
        title: position.title,
        maxSelections: position.maxSelections,
        knownCandidateIds: position.candidates.map((candidate) => candidate.id),
        votableCandidateIds: position.candidates
          .filter((candidate) => candidate.status === CandidateStatus.ACTIVE)
          .map((candidate) => candidate.id),
      }));

      let selections: BallotSelection[];
      try {
        selections = validateSelections(rawSelections, ballotPositions);
      } catch (error) {
        if (error instanceof BallotError) throw new BadRequestException(error.message);
        throw error;
      }

      // 5. Claim the vote. The conditional update is the second line of defence:
      //    if it matches 0 rows, another request for this voter already won.
      const claim = await tx.electionVoter.updateMany({
        where: { id: entry.id, hasVoted: false },
        data: { hasVoted: true, votedAt: now },
      });
      if (claim.count === 0) {
        throw new ConflictException('You have already voted in this election');
      }

      // 6. Extend the chain. ballotsCast is authoritative under the row lock.
      const seq = election.ballotsCast + 1;
      const head = await tx.electionBallot.findFirst({
        where: { electionId },
        orderBy: { seq: 'desc' },
        select: { seq: true, hash: true },
      });
      if (head && head.seq !== seq - 1) {
        throw new ConflictException('Ballot chain is inconsistent — voting is paused');
      }
      const prevHash = head?.hash ?? '';

      const receipt = generateReceipt();
      const receiptHash = sha256(receipt);
      // The ballot chain names the MANILA calendar day of the cast, not the
      // host's UTC day (identical except Manila 00:00–08:00).
      const castDay = isoDay(manilaDayOf(now));
      const canonical = canonicalSelections(selections);
      const hash = ballotHash({ seq, electionId, prevHash, canonical, receiptHash, castDay });

      await tx.electionBallot.create({
        data: {
          campusId,
          electionId,
          seq,
          receiptHash,
          prevHash,
          hash,
          selections: selections as unknown as Prisma.InputJsonValue,
          castDay,
          castAt: now,
        },
      });
      await tx.election.update({
        where: { id: electionId },
        data: { ballotsCast: seq },
      });
      await this.auditIn(tx, campusId, caller, 'election.vote.cast', electionId, {
        seq,
        positions: selections.length,
        // Deliberately NOT recorded: which candidates, and the receipt. The
        // audit trail must not become a second, less-protected ballot.
      });

      // The receipt is returned ONCE and never stored in recoverable form.
      return {
        ok: true,
        seq,
        castDay,
        receipt,
        receiptNote:
          'Save this receipt code. It is the only way to confirm your ballot later, and it cannot be shown again.',
      };
    });
  }

  /**
   * VERIFY — does a receipt's ballot exist, and what did it contain?
   *
   * The receipt IS the credential, so this deliberately does not require the
   * caller to be the voter: we cannot know who the voter was, because the ballot
   * carries no voter column. That is the design, not an oversight. The endpoint
   * is authenticated and rate-limited, and a 128-bit receipt is not guessable.
   */
  async verify(caller: AuthUser, campusId: string, electionId: string, receipt: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    RateLimiter.check(`verify:${caller.sub}`, 20, 60_000);

    return withTenant(this.prisma, campusId, async (tx) => {
      await this.requireElection(tx, electionId);

      const ballot = await tx.electionBallot.findUnique({
        where: { receiptHash: sha256(receipt) },
        select: { seq: true, electionId: true, castDay: true, selections: true },
      });
      if (!ballot || ballot.electionId !== electionId) {
        throw new NotFoundException('No ballot matches that receipt for this election');
      }

      // Decorate ids with names, so the voter sees a readable confirmation
      // rather than a list of cuids.
      const positions = await tx.electionPosition.findMany({
        where: { electionId },
        orderBy: { order: 'asc' },
        include: { candidates: { select: { id: true, displayName: true, party: true } } },
      });
      const candidateName = new Map<string, string>();
      const positionTitle = new Map<string, string>();
      for (const position of positions) {
        positionTitle.set(position.id, position.title);
        for (const candidate of position.candidates) {
          candidateName.set(candidate.id, candidate.displayName);
        }
      }

      const selections = ballot.selections as unknown as BallotSelection[];
      return {
        found: true,
        seq: ballot.seq,
        castDay: ballot.castDay,
        selections: selections.map((selection) => ({
          positionId: selection.positionId,
          position: positionTitle.get(selection.positionId) ?? 'Unknown position',
          candidates: selection.candidateIds.map((id) => ({
            id,
            name: candidateName.get(id) ?? 'Unknown candidate',
          })),
          abstained: selection.candidateIds.length === 0,
        })),
      };
    });
  }

  /* ======================================================================= */
  /* Live, results, chain                                                    */
  /* ======================================================================= */

  /**
   * Live traffic. Turnout is always visible; the tally only when results are
   * public or the caller manages the election.
   */
  async live(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      const manager = await this.canManage(tx, electionId, caller);
      const entry = await tx.electionVoter.findFirst({
        where: { electionId, voterUserId: caller.sub },
        select: { id: true },
      });
      if (!manager && !entry && election.status !== ElectionStatus.PUBLISHED) {
        // Keep live turnout visibility aligned with the election page: an
        // unpublished election is visible only to its sealed roll and managers.
        throw new NotFoundException('Election not found');
      }

      const [eligible, voted, byRole, byLevel, recent, reactions] = await Promise.all([
        tx.electionVoter.count({ where: { electionId } }),
        tx.electionVoter.count({ where: { electionId, hasVoted: true } }),
        tx.electionVoter.groupBy({
          by: ['role'],
          where: { electionId },
          _count: { _all: true },
        }),
        tx.electionVoter.groupBy({
          by: ['levelType'],
          where: { electionId, role: 'STUDENT' },
          _count: { _all: true },
        }),
        tx.electionVoter.count({
          where: {
            electionId,
            hasVoted: true,
            votedAt: { gte: new Date(Date.now() - LIVE_WINDOW_MINUTES * 60_000) },
          },
        }),
        tx.electionReaction.groupBy({
          by: ['emoji'],
          where: { electionId },
          _count: { _all: true },
        }),
      ]);

      const votedByRole = new Map(
        (
          await tx.electionVoter.groupBy({
            by: ['role'],
            where: { electionId, hasVoted: true },
            _count: { _all: true },
          })
        ).map((row) => [row.role, row._count._all]),
      );
      const votedByLevel = new Map(
        (
          await tx.electionVoter.groupBy({
            by: ['levelType'],
            where: { electionId, role: 'STUDENT', hasVoted: true },
            _count: { _all: true },
          })
        ).map((row) => [row.levelType, row._count._all]),
      );

      const mine = await tx.electionReaction.findMany({
        where: { electionId, userId: caller.sub },
        select: { emoji: true },
      });
      const mineSet = new Set(mine.map((row) => row.emoji));

      const showResults = manager || this.resultsArePublic(election);

      return {
        election: {
          id: election.id,
          title: election.title,
          status: election.status,
          startsAt: election.startsAt,
          endsAt: election.endsAt,
          resultsVisibility: election.resultsVisibility,
          resultsPublic: this.resultsArePublic(election),
        },
        turnout: {
          eligible,
          voted,
          percent: eligible ? Math.round((voted / eligible) * 1000) / 10 : 0,
          /** Votes in the trailing window — the "live traffic" figure. */
          recentVotes: recent,
          windowMinutes: LIVE_WINDOW_MINUTES,
          ratePerMinute: Math.round((recent / LIVE_WINDOW_MINUTES) * 10) / 10,
        },
        byRole: byRole.map((row) => {
          const cast = votedByRole.get(row.role) ?? 0;
          return {
            role: row.role,
            eligible: row._count._all,
            voted: cast,
            percent: row._count._all ? Math.round((cast / row._count._all) * 1000) / 10 : 0,
          };
        }),
        byLevel: byLevel.map((row) => ({
          levelType: row.levelType || null,
          eligible: row._count._all,
          voted: votedByLevel.get(row.levelType) ?? 0,
        })),
        reactions: REACTION_EMOJIS.map((emoji) => ({
          emoji,
          count: reactions.find((row) => row.emoji === emoji)?._count._all ?? 0,
          mine: mineSet.has(emoji),
        })),
        results: showResults ? await this.tally(tx, electionId, election.ballotsCast) : null,
      };
    });
  }

  async results(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      const manager = await this.canManage(tx, electionId, caller);
      if (!manager && !this.resultsArePublic(election)) {
        throw new ForbiddenException('Results for this election are not public yet');
      }
      return {
        election: {
          id: election.id,
          title: election.title,
          status: election.status,
          closedAt: election.closedAt,
          publishedAt: election.publishedAt,
          tallyHash: election.tallyHash,
          resultsVisibility: election.resultsVisibility,
        },
        ...(await this.tally(tx, electionId, election.ballotsCast)),
      };
    });
  }

  /**
   * Tallies the ballots.
   *
   * Computed on read by aggregating the Json selections in JS. At school scale
   * (hundreds of ballots, a handful of positions) this is a sub-millisecond loop
   * and needs no cache table — a cache would be one more thing that can disagree
   * with the chain. It would need revisiting at network-wide scale; see the plan's
   * scale note.
   */
  private async tally(
    tx: Prisma.TransactionClient,
    electionId: string,
    ballotsCast: number,
  ) {
    const [ballots, positions] = await Promise.all([
      tx.electionBallot.findMany({ where: { electionId }, select: { selections: true } }),
      tx.electionPosition.findMany({
        where: { electionId },
        orderBy: [{ order: 'asc' }, { title: 'asc' }],
        include: {
          candidates: {
            orderBy: [{ order: 'asc' }, { displayName: 'asc' }],
            select: {
              id: true,
              displayName: true,
              party: true,
              photoAssetId: true,
              status: true,
            },
          },
        },
      }),
    ]);

    const counts = new Map<string, number>();
    const withChoice = new Map<string, number>();

    for (const ballot of ballots) {
      for (const selection of ballot.selections as unknown as BallotSelection[]) {
        if (!selection.candidateIds?.length) continue;
        withChoice.set(selection.positionId, (withChoice.get(selection.positionId) ?? 0) + 1);
        for (const candidateId of selection.candidateIds) {
          counts.set(candidateId, (counts.get(candidateId) ?? 0) + 1);
        }
      }
    }

    const positionResults = positions.map((position) => {
      const decided = withChoice.get(position.id) ?? 0;
      const rows = position.candidates.map((candidate) => {
        const votes = counts.get(candidate.id) ?? 0;
        return {
          candidateId: candidate.id,
          displayName: candidate.displayName,
          party: candidate.party,
          photoAssetId: candidate.photoAssetId,
          status: candidate.status,
          votes,
          percent: decided ? Math.round((votes / decided) * 1000) / 10 : 0,
          rank: 0,
        };
      });
      // Rank with ties sharing a rank: 10, 10, 8 → 1, 1, 3.
      rows.sort((a, b) => b.votes - a.votes || a.displayName.localeCompare(b.displayName));
      let rank = 0;
      let previousVotes = Number.NaN;
      rows.forEach((row, index) => {
        if (row.votes !== previousVotes) {
          rank = index + 1;
          previousVotes = row.votes;
        }
        row.rank = rank;
      });

      return {
        positionId: position.id,
        title: position.title,
        scope: position.scope,
        maxSelections: position.maxSelections,
        levelType: this.scopeOut(position.levelType),
        gradeLevel: this.scopeOut(position.gradeLevel),
        program: this.scopeOut(position.program),
        /** Ballots that made at least one choice here — the percentage base. */
        ballotsWithChoice: decided,
        abstentions: ballots.length - decided,
        candidates: rows,
      };
    });

    return {
      ballotsCounted: ballots.length,
      ballotsCast,
      /** Non-zero means the chain disagrees with the counter — investigate. */
      chainMismatch: ballots.length !== ballotsCast,
      positions: positionResults,
    };
  }

  /**
   * The full chain, recomputed and compared.
   *
   * Exposes per-ballot selections tied to receipt hashes, so it is gated exactly
   * like results — public once results are, officer-only before then. Anyone who
   * holds a receipt can already read their own ballot via /verify; publishing the
   * whole chain is what lets an auditor confirm nobody else's was altered.
   */
  async chain(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      const manager = await this.canManage(tx, electionId, caller);
      if (!manager && !this.resultsArePublic(election)) {
        throw new ForbiddenException('The ballot chain is not public for this election yet');
      }

      const ballots = await tx.electionBallot.findMany({
        where: { electionId },
        orderBy: { seq: 'asc' },
        select: {
          seq: true,
          prevHash: true,
          hash: true,
          receiptHash: true,
          castDay: true,
          selections: true,
        },
      });

      const verdict = verifyChain(
        electionId,
        ballots.map((ballot) => ({
          ...ballot,
          selections: ballot.selections as unknown as BallotSelection[],
        })),
      );

      return {
        electionId,
        recipe: HASH_RECIPE,
        sealedHead: election.tallyHash,
        /** Does the recomputed head match what was sealed at close? */
        matchesSealedHead:
          election.tallyHash === null ? null : election.tallyHash === verdict.head,
        ...verdict,
        ballots,
      };
    });
  }

  /** The officer's audit summary: what to check, and with what. */
  async auditTrail(caller: AuthUser, campusId: string, electionId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    return withTenant(this.prisma, campusId, async (tx) => {
      const election = await this.requireElection(tx, electionId);
      await this.assertCanManage(tx, electionId, caller);

      const [eligible, voted, withoutLogin, ballots] = await Promise.all([
        tx.electionVoter.count({ where: { electionId } }),
        tx.electionVoter.count({ where: { electionId, hasVoted: true } }),
        tx.electionVoter.count({ where: { electionId, voterUserId: null } }),
        tx.electionBallot.count({ where: { electionId } }),
      ]);

      return {
        electionId,
        status: election.status,
        lifecycle: {
          rollSealedAt: election.rollSealedAt,
          openedAt: election.openedAt,
          closedAt: election.closedAt,
          publishedAt: election.publishedAt,
          tallyHash: election.tallyHash,
        },
        consistency: {
          /** The counter and the ballot count must agree; a gap is a red flag. */
          ballotsCast: election.ballotsCast,
          ballotsStored: ballots,
          agrees: ballots === election.ballotsCast,
          votedMarked: voted,
          /** Roll rows with no login can never vote — expected, not a defect. */
          eligibleWithoutLogin: withoutLogin,
          eligible,
        },
        recipe: HASH_RECIPE,
        privacy: {
          ballotHasVoterColumn: false,
          publicChainExposes:
            'per-ballot sequence, previous hash, hash, cast day, receipt hash, and selections — never a voter identity',
          residualRisk:
            'castAt is a precise instant and is stored, though no endpoint returns it. Someone with raw database access could correlate it against login records to guess how a person voted. This is unavoidable while also preventing double voting, and is the same trade real electronic voting systems make.',
        },
      };
    });
  }

  /* ======================================================================= */
  /* Reactions                                                               */
  /* ======================================================================= */

  /** Toggle one reaction for the caller. Idempotent per (election, user, emoji). */
  async react(caller: AuthUser, campusId: string, electionId: string, emoji: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'elections');
    RateLimiter.check(`react:${caller.sub}`, 30, 60_000);

    if (!(REACTION_EMOJIS as readonly string[]).includes(emoji)) {
      throw new BadRequestException(`Unsupported reaction: ${emoji}`);
    }

    return withTenant(this.prisma, campusId, async (tx) => {
      // Serialize toggles for this exact (election, user, emoji) tuple. Without
      // this lock, two concurrent first-clicks can both observe no row and race
      // into the unique constraint instead of behaving as one toggle.
      const reactionLockKey = `${caller.sub}:${emoji}`;
      await tx.$queryRaw<Array<{ pg_advisory_xact_lock: null }>>`
        SELECT pg_advisory_xact_lock(hashtext(${electionId}), hashtext(${reactionLockKey}))`;
      const election = await this.requireElection(tx, electionId);
      // Reacting is a viewer action: available to anyone who can see the page.
      const entry = await tx.electionVoter.findFirst({
        where: { electionId, voterUserId: caller.sub },
        select: { id: true },
      });
      if (!entry && !this.isManager(caller) && election.status !== ElectionStatus.PUBLISHED) {
        throw new NotFoundException('Election not found');
      }

      const existing = await tx.electionReaction.findFirst({
        where: { electionId, userId: caller.sub, emoji },
        select: { id: true },
      });
      if (existing) {
        await tx.electionReaction.delete({ where: { id: existing.id } });
      } else {
        await tx.electionReaction.create({
          data: { campusId, electionId, userId: caller.sub, emoji },
        });
      }

      const counts = await tx.electionReaction.groupBy({
        by: ['emoji'],
        where: { electionId },
        _count: { _all: true },
      });
      const mine = await tx.electionReaction.findMany({
        where: { electionId, userId: caller.sub },
        select: { emoji: true },
      });
      const mineSet = new Set(mine.map((row) => row.emoji));

      return {
        emoji,
        added: !existing,
        reactions: REACTION_EMOJIS.map((candidate) => ({
          emoji: candidate,
          count: counts.find((row) => row.emoji === candidate)?._count._all ?? 0,
          mine: mineSet.has(candidate),
        })),
      };
    });
  }

  /* ======================================================================= */
  /* Guards and error translation                                            */
  /* ======================================================================= */

  /** Configuration is frozen the moment the first ballot could exist. */
  /** Serialize ballot configuration against OPEN and other configuration writes. */
  private async lockElection(tx: Prisma.TransactionClient, electionId: string): Promise<void> {
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Election" WHERE "id" = ${electionId} FOR UPDATE`;
    if (!locked) throw new NotFoundException('Election not found');
  }

  private assertConfigurable(status: ElectionStatus, what: string): void {
    if (
      status === ElectionStatus.OPEN ||
      status === ElectionStatus.CLOSED ||
      status === ElectionStatus.PUBLISHED
    ) {
      throw new ConflictException(
        `An election that is ${status} cannot ${what} — its ballot is fixed`,
      );
    }
    if (status === ElectionStatus.CANCELLED) {
      throw new ConflictException(`A cancelled election cannot ${what}`);
    }
  }

  /** A scope label without its matching discriminator is a configuration bug. */
  private assertScopeConsistent(scope: PositionScope, input: Partial<PositionInput>): void {
    if (scope === PositionScope.CAMPUS) return;
    const missing =
      (scope === PositionScope.LEVEL && !input.levelType) ||
      (scope === PositionScope.GRADE && (!input.levelType || !input.gradeLevel)) ||
      (scope === PositionScope.PROGRAM && !input.program);
    if (missing) {
      throw new BadRequestException(
        `A ${scope} position needs the matching levelType/gradeLevel/program`,
      );
    }
  }

  /**
   * Turns a P2002 into a message a human can act on. Without this the caller
   * sees a raw Prisma error, which is how the nullable-unique trap hides.
   */
  private translateUnique(error: unknown, message: string): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException(message);
    }
    return error;
  }
}
