import {
  AcademicLevelType,
  AdmissionRequirementMode,
  AdmissionWindowStatus,
  ApplicantType,
  AttendanceMode,
  AttendanceStatus,
  CandidateStatus,
  ElectionKind,
  ElectionStatus,
  DiscountAppliesTo,
  DiscountKind,
  EnrollmentPeriodStatus,
  EnrollmentStatus,
  ExcuseStatus,
  FeeCategory,
  FormationEventKind,
  GradeComponent,
  MediaKind,
  OfficerRole,
  OfficerScope,
  PaymentMethod,
  PaymentStatus,
  PositionScope,
  Prisma,
  PrismaClient,
  QuestionType,
  Role,
  SacramentType,
  ScanKind,
  ScanResult,
  ServiceLogStatus,
  SessionStatus,
  SubmissionMode,
  SubmissionStatus,
  TaskKind,
  TaskStatus,
  TermType,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { instantAt, scheduleEntries, today } from '../src/modules/academic/academic.util';
import { dedupKeyFor, judgeScan, windowFor } from '../src/modules/attendance/attendance-scan.util';
import { transmute } from '../src/modules/grading/grading.transmutation';
import { fullPaymentInstallment, generatePlanInstallments } from '../src/modules/finance/finance.installments';
import {
  ballotHash,
  canonicalSelections,
  emptyChainHead,
  generateReceipt,
  personKey,
  sha256,
  userKey,
  type BallotSelection,
} from '../src/modules/elections/elections.integrity';
import { autoGrade, type GradableAnswer, type GradableQuestion } from '../src/modules/tasks/tasks.grade';
import { solidPng } from './demo-image';

const prisma = new PrismaClient();

/** Runs a unit of work with the tenant session var set (RLS-passing writes). */
async function withTenant<T>(campusId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${campusId}, true)`;
      return fn(tx);
    },
    // Prisma's default interactive-transaction timeout is 5s — fine on a
    // localhost socket, fatal over cloud Postgres (hundreds of statements ×
    // network RTT ≫ 5s → P2028 "Transaction not found"). 20 min covers the
    // worst regional latency; maxWait raised so a busy pooler still admits it.
    { timeout: 20 * 60_000, maxWait: 30_000 },
  );
}

/**
 * A date-only literal, anchored to **UTC** midnight — deliberately identical to
 * `dayOf()` in academic.util.ts, and the `Z` is the whole point of it.
 *
 * Every `@db.Date` column round-trips as UTC midnight, and Prisma stores the UTC
 * calendar day. Anchoring at local midnight instead (`new Date('2026-10-08T00:00:00')`)
 * puts the value at 2026-10-07T16:00Z on this host — Manila is UTC+8 — so the
 * seed silently wrote every date one day early: `day('2026-10-08')` landed on
 * October 7. That is the exact eight-hour error `dayOf()` exists to prevent, and
 * the seed was the one caller still making it.
 */
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/**
 * A staff member's working week, in exactly the shape `SectionSubject.schedule`
 * uses — so `scheduleEntries()` / `matchesDay()` / `dayTokens()` read a work week
 * with no special-casing: a teacher's day and a class's timetable are one format.
 *
 * Declared as a type alias rather than an interface on purpose: an alias of an
 * object literal type gets an implicit index signature, which is what lets it be
 * assigned to Prisma's `InputJsonValue` and to `JsonValue` without a cast.
 */
type WorkWeek = Array<{ day: string; start: string; end: string; room: string | null }>;

/** Midnight-anchored offset from today, for demo windows that must be LIVE now. */
const daysFromNow = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);

/**
 * Where uploaded bytes live — MUST match MediaService.root() in
 * modules/media/media.service.ts. Both resolve `uploads` against the process
 * cwd, and both the API (`nest start`) and this seed (`ts-node prisma/seed.ts`)
 * run with apps/api as cwd, so they agree. A mismatch here would seed rows whose
 * bytes the API cannot find, which reads as a 404 rather than a broken image.
 */
const UPLOAD_ROOT = resolve(process.env.UPLOAD_DIR ?? 'uploads');

/**
 * Every Person identity this seed creates, per campus. Person is not
 * campus-scoped — it has no campusId and is deliberately outside RLS — so the
 * per-campus wipe cannot find these rows by tenant and matches on email instead.
 * The list is per-campus on purpose: Pedro's Person row is referenced by a
 * Student in hr-north, so a shared list would have the hr-main wipe try to
 * delete a row another campus still depends on (FK P2003).
 */
const DEMO_PERSON_EMAILS: Record<string, string[]> = {
  'hr-main': [
    'maria@aass.local',
    'juan@aass.local',
    'angel@aass.local',
    'bianca@aass.local',
    'carlo@aass.local',
    'bea@aass.local',
    'marco@aass.local',
    'ella@aass.local',
    'parent@aass.local',
    'parent2@aass.local',
  ],
  'hr-north': ['pedro@aass.local'],
};

/** Shape the election seed needs, threaded in rather than re-queried. */
interface ElectionSeedContext {
  campusId: string;
  /** A campus-level manager (the registrar) — the only role that may create. */
  creatorId: string;
  /** A teacher, appointed officer of ONE election and nothing else. */
  officerId: string;
  students: Record<
    string,
    {
      personId: string;
      userId: string | null;
      label: string;
      levelType: string;
      gradeLevel: string;
      program: string;
    }
  >;
  staff: Record<string, { userId: string; label: string }>;
}

/** A roll entry, before it is turned into an ElectionVoter row. */
type RollSeed =
  | {
      kind: 'person';
      personId: string;
      userId: string | null;
      role: string;
      levelType: string;
      gradeLevel: string;
      program: string;
    }
  | { kind: 'user'; userId: string; role: string };

/**
 * Writes a real PNG to the uploads root and records the MediaAsset row.
 *
 * The alternative — seeding a MediaAsset row with no bytes behind it — would
 * give every candidate card a broken image and make the branded election page
 * undemoable on a fresh seed, which is the opposite of what the demo is for.
 * The bytes come from demo-image.ts, so the recorded width/height are true.
 */
async function seedMediaAsset(
  tx: Prisma.TransactionClient,
  campusId: string,
  kind: MediaKind,
  width: number,
  height: number,
  rgb: [number, number, number],
  uploadedById: string | null,
): Promise<string> {
  const buffer = solidPng(width, height, rgb);
  const storageKey = `${randomUUID()}.png`;
  const directory = join(UPLOAD_ROOT, campusId);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, storageKey), buffer, { flag: 'wx' });

  const asset = await tx.mediaAsset.create({
    data: {
      campusId,
      kind,
      mimeType: 'image/png',
      byteSize: buffer.length,
      width,
      height,
      checksum: createHash('sha256').update(buffer).digest('hex'),
      storageKey,
      originalName: `demo-${kind.toLowerCase().replace(/_/g, '-')}.png`,
      uploadedById,
    },
  });
  return asset.id;
}

/**
 * Elections (M16) for one campus.
 *
 * Three elections, each one demonstrating a different half of the lifecycle,
 * because a single seeded election cannot show both "voting works right now" and
 * "opening an election seals its roll":
 *
 *   A. OPEN       — vote on it immediately; roll already sealed; live results on.
 *   B. PUBLISHED  — a real, VERIFIABLE chain, built with the production helpers.
 *   C. DRAFT      — narrowed to Grade 7; calling POST /:id/open on it is what
 *                   exercises buildRoll() and the eligibility filter for real.
 *
 * The chain in B is built by ballotHash()/canonicalSelections() — the same
 * functions the API uses — not by hand. A hand-written fixture would make
 * GET /elections/:id/chain report `valid: false` on a pristine database, which
 * would prove nothing about the algorithm and everything about the fixture.
 */
async function seedElections(tx: Prisma.TransactionClient, ctx: ElectionSeedContext) {
  const { campusId } = ctx;
  const S = ctx.students;
  const T = ctx.staff;

  /* ------------------------------ demo imagery ----------------------------- */

  const bannerOpen = await seedMediaAsset(
    tx, campusId, MediaKind.ELECTION_BANNER, 1600, 600, [12, 74, 138], ctx.creatorId,
  );
  const bannerClosed = await seedMediaAsset(
    tx, campusId, MediaKind.ELECTION_BANNER, 1600, 600, [58, 62, 92], ctx.creatorId,
  );
  const portrait = (rgb: [number, number, number]) =>
    seedMediaAsset(tx, campusId, MediaKind.CANDIDATE_PHOTO, 512, 512, rgb, ctx.officerId);

  const photo = {
    maria: await portrait([198, 106, 140]),
    juan: await portrait([62, 132, 186]),
    angel: await portrait([206, 152, 70]),
    bianca: await portrait([112, 158, 104]),
    liwayway: await portrait([132, 112, 182]),
    rafael: await portrait([184, 112, 104]),
  };

  /* -------------------------------- builders ------------------------------- */

  /** A candidate identified by Person (a learner) or by User (staff, no Person). */
  const candidate = (
    electionId: string,
    positionId: string,
    order: number,
    displayName: string,
    identity: { personId: string } | { userId: string },
    extra: { party?: string; slogan?: string; photoAssetId?: string } = {},
  ) =>
    tx.electionCandidate.create({
      data: {
        campusId,
        electionId,
        positionId,
        personId: 'personId' in identity ? identity.personId : null,
        userId: 'userId' in identity ? identity.userId : null,
        candidateKey:
          'personId' in identity ? personKey(identity.personId) : userKey(identity.userId),
        displayName,
        order,
        status: CandidateStatus.ACTIVE,
        ...extra,
      },
    });

  /** Turns roll descriptors into ElectionVoter rows for one election. */
  const rollData = (electionId: string, entries: RollSeed[]) =>
    entries.map((entry) =>
      entry.kind === 'person'
        ? {
            campusId,
            electionId,
            voterKey: personKey(entry.personId),
            voterUserId: entry.userId,
            personId: entry.personId,
            role: entry.role,
            levelType: entry.levelType,
            gradeLevel: entry.gradeLevel,
            program: entry.program,
          }
        : {
            campusId,
            electionId,
            voterKey: userKey(entry.userId),
            voterUserId: entry.userId,
            personId: null,
            role: entry.role,
            levelType: '',
            gradeLevel: '',
            program: '',
          },
    );

  const learner = (key: keyof typeof S & string): RollSeed => ({
    kind: 'person',
    personId: S[key].personId,
    userId: S[key].userId,
    role: 'STUDENT',
    levelType: S[key].levelType,
    gradeLevel: S[key].gradeLevel,
    program: S[key].program,
  });
  const teacher = (key: keyof typeof T & string): RollSeed => ({
    kind: 'user',
    userId: T[key].userId,
    role: 'FACULTY',
  });

  /**
   * Appends a real, linkable chain.
   *
   * Receipts are generated and then DISCARDED: a receipt exists to be handed to
   * a voter, and the seed has no voter to hand one to. Only its hash is stored,
   * which is exactly what happens at runtime — so the seeded chain is
   * indistinguishable from a live one to every read path.
   */
  const castSeedBallots = async (
    electionId: string,
    positionId: string,
    ballots: Array<{ picks: string[]; daysAgo: number }>,
  ) => {
    let prevHash = '';
    let seq = 0;
    for (const ballot of ballots) {
      seq += 1;
      const selections: BallotSelection[] = [{ positionId, candidateIds: ballot.picks }];
      const receiptHash = sha256(generateReceipt());
      const castAt = daysFromNow(-ballot.daysAgo);
      const castDay = castAt.toISOString().slice(0, 10);
      const hash = ballotHash({
        seq,
        electionId,
        prevHash,
        canonical: canonicalSelections(selections),
        receiptHash,
        castDay,
      });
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
          castAt,
        },
      });
      prevHash = hash;
    }
    return {
      ballotsCast: seq,
      head: seq === 0 ? emptyChainHead(electionId) : prevHash,
      castAt: ballots.length ? daysFromNow(-ballots[0].daysAgo) : null,
    };
  };

  /* ===================== A. OPEN — vote on it right now ==================== */

  // Windows are RELATIVE to the seed run, not fixed dates: the point of this
  // election is that signing in and voting works today, whenever today is. It
  // stays open for three days after the seed, then the API's own window check
  // closes it without anyone having to intervene.
  const open = await tx.election.create({
    data: {
      campusId,
      title: 'Supreme Student Government Election 2026',
      description:
        'Vote for the officers of the Supreme Student Government for SY 2026–2027. ' +
        'One ballot per voter, and it cannot be undone once submitted — review your ' +
        'choices before you confirm. A receipt code is issued after your vote so you ' +
        'can verify later that your ballot was counted.',
      kind: ElectionKind.SSG,
      status: ElectionStatus.OPEN,
      bannerAssetId: bannerOpen,
      startsAt: daysFromNow(-2),
      endsAt: daysFromNow(3),
      // LIVE so the live-results board is demoable while voting is still open.
      // The other campus-visible behaviour (AFTER_CLOSE) is shown by election B.
      resultsVisibility: 'LIVE',
      eligibleRoles: ['STUDENT', 'FACULTY'],
      rollSealedAt: daysFromNow(-2),
      openedAt: daysFromNow(-2),
      createdById: ctx.creatorId,
    },
  });

  const openPresident = await tx.electionPosition.create({
    data: {
      campusId, electionId: open.id, title: 'President',
      description: 'Leads the student body and represents it to the administration.',
      scope: PositionScope.CAMPUS, order: 1, maxSelections: 1,
    },
  });
  const openVice = await tx.electionPosition.create({
    data: {
      campusId, electionId: open.id, title: 'Vice President',
      description: 'Chairs the student assemblies and deputises for the President.',
      scope: PositionScope.CAMPUS, order: 2, maxSelections: 1,
    },
  });
  const openFacultyRep = await tx.electionPosition.create({
    data: {
      campusId, electionId: open.id, title: 'Faculty Representative',
      description: 'Carries the faculty position to the student council.',
      scope: PositionScope.CAMPUS, order: 3, maxSelections: 1,
    },
  });

  await candidate(open.id, openPresident.id, 1, 'Maria Santos', { personId: S.maria.personId }, {
    party: 'Tinig ng Mag-aaral', slogan: 'Boses ng bawat mag-aaral.',
    photoAssetId: photo.maria,
  });
  await candidate(open.id, openPresident.id, 2, 'Juan Dela Cruz', { personId: S.juan.personId }, {
    party: 'Kaisa', slogan: 'Serbisyo, hindi pangalan.', photoAssetId: photo.juan,
  });
  await candidate(open.id, openVice.id, 1, 'Angel Reyes', { personId: S.angel.personId }, {
    party: 'Kaisa', slogan: 'Malinaw na plano, tapat na paglilingkod.',
    photoAssetId: photo.angel,
  });
  await candidate(open.id, openVice.id, 2, 'Bianca Torres', { personId: S.bianca.personId }, {
    party: 'Tinig ng Mag-aaral', photoAssetId: photo.bianca,
  });
  await candidate(open.id, openFacultyRep.id, 1, T.faculty.label, { userId: T.faculty.userId }, {
    photoAssetId: photo.liwayway,
  });
  await candidate(open.id, openFacultyRep.id, 2, T.faculty2.label, { userId: T.faculty2.userId }, {
    photoAssetId: photo.rafael,
  });

  // The sealed roll. Bianca deliberately has NO portal account, so her row is
  // eligible-but-unvotable — the honest case that /elections/:id/audit reports
  // as `eligibleWithoutLogin` rather than quietly inflating turnout.
  await tx.electionVoter.createMany({
    data: rollData(open.id, [
      learner('maria'), learner('juan'), learner('angel'), learner('bianca'),
      teacher('faculty'), teacher('faculty2'),
    ]),
  });

  // The commission. Being an officer grants administration of THIS election
  // only — the teacher is still a plain FACULTY account everywhere else.
  await tx.electionOfficer.create({
    data: { campusId, electionId: open.id, userId: ctx.officerId, role: OfficerRole.CHAIR },
  });
  await tx.electionOfficer.create({
    data: { campusId, electionId: open.id, userId: ctx.creatorId, role: OfficerRole.MEMBER },
  });

  // Reactions, so the branded page's reaction bar is not empty on first look.
  for (const [userId, emoji] of [
    [S.maria.userId, 'fire'],
    [S.maria.userId, 'clap'],
    [S.juan.userId, 'clap'],
    [S.angel.userId, 'heart'],
    [T.faculty.userId, 'tada'],
    [T.faculty2.userId, 'star'],
  ] as Array<[string | null, string]>) {
    if (!userId) continue;
    await tx.electionReaction.create({ data: { campusId, electionId: open.id, userId, emoji } });
  }

  await tx.auditLog.create({
    data: {
      campusId, userId: ctx.creatorId, actorName: 'Campus Registrar',
      action: 'election.open', entity: 'Election', entityId: open.id,
      meta: { eligible: 6, votable: 5, positions: 3 },
    },
  });

  /* =============== B. PUBLISHED — a real, verifiable result =============== */

  const done = await tx.election.create({
    data: {
      campusId,
      title: 'Student Council President 2026',
      description:
        'A closed and published election. The full ballot chain is public, so anyone ' +
        'can recompute it and confirm that no ballot was altered, removed, or reordered.',
      kind: ElectionKind.SSG,
      status: ElectionStatus.PUBLISHED,
      bannerAssetId: bannerClosed,
      startsAt: daysFromNow(-14),
      endsAt: daysFromNow(-4),
      resultsVisibility: 'AFTER_CLOSE',
      eligibleRoles: ['STUDENT'],
      rollSealedAt: daysFromNow(-14),
      openedAt: daysFromNow(-14),
      closedAt: daysFromNow(-4),
      publishedAt: daysFromNow(-3),
      createdById: ctx.creatorId,
    },
  });

  const donePosition = await tx.electionPosition.create({
    data: {
      campusId, electionId: done.id, title: 'Council President',
      scope: PositionScope.CAMPUS, order: 1, maxSelections: 1,
    },
  });

  const bMaria = await candidate(done.id, donePosition.id, 1, 'Maria Santos', { personId: S.maria.personId }, { party: 'Tinig ng Mag-aaral', photoAssetId: photo.maria });
  const bJuan = await candidate(done.id, donePosition.id, 2, 'Juan Dela Cruz', { personId: S.juan.personId }, { party: 'Kaisa', photoAssetId: photo.juan });
  const bAngel = await candidate(done.id, donePosition.id, 3, 'Angel Reyes', { personId: S.angel.personId }, { party: 'Kaisa', photoAssetId: photo.angel });

  const doneRoll = rollData(done.id, [learner('maria'), learner('juan'), learner('angel'), learner('bianca')]);
  await tx.electionVoter.createMany({ data: doneRoll });
  // Three of the four eligible voters cast; Bianca has no account. The roll rows
  // are found by voterKey rather than assumed to be in insert order.
  const votedKeys = [S.maria.userId, S.juan.userId, S.angel.userId].filter(Boolean) as string[];
  await tx.electionVoter.updateMany({
    where: { electionId: done.id, voterUserId: { in: votedKeys } },
    data: { hasVoted: true, votedAt: daysFromNow(-7) },
  });

  const chain = await castSeedBallots(done.id, donePosition.id, [
    { picks: [bMaria.id], daysAgo: 7 },
    { picks: [bMaria.id], daysAgo: 6 },
    { picks: [bJuan.id], daysAgo: 5 },
  ]);
  await tx.election.update({
    where: { id: done.id },
    data: { ballotsCast: chain.ballotsCast, tallyHash: chain.head },
  });

  await tx.auditLog.create({
    data: {
      campusId, userId: ctx.creatorId, actorName: 'Campus Registrar',
      action: 'election.publish', entity: 'Election', entityId: done.id,
      meta: { ballots: chain.ballotsCast, tallyHash: chain.head },
    },
  });

  /* ===== C. DRAFT — open it yourself to watch the roll materialise ======== */

  const draft = await tx.election.create({
    data: {
      campusId,
      title: 'Grade 7 Class Officers 2026',
      description:
        'Left in DRAFT on purpose. Opening it runs the eligibility filter for real: ' +
        'this election is narrowed to Grade 7, so its roll should materialise with the ' +
        'two Grade 7 learners and nobody else.',
      kind: ElectionKind.OTHER,
      status: ElectionStatus.DRAFT,
      startsAt: daysFromNow(1),
      endsAt: daysFromNow(8),
      resultsVisibility: 'AFTER_CLOSE',
      eligibleRoles: ['STUDENT'],
      eligibleGradeLevels: ['G7'],
      createdById: ctx.creatorId,
    },
  });

  const draftPosition = await tx.electionPosition.create({
    data: {
      campusId,
      electionId: draft.id,
      title: 'Class Representatives',
      description: 'Two seats, so one ballot may choose up to two names.',
      scope: PositionScope.GRADE,
      levelType: 'JHS',
      gradeLevel: 'G7',
      order: 1,
      maxSelections: 2,
    },
  });

  await candidate(draft.id, draftPosition.id, 1, 'Maria Santos', { personId: S.maria.personId }, { photoAssetId: photo.maria });
  await candidate(draft.id, draftPosition.id, 2, 'Bianca Torres', { personId: S.bianca.personId }, { photoAssetId: photo.bianca });

  return { open: open.id, published: done.id, draft: draft.id };
}

/** Shape the task seed needs, threaded in rather than re-queried. */
interface TaskSeedContext {
  campusId: string;
  /** The author. Every seeded task hangs off one of THIS account's own loads. */
  facultyId: string;
  /** Load ids, by the subject code they were created from. */
  loads: Record<'matG7' | 'sciG7' | 'precal', string>;
  students: Record<
    string,
    { studentId: string; enrollmentId: string; userId: string | null; label: string }
  >;
}

/**
 * Academic tasks (M17) for one campus.
 *
 * Five tasks, each demonstrating a different half of the module, because no
 * single task can be both "overdue with work sitting in the grading queue" and
 * "a timed quiz that marked itself":
 *
 *   T1 ASSIGNMENT  overdue, TEXT mode — one submission waiting on a human, one
 *                  learner who never started. That pair is the board's whole
 *                  reason to exist.
 *   T2 QUIZ        timed and auto-graded. Its score is computed by the
 *                  production `autoGrade()`, never typed in, so the seeded demo
 *                  cannot disagree with what the API would have produced.
 *   T3 ACTIVITY    PAPER mode with a rubric — marked by hand, plus a per-student
 *                  accommodation (one learner excused).
 *   T4 DRAFT       never published: invisible to every learner, which is what
 *                  makes the draft/publish gate demonstrable rather than asserted.
 *   T5 ASSIGNMENT  open, with an autosaved attempt in progress and an extension
 *                  on it.
 *
 * Every task hangs off the faculty account's OWN loads, so `resolveLoad()` — the
 * ownership check every task route runs — passes for the author and fails for
 * every other teacher. That is what makes "a teacher cannot touch another
 * teacher's class" something the demo can actually show.
 */
async function seedTasks(tx: Prisma.TransactionClient, ctx: TaskSeedContext) {
  const { campusId, facultyId, loads, students } = ctx;
  const { maria, juan, bianca } = students;

  /**
   * A learner's uploaded work, so the `attachments` path is exercised by the
   * seed and not only by the API. Written through the same helper the election
   * imagery uses — real bytes on disk, so the signed media URL resolves.
   */
  const solutionPhoto = await seedMediaAsset(
    tx, campusId, MediaKind.TASK_SUBMISSION, 900, 1200, [238, 234, 222], maria.userId,
  );

  /* ===== T1. ASSIGNMENT — overdue, text submission awaiting a human ======== */

  const assignment = await tx.task.create({
    data: {
      campusId,
      sectionSubjectId: loads.matG7,
      createdById: facultyId,
      kind: TaskKind.ASSIGNMENT,
      title: 'Problem Set 3 — Rational Expressions',
      instructions:
        'Solve each item and show your complete solution, not just the final answer. ' +
        'You may type your work or photograph your solution sheet and attach it. ' +
        'Late work is accepted for two days with a 10% deduction.',
      status: TaskStatus.PUBLISHED,
      submissionMode: SubmissionMode.TEXT,
      component: GradeComponent.PT,
      availableFrom: day('2026-09-28'),
      dueAt: day('2026-10-09'),
      allowLate: true,
      latePenaltyPercent: 10,
      maxScore: 20,
    },
  });

  // Maria submitted — two days late, so `isLate` and the 10% deduction are both
  // real. `score` stays null: written work goes to the grading queue, which is
  // the state the teacher's default screen is built around.
  await tx.taskSubmission.create({
    data: {
      campusId,
      taskId: assignment.id,
      studentId: maria.studentId,
      enrollmentId: maria.enrollmentId,
      attempt: 1,
      status: SubmissionStatus.LATE,
      textResponse:
        '1. (x + 3)/(x − 2) — I divided out the common factor (x + 1).\n' +
        '2. x ≠ 2 and x ≠ −3. I excluded both values that make a denominator zero.\n' +
        '3. 4/5. I cross-multiplied and then checked by substituting back.\n' +
        'My full solutions are on the attached photo of my notebook page.',
      attachments: [solutionPhoto],
      isLate: true,
      penaltyApplied: 10,
      startedAt: day('2026-10-08'),
      lastAutosaveAt: new Date('2026-10-10T21:10:00'),
      submittedAt: new Date('2026-10-10T21:14:00'),
    },
  });
  // Bianca has no row at all, which is the point: the board lists her as missing
  // because she is ENROLLED, not because a submission is absent.

  /* ===== T2. QUIZ — timed, auto-graded by the production grader ============ */

  const quiz = await tx.task.create({
    data: {
      campusId,
      sectionSubjectId: loads.precal,
      createdById: facultyId,
      kind: TaskKind.QUIZ,
      title: 'Quiz 2 — Functions and Their Graphs',
      instructions:
        'Thirty minutes, two attempts. Answers are marked as soon as you submit, ' +
        'so read each item carefully before moving on.',
      status: TaskStatus.PUBLISHED,
      submissionMode: SubmissionMode.ONLINE,
      component: GradeComponent.QA,
      availableFrom: day('2026-10-12'),
      dueAt: day('2026-10-16'),
      closesAt: day('2026-10-17'),
      timeLimitMinutes: 30,
      maxAttempts: 2,
      allowResubmit: false,
      randomizeOptions: true,
      // 2 + 1 + 2 — recomputed below from the questions rather than trusted.
      maxScore: 5,
    },
  });

  const choice = await tx.taskQuestion.create({
    data: {
      campusId,
      taskId: quiz.id,
      order: 1,
      type: QuestionType.MULTIPLE_CHOICE,
      prompt: 'What is the domain of f(x) = √(x − 4)?',
      points: 2,
      required: true,
      explanation:
        'The radicand cannot be negative, so x − 4 ≥ 0. The value 4 itself IS allowed, ' +
        'which is what separates the correct answer from x > 4.',
    },
  });
  const choiceOptions = await Promise.all(
    [
      ['x ≥ 4', true],
      ['x > 4', false],
      ['x ≤ 4', false],
      ['All real numbers', false],
    ].map(([label, isCorrect], index) =>
      tx.taskOption.create({
        data: {
          campusId,
          questionId: choice.id,
          order: index + 1,
          label: label as string,
          isCorrect: isCorrect as boolean,
        },
      }),
    ),
  );

  const truth = await tx.taskQuestion.create({
    data: {
      campusId,
      taskId: quiz.id,
      order: 2,
      type: QuestionType.TRUE_FALSE,
      prompt: 'The graph of an even function is symmetric about the y-axis.',
      points: 1,
      required: true,
      explanation: 'That symmetry is the defining property of an even function.',
    },
  });
  const [trueOption, falseOption] = await Promise.all(
    [
      ['TRUE', true],
      ['FALSE', false],
    ].map(([label, isCorrect], index) =>
      tx.taskOption.create({
        data: {
          campusId,
          questionId: truth.id,
          order: index + 1,
          label: label as string,
          isCorrect: isCorrect as boolean,
        },
      }),
    ),
  );

  const short = await tx.taskQuestion.create({
    data: {
      campusId,
      taskId: quiz.id,
      order: 3,
      type: QuestionType.SHORT_TEXT,
      prompt: 'If f(x) = 2x + 1, what is f(3)? Write the number only.',
      points: 2,
      required: true,
      explanation: 'f(3) = 2(3) + 1 = 7.',
    },
  });
  await tx.taskOption.create({
    data: { campusId, questionId: short.id, order: 1, label: '7', isCorrect: true },
  });

  // The answer key lives ONLY in TaskOption.isCorrect — including for SHORT_TEXT,
  // which stores its accepted answer as an option row precisely so that stays
  // true. These two structures are what autoGrade() reads.
  const quizQuestions: GradableQuestion[] = [
    {
      id: choice.id,
      type: QuestionType.MULTIPLE_CHOICE,
      points: 2,
      required: true,
      options: choiceOptions.map((option) => ({
        id: option.id,
        label: option.label,
        isCorrect: option.isCorrect,
      })),
    },
    {
      id: truth.id,
      type: QuestionType.TRUE_FALSE,
      points: 1,
      required: true,
      options: [
        { id: trueOption.id, label: trueOption.label, isCorrect: trueOption.isCorrect },
        { id: falseOption.id, label: falseOption.label, isCorrect: falseOption.isCorrect },
      ],
    },
    {
      id: short.id,
      type: QuestionType.SHORT_TEXT,
      points: 2,
      required: true,
      options: [{ id: 'seeded-short-key', label: '7', isCorrect: true }],
    },
  ];
  const quizAnswers: GradableAnswer[] = [
    { questionId: choice.id, selectedOptionIds: [choiceOptions[0].id] },
    { questionId: truth.id, selectedOptionIds: [trueOption.id] },
    { questionId: short.id, selectedOptionIds: [], textAnswer: '7' },
  ];
  const quizResult = autoGrade(quizQuestions, quizAnswers);

  const quizSubmission = await tx.taskSubmission.create({
    data: {
      campusId,
      taskId: quiz.id,
      studentId: juan.studentId,
      enrollmentId: juan.enrollmentId,
      attempt: 1,
      status: SubmissionStatus.GRADED,
      startedAt: new Date('2026-10-12T13:02:00'),
      expiresAt: new Date('2026-10-12T13:32:00'),
      submittedAt: new Date('2026-10-12T13:21:00'),
      autoScore: quizResult.autoScore,
      score: quizResult.autoScore,
      gradedAt: new Date('2026-10-12T13:21:00'),
      feedback: 'Full marks — every item correct.',
    },
  });
  // Each answer carries the mark `autoGrade()` awarded it, not a number typed
  // into the fixture. `submissionId_questionId` is non-nullable, so `upsert`
  // would be safe here; the create is written out because it is the first write.
  for (const [index, question] of quizQuestions.entries()) {
    const outcome = quizResult.outcomes[index];
    const answer = quizAnswers[index];
    await tx.taskAnswer.create({
      data: {
        campusId,
        submissionId: quizSubmission.id,
        questionId: question.id,
        selectedOptionIds: answer.selectedOptionIds,
        textAnswer: answer.textAnswer ?? null,
        autoScored: !outcome.manual,
        awardedPoints: outcome.awarded,
      },
    });
  }

  /* ===== T3. ACTIVITY — paper mode, rubric, one learner excused ============ */

  const activity = await tx.task.create({
    data: {
      campusId,
      sectionSubjectId: loads.sciG7,
      createdById: facultyId,
      kind: TaskKind.ACTIVITY,
      title: 'Laboratory Activity 2 — Observing Cells Under the Microscope',
      instructions:
        'Work in pairs. Draw what you see at 100× and 400×, label the visible ' +
        'structures, and write a two-sentence conclusion. Submit the paper sheet ' +
        'at the end of the period; your teacher ticks it off here.',
      status: TaskStatus.PUBLISHED,
      submissionMode: SubmissionMode.PAPER,
      component: GradeComponent.PT,
      availableFrom: day('2026-10-05'),
      dueAt: day('2026-10-07'),
      allowLate: false,
      maxScore: 40,
      rubric: [
        { criterion: 'Accuracy of the labelled drawing', points: 15 },
        { criterion: 'Correct use of the microscope', points: 10 },
        { criterion: 'Conclusion drawn from the observation', points: 15 },
      ],
    },
  });

  await tx.taskSubmission.create({
    data: {
      campusId,
      taskId: activity.id,
      studentId: maria.studentId,
      enrollmentId: maria.enrollmentId,
      attempt: 1,
      status: SubmissionStatus.GRADED,
      submittedAt: new Date('2026-10-07T09:40:00'),
      gradedById: facultyId,
      gradedAt: new Date('2026-10-08T16:05:00'),
      score: 34,
      feedback:
        'Clear drawings and correct labels. Next time wipe the slide before ' +
        'switching to 400× — the air bubbles made one cell hard to read.',
      rubricScores: [
        { criterion: 'Accuracy of the labelled drawing', points: 13, comment: 'One organelle mislabelled.' },
        { criterion: 'Correct use of the microscope', points: 9, comment: 'Forgot to wipe the slide.' },
        { criterion: 'Conclusion drawn from the observation', points: 12, comment: 'Good, but could cite the magnification.' },
      ],
    },
  });
  // Bianca was absent for the laboratory period. An accommodation is a data
  // change, not an argument: with `excused` set she leaves the missing list AND
  // the denominator, so the activity does not quietly count against her.
  await tx.taskStudentOverride.create({
    data: {
      campusId,
      taskId: activity.id,
      studentId: bianca.studentId,
      excused: true,
      note: 'Absent for the laboratory period — medical certificate on file. Excluded from this activity.',
    },
  });

  /* ===== T4. DRAFT — never published, so no learner can see it ============= */

  const draft = await tx.task.create({
    data: {
      campusId,
      sectionSubjectId: loads.matG7,
      createdById: facultyId,
      kind: TaskKind.ASSIGNMENT,
      title: 'Performance Task — Budget Plan for a Family of Five',
      instructions:
        'Still being written. Left in DRAFT on purpose: publishing it should be ' +
        'the moment it becomes visible to the class, and nothing before that.',
      status: TaskStatus.DRAFT,
      submissionMode: SubmissionMode.TEXT,
      component: GradeComponent.WW,
      availableFrom: day('2026-10-20'),
      dueAt: day('2026-10-27'),
      maxScore: 15,
    },
  });
  // Deliberately zero submissions: a draft that already had work against it
  // would make the publish step impossible to demonstrate honestly.

  /* ===== T5. ASSIGNMENT — open, autosaved attempt in progress ============== */

  const openAssignment = await tx.task.create({
    data: {
      campusId,
      sectionSubjectId: loads.precal,
      createdById: facultyId,
      kind: TaskKind.ASSIGNMENT,
      title: 'Assignment 4 — Graphing Rational Functions',
      instructions:
        'Answer both items. Your work saves automatically, so you can leave and ' +
        'come back to this page — the attempt stays open until the deadline.',
      status: TaskStatus.PUBLISHED,
      submissionMode: SubmissionMode.ONLINE,
      component: GradeComponent.WW,
      availableFrom: day('2026-10-10'),
      dueAt: day('2026-10-18'),
      allowLate: true,
      latePenaltyPercent: 5,
      maxScore: 10,
    },
  });

  const graphChoice = await tx.taskQuestion.create({
    data: {
      campusId,
      taskId: openAssignment.id,
      order: 1,
      type: QuestionType.MULTIPLE_CHOICE,
      prompt: 'Which of these rational functions has a vertical asymptote at x = 2?',
      points: 2,
      required: true,
    },
  });
  const graphOptions = await Promise.all(
    [
      ['f(x) = 1 / (x − 2)', true],
      ['f(x) = 1 / (x + 2)', false],
      ['f(x) = (x − 2) / x', false],
      ['f(x) = x / (x² + 4)', false],
    ].map(([label, isCorrect], index) =>
      tx.taskOption.create({
        data: {
          campusId,
          questionId: graphChoice.id,
          order: index + 1,
          label: label as string,
          isCorrect: isCorrect as boolean,
        },
      }),
    ),
  );

  const graphEssay = await tx.taskQuestion.create({
    data: {
      campusId,
      taskId: openAssignment.id,
      order: 2,
      type: QuestionType.LONG_TEXT,
      prompt:
        'Explain, in your own words, how you find the horizontal asymptote of a ' +
        'rational function. Give one example.',
      points: 8,
      required: true,
      meta: { minWords: 60 },
    },
  });

  // Juan is mid-attempt: two answers autosaved, nothing submitted. This is the
  // state the resume path has to restore, so it is seeded rather than described.
  const inProgress = await tx.taskSubmission.create({
    data: {
      campusId,
      taskId: openAssignment.id,
      studentId: juan.studentId,
      enrollmentId: juan.enrollmentId,
      attempt: 1,
      status: SubmissionStatus.IN_PROGRESS,
      startedAt: new Date('2026-10-13T19:41:00'),
      lastAutosaveAt: new Date('2026-10-13T19:58:00'),
    },
  });
  await tx.taskAnswer.create({
    data: {
      campusId,
      submissionId: inProgress.id,
      questionId: graphChoice.id,
      selectedOptionIds: [graphOptions[0].id],
    },
  });
  await tx.taskAnswer.create({
    data: {
      campusId,
      submissionId: inProgress.id,
      questionId: graphEssay.id,
      // Longer than the choice answer, deliberately: it is the one that proves
      // autosave carries text, not just a selected option id.
      textAnswer:
        'You compare the degrees of the numerator and the denominator. If the ' +
        'degree of the numerator is smaller than the degree of the denominator, ' +
        'the horizontal asymptote is y = 0. For example, in f(x) = 3 / (x + 1)...',
    },
  });

  // An extension is a row, not a conversation. Juan was out for three days, so
  // his deadline moves without the task's own dates changing for anyone else.
  await tx.taskStudentOverride.create({
    data: {
      campusId,
      taskId: openAssignment.id,
      studentId: juan.studentId,
      extendedDueAt: day('2026-10-21'),
      note: 'Three days absent (influenza). Extended to Oct 21.',
    },
  });

  return {
    assignment: assignment.id,
    quiz: quiz.id,
    activity: activity.id,
    draft: draft.id,
    open: openAssignment.id,
  };
}

/** A learner a scan ledger needs, threaded in rather than re-queried. */
interface AttendanceLearner {
  studentId: string;
  enrollmentId: string;
  lrn: string;
}

/** Shape the attendance seed needs, threaded in rather than re-queried. */
interface AttendanceSeedContext {
  campusId: string;
  /** Who opened the sessions — the teacher both loads belong to. */
  openerId: string;
  openLoad: { id: string; sectionId: string; subjectId: string };
  closedLoad: { id: string; sectionId: string; subjectId: string };
  /** Enrolled in the open load's section, inside the grace period. */
  onTime: AttendanceLearner;
  /** Enrolled in the same section, past the grace period. */
  late: AttendanceLearner;
  /** Enrolled in a DIFFERENT section — the WRONG_SECTION case. */
  elsewhere: AttendanceLearner;
  /** Holds a staff badge and a work week. */
  staff: { userId: string; employeeNo: string; workSchedule: WorkWeek };
}

/**
 * Attendance 2.0 (Phase 2) for one campus: a live roll-call session with a scan
 * ledger behind it, and a second session already closed so the CLOSED refusal is
 * demonstrable without disturbing the live one.
 *
 * Two decisions worth stating:
 *
 * 1. The session is dated with `today()` — the API's own date-only helper — and
 *    its window is given EXPLICITLY rather than derived from the timetable.
 *    `loadMatG7` meets Monday and Thursday, so a derived window would be empty on
 *    five days out of seven and the demo would only work some of the time. It is
 *    also the documented homeroom path: "the only way to say when the bell is"
 *    for a class with no timetable of its own.
 *
 * 2. Every mark is computed by the PRODUCTION `judgeScan()`, every dedup key by
 *    the production `dedupKeyFor()`, from scan instants built with the
 *    production `instantAt()`. Nothing here is a hand-typed status, so the
 *    seeded ledger cannot disagree with what the API would have written — the
 *    same reason T2's quiz is graded by `autoGrade()` rather than by hand.
 *
 * What the ledger deliberately does NOT cover: `NOT_ENROLLED` needs a learner
 * holding an LRN but sitting on no roster at all, and the demo campus has no
 * such person — inventing one would add a student every other view would then
 * have to ignore. `TOO_EARLY` is a property of the clock rather than of the
 * data. Both are exercised live by scripts/verify/attendance.mjs instead.
 */
async function seedAttendanceLive(tx: Prisma.TransactionClient, ctx: AttendanceSeedContext) {
  const { campusId, openerId, openLoad, closedLoad, onTime, late, elsewhere, staff } = ctx;

  const date = today();
  /** Manila wall-clock → the instant it actually happens. Never a raw `Date`. */
  const at = (hhmm: string): Date => {
    const instant = instantAt(date, hhmm);
    if (!instant) throw new Error(`seed: "${hhmm}" is not a time`);
    return instant;
  };

  const startsAt = at('07:30');
  const endsAt = at('08:30');
  const graceMinutes = 15;
  const window = { startsAt, endsAt };
  /** The class station the reads came from. */
  const device = 'Room 201 tablet';

  const session = await tx.attendanceSession.create({
    data: {
      campusId,
      sectionId: openLoad.sectionId,
      loadId: openLoad.id,
      date,
      mode: AttendanceMode.SCAN,
      status: SessionStatus.OPEN,
      startsAt,
      endsAt,
      graceMinutes,
      openedById: openerId,
    },
  });

  /** One accepted read. The ledger row holds the dedup key; nothing else does. */
  async function accept(learner: AttendanceLearner, kind: ScanKind, scannedAt: Date) {
    await tx.attendanceScan.create({
      data: {
        campusId,
        sessionId: session.id,
        studentId: learner.studentId,
        kind,
        idValue: learner.lrn,
        result: ScanResult.ACCEPTED,
        scannedById: openerId,
        deviceLabel: device,
        scannedAt,
        dedupKey: dedupKeyFor(session.id, learner.studentId, kind),
      },
    });
  }

  /** A refusal: one ledger row, no mark, and the dedup key deliberately unclaimed. */
  async function refuse(
    result: ScanResult,
    idValue: string,
    scannedAt: Date,
    studentId: string | null,
  ) {
    await tx.attendanceScan.create({
      data: {
        campusId,
        sessionId: session.id,
        studentId,
        kind: ScanKind.IN,
        idValue,
        result,
        scannedById: openerId,
        deviceLabel: device,
        scannedAt,
        dedupKey: null,
      },
    });
  }

  /* ===== 1. Maria — in before the bell, out at the end of the hour ========= */

  const mariaIn = at('07:25');
  const mariaOut = at('08:28');
  const mariaJudged = judgeScan(mariaIn, window, { graceMinutes });
  await accept(onTime, ScanKind.IN, mariaIn);
  await accept(onTime, ScanKind.OUT, mariaOut);

  // ONE row, not two. `@@unique([enrollmentId, loadId, date])` means the IN
  // creates this row and the OUT updates it, so the state after both reads is
  // exactly this — `timeIn` from the first, `timeOut` from the second, and the
  // status the IN decided (an OUT never re-judges a learner already marked in).
  await tx.attendanceRecord.create({
    data: {
      campusId,
      enrollmentId: onTime.enrollmentId,
      studentId: onTime.studentId,
      subjectId: openLoad.subjectId,
      loadId: openLoad.id,
      date,
      status: mariaJudged.status,
      minutesLate: mariaJudged.minutesLate,
      timeIn: mariaIn,
      timeOut: mariaOut,
      source: AttendanceMode.SCAN,
      sessionId: session.id,
      recordedById: openerId,
    },
  });

  /* ===== 2. Bianca — past the grace period ================================= */

  const biancaIn = at('07:52');
  const biancaJudged = judgeScan(biancaIn, window, { graceMinutes });
  await accept(late, ScanKind.IN, biancaIn);
  await tx.attendanceRecord.create({
    data: {
      campusId,
      enrollmentId: late.enrollmentId,
      studentId: late.studentId,
      subjectId: openLoad.subjectId,
      loadId: openLoad.id,
      date,
      status: biancaJudged.status,
      minutesLate: biancaJudged.minutesLate,
      timeIn: biancaIn,
      source: AttendanceMode.SCAN,
      sessionId: session.id,
      recordedById: openerId,
    },
  });

  /* ===== 3. The refusals — in the ledger, so the board can explain them ==== */

  await refuse(ScanResult.DUPLICATE, onTime.lrn, at('07:53'), onTime.studentId);
  await refuse(ScanResult.WRONG_SECTION, elsewhere.lrn, at('07:54'), elsewhere.studentId);
  // An ID resolving to nobody, kept verbatim so it can be chased afterwards.
  await refuse(ScanResult.UNKNOWN, '999999999999', at('07:55'), null);

  /* ===== 4. A staff badge at the gate ====================================== */

  const staffWindow = windowFor(date, scheduleEntries(staff.workSchedule));
  const staffIn = at('07:38');
  const staffJudged = judgeScan(staffIn, staffWindow, { graceMinutes });
  await tx.staffAttendance.create({
    data: {
      campusId,
      userId: staff.userId,
      date,
      status: staffJudged.status,
      minutesLate: staffJudged.minutesLate,
      timeIn: staffIn,
      method: AttendanceMode.SCAN,
      recordedById: staff.userId,
    },
  });
  // A gate scan has no session, so its key is `gate:<userId>:<kind>` — the same
  // string the service computes. That is what makes the duplicate below a
  // duplicate the API would refuse too, rather than a row that merely looks like one.
  await tx.attendanceScan.create({
    data: {
      campusId,
      sessionId: null,
      staffUserId: staff.userId,
      kind: ScanKind.IN,
      idValue: staff.employeeNo,
      result: ScanResult.ACCEPTED,
      scannedById: staff.userId,
      deviceLabel: 'Main gate tablet',
      scannedAt: staffIn,
      dedupKey: dedupKeyFor(null, staff.userId, ScanKind.IN),
    },
  });
  await tx.attendanceScan.create({
    data: {
      campusId,
      sessionId: null,
      staffUserId: staff.userId,
      kind: ScanKind.IN,
      idValue: staff.employeeNo,
      result: ScanResult.DUPLICATE,
      scannedById: staff.userId,
      deviceLabel: 'Main gate tablet',
      scannedAt: at('07:39'),
      dedupKey: null,
    },
  });

  /* ===== 5. A session already closed ======================================= */

  // Two sessions on one day is not a contradiction — they are two different
  // loads. This one exists so the CLOSED refusal can be proven by a live scan
  // against it, without closing the session the demo board is meant to show
  // running.
  const closed = await tx.attendanceSession.create({
    data: {
      campusId,
      sectionId: closedLoad.sectionId,
      loadId: closedLoad.id,
      date,
      mode: AttendanceMode.SCAN,
      status: SessionStatus.CLOSED,
      startsAt: at('08:45'),
      endsAt: at('09:45'),
      graceMinutes,
      openedById: openerId,
      closedAt: at('09:50'),
    },
  });

  return { open: session.id, closed: closed.id };
}

/**
 * Admissions (M4) for one campus: one OPEN intake window plus the per-level
 * document checklist it generates the public form from.
 *
 * The checklist follows docs/08 §2.7 — the table the module's regulatory
 * section derives from the DepEd/CHED issuances:
 *   - PSA birth certificate (LCR/barangay cert accepted meanwhile) — UPLOAD [V]
 *   - SF9 / Form 138 report card — UPLOAD [V]
 *   - SF10 / Form 137 permanent record — **SCHOOL_REQUESTS, no upload slot**.
 *     THE load-bearing rule (docs/08 §2.3): DO 54, s. 2016 moves the permanent
 *     record school-to-school through the LIS and forbids the family
 *     hand-carrying it, so this row must never become an UPLOAD.
 *   - Honorable dismissal (SHS/College transferee) — UPLOAD [V]
 *   - Good moral certificate (transferee) — UPLOAD [C]
 *   - ID photo — DECLARE, optional [C] (presented on site; size is campus
 *     policy, never hardcoded)
 *   - Medical certificate — UPLOAD, optional [C]
 *   - Baptismal certificate + certificate of religious affiliation — UPLOAD,
 *     optional [C], Catholic campuses only (hr-main is Catholic, hr-north is not)
 * An empty levelTypes/applicantTypes array means "all" — never a wildcard
 * sentinel string.
 *
 * Idempotent: the window is matched by (campusId, name) and updated, and each
 * requirement is upserted on its (windowId, code) unique — both columns
 * non-nullable, so the upsert is safe (see the nullable-unique note in
 * SHARED-MEMORY). A second run re-anchors the same window rather than opening
 * a second one.
 */
async function seedAdmissions(
  tx: Prisma.TransactionClient,
  ctx: {
    campusId: string;
    /** The campus's own level types — the window accepts what the campus runs. */
    levelTypes: AcademicLevelType[];
    name: string;
    blurb: string;
    submissionCap: number | null;
    academicYearId: string | null;
    /** Baptismal + religious-affiliation rows exist only on a Catholic campus. */
    catholic: boolean;
  },
) {
  const now = Date.now();
  const window_ =
    (await tx.admissionWindow.findFirst({ where: { campusId: ctx.campusId, name: ctx.name } })) ??
    (await tx.admissionWindow.create({
      data: {
        campusId: ctx.campusId,
        name: ctx.name,
        // OPEN and live now: the public form derives its state from this row,
        // and a window that is not open is a dead landing page.
        status: AdmissionWindowStatus.OPEN,
        opensAt: new Date(now - 7 * 24 * 60 * 60 * 1000),
        closesAt: new Date(now + 90 * 24 * 60 * 60 * 1000),
        levelTypes: ctx.levelTypes,
        submissionCap: ctx.submissionCap,
        submissions: 0,
        blurb: ctx.blurb,
        privacyNoticeVersion: 'v1',
        documentsDeleteAfterDays: 30,
        academicYearId: ctx.academicYearId,
      },
    }));
  if (window_) {
    // A window found by name is re-anchored to NOW so the demo stays live even
    // weeks after the first seed; status follows.
    await tx.admissionWindow.update({
      where: { id: window_.id },
      data: {
        status: AdmissionWindowStatus.OPEN,
        opensAt: new Date(now - 7 * 24 * 60 * 60 * 1000),
        closesAt: new Date(now + 90 * 24 * 60 * 60 * 1000),
        levelTypes: ctx.levelTypes,
        blurb: ctx.blurb,
      },
    });
  }

  const rows: Array<{
    code: string;
    label: string;
    description: string | null;
    mode: AdmissionRequirementMode;
    required: boolean;
    levelTypes: AcademicLevelType[];
    applicantTypes: ApplicantType[];
    guidance: string | null;
    order: number;
  }> = [
    {
      code: 'PSA_BIRTH_CERT',
      label: 'PSA birth certificate',
      description: 'Proof of identity and age, from the Philippine Statistics Authority.',
      mode: AdmissionRequirementMode.UPLOAD,
      required: true,
      levelTypes: [],
      applicantTypes: [],
      guidance:
        'A clear photo or scan is fine. If the PSA copy is not yet in hand, a local civil registrar or barangay certification is accepted in the meantime.',
      order: 10,
    },
    {
      code: 'SF9_REPORT_CARD',
      label: 'SF9 / Form 138 (report card)',
      description: 'The latest report card from the school last attended.',
      mode: AdmissionRequirementMode.UPLOAD,
      required: true,
      levelTypes: [],
      applicantTypes: [],
      guidance: 'A photo of the whole learner page is fine — no need for a certified copy yet.',
      order: 20,
    },
    {
      code: 'SF10_PERMANENT_RECORD',
      label: 'SF10 / Form 137 (permanent record)',
      description: 'The permanent academic record from the previous school.',
      mode: AdmissionRequirementMode.SCHOOL_REQUESTS,
      required: true,
      levelTypes: [],
      applicantTypes: [ApplicantType.TRANSFEREE, ApplicantType.RETURNING],
      // DO 54, s. 2016: the family must never be asked to hand-carry this.
      guidance:
        'We will request this directly from your previous school — you do not need to bring it. (DepEd DO 54, s. 2016: it moves school-to-school.)',
      order: 30,
    },
    {
      code: 'HONORABLE_DISMISSAL',
      label: 'Honorable dismissal',
      description: 'The release papers from the previous school, for a transferee.',
      mode: AdmissionRequirementMode.UPLOAD,
      required: true,
      levelTypes: [AcademicLevelType.SHS, AcademicLevelType.COLLEGE],
      applicantTypes: [ApplicantType.TRANSFEREE],
      guidance: null,
      order: 40,
    },
    {
      code: 'GOOD_MORAL_CERT',
      label: 'Good moral certificate',
      description: 'From the school last attended.',
      mode: AdmissionRequirementMode.UPLOAD,
      required: true,
      levelTypes: [],
      applicantTypes: [ApplicantType.TRANSFEREE],
      guidance: null,
      order: 50,
    },
    {
      code: 'ID_PHOTO',
      label: 'ID photo',
      description: 'One recent photo for the learner ID.',
      mode: AdmissionRequirementMode.DECLARE,
      required: false,
      levelTypes: [],
      applicantTypes: [],
      guidance:
        'Bring this on enrollment day — it is checked at the counter. The 2x2 size is campus policy, not a regulator rule.',
      order: 60,
    },
    {
      code: 'MEDICAL_CERT',
      label: 'Medical certificate',
      description: 'A general physical examination.',
      mode: AdmissionRequirementMode.UPLOAD,
      required: false,
      levelTypes: [],
      applicantTypes: [],
      guidance: 'From your family physician, or through the school clinic after enrollment.',
      order: 70,
    },
  ];

  if (ctx.catholic) {
    rows.push(
      {
        code: 'BAPTISMAL_CERT',
        label: 'Baptismal certificate',
        description: 'For Catholic families — customary at a Catholic campus, never mandated.',
        mode: AdmissionRequirementMode.UPLOAD,
        required: false,
        levelTypes: [],
        applicantTypes: [],
        guidance: 'Optional. Applicants of other faiths are not asked for this.',
        order: 80,
      },
      {
        code: 'CERT_RELIGIOUS_AFFILIATION',
        label: 'Certificate of religious affiliation',
        description: 'For applicants of another faith at a Catholic campus.',
        mode: AdmissionRequirementMode.UPLOAD,
        required: false,
        levelTypes: [],
        applicantTypes: [],
        guidance: 'Optional — submitted in place of a baptismal certificate.',
        order: 90,
      },
    );
  }

  for (const row of rows) {
    await tx.admissionRequirement.upsert({
      where: { windowId_code: { windowId: window_.id, code: row.code } },
      update: {
        label: row.label,
        description: row.description,
        mode: row.mode,
        required: row.required,
        levelTypes: row.levelTypes,
        applicantTypes: row.applicantTypes,
        guidance: row.guidance,
        order: row.order,
      },
      create: { ...row, windowId: window_.id, campusId: ctx.campusId },
    });
  }

  return { windowId: window_.id, requirements: rows.length };
}

async function main() {
  const passwordHash = await bcrypt.hash('ChangeMe_123', 10);

  /* ---------------------------- Tenancy ---------------------------- */

  const org = await prisma.organization.upsert({
    where: { slug: 'holy-rosary-network' },
    update: {},
    create: { name: 'Holy Rosary Educational Network', slug: 'holy-rosary-network' },
  });

  /**
   * Feature flags are demoed in BOTH states, the same way M11 Faith Formation is
   * ON for the Catholic campus and OFF for the non-Catholic one (docs/03 M1).
   *
   * Every campus gets the full core: elections run fairly, tasks are created and
   * collected. The tier only decides which OPTIONAL surfaces render — the
   * implementation quality is identical, which is the whole point of "identical
   * quality on both campuses". Tiers are written into `update` as well as
   * `create` so a re-run applies them to an existing database.
   */
  const HR_MAIN_FLAGS = {
    elections: { enabled: true, tier: 'ADVANCED' as const },
    tasks: { enabled: true, onlineQuizzes: true, analytics: true },
    attendance: { idScan: true },
  };
  const HR_NORTH_FLAGS = {
    elections: { enabled: true, tier: 'STANDARD' as const },
    tasks: { enabled: true, onlineQuizzes: false, analytics: false },
    attendance: { idScan: true },
  };

  const catholic = await prisma.campus.upsert({
    where: { slug: 'hr-main' },
    // `admissionCode` rides in update as well as create: the code is the thing
    // a family types, so a reseed must restore the printed one — a verify run
    // that rotated it (scripts/verify/admissions.mjs does) is undone here.
    // Same rule for the /enroll marketing profile (Wave 6): the public pages
    // read it, so a reseed restores what a verify run may have cleared.
    update: {
      featureFlags: HR_MAIN_FLAGS,
      admissionCode: 'HRMAIN',
      address: '123 Rosario Drive',
      city: 'Quezon City',
      phone: '(02) 8123 4500',
      email: 'registrar@hrmain.example',
    },
    create: {
      organizationId: org.id,
      name: 'HR Main Campus',
      slug: 'hr-main',
      levelTypes: ['JHS', 'SHS', 'COLLEGE'] as AcademicLevelType[],
      faithFormationEnabled: true,
      featureFlags: HR_MAIN_FLAGS,
      admissionCode: 'HRMAIN',
      address: '123 Rosario Drive',
      city: 'Quezon City',
      phone: '(02) 8123 4500',
      email: 'registrar@hrmain.example',
    },
  });

  const north = await prisma.campus.upsert({
    where: { slug: 'hr-north' },
    update: {
      featureFlags: HR_NORTH_FLAGS,
      admissionCode: 'HRNORTH',
      address: '45 Highlands Road',
      city: 'Antipolo',
      phone: '(02) 8123 4600',
      email: 'registrar@hrnorth.example',
    },
    create: {
      organizationId: org.id,
      name: 'HR North Campus',
      slug: 'hr-north',
      levelTypes: ['JHS', 'SHS'] as AcademicLevelType[],
      faithFormationEnabled: false,
      featureFlags: HR_NORTH_FLAGS,
      admissionCode: 'HRNORTH',
      address: '45 Highlands Road',
      city: 'Antipolo',
      phone: '(02) 8123 4600',
      email: 'registrar@hrnorth.example',
    },
  });

  /* ------------------------------ Users ----------------------------- */

  /**
   * A staff employment record, shaped exactly like `SectionSubject.schedule`, so
   * `scheduleEntries()` / `matchesDay()` / `dayTokens()` read a work week with no
   * changes at all — a teacher's day and a class's timetable are the same data.
   */
  const OFFICE_WEEK: WorkWeek = [{ day: 'MTWTHF', start: '08:00', end: '17:00', room: null }];
  const TEACHING_WEEK: WorkWeek = [{ day: 'MTWTHF', start: '07:30', end: '16:30', room: null }];

  async function ensureUser(
    email: string,
    name: string,
    role: Role,
    campusId?: string,
    organizationId?: string,
    employment?: { employeeNo: string; workSchedule: WorkWeek },
  ) {
    const common = { name, role, campusId: campusId ?? null, organizationId: organizationId ?? null };
    // Omitted rather than nulled when absent: the scanner resolves an ID through
    // `employeeNo`, so only people who actually hold a badge should carry one.
    const staff = employment
      ? { employeeNo: employment.employeeNo, workSchedule: employment.workSchedule }
      : {};
    return prisma.user.upsert({
      where: { email },
      // Reseeding always restores the documented credential (the seed's
      // closing note promises "Password for every account: ChangeMe_123").
      // Without this, a rotated test-account password (e.g. the self-service
      // password-change matrix) survives the reseed and every later matrix
      // step fails its sign-in — verify matrices must be order-independent.
      update: { passwordHash, ...common, ...staff },
      create: { email, passwordHash, ...common, ...staff },
    });
  }

  const superadmin = await ensureUser('superadmin@aass.local', 'Network Super Admin', Role.SUPER_ADMIN, undefined, org.id, { employeeNo: 'NET-0001', workSchedule: OFFICE_WEEK });
  await ensureUser('campusadmin@aass.local', 'Teresita Bautista', Role.CAMPUS_ADMIN, catholic.id, undefined, { employeeNo: 'HRM-1001', workSchedule: OFFICE_WEEK });
  const registrar = await ensureUser('registrar@aass.local', 'Campus Registrar', Role.REGISTRAR, catholic.id, undefined, { employeeNo: 'HRM-1002', workSchedule: OFFICE_WEEK });
  const principal = await ensureUser('principal@aass.local', 'Fr. Manuel Lopez', Role.PRINCIPAL, catholic.id, undefined, { employeeNo: 'HRM-1003', workSchedule: OFFICE_WEEK });
  const dean = await ensureUser('dean@aass.local', 'Dr. Cristina Yap', Role.DEAN, catholic.id, undefined, { employeeNo: 'HRM-1004', workSchedule: OFFICE_WEEK });
  const faculty = await ensureUser('faculty@aass.local', 'Liwayway Cruz', Role.FACULTY, catholic.id, undefined, { employeeNo: 'HRM-1005', workSchedule: TEACHING_WEEK });
  const faculty2 = await ensureUser('faculty2@aass.local', 'Rafael Lim', Role.FACULTY, catholic.id, undefined, { employeeNo: 'HRM-1006', workSchedule: TEACHING_WEEK });
  const accounting = await ensureUser('accounting@aass.local', 'Corazon Reyes', Role.ACCOUNTING, catholic.id, undefined, { employeeNo: 'HRM-1007', workSchedule: OFFICE_WEEK });
  const ffc = await ensureUser('ffc@aass.local', 'Sr. Grace Mendoza', Role.FFC, catholic.id, undefined, { employeeNo: 'HRM-1008', workSchedule: OFFICE_WEEK });
  await ensureUser('hr@aass.local', 'HR Officer', Role.HR_OFFICER, undefined, org.id, { employeeNo: 'NET-0002', workSchedule: OFFICE_WEEK });
  await ensureUser('northadmin@aass.local', 'North Campus Admin', Role.CAMPUS_ADMIN, north.id, undefined, { employeeNo: 'HRN-2001', workSchedule: OFFICE_WEEK });

  // Student + parent portal logins
  await ensureUser('maria@aass.local', 'Maria Santos', Role.STUDENT, catholic.id);
  await ensureUser('juan@aass.local', 'Juan Dela Cruz', Role.STUDENT, catholic.id);
  await ensureUser('angel@aass.local', 'Angel Reyes', Role.STUDENT, catholic.id);
  await ensureUser('pedro@aass.local', 'Pedro Ramos', Role.STUDENT, north.id);
  const parentUser = await ensureUser('parent@aass.local', 'Luz Santos', Role.PARENT, catholic.id);
  await ensureUser('parent2@aass.local', 'Nenita Reyes', Role.PARENT, catholic.id);

  const mariaUser = await prisma.user.findUniqueOrThrow({ where: { email: 'maria@aass.local' } });
  const juanUser = await prisma.user.findUniqueOrThrow({ where: { email: 'juan@aass.local' } });
  const angelUser = await prisma.user.findUniqueOrThrow({ where: { email: 'angel@aass.local' } });
  const parent2User = await prisma.user.findUniqueOrThrow({ where: { email: 'parent2@aass.local' } });

  /** FK-safe wipe of a campus's demo tenant data (deterministic reseeds). */
  async function wipeCampus(
    tx: Prisma.TransactionClient,
    campusId: string,
    personEmails: string[],
  ) {
    await tx.auditLog.deleteMany({ where: { campusId } });
    await tx.announcement.deleteMany({ where: { campusId } });
    await tx.serviceHourLog.deleteMany({ where: { campusId } });
    await tx.retreatAttendance.deleteMany({ where: { campusId } });
    await tx.formationEvent.deleteMany({ where: { campusId } });
    await tx.sacramentRecord.deleteMany({ where: { campusId } });
    await tx.paymentAllocation.deleteMany({ where: { campusId } });
    await tx.notification.deleteMany({ where: { campusId } });
    // Outbound outreach (Track A, item #11 H2). All three carry campusId and
    // reference nothing the wipe removes (OutboundMessage's batch/guardian/
    // student ids are plain strings by design), so no ordering constraint —
    // they sit beside the inbox rows so a reseed never leaves a VERIFY batch
    // or template behind.
    await tx.outboundMessage.deleteMany({ where: { campusId } });
    await tx.outboundBatch.deleteMany({ where: { campusId } });
    await tx.notificationTemplate.deleteMany({ where: { campusId } });
    await tx.payment.deleteMany({ where: { campusId } });
    await tx.assessmentItem.deleteMany({ where: { assessment: { campusId } } });
    // Installments and discount snapshots cascade from Assessment, but they
    // are campus-scoped tables with their own RLS rows — clear them on the
    // same key so a partial wipe can never leave tenant rows behind.
    await tx.assessmentInstallment.deleteMany({ where: { campusId } });
    await tx.assessmentDiscount.deleteMany({ where: { campusId } });
    await tx.assessment.deleteMany({ where: { campusId } });
    // The plan/discount catalogs are definitions, not snapshots — they hang
    // off Campus (Restrict), so they go after assessments and before the
    // deletes below that remove the campus's own rows.
    await tx.paymentPlan.deleteMany({ where: { campusId } });
    await tx.discount.deleteMany({ where: { campusId } });
    await tx.feeItem.deleteMany({ where: { campusId } });
    await tx.grade.deleteMany({ where: { campusId } });
    await tx.attendanceRecord.deleteMany({ where: { campusId } });

    // Excuse letters (H4/I6). Plain String columns — no Prisma relation — so no
    // foreign key forces this position, but the wipe must still reach them or a
    // reseed would double every letter the parent portal already filed.
    await tx.excuseLetter.deleteMany({ where: { campusId } });

    // Attendance 2.0 (Phase 2). Order matters twice over: a scan holds a
    // sessionId and both new tables point at rows the deletes below remove
    // (Student, SectionSubject), so leaving them behind fails the wipe on a
    // foreign key rather than quietly reseeding a campus that still carries last
    // run's ledger. Scans go before sessions; records (above) before both.
    await tx.attendanceScan.deleteMany({ where: { campusId } });
    await tx.attendanceSession.deleteMany({ where: { campusId } });
    await tx.staffAttendance.deleteMany({ where: { campusId } });

    // Academic tasks (M17). These MUST go before Enrollment and Student:
    // TaskSubmission points at both without a cascade, so leaving them behind
    // would make the two deletes below fail on a foreign key rather than
    // quietly reseeding a campus with a previous run's coursework still in it.
    await tx.taskAnswer.deleteMany({ where: { campusId } });
    await tx.taskSubmission.deleteMany({ where: { campusId } });
    await tx.taskStudentOverride.deleteMany({ where: { campusId } });
    await tx.taskOption.deleteMany({ where: { campusId } });
    await tx.taskQuestion.deleteMany({ where: { campusId } });
    await tx.task.deleteMany({ where: { campusId } });

    // Admissions (M4). Application.provisionedStudentId points at Student and
    // an uploaded document points at MediaAsset, so the whole admissions half
    // goes HERE — before the Student and media deletes below would trip over
    // the dangling foreign keys. Children first: events and documents, then
    // applications, then the window and its requirement checklist.
    await tx.admissionEvent.deleteMany({ where: { campusId } });
    await tx.applicationDocument.deleteMany({ where: { campusId } });
    await tx.application.deleteMany({ where: { campusId } });
    await tx.admissionRequirement.deleteMany({ where: { campusId } });
    await tx.admissionWindow.deleteMany({ where: { campusId } });

    // College structure (P39). ClassOfficer points at Student and AcademicYear
    // with Restrict, so its wipe MUST precede the enrollment/student/year
    // deletes below or a reseed fails on a foreign key instead of quietly
    // reseeding. Course/Department are only SetNull-referenced (Section,
    // Subject), so they can go in the same breath.
    await tx.classOfficer.deleteMany({ where: { campusId } });
    await tx.course.deleteMany({ where: { campusId } });
    await tx.department.deleteMany({ where: { campusId } });

    // Enrollment seasons (Wave 6 parity). Events cascade on Enrollment deletion,
    // but the explicit delete keeps the ordering self-evident; periods point at
    // AcademicYear with the default Restrict, so they MUST go before the year
    // delete below or the reseed fails on a foreign key.
    await tx.enrollmentEvent.deleteMany({ where: { campusId } });
    await tx.enrollmentPeriod.deleteMany({ where: { campusId } });

    await tx.enrollment.deleteMany({ where: { campusId } });
    await tx.sectionSubject.deleteMany({ where: { campusId } });
    await tx.subject.deleteMany({ where: { campusId } });
    await tx.section.deleteMany({ where: { campusId } });
    await tx.term.deleteMany({ where: { campusId } });
    await tx.academicYear.deleteMany({ where: { campusId } });
    // Guardian links + students. The transfer fixture (network-learners.mjs)
    // MOVES a student row to the other campus, so the wipe reaches rows by
    // BOTH sides: links whose guardian OR student belongs here, and students
    // whose person is one of this campus's fixture emails even if the row now
    // sits on another campus. Without the person-email leg, a moved student
    // keeps its GuardianStudent link alive past the guardian delete and the
    // reseed dies on the foreign key instead of quietly reseeding.
    await tx.guardianStudent.deleteMany({
      where: {
        OR: [
          { guardian: { campusId } },
          { student: { campusId } },
          { student: { person: { email: { in: personEmails } } } },
        ],
      },
    });
    await tx.guardian.deleteMany({ where: { campusId } });
    // Item #14: the NFC card registry (IdCard→Student is Restrict, so cards
    // go before any student delete) and the transferee evaluation sheet with
    // its credit lines (both campus-scoped; explicit deletes keep the wipe
    // self-evident even though Student cascades the sheet).
    await tx.transfereeCredit.deleteMany({ where: { campusId } });
    await tx.transfereeEvaluation.deleteMany({ where: { campusId } });
    await tx.idCard.deleteMany({ where: { campusId } });
    await tx.student.deleteMany({
      where: {
        OR: [{ campusId }, { person: { email: { in: personEmails } } }],
      },
    });

    // Elections (M16). Children before parents: a candidate's photo and an
    // election's banner are FKs INTO MediaAsset, so the media wipe must come
    // last or the delete would be blocked by a row we are about to remove.
    await tx.electionBallot.deleteMany({ where: { campusId } });
    await tx.electionReaction.deleteMany({ where: { campusId } });
    await tx.electionVoter.deleteMany({ where: { campusId } });
    await tx.electionOfficer.deleteMany({ where: { campusId } });
    await tx.electionCandidate.deleteMany({ where: { campusId } });
    await tx.electionPosition.deleteMany({ where: { campusId } });
    await tx.election.deleteMany({ where: { campusId } });

    // Person carries no campusId — it is deliberately not RLS-scoped — so the
    // tenant deletes above cannot reach it, and every reseed would otherwise
    // orphan another set of demo identities. Only this campus's identities are
    // listed, and a Person still attached to a student, guardian, candidate or
    // voter is left alone rather than cascading into rows the wipe did not
    // intend to remove.
    await tx.person.deleteMany({
      where: {
        email: { in: personEmails },
        student: null,
        guardian: null,
        candidateEntries: { none: {} },
        voterEntries: { none: {} },
      },
    });

    await tx.mediaAsset.deleteMany({ where: { campusId } });
  }

  /* --------------------------- hr-main (Catholic, M11 ON) --------------------------- */

  await withTenant(catholic.id, async (tx) => {
    await wipeCampus(tx, catholic.id, DEMO_PERSON_EMAILS['hr-main']);
    // Persons from earlier scaffold seeds (no email) — drop demo leftovers.
    await tx.person.deleteMany({
      where: { email: null, firstName: { in: ['Maria', 'Juan', 'Angel'] }, lastName: { in: ['Santos', 'Dela Cruz', 'Reyes'] } },
    });

    // Academic year 2026–2027: quarters (Basic Ed) + semesters (College)
    const ay = await tx.academicYear.create({
      data: {
        campusId: catholic.id,
        code: '2026-2027',
        startsAt: day('2026-06-01'),
        endsAt: day('2027-03-31'),
      },
    });
    const quarterRanges: Array<[string, string, string]> = [
      ['Q1', '2026-06-01', '2026-08-14'],
      ['Q2', '2026-08-17', '2026-10-23'],
      ['Q3', '2026-11-02', '2027-01-15'],
      ['Q4', '2027-01-18', '2027-03-31'],
    ];
    const q = {} as Record<string, { id: string }>;
    for (const [code, s, e] of quarterRanges) {
      q[code] = await tx.term.create({
        data: { campusId: catholic.id, academicYearId: ay.id, type: TermType.QUARTER, code, startsAt: day(s), endsAt: day(e) },
      });
    }
    const s1 = await tx.term.create({
      data: { campusId: catholic.id, academicYearId: ay.id, type: TermType.SEMESTER, code: 'S1', startsAt: day('2026-06-01'), endsAt: day('2026-10-23') },
    });

    // Enrollment season (Wave 6 parity): hr-main's one OPEN season for the
    // year, so the console's Seasons panel, the stats, AND the public /enroll
    // pages read real data on first visit. Dates are re-anchored to NOW (the
    // same rule the admissions window above runs on): the public pages refuse
    // a period whose window no longer covers the present, so a fixed-date
    // seed would go stale and the campus page would honestly say "not open".
    // hr-north stays season-less on purpose — the tenancy checks prove a
    // registrar sees only their own campus's seasons.
    await tx.enrollmentPeriod.create({
      data: {
        campusId: catholic.id,
        academicYearId: ay.id,
        name: 'SY 2026-2027 Enrollment',
        status: EnrollmentPeriodStatus.OPEN,
        opensAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        closesAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
        createdById: registrar.id,
      },
    });

    // Sections
    const g7A = await tx.section.create({
      data: { campusId: catholic.id, academicYearId: ay.id, name: 'Amethyst', gradeLevel: 'G7', levelType: AcademicLevelType.JHS, adviserId: faculty.id },
    });
    const stemA = await tx.section.create({
      data: { campusId: catholic.id, academicYearId: ay.id, name: 'STEM-1', gradeLevel: 'G11', levelType: AcademicLevelType.SHS, program: 'STEM' },
    });
    const bsit1 = await tx.section.create({
      data: { campusId: catholic.id, academicYearId: ay.id, name: 'BSIT-1A', gradeLevel: '1st Year', levelType: AcademicLevelType.COLLEGE, program: 'BSIT' },
    });

    // Subjects — each carries its DO 8 s. 2015 weight family (schema enum
    // SubjectWeightGroup). MAPEH is modelled as a parent subject with four
    // component subjects (Music, Arts, PE, Health) pointing at it via
    // parentSubjectId; the parent's grade is the average of the components.
    const subj = {} as Record<string, { id: string }>;
    const subjectDefs: Array<[string, string, AcademicLevelType, string, number | null]> = [
      ['MAT-G7', 'Mathematics 7', AcademicLevelType.JHS, 'G7', null],
      ['SCI-G7', 'Science 7', AcademicLevelType.JHS, 'G7', null],
      ['ENG-G7', 'English 7', AcademicLevelType.JHS, 'G7', null],
      ['FIL-G7', 'Filipino 7', AcademicLevelType.JHS, 'G7', null],
      ['PRECAL-11', 'Pre-Calculus', AcademicLevelType.SHS, 'G11', null],
      ['ORALCOM-11', 'Oral Communication', AcademicLevelType.SHS, 'G11', null],
      ['IT-101', 'Introduction to Computing', AcademicLevelType.COLLEGE, '1st Year', 3],
      ['IT-102', 'Computer Programming 1', AcademicLevelType.COLLEGE, '1st Year', 3],
    ];
    const weightByCode: Record<string, 'LANG_AP_ESP' | 'SCI_MATH' | 'MAPEH_EPP_TLE'> = {
      'MAT-G7': 'SCI_MATH',
      'SCI-G7': 'SCI_MATH',
      'PRECAL-11': 'SCI_MATH',
      'ENG-G7': 'LANG_AP_ESP',
      'FIL-G7': 'LANG_AP_ESP',
      'ORALCOM-11': 'LANG_AP_ESP',
    };
    for (const [code, name, levelType, gradeLevel, units] of subjectDefs) {
      subj[code] = await tx.subject.create({
        data: { campusId: catholic.id, code, name, levelType, gradeLevel, units, weightGroup: weightByCode[code] ?? null },
      });
    }

    // MAPEH-G7 parent + four component subjects (DO 8 — MAPEH aggregates
    // Music/Arts/PE/Health). Components get MAPEH weights and their own
    // faculty loads so the gradebook/finalize averaging is demoable.
    subj['MAPEH-G7'] = await tx.subject.create({
      data: { campusId: catholic.id, code: 'MAPEH-G7', name: 'MAPEH 7', levelType: AcademicLevelType.JHS, gradeLevel: 'G7', units: null, weightGroup: 'MAPEH_EPP_TLE' },
    });
    const mapehComponents: Array<[string, string]> = [
      ['MUS-G7', 'Music 7'],
      ['ART-G7', 'Arts 7'],
      ['PE-G7', 'Physical Education 7'],
      ['HE-G7', 'Health 7'],
    ];
    for (const [code, name] of mapehComponents) {
      subj[code] = await tx.subject.create({
        data: {
          campusId: catholic.id, code, name, levelType: AcademicLevelType.JHS, gradeLevel: 'G7', units: null,
          weightGroup: 'MAPEH_EPP_TLE', parentSubjectId: subj['MAPEH-G7'].id,
        },
      });
    }

    // Faculty loads (SectionSubject) with simple schedules
    const sched = (d: string, start: string, end: string, room: string) => [{ day: d, start, end, room }];
    const loadMatG7 = await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: g7A.id, subjectId: subj['MAT-G7'].id, facultyId: faculty.id, termId: q.Q1.id, schedule: sched('MTH', '07:30', '08:30', 'Rm 201') },
    });
    const loadSciG7 = await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: g7A.id, subjectId: subj['SCI-G7'].id, facultyId: faculty.id, termId: q.Q1.id, schedule: sched('TF', '08:45', '09:45', 'Sci Lab') },
    });
    await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: g7A.id, subjectId: subj['ENG-G7'].id, facultyId: faculty2.id, termId: q.Q1.id, schedule: sched('MWF', '10:00', '11:00', 'Rm 201') },
    });
    const loadPrecal = await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: stemA.id, subjectId: subj['PRECAL-11'].id, facultyId: faculty.id, termId: q.Q1.id, schedule: sched('MTH', '13:00', '14:30', 'Rm 305') },
    });
    await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: stemA.id, subjectId: subj['ORALCOM-11'].id, facultyId: faculty2.id, termId: q.Q1.id, schedule: sched('W', '13:00', '14:30', 'Rm 306') },
    });
    const loadIt101 = await tx.sectionSubject.create({
      data: { campusId: catholic.id, sectionId: bsit1.id, subjectId: subj['IT-101'].id, facultyId: faculty2.id, termId: s1.id, schedule: sched('MTH', '08:00', '09:30', 'ComLab 1') },
    });

    // MAPEH component loads — one per component subject on G7-A Q1.
    const mapehLoads: Array<[string, string, string, string]> = [
      ['MUS-G7', 'MW', '13:00', '14:00'],
      ['ART-G7', 'MW', '14:15', '15:15'],
      ['PE-G7', 'F', '07:30', '09:30'],
      ['HE-G7', 'F', '09:45', '10:45'],
    ];
    for (const [code, day, start, end] of mapehLoads) {
      await tx.sectionSubject.create({
        data: { campusId: catholic.id, sectionId: g7A.id, subjectId: subj[code].id, facultyId: faculty2.id, termId: q.Q1.id, schedule: sched(day, start, end, 'MAPEH Room') },
      });
    }

    // Course-page materials (S22) — one demonstration of each honest state on
    // the Math 7 course page (visible now, scheduled for later, archived), so
    // the faculty card and the learner course pages show real content the
    // moment the owner signs in. Re-running the seed wipes these with the
    // campus (wipeCampus), so the counts stay stable across reseeds.
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const weekAhead = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await tx.learningMaterial.createMany({
      data: [
        {
          campusId: catholic.id,
          sectionSubjectId: loadMatG7.id,
          createdById: faculty.id,
          title: 'Welcome to Mathematics 7',
          body: 'Bring the workbook every MTH. Our first problem set covers integers and absolute value — pages 4 to 9.',
        },
        {
          campusId: catholic.id,
          sectionSubjectId: loadMatG7.id,
          createdById: faculty.id,
          title: 'Quarter project brief — budgeting a market list',
          body: 'Read the brief before Monday. We will form groups in class and walk through the rubric together.',
          linkUrl: 'https://example.com/math7-q1-project-brief',
          availableFrom: weekAhead,
        },
        {
          campusId: catholic.id,
          sectionSubjectId: loadMatG7.id,
          createdById: faculty.id,
          title: 'Diagnostic review handout',
          body: 'Superseded — the refreshed handout is now inside the first task.',
          linkUrl: 'https://example.com/math7-diagnostic-review',
          archivedAt: dayAgo,
        },
        {
          campusId: catholic.id,
          sectionSubjectId: loadIt101.id,
          createdById: faculty2.id,
          title: 'Development environment setup guide',
          body: 'Install the toolchain before our first lab session. Follow the guide top to bottom — each step checks itself.',
          linkUrl: 'https://example.com/it101-setup-guide',
        },
        {
          campusId: catholic.id,
          sectionSubjectId: loadPrecal.id,
          createdById: faculty.id,
          title: 'Unit circle reference sheet',
          body: 'Keep this within reach for the whole quarter. Memorizing comes later — reading the circle comes first.',
          linkUrl: 'https://example.com/precal-unit-circle',
        },
      ],
    });

    // Students
    async function addStudent(
      first: string, last: string, lrn: string, userId: string, email: string,
    ) {
      const person = await tx.person.create({ data: { firstName: first, lastName: last, email } });
      return tx.student.create({ data: { personId: person.id, campusId: catholic.id, lrn, userId } });
    }
    const maria = await addStudent('Maria', 'Santos', '136501234567', mariaUser.id, 'maria@aass.local');
    const juan = await addStudent('Juan', 'Dela Cruz', '136501234568', juanUser.id, 'juan@aass.local');
    const angel = await addStudent('Angel', 'Reyes', '136501234569', angelUser.id, 'angel@aass.local');

    /**
     * Bianca deliberately has NO portal account. She is enrolled and fully
     * eligible, so she appears on every election roll — as a row that can never
     * be voted. That is the honest case the turnout figures have to account for
     * (`eligibleWithoutLogin` in GET /elections/:id/audit), and it cannot be
     * demonstrated with only account-holding students.
     */
    const biancaPerson = await tx.person.create({
      data: { firstName: 'Bianca', lastName: 'Torres', email: 'bianca@aass.local' },
    });
    const bianca = await tx.student.create({
      data: { personId: biancaPerson.id, campusId: catholic.id, lrn: '136501234570' },
    });

    /* -------- Rebuild v2 (I6): four more learners spread across the three
       sections, so the network dashboard (H8) reports honest spread instead of
       four near-identical rows. Deliberately NO portal accounts — they are
       dashboard/roster data, and the Bianca pattern (above) is the established
       shape for a learner without a login. Carlo is the at-risk-by-grade case
       (a FINAL below 75), Bea the at-risk-by-attendance case (below). */
    const carloPerson = await tx.person.create({ data: { firstName: 'Carlo', lastName: 'Mendoza', email: 'carlo@aass.local' } });
    const carlo = await tx.student.create({ data: { personId: carloPerson.id, campusId: catholic.id, lrn: '136501234571' } });
    const beaPerson = await tx.person.create({ data: { firstName: 'Bea', lastName: 'Reyes', email: 'bea@aass.local' } });
    const bea = await tx.student.create({ data: { personId: beaPerson.id, campusId: catholic.id, lrn: '136501234572' } });
    const marcoPerson = await tx.person.create({ data: { firstName: 'Marco', lastName: 'Cruz', email: 'marco@aass.local' } });
    const marco = await tx.student.create({ data: { personId: marcoPerson.id, campusId: catholic.id, lrn: '136501234573' } });
    const ellaPerson = await tx.person.create({ data: { firstName: 'Ella', lastName: 'Aquino', email: 'ella@aass.local' } });
    const ella = await tx.student.create({ data: { personId: ellaPerson.id, campusId: catholic.id, lrn: '136501234574' } });

    // Guardian links (parent portal logins)
    const luzPerson = await tx.person.create({ data: { firstName: 'Luz', lastName: 'Santos', email: 'parent@aass.local', phone: '+63 917 555 0101' } });
    const luz = await tx.guardian.create({ data: { personId: luzPerson.id, campusId: catholic.id, userId: parentUser.id, occupation: 'Nurse' } });
    await tx.guardianStudent.create({ data: { guardianId: luz.id, studentId: maria.id, relationship: 'Mother' } });
    await tx.guardianStudent.create({ data: { guardianId: luz.id, studentId: juan.id, relationship: 'Mother' } });
    const nenitaPerson = await tx.person.create({ data: { firstName: 'Nenita', lastName: 'Reyes', email: 'parent2@aass.local' } });
    const nenita = await tx.guardian.create({ data: { personId: nenitaPerson.id, campusId: catholic.id, userId: parent2User.id } });
    await tx.guardianStudent.create({ data: { guardianId: nenita.id, studentId: angel.id, relationship: 'Mother' } });
    // Bea is Angel's younger sister — the same guardian, one natural link that
    // gives the parent portal a second child (I6).
    await tx.guardianStudent.create({ data: { guardianId: nenita.id, studentId: bea.id, relationship: 'Mother' } });

    // Enrollments
    const enrMaria = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: maria.id, sectionId: g7A.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrJuan = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: juan.id, sectionId: stemA.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrAngel = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: angel.id, sectionId: bsit1.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrBianca = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: bianca.id, sectionId: g7A.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrCarlo = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: carlo.id, sectionId: g7A.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrBea = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: bea.id, sectionId: g7A.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrMarco = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: marco.id, sectionId: stemA.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const enrElla = await tx.enrollment.create({ data: { campusId: catholic.id, studentId: ella.id, sectionId: bsit1.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });

    // Attendance (Math 7, first school days of October)
    const att: Array<[string, AttendanceStatus]> = [
      ['2026-10-02', AttendanceStatus.PRESENT],
      ['2026-10-05', AttendanceStatus.PRESENT],
      ['2026-10-06', AttendanceStatus.LATE],
      ['2026-10-07', AttendanceStatus.PRESENT],
      ['2026-10-08', AttendanceStatus.ABSENT],
    ];
    for (const [d, status] of att) {
      await tx.attendanceRecord.create({
        data: { campusId: catholic.id, enrollmentId: enrMaria.id, subjectId: subj['MAT-G7'].id, loadId: loadMatG7.id, date: day(d), status, recordedById: faculty.id, note: status === AttendanceStatus.ABSENT ? 'Excuse letter pending' : null },
      });
    }
    for (const [d, status] of [
      ['2026-10-05', AttendanceStatus.PRESENT],
      ['2026-10-07', AttendanceStatus.PRESENT],
      ['2026-10-08', AttendanceStatus.EXCUSED],
    ] as Array<[string, AttendanceStatus]>) {
      await tx.attendanceRecord.create({
        data: { campusId: catholic.id, enrollmentId: enrMaria.id, subjectId: subj['SCI-G7'].id, loadId: loadSciG7.id, date: day(d), status, recordedById: faculty.id },
      });
    }
    for (const [d, status] of [
      ['2026-10-02', AttendanceStatus.PRESENT],
      ['2026-10-05', AttendanceStatus.ABSENT],
    ] as Array<[string, AttendanceStatus]>) {
      await tx.attendanceRecord.create({
        data: { campusId: catholic.id, enrollmentId: enrJuan.id, subjectId: subj['PRECAL-11'].id, loadId: loadPrecal.id, date: day(d), status, recordedById: faculty.id },
      });
    }
    await tx.attendanceRecord.create({
      data: { campusId: catholic.id, enrollmentId: enrAngel.id, subjectId: subj['IT-101'].id, loadId: loadIt101.id, date: day('2026-10-06'), status: AttendanceStatus.PRESENT, recordedById: faculty2.id },
    });

    // Bea's attendance trouble (I6/H8 — the at-risk-by-attendance case): six
    // marks inside the last 30 days, only three present-or-late → 50%, under
    // the 75% floor with well more than the 3-mark noise floor. The dates are
    // RELATIVE to seed time on purpose: the metric window is "last 30 days",
    // so fixed October dates would age out on any later reseed and quietly
    // un-demo the figure. `beaSickDay` is the day the APPROVED excuse letter
    // (below) covers — both subjects' marks on it are already EXCUSED, exactly
    // as the excuse flow would have flipped them.
    const beaSickDay = daysFromNow(-5);
    for (const [when, status] of [
      [daysFromNow(-12), AttendanceStatus.PRESENT],
      [daysFromNow(-10), AttendanceStatus.ABSENT],
      [daysFromNow(-8), AttendanceStatus.LATE],
      [beaSickDay, AttendanceStatus.EXCUSED],
    ] as Array<[Date, AttendanceStatus]>) {
      await tx.attendanceRecord.create({
        data: { campusId: catholic.id, enrollmentId: enrBea.id, subjectId: subj['MAT-G7'].id, loadId: loadMatG7.id, date: when, status, recordedById: faculty.id },
      });
    }
    for (const [when, status] of [
      [daysFromNow(-3), AttendanceStatus.PRESENT],
      [beaSickDay, AttendanceStatus.EXCUSED],
    ] as Array<[Date, AttendanceStatus]>) {
      await tx.attendanceRecord.create({
        data: { campusId: catholic.id, enrollmentId: enrBea.id, subjectId: subj['SCI-G7'].id, loadId: loadSciG7.id, date: when, status, recordedById: faculty.id },
      });
    }

    // Grades — Basic Ed WW/PT/QA (+FINAL) and College FINAL.
    //
    // The Basic Ed FINAL transmuted value is DERIVED through the same official
    // DepEd DO 8 s. 2015 table the API uses (modules/grading/…), so seeded demo
    // grades can never drift from what the app computes. College is graded on
    // FINAL only and reported on the 1.00–5.00 scale, so it carries no transmuted
    // value — its remark is the CHED equivalent.
    const gradeRows: Array<{
      enr: string; sub: string; term: string; comp: GradeComponent; raw: number; base: number;
      /** Basic Ed only: run `raw` through the official transmutation table. */
      transmuteFinal?: true; remarks?: string;
    }> = [
      { enr: enrMaria.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.WW, raw: 85, base: 100 },
      { enr: enrMaria.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.PT, raw: 90, base: 100 },
      { enr: enrMaria.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.QA, raw: 88, base: 100 },
      { enr: enrMaria.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 87.7, base: 100, transmuteFinal: true, remarks: 'Passed' },
      { enr: enrMaria.id, sub: subj['SCI-G7'].id, term: q.Q1.id, comp: GradeComponent.WW, raw: 92, base: 100 },
      { enr: enrMaria.id, sub: subj['SCI-G7'].id, term: q.Q1.id, comp: GradeComponent.PT, raw: 94, base: 100 },
      { enr: enrMaria.id, sub: subj['SCI-G7'].id, term: q.Q1.id, comp: GradeComponent.QA, raw: 89, base: 100 },
      { enr: enrMaria.id, sub: subj['SCI-G7'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 92, base: 100, transmuteFinal: true, remarks: 'Passed' },
      { enr: enrJuan.id, sub: subj['PRECAL-11'].id, term: q.Q1.id, comp: GradeComponent.WW, raw: 90, base: 100 },
      { enr: enrJuan.id, sub: subj['PRECAL-11'].id, term: q.Q1.id, comp: GradeComponent.PT, raw: 87, base: 100 },
      { enr: enrJuan.id, sub: subj['PRECAL-11'].id, term: q.Q1.id, comp: GradeComponent.QA, raw: 91, base: 100 },
      { enr: enrJuan.id, sub: subj['PRECAL-11'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 89, base: 100, transmuteFinal: true, remarks: 'Passed' },
      { enr: enrAngel.id, sub: subj['IT-101'].id, term: s1.id, comp: GradeComponent.FINAL, raw: 92, base: 100, remarks: '1.50 — Very Good' },
      // Carlo — the deliberate at-risk learner (H8): a failing Math 7 FINAL.
      // Weighted initial ≈ 51.9 → transmuted 74 (Did Not Meet Expectations),
      // the only grade flag in the network.
      { enr: enrCarlo.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.WW, raw: 48, base: 100 },
      { enr: enrCarlo.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.PT, raw: 55, base: 100 },
      { enr: enrCarlo.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.QA, raw: 50, base: 100 },
      { enr: enrCarlo.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 52, base: 100, transmuteFinal: true, remarks: 'Failed' },
      // The other three newcomers pass — the at-risk set stays exactly one
      // grade flag (Carlo) and one attendance flag (Bea).
      { enr: enrBea.id, sub: subj['MAT-G7'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 88, base: 100, transmuteFinal: true, remarks: 'Passed' },
      { enr: enrMarco.id, sub: subj['PRECAL-11'].id, term: q.Q1.id, comp: GradeComponent.FINAL, raw: 90, base: 100, transmuteFinal: true, remarks: 'Passed' },
      { enr: enrElla.id, sub: subj['IT-101'].id, term: s1.id, comp: GradeComponent.FINAL, raw: 89, base: 100, remarks: '1.75 — Very Good' },
    ];
    for (const g of gradeRows) {
      await tx.grade.create({
        data: { campusId: catholic.id, enrollmentId: g.enr, subjectId: g.sub, termId: g.term, component: g.comp, rawScore: g.raw, baseScore: g.base, transmuted: g.transmuteFinal ? transmute(g.raw).transmuted : undefined, remarks: g.remarks },
      });
    }

    // Finance
    const feeDefs: Array<[string, number, FeeCategory, string | null]> = [
      ['Tuition — Grade 7', 25000, FeeCategory.TUITION, 'G7'],
      ['Tuition — Grade 11', 28000, FeeCategory.TUITION, 'G11'],
      ['Tuition — College 1st Year', 30000, FeeCategory.TUITION, '1st Year'],
      ['Miscellaneous Fee', 3500, FeeCategory.MISC, null],
      ['Laboratory Fee', 2000, FeeCategory.LAB, null],
    ];
    const fees = {} as Record<string, { id: string; name: string; amount: number }>;
    for (const [name, amount, category, gradeLevel] of feeDefs) {
      const f = await tx.feeItem.create({ data: { campusId: catholic.id, name, amount, category, gradeLevel } });
      fees[name] = { id: f.id, name, amount };
    }

    // Payment plans (Track B §3, G2) — the campus installment scheme menu.
    // Amounts are never stored on the plan: each assessment generates its
    // schedule from (installmentCount, gapMonths, dueDay) and freezes it there.
    const planDefs: Array<[string, string, number, number, number]> = [
      ['ANNUAL', 'Annual — one payment', 1, 0, 5],
      ['SEMESTRAL', 'Semestral — two payments', 2, 5, 5],
      ['MONTHLY', 'Monthly — ten payments', 10, 1, 5],
    ];
    const plans = {} as Record<
      string,
      { id: string; code: string; name: string; installmentCount: number; gapMonths: number; dueDay: number }
    >;
    for (const [code, name, installmentCount, gapMonths, dueDay] of planDefs) {
      const p = await tx.paymentPlan.create({
        data: { campusId: catholic.id, code, name, installmentCount, gapMonths, dueDay },
      });
      plans[code] = { id: p.id, code, name, installmentCount, gapMonths, dueDay };
    }

    // Discount definitions (Track B §3, G3). Assessments snapshot name +
    // amount at issue time (AssessmentDiscount), so editing these never
    // rewrites issued charges — an ESC grant enters as a FIXED peso amount.
    // The catalog is seeded here; snapshots are taken through the API flows
    // (composer picker), not pre-frozen onto demo assessments.
    const discDefs: Array<[string, DiscountKind, number, DiscountAppliesTo]> = [
      ['Sibling Discount', DiscountKind.PERCENT, 10, DiscountAppliesTo.TUITION],
      ['ESC Voucher (G7)', DiscountKind.FIXED, 5000, DiscountAppliesTo.TUITION],
    ];
    for (const [name, kind, value, appliesTo] of discDefs) {
      await tx.discount.create({ data: { campusId: catholic.id, name, kind, value, appliesTo } });
    }

    async function assess(studentId: string, items: string[], options: { planCode?: string } = {}) {
      const rows = items.map((n) => fees[n]);
      const total = rows.reduce((s, r) => s + r.amount, 0);
      const plan = options.planCode ? plans[options.planCode] : null;
      // Every assessment carries a schedule: the picked plan's installments,
      // or the single "Full payment" row when no plan was chosen. Installment
      // 1 falls due at the assessment date (UTC midnight of "now" — the same
      // date-only convention every @db.Date column uses).
      const firstDue = new Date();
      firstDue.setUTCHours(0, 0, 0, 0);
      const schedule = plan ? generatePlanInstallments(plan, total, firstDue) : fullPaymentInstallment(total, firstDue);
      return tx.assessment.create({
        data: {
          campusId: catholic.id,
          studentId,
          academicYearId: ay.id,
          total,
          ...(plan ? { paymentPlanId: plan.id } : {}),
          items: { create: rows.map((r) => ({ feeItemId: r.id, name: r.name, amount: r.amount })) },
          installments: {
            create: schedule.map((row) => ({
              campusId: catholic.id,
              seq: row.seq,
              label: row.label,
              amount: row.amount,
              dueDate: row.dueDate,
            })),
          },
        },
      });
    }
    const asMaria = await assess(maria.id, ['Tuition — Grade 7', 'Miscellaneous Fee'], { planCode: 'SEMESTRAL' });
    const asJuan = await assess(juan.id, ['Tuition — Grade 11', 'Miscellaneous Fee']);
    await assess(angel.id, ['Tuition — College 1st Year', 'Miscellaneous Fee', 'Laboratory Fee']);
    await assess(carlo.id, ['Tuition — Grade 7', 'Miscellaneous Fee']);
    await assess(bea.id, ['Tuition — Grade 7', 'Miscellaneous Fee']);
    await assess(marco.id, ['Tuition — Grade 11', 'Miscellaneous Fee']);
    await assess(ella.id, ['Tuition — College 1st Year', 'Miscellaneous Fee', 'Laboratory Fee']);

    await tx.payment.create({
      data: { campusId: catholic.id, studentId: maria.id, assessmentId: asMaria.id, amount: 10000, method: PaymentMethod.GCASH, reference: 'GX-88123', orNumber: '2026-0001', status: PaymentStatus.CONFIRMED, receivedById: accounting.id, paidAt: new Date('2026-08-15T10:24:00'), note: 'Down payment' },
    });
    await tx.payment.create({
      data: { campusId: catholic.id, studentId: juan.id, assessmentId: asJuan.id, amount: 5000, method: PaymentMethod.CASH, orNumber: '2026-0002', status: PaymentStatus.CONFIRMED, receivedById: accounting.id, paidAt: new Date('2026-08-20T09:05:00') },
    });
    await tx.payment.create({
      data: { campusId: catholic.id, studentId: angel.id, amount: 15000, method: PaymentMethod.BANK_TRANSFER, reference: 'BPI-99120', orNumber: '2026-0003', status: PaymentStatus.PENDING, receivedById: accounting.id, paidAt: new Date('2026-10-01T14:30:00'), note: 'Awaiting bank confirmation' },
    });
    // H5/I6 — a REFUNDED receipt in the demo set. The money came in CONFIRMED
    // and went back out, so the network collection figure (CONFIRMED-only by
    // construction) must NOT count it — and the finance desk gains a refund
    // case to read. The note is the reason the accounting office filed.
    await tx.payment.create({
      data: { campusId: catholic.id, studentId: maria.id, assessmentId: asMaria.id, amount: 5000, method: PaymentMethod.CASH, orNumber: '2026-0004', status: PaymentStatus.REFUNDED, receivedById: accounting.id, paidAt: new Date('2026-09-10T10:00:00'), note: 'Refunded — duplicate payment for August; the family overpaid by one month.' },
    });

    /* --------------------------- Excuse letters (H4/I6) --------------------------- */
    // Filed through the parent portal, decided by the adviser; an approval
    // flips that student's attendance rows for the date to EXCUSED — which is
    // exactly the state Bea's sick-day marks above were seeded in.
    await tx.excuseLetter.create({
      data: {
        campusId: catholic.id,
        studentId: bea.id,
        date: beaSickDay,
        reason: 'Dengue fever — under home recovery; medical certificate on file with the clinic.',
        submittedById: parent2User.id,
        submittedByName: parent2User.name,
        status: ExcuseStatus.APPROVED,
        decidedById: faculty.id,
        decidedByName: faculty.name,
        decidedAt: daysFromNow(-4),
        decisionNote: 'Medical certificate received and verified.',
      },
    });
    await tx.excuseLetter.create({
      data: {
        campusId: catholic.id,
        studentId: juan.id,
        date: daysFromNow(-2),
        reason: 'Dengue recovery — medical certificate to follow next week.',
        submittedById: parentUser.id,
        submittedByName: parentUser.name,
        status: ExcuseStatus.PENDING,
      },
    });
    await tx.excuseLetter.create({
      data: {
        campusId: catholic.id,
        studentId: maria.id,
        date: daysFromNow(-9),
        reason: 'Family trip to the province.',
        submittedById: parentUser.id,
        submittedByName: parentUser.name,
        status: ExcuseStatus.REJECTED,
        decidedById: faculty.id,
        decidedByName: faculty.name,
        decidedAt: daysFromNow(-8),
        decisionNote: 'Amusement travel is not an excused absence under the Student Handbook; please plan trips around the school calendar.',
      },
    });

    // Faith Formation (M11 — this campus has it ON)
    await tx.sacramentRecord.create({ data: { campusId: catholic.id, studentId: maria.id, type: SacramentType.BAPTISM, churchName: 'San Roque Parish', date: day('2014-05-10'), officiant: 'Fr. Antonio Cruz' } });
    await tx.sacramentRecord.create({ data: { campusId: catholic.id, studentId: maria.id, type: SacramentType.FIRST_COMMUNION, churchName: 'San Roque Parish', date: day('2019-06-02') } });
    await tx.sacramentRecord.create({ data: { campusId: catholic.id, studentId: juan.id, type: SacramentType.BAPTISM, churchName: 'Sto. Niño Parish', date: day('2013-01-20') } });

    const recollection = await tx.formationEvent.create({
      data: { campusId: catholic.id, title: 'Grade 7 Days of Recollection', kind: FormationEventKind.RECOLLECTION, startsAt: new Date('2026-11-15T08:00:00'), endsAt: new Date('2026-11-15T16:00:00'), location: 'Retreat House', description: 'Annual recollection for all Grade 7 students.' },
    });
    const firstFridayMass = await tx.formationEvent.create({
      data: { campusId: catholic.id, title: 'First Friday Mass — October', kind: FormationEventKind.MASS, startsAt: new Date('2026-10-02T07:00:00'), endsAt: new Date('2026-10-02T08:00:00'), location: 'Main Chapel' },
    });
    await tx.retreatAttendance.create({ data: { campusId: catholic.id, eventId: recollection.id, studentId: maria.id, attended: false, note: 'Scheduled' } });
    await tx.retreatAttendance.create({ data: { campusId: catholic.id, eventId: recollection.id, studentId: juan.id, attended: false, note: 'Scheduled' } });
    await tx.retreatAttendance.create({ data: { campusId: catholic.id, eventId: firstFridayMass.id, studentId: maria.id, attended: true } });

    await tx.serviceHourLog.create({ data: { campusId: catholic.id, studentId: maria.id, date: day('2026-08-30'), hours: 8, description: 'Parish feeding program', status: ServiceLogStatus.APPROVED, reviewedById: ffc.id } });
    await tx.serviceHourLog.create({ data: { campusId: catholic.id, studentId: juan.id, date: day('2026-09-12'), hours: 4, description: 'Coastal clean-up drive', status: ServiceLogStatus.PENDING } });
    await tx.serviceHourLog.create({ data: { campusId: catholic.id, studentId: angel.id, date: day('2026-07-20'), hours: 6, description: 'Brigada Eskwela volunteer', status: ServiceLogStatus.APPROVED, reviewedById: ffc.id } });

    // Campus announcements
    await tx.announcement.create({
      data: { campusId: catholic.id, authorId: principal.id, title: 'First Quarter Examinations, Oct 26–30', body: 'First quarter examinations for JHS and SHS run October 26–30. College midterm submissions are due the same week. Please settle remaining balances with the Finance Office before exam week.', audience: ['ALL'], pinned: true },
    });
    await tx.announcement.create({
      data: { campusId: catholic.id, authorId: registrar.id, title: 'Q1 grade submission closes Oct 31', body: 'Faculty are reminded that Q1 gradebook entries lock on October 31. Transmuted grades flow automatically to SF9 report cards.', audience: ['FACULTY', 'REGISTRAR'] },
    });

    /* ------------------------------ College structure (P39) ------------------------------ */

    // Departments, courses and one recorded officers slate — the demonstration
    // college the owner sees on first sign-in: CCS runs BSIT, the seeded
    // BSIT-1A set is linked to the course, the college IT subjects carry the
    // department, and BSIT-1A has its elected officers. Re-running the seed
    // wipes these with the campus (wipeCampus), so plain creates keep the
    // counts stable across reseeds.
    const ccs = await tx.department.create({
      data: {
        campusId: catholic.id,
        code: 'CCS',
        name: 'College of Computer Studies',
        description: 'Computing programs — the demonstration department of the college structure.',
        headUserId: dean.id,
      },
    });
    const bsitCourse = await tx.course.create({
      data: {
        campusId: catholic.id,
        departmentId: ccs.id,
        code: 'BSIT',
        name: 'Bachelor of Science in Information Technology',
        years: 4,
      },
    });
    await tx.section.update({ where: { id: bsit1.id }, data: { courseId: bsitCourse.id } });
    await tx.subject.update({ where: { id: subj['IT-101'].id }, data: { departmentId: ccs.id } });
    await tx.subject.update({ where: { id: subj['IT-102'].id }, data: { departmentId: ccs.id } });

    // One SECTION-scope slate on BSIT-1A — the officers picker shows real names
    // the moment the dean or the teacher opens the class. Angel and Ella are
    // both ENROLLED in BSIT-1A, which is exactly what the save path's roster
    // rule asserts; the seed honours the same rule it verifies.
    await tx.classOfficer.createMany({
      data: [
        {
          campusId: catholic.id,
          scope: OfficerScope.SECTION,
          academicYearId: ay.id,
          sectionId: bsit1.id,
          position: 'President',
          studentId: angel.id,
          recordedById: dean.id,
        },
        {
          campusId: catholic.id,
          scope: OfficerScope.SECTION,
          academicYearId: ay.id,
          sectionId: bsit1.id,
          position: 'Vice President',
          studentId: ella.id,
          recordedById: dean.id,
        },
      ],
    });
    console.log('  College structure seeded: CCS department, BSIT course, BSIT-1A linked + slate, IT subjects departmentalized');

    // Audit trail samples
    await tx.auditLog.create({ data: { campusId: catholic.id, userId: accounting.id, actorName: 'Corazon Reyes', action: 'payment.received', entity: 'Payment', entityId: '2026-0001', meta: { amount: 10000, method: 'GCASH' } } });
    await tx.auditLog.create({ data: { campusId: catholic.id, userId: principal.id, actorName: 'Fr. Manuel Lopez', action: 'announcement.published', entity: 'Announcement', meta: { title: 'First Quarter Examinations, Oct 26–30' } } });

    /* ------------------------------ Elections (M16) ------------------------------ */

    const elections = await seedElections(tx, {
      campusId: catholic.id,
      creatorId: registrar.id,
      officerId: faculty.id,
      students: {
        maria: { personId: maria.personId, userId: mariaUser.id, label: 'Maria Santos', levelType: 'JHS', gradeLevel: 'G7', program: '' },
        juan: { personId: juan.personId, userId: juanUser.id, label: 'Juan Dela Cruz', levelType: 'SHS', gradeLevel: 'G11', program: 'STEM' },
        angel: { personId: angel.personId, userId: angelUser.id, label: 'Angel Reyes', levelType: 'COLLEGE', gradeLevel: '1st Year', program: 'BSIT' },
        bianca: { personId: bianca.personId, userId: null, label: 'Bianca Torres', levelType: 'JHS', gradeLevel: 'G7', program: '' },
      },
      staff: {
        faculty: { userId: faculty.id, label: 'Liwayway Cruz' },
        faculty2: { userId: faculty2.id, label: 'Rafael Lim' },
      },
    });
    console.log(`  Elections seeded: OPEN=${elections.open} PUBLISHED=${elections.published} DRAFT=${elections.draft}`);

    /* ------------------------------ Academic tasks (M17) ------------------------------ */

    const tasks = await seedTasks(tx, {
      campusId: catholic.id,
      facultyId: faculty.id,
      loads: { matG7: loadMatG7.id, sciG7: loadSciG7.id, precal: loadPrecal.id },
      students: {
        maria: { studentId: maria.id, enrollmentId: enrMaria.id, userId: mariaUser.id, label: 'Maria Santos' },
        juan: { studentId: juan.id, enrollmentId: enrJuan.id, userId: juanUser.id, label: 'Juan Dela Cruz' },
        bianca: { studentId: bianca.id, enrollmentId: enrBianca.id, userId: null, label: 'Bianca Torres' },
      },
    });
    console.log(
      `  Tasks seeded: ASSIGNMENT=${tasks.assignment} QUIZ=${tasks.quiz} ACTIVITY=${tasks.activity} DRAFT=${tasks.draft} OPEN=${tasks.open}`,
    );

    /* --------------------------- Attendance 2.0 (Phase 2) --------------------------- */

    const attendance = await seedAttendanceLive(tx, {
      campusId: catholic.id,
      openerId: faculty.id,
      openLoad: { id: loadMatG7.id, sectionId: g7A.id, subjectId: subj['MAT-G7'].id },
      closedLoad: { id: loadSciG7.id, sectionId: g7A.id, subjectId: subj['SCI-G7'].id },
      onTime: { studentId: maria.id, enrollmentId: enrMaria.id, lrn: '136501234567' },
      late: { studentId: bianca.id, enrollmentId: enrBianca.id, lrn: '136501234570' },
      elsewhere: { studentId: juan.id, enrollmentId: enrJuan.id, lrn: '136501234568' },
      staff: { userId: faculty.id, employeeNo: 'HRM-1005', workSchedule: TEACHING_WEEK },
    });
    console.log(
      `  Attendance seeded: OPEN session=${attendance.open} (today, MAT-G7 — Maria in/out, Bianca late, plus duplicate/wrong-section/unknown refusals and a staff gate scan); CLOSED session=${attendance.closed}`,
    );

    /* ------------------------------ Admissions (M4) ------------------------------ */

    const admissions = await seedAdmissions(tx, {
      campusId: catholic.id,
      levelTypes: ['JHS', 'SHS', 'COLLEGE'] as AcademicLevelType[],
      name: 'SY 2027–2028 Admissions',
      blurb:
        'Applications for School Year 2027–2028 are open. Save your answers as you go — nothing is submitted until you press the last button.',
      submissionCap: 500,
      academicYearId: ay.id,
      catholic: true,
    });
    console.log(
      `  Admissions seeded: OPEN window (code HRMAIN) with ${admissions.requirements} requirement rows, SF10 as SCHOOL_REQUESTS — no upload slot (DO 54, s. 2016)`,
    );
  });

  /* ------------------- hr-north (non-Catholic, M11 OFF) ------------------- */

  await withTenant(north.id, async (tx) => {
    await wipeCampus(tx, north.id, DEMO_PERSON_EMAILS['hr-north']);

    const ay = await tx.academicYear.create({
      data: { campusId: north.id, code: '2026-2027', startsAt: day('2026-06-01'), endsAt: day('2027-03-31') },
    });
    const q1 = await tx.term.create({
      data: { campusId: north.id, academicYearId: ay.id, type: TermType.QUARTER, code: 'Q1', startsAt: day('2026-06-01'), endsAt: day('2026-08-14') },
    });
    const g7k = await tx.section.create({
      data: { campusId: north.id, academicYearId: ay.id, name: 'Kalachuchi', gradeLevel: 'G7', levelType: AcademicLevelType.JHS },
    });
    const mat = await tx.subject.create({
      data: { campusId: north.id, code: 'MAT-G7', name: 'Mathematics 7', levelType: AcademicLevelType.JHS, gradeLevel: 'G7' },
    });
    await tx.sectionSubject.create({
      data: { campusId: north.id, sectionId: g7k.id, subjectId: mat.id, termId: q1.id, schedule: [{ day: 'MTH', start: '07:30', end: '08:30', room: 'Rm 4' }] },
    });

    const pedroUser = await prisma.user.findUniqueOrThrow({ where: { email: 'pedro@aass.local' } });
    const person = await tx.person.create({ data: { firstName: 'Pedro', lastName: 'Ramos', email: 'pedro@aass.local' } });
    const pedro = await tx.student.create({ data: { personId: person.id, campusId: north.id, lrn: '136601234570', userId: pedroUser.id } });
    const enr = await tx.enrollment.create({ data: { campusId: north.id, studentId: pedro.id, sectionId: g7k.id, academicYearId: ay.id, status: EnrollmentStatus.ENROLLED } });
    const load = await tx.sectionSubject.findFirstOrThrow({ where: { campusId: north.id, sectionId: g7k.id } });
    await tx.attendanceRecord.create({
      data: { campusId: north.id, enrollmentId: enr.id, subjectId: mat.id, loadId: load.id, date: day('2026-10-05'), status: AttendanceStatus.PRESENT },
    });

    const tuition = await tx.feeItem.create({ data: { campusId: north.id, name: 'Tuition — Grade 7', amount: 22000, category: FeeCategory.TUITION, gradeLevel: 'G7' } });
    const misc = await tx.feeItem.create({ data: { campusId: north.id, name: 'Miscellaneous Fee', amount: 3000, category: FeeCategory.MISC } });
    const asPedro = await tx.assessment.create({
      data: { campusId: north.id, studentId: pedro.id, academicYearId: ay.id, total: 25000, items: { create: [{ feeItemId: tuition.id, name: tuition.name, amount: 22000 }, { feeItemId: misc.id, name: misc.name, amount: 3000 }] } },
    });

    const northadmin = await prisma.user.findUniqueOrThrow({ where: { email: 'northadmin@aass.local' } });

    // I6 — Pedro's ledger: one CONFIRMED, one PENDING, so hr-north's collection
    // figure carries the pending-money case the finance desk chases and the
    // network dashboard (H8) does not read as an all-or-nothing campus.
    await tx.payment.create({
      data: { campusId: north.id, studentId: pedro.id, assessmentId: asPedro.id, amount: 10000, method: PaymentMethod.GCASH, reference: 'GX-70101', orNumber: '2026-1001', status: PaymentStatus.CONFIRMED, receivedById: northadmin.id, paidAt: new Date('2026-08-12T09:40:00'), note: 'Down payment' },
    });
    await tx.payment.create({
      data: { campusId: north.id, studentId: pedro.id, assessmentId: asPedro.id, amount: 5000, method: PaymentMethod.BANK_TRANSFER, reference: 'BDO-45210', orNumber: '2026-1002', status: PaymentStatus.PENDING, receivedById: northadmin.id, paidAt: new Date('2026-10-05T15:10:00'), note: 'Awaiting bank confirmation' },
    });

    await tx.announcement.create({
      data: { campusId: north.id, authorId: northadmin.id, title: 'PTA General Assembly — Oct 18', body: 'All parents and guardians are invited to the PTA General Assembly on October 18, 8:00 AM at the school gymnasium.', audience: ['ALL'], pinned: true },
    });

    /* ------------------------------ Admissions (M4) ------------------------------ */

    // hr-north is not Catholic, so the baptismal / religious-affiliation rows
    // are absent — the checklist is per campus, exactly as docs/08 §2.6 says.
    const admissions = await seedAdmissions(tx, {
      campusId: north.id,
      levelTypes: ['JHS', 'SHS'] as AcademicLevelType[],
      name: 'SY 2027–2028 Admissions (North)',
      blurb:
        'Applications for School Year 2027–2028 at HR North are open. The form is the same one families use at the main campus.',
      submissionCap: null,
      academicYearId: ay.id,
      catholic: false,
    });
    console.log(
      `  Admissions seeded: OPEN window (code HRNORTH) with ${admissions.requirements} requirement rows (non-Catholic checklist)`,
    );
  });

  /* ------------------------- Network-wide (all tenants) ------------------------ */

  // Wipe + publish network announcement (campusId NULL — visible to every tenant)
  await prisma.announcement.deleteMany({ where: { campusId: null } });
  await prisma.announcement.create({
    data: { campusId: null, authorId: superadmin.id, title: 'Welcome to AASS, SY 2026–2027', body: 'Welcome to the Automated Advance School System. This network-wide notice is visible to every campus. Sign in with your role account to explore your portal.', audience: ['ALL'], pinned: true },
  });
  await prisma.auditLog.deleteMany({ where: { campusId: null } });
  await prisma.auditLog.create({
    data: { campusId: null, userId: superadmin.id, actorName: 'Network Super Admin', action: 'announcement.published', entity: 'Announcement', meta: { scope: 'network' } },
  });

  console.log('Seed complete.');
  console.log('  Password for every account: ChangeMe_123');
  console.log('  hr-main (Catholic, M11 ON): campusadmin@ registrar@ principal@ dean@ faculty@ faculty2@ accounting@ ffc@ maria@ juan@ angel@ parent@ parent2@ — all @aass.local');
  console.log('  hr-north (non-Catholic, M11 OFF): northadmin@ pedro@ — @aass.local');
  console.log('  Network: superadmin@ hr@ — @aass.local');
  console.log('  Materials (S22) — post on /faculty/tasks (pick one class) as faculty@;');
  console.log('    read the course pages as maria@ under Tasks. Every state is seeded:');
  console.log('    visible now, scheduled for next week, and archived (Math 7).');
  console.log('  Elections (hr-main) — vote as maria@ / juan@ / angel@ / faculty@;');
  console.log('    administer as registrar@ (campus) or faculty@ (officer of one election only).');
  console.log('  Admissions (M4) — /apply with campus code HRMAIN (hr-main) or HRNORTH (hr-north);');
  console.log('    the registrar desk at /registrar/admissions can rotate either code in one click.');
  console.log('  Rebuild v2 demo data (I6): hr-main now has 8 learners (Carlo = grade at-risk, Bea = attendance at-risk),');
  console.log('    a REFUNDED receipt (OR 2026-0004), and 3 excuse letters — APPROVED (Bea, flips her sick-day marks to EXCUSED),');
  console.log('    PENDING (Juan), REJECTED (Maria, with note); hr-north has Pedro CONFIRMED + PENDING payments.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
