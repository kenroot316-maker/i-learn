import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AttendanceMode,
  AttendanceStatus,
  EnrollmentStatus,
  Prisma,
  ScanKind,
  ScanResult,
  SessionStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { scheduleEntries, today } from '../academic/academic.util';
import { RegisterCardDto, ScanDto, StaffScanDto } from './attendance.dto';
import { ScanWindow, dedupKeyFor, judgeScan, windowFor } from './attendance-scan.util';

type Tx = Prisma.TransactionClient;

/** Where a scan happened — enough for the kiosk to label its confirmation. */
interface ScanBase {
  sessionId: string | null;
  sectionName: string | null;
  subjectCode: string | null;
}

/** Who a read of an ID resolved to, before any decision is made about it. */
type Resolved =
  | { kind: 'student'; studentId: string; name: string; lrn: string | null }
  | {
      kind: 'staff';
      userId: string;
      name: string;
      employeeNo: string | null;
      workSchedule: Prisma.JsonValue | null;
    };

/** Display identity carried into the reply. */
interface ReplyPerson {
  kind: 'student' | 'staff';
  name: string;
  reference: string | null;
}

interface LedgerEntry {
  sessionId: string | null;
  kind: ScanKind;
  idValue: string;
  result: ScanResult;
  deviceLabel?: string;
  scannedById: string;
  scannedAt: Date;
  studentId?: string | null;
  staffUserId?: string | null;
  dedupKey?: string | null;
}

const RESULT_MESSAGES: Record<ScanResult, string> = {
  ACCEPTED: 'Recorded',
  DUPLICATE: 'Already scanned',
  UNKNOWN: 'ID not recognised',
  NOT_ENROLLED: 'Not enrolled',
  WRONG_SECTION: 'Not in this class',
  TOO_EARLY: 'Too early',
  CLOSED: 'Session closed',
};

/**
 * Raised when a scan loses the dedup race to another station reading the same
 * badge in the same instant.
 *
 * It is thrown *out* of the transaction rather than handled inside it, because
 * a failed statement aborts a PostgreSQL transaction: catching P2002 and then
 * writing the refusal row would fail with "transaction is already aborted".
 * The caller catches this one level up and records the refusal in a fresh
 * transaction.
 */
class DedupRaceLost extends Error {
  constructor(readonly payload: LedgerEntry & { base: ScanBase; person: ReplyPerson }) {
    super('DUPLICATE');
    this.name = 'DedupRaceLost';
  }
}

/**
 * Phase 2 — the scan station.
 *
 * Two things this service deliberately does NOT do:
 *
 *  1. It does not check that the caller owns the class. Manning a station is
 *     not the same act as taking your own class's attendance — a prefect, a
 *     registrar or a guard may hold the scanner while the teacher is teaching.
 *     That question is asked once, when the session is OPENED (see
 *     attendance-sessions.service.ts), and an open session is a standing
 *     invitation to scan into it.
 *  2. It does not write an AuditLog row per scan. The AttendanceScan table IS
 *     the audit trail here: append-only, keeping refusals as well as
 *     acceptances, carrying the raw ID that was read. A second AuditLog row per
 *     scan would duplicate that at roughly ten times the volume, on the hottest
 *     path in the system. Session open/close and manual edits ARE audited.
 */
@Injectable()
export class AttendanceScansService {
  constructor(private readonly prisma: PrismaService) {}

  /* ------------------------------- NFC cards -------------------------------- */
  /*
   * The physical ID-card registry behind native NFC gate scanning (the
   * Android app reads the card's hardware UID; browsers cannot reach NFC).
   * Deliberately a LOOKUP layer only: resolve maps a UID onto a student and
   * the caller submits it through the existing scan pipeline, so dedup,
   * scan-windows, feature-flags and audit remain the single writers of
   * attendance. cardUid is normalized uppercase on both write and read.
   * Ported verbatim from the legacy attendance-scans.service.ts (item #14,
   * C14) — same routes, same shapes, same honesty rules.
   */

  /**
   * POST /attendance/cards — register or re-issue a card onto a student.
   * Re-registering the same UID moves it to the new student (lost-card flow).
   */
  async registerCard(campusId: string, dto: RegisterCardDto) {
    const cardUid = dto.cardUid.toUpperCase();
    return withTenant(this.prisma, campusId, (tx) =>
      tx.idCard.upsert({
        where: { campusId_cardUid: { campusId, cardUid } },
        create: {
          campusId,
          cardUid,
          studentId: dto.studentId,
          label: dto.label ?? null,
        },
        update: { studentId: dto.studentId, label: dto.label ?? null, active: true },
        select: { id: true, cardUid: true, studentId: true, label: true, active: true },
      }),
    );
  }

  /** DELETE /attendance/cards/:id — revoke a lost card (the gate stops resolving it). */
  async revokeCard(campusId: string, id: string) {
    const result = await withTenant(this.prisma, campusId, (tx) =>
      tx.idCard.updateMany({ where: { id, campusId }, data: { active: false } }),
    );
    if (result.count === 0) throw new NotFoundException('Card not found');
    return { revoked: result.count };
  }

  /** GET /attendance/cards?query= — the registry, newest first, names joined. */
  async listCards(campusId: string, query?: string) {
    return withTenant(this.prisma, campusId, (tx) =>
      tx.idCard.findMany({
        where: query
          ? {
              OR: [
                { cardUid: { contains: query, mode: 'insensitive' } },
                { student: { person: { firstName: { contains: query, mode: 'insensitive' } } } },
                { student: { person: { lastName: { contains: query, mode: 'insensitive' } } } },
              ],
            }
          : undefined,
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          cardUid: true,
          label: true,
          active: true,
          createdAt: true,
          studentId: true,
          student: { select: { person: { select: { firstName: true, lastName: true } } } },
        },
      }),
    );
  }

  /**
   * GET /attendance/cards/resolve/:cardUid — the gate lookup the native
   * scanner calls after reading a card. Returns the identifiers the existing
   * scan submission already accepts (studentName for the confirmation flash,
   * lrn as the idValue). Unknown/revoked = 404, same honesty as the web.
   */
  async resolveCard(campusId: string, cardUid: string) {
    const card = await withTenant(this.prisma, campusId, (tx) =>
      tx.idCard.findFirst({
        where: { cardUid: cardUid.toUpperCase(), campusId, active: true },
        select: {
          id: true,
          studentId: true,
          label: true,
          student: {
            select: { person: { select: { firstName: true, lastName: true } }, lrn: true },
          },
        },
      }),
    );
    if (!card) throw new NotFoundException('Unknown card');
    return {
      cardId: card.id,
      studentId: card.studentId,
      studentName: `${card.student.person.firstName} ${card.student.person.lastName}`.trim(),
      lrn: card.student.lrn,
      label: card.label ?? null,
    };
  }

  /* ------------------------------ student + staff --------------------------- */

  /** POST /attendance/scan — one read of an ID at a station. */
  async scan(campusId: string, dto: ScanDto, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    try {
      return await withTenant(this.prisma, campusId, async (tx) => {
        const session = await tx.attendanceSession.findUnique({
          where: { id: dto.sessionId },
          include: {
            section: { select: { id: true, name: true } },
            load: { select: { subjectId: true, subject: { select: { code: true } } } },
          },
        });
        if (!session) throw new NotFoundException('Attendance session not found');

        const scannedAt = new Date();
        const kind = dto.kind === 'IN' ? ScanKind.IN : ScanKind.OUT;
        const base: ScanBase = {
          sessionId: session.id,
          sectionName: session.section.name,
          subjectCode: session.load?.subject.code ?? null,
        };
        const common = {
          sessionId: session.id,
          kind,
          deviceLabel: dto.deviceLabel,
          scannedById: caller.sub,
          scannedAt,
        };

        // A closed session is a real answer, not an error: the operator needs
        // to see why the badge was refused, and the refusal belongs in the ledger.
        if (session.status === SessionStatus.CLOSED) {
          return this.refuse(tx, campusId, ScanResult.CLOSED, base, common, dto.idValue, {});
        }

        const person = await this.resolveId(tx, dto.idValue);
        if (!person) {
          return this.refuse(tx, campusId, ScanResult.UNKNOWN, base, common, dto.idValue, {});
        }

        // A staff badge at a class station: no enrollment to check, so it
        // writes staff attendance against the same session window.
        if (person.kind === 'staff') {
          return this.applyStaff(tx, campusId, caller, {
            person,
            kind,
            scannedAt,
            window: { startsAt: session.startsAt, endsAt: session.endsAt },
            graceMinutes: session.graceMinutes,
            sessionId: session.id,
            idValue: dto.idValue,
            deviceLabel: dto.deviceLabel,
            base,
          });
        }

        /* ------------------------------ student ------------------------------ */

        const replyPerson: ReplyPerson = {
          kind: 'student',
          name: person.name,
          reference: person.lrn,
        };

        const enrollment = await tx.enrollment.findFirst({
          where: {
            studentId: person.studentId,
            sectionId: session.sectionId,
            status: EnrollmentStatus.ENROLLED,
          },
          select: { id: true },
        });
        if (!enrollment) {
          // Distinguish "on no roster at all" from "on a roster, just not this
          // one" — the operator's next move differs in each case.
          const elsewhere = await tx.enrollment.findFirst({
            where: { studentId: person.studentId, status: EnrollmentStatus.ENROLLED },
            select: { id: true },
          });
          const result = elsewhere ? ScanResult.WRONG_SECTION : ScanResult.NOT_ENROLLED;
          return this.refuse(tx, campusId, result, base, common, dto.idValue, {
            studentId: person.studentId,
            person: replyPerson,
          });
        }

        const judgement = judgeScan(
          scannedAt,
          { startsAt: session.startsAt, endsAt: session.endsAt },
          { graceMinutes: session.graceMinutes },
        );

        // Read too far before the bell: recorded so the operator sees the badge
        // was read, but it does not become a mark.
        if (judgement.tooEarly) {
          return this.refuse(tx, campusId, ScanResult.TOO_EARLY, base, common, dto.idValue, {
            studentId: person.studentId,
            person: replyPerson,
          });
        }

        // The common duplicate: the same badge read twice, sequentially. The
        // check is a plain read, so the refusal row below is safe to write.
        const dedupKey = dedupKeyFor(session.id, person.studentId, kind);
        const already = await tx.attendanceScan.findUnique({
          where: { dedupKey },
          select: { id: true },
        });
        if (already) {
          return this.refuse(tx, campusId, ScanResult.DUPLICATE, base, common, dto.idValue, {
            studentId: person.studentId,
            person: replyPerson,
          });
        }

        // Claim the key BEFORE applying, so a lost race can never double-apply.
        const entry = await this.claim(
          tx,
          campusId,
          {
            ...common,
            idValue: dto.idValue,
            result: ScanResult.ACCEPTED,
            studentId: person.studentId,
            dedupKey,
          },
          { base, person: replyPerson },
        );

        const record = await this.applyStudentRecord(tx, {
          campusId,
          enrollmentId: enrollment.id,
          session,
          kind,
          scannedAt,
          status: judgement.status,
          minutesLate: judgement.minutesLate,
          recordedById: caller.sub,
        });

        return this.reply(entry.result, base, {
          scannedAt,
          kind,
          entry,
          person: replyPerson,
          mark: {
            status: record.status,
            minutesLate: record.minutesLate,
            timeIn: record.timeIn,
            timeOut: record.timeOut,
          },
        });
      });
    } catch (error) {
      return this.recoverLostRace(campusId, caller, error);
    }
  }

  /* ---------------------------------- staff --------------------------------- */

  /** POST /attendance/staff/scan — a staff member at a gate, with no session. */
  async staffScan(campusId: string, dto: StaffScanDto, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    const base: ScanBase = { sessionId: null, sectionName: null, subjectCode: null };
    try {
      return await withTenant(this.prisma, campusId, async (tx) => {
        const scannedAt = new Date();
        const kind = dto.kind === 'IN' ? ScanKind.IN : ScanKind.OUT;
        const idValue = dto.idValue ?? caller.sub;

        const person = dto.idValue
          ? await this.resolveId(tx, dto.idValue)
          : await this.resolveSelf(tx, caller.sub);

        // A learner's LRN reaching the staff gate is not a staff badge, so it
        // is UNKNOWN here — the student station is the right place for it.
        if (!person || person.kind !== 'staff') {
          return this.refuse(
            tx,
            campusId,
            ScanResult.UNKNOWN,
            base,
            { sessionId: null, kind, deviceLabel: dto.deviceLabel, scannedById: caller.sub, scannedAt },
            idValue,
            {},
          );
        }

        return this.applyStaff(tx, campusId, caller, {
          person,
          kind,
          scannedAt,
          window: windowFor(today(), scheduleEntries(person.workSchedule)),
          graceMinutes: 15,
          sessionId: null,
          idValue,
          deviceLabel: dto.deviceLabel,
          base,
        });
      });
    } catch (error) {
      return this.recoverLostRace(campusId, caller, error);
    }
  }

  /* ------------------------------- recent scans ----------------------------- */

  /** The kiosk's own ticker: the last N reads on this campus, newest first. */
  async recent(campusId: string, limit = 10) {
    await assertFeatureEnabled(this.prisma, campusId, 'attendance.idScan');
    return withTenant(this.prisma, campusId, async (tx) => {
      const scans = await tx.attendanceScan.findMany({
        include: {
          student: { include: { person: true } },
          staffUser: { select: { id: true, name: true } },
          session: { include: { section: { select: { name: true } } } },
        },
        orderBy: { scannedAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 50),
      });
      return {
        scans: scans.map((scan) => ({
          id: scan.id,
          result: scan.result,
          kind: scan.kind,
          idValue: scan.idValue,
          scannedAt: scan.scannedAt,
          personName: scan.student
            ? `${scan.student.person.firstName} ${scan.student.person.lastName}`.trim()
            : scan.staffUser?.name ?? null,
          sectionName: scan.session?.section.name ?? null,
        })),
      };
    });
  }

  /* --------------------------------- helpers -------------------------------- */

  /**
   * A refusal: one ledger row and one reply. Nothing is applied.
   *
   * The dedup key is deliberately NOT claimed by a refusal — the key means
   * "this event was applied", and a refusal must not be able to block a later
   * legitimate scan of the same badge.
   */
  private async refuse(
    tx: Tx,
    campusId: string,
    result: ScanResult,
    base: ScanBase,
    common: { sessionId: string | null; kind: ScanKind; deviceLabel?: string; scannedById: string; scannedAt: Date },
    idValue: string,
    extra: { studentId?: string | null; staffUserId?: string | null; person?: ReplyPerson },
  ) {
    const entry = await this.claim(
      tx,
      campusId,
      {
        ...common,
        idValue,
        result,
        studentId: extra.studentId ?? null,
        staffUserId: extra.staffUserId ?? null,
        dedupKey: null,
      },
      { base, person: extra.person },
    );
    return this.reply(entry.result, base, {
      scannedAt: common.scannedAt,
      kind: common.kind,
      entry,
      person: extra.person,
    });
  }

  /**
   * Append to the ledger, claiming the dedup key if one is given.
   *
   * This is the atomic half of "one scan, once": the `@unique` on `dedupKey`
   * decides, so two stations reading the same badge in the same instant cannot
   * both apply. The loser leaves the transaction as DedupRaceLost, carrying the
   * context its caller already holds so the recovery path can still name the
   * person and the class.
   */
  private async claim(
    tx: Tx,
    campusId: string,
    entry: LedgerEntry,
    context?: { base: ScanBase; person?: ReplyPerson },
  ) {
    try {
      return await tx.attendanceScan.create({
        data: {
          campusId,
          sessionId: entry.sessionId,
          studentId: entry.studentId ?? null,
          staffUserId: entry.staffUserId ?? null,
          kind: entry.kind,
          idValue: entry.idValue,
          result: entry.result,
          scannedById: entry.scannedById,
          deviceLabel: entry.deviceLabel ?? null,
          scannedAt: entry.scannedAt,
          dedupKey: entry.dedupKey ?? null,
        },
        select: { id: true, result: true },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DedupRaceLost({
          ...entry,
          dedupKey: null,
          result: ScanResult.DUPLICATE,
          base: context?.base ?? {
            sessionId: entry.sessionId,
            sectionName: null,
            subjectCode: null,
          },
          person: context?.person ?? { kind: 'student', name: '', reference: null },
        });
      }
      throw error;
    }
  }

  /**
   * The lost-race path, one level above the aborted transaction: record the
   * refusal in a fresh one and answer DUPLICATE. The original ACCEPTED row —
   * written by whichever station won — is already in the ledger, so the event
   * is not lost; this only adds the second read.
   */
  private async recoverLostRace(campusId: string, caller: AuthUser, error: unknown) {
    if (!(error instanceof DedupRaceLost)) throw error;
    const { base, person, ...entry } = error.payload;
    const saved = await withTenant(this.prisma, campusId, (tx) =>
      this.claim(tx, campusId, { ...entry, scannedById: caller.sub, dedupKey: null }),
    );
    return this.reply(saved.result, base, {
      scannedAt: entry.scannedAt,
      kind: entry.kind,
      entry: saved,
      // An empty name would mean the context was somehow not attached; showing
      // no person is better than showing a blank one.
      person: person.name ? person : undefined,
    });
  }

  /**
   * LRN → student, or employeeNo → staff. Both columns are unique, so the first
   * hit is the only hit. Returns null for an ID matching nobody, which the
   * caller records as UNKNOWN rather than treating as an error.
   */
  private async resolveId(tx: Tx, idValue: string): Promise<Resolved | null> {
    const value = idValue.trim();
    if (!value) return null;

    const student = await tx.student.findFirst({
      where: { lrn: value },
      include: { person: { select: { firstName: true, lastName: true } } },
    });
    if (student) {
      return {
        kind: 'student',
        studentId: student.id,
        name: `${student.person.firstName} ${student.person.lastName}`.trim(),
        lrn: student.lrn,
      };
    }

    const user = await tx.user.findFirst({
      where: { employeeNo: value },
      select: { id: true, name: true, employeeNo: true, workSchedule: true },
    });
    if (user) {
      return {
        kind: 'staff',
        userId: user.id,
        name: user.name,
        employeeNo: user.employeeNo,
        workSchedule: user.workSchedule ?? null,
      };
    }
    return null;
  }

  private async resolveSelf(tx: Tx, userId: string): Promise<Resolved | null> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, employeeNo: true, workSchedule: true },
    });
    if (!user) return null;
    return {
      kind: 'staff',
      userId: user.id,
      name: user.name,
      employeeNo: user.employeeNo,
      workSchedule: user.workSchedule ?? null,
    };
  }

  /**
   * Write the learner's mark. Reads first, then an explicit update or create.
   *
   * Never `upsert`: `AttendanceRecord`'s unique spans a NULLABLE `loadId`, and
   * Postgres treats NULLs as distinct, so the generated ON CONFLICT clause can
   * never match a homeroom row. This is the same discipline the manual sheet
   * already follows (see the note at the top of attendance.service.ts).
   */
  private async applyStudentRecord(
    tx: Tx,
    input: {
      campusId: string;
      enrollmentId: string;
      session: {
        id: string;
        loadId: string | null;
        date: Date;
        load: { subjectId: string } | null;
      };
      kind: ScanKind;
      scannedAt: Date;
      status: AttendanceStatus;
      minutesLate: number | null;
      recordedById: string;
    },
  ) {
    const subjectId = input.session.load?.subjectId ?? null;
    const select = { status: true, minutesLate: true, timeIn: true, timeOut: true } as const;

    const existing = await tx.attendanceRecord.findFirst({
      where: {
        enrollmentId: input.enrollmentId,
        loadId: input.session.loadId,
        subjectId,
        date: input.session.date,
      },
      select: { id: true, timeIn: true, timeOut: true },
    });

    if (!existing) {
      return tx.attendanceRecord.create({
        data: {
          campusId: input.campusId,
          enrollmentId: input.enrollmentId,
          loadId: input.session.loadId,
          subjectId,
          date: input.session.date,
          status: input.status,
          minutesLate: input.minutesLate,
          timeIn: input.kind === ScanKind.IN ? input.scannedAt : null,
          timeOut: input.kind === ScanKind.OUT ? input.scannedAt : null,
          source: AttendanceMode.SCAN,
          sessionId: input.session.id,
          recordedById: input.recordedById,
        },
        select,
      });
    }

    // A scan outranks a manual mark: it is evidence of presence at an instant,
    // where a tick on a sheet is a person's recollection — so an IN overwrites
    // the status a teacher set, including an ABSENT one.
    const data: Prisma.AttendanceRecordUpdateInput = {
      source: AttendanceMode.SCAN,
      session: { connect: { id: input.session.id } },
    };
    if (input.kind === ScanKind.IN) {
      data.timeIn = existing.timeIn ?? input.scannedAt;
      data.status = input.status;
      data.minutesLate = input.minutesLate;
      data.recordedBy = { connect: { id: input.recordedById } };
    } else {
      data.timeOut = existing.timeOut ?? input.scannedAt;
      // An OUT with no prior IN still says the learner was here.
      if (!existing.timeIn) {
        data.status = input.status;
        data.minutesLate = input.minutesLate;
      }
    }

    return tx.attendanceRecord.update({ where: { id: existing.id }, data, select });
  }

  /**
   * Staff attendance. Same scan path, different table — staff are not
   * enrollments, so writing a synthetic Enrollment row would corrupt every
   * roster, SF2 count and gradebook that reads the real ones.
   */
  private async applyStaff(
    tx: Tx,
    campusId: string,
    caller: AuthUser,
    input: {
      person: Extract<Resolved, { kind: 'staff' }>;
      kind: ScanKind;
      scannedAt: Date;
      window: ScanWindow;
      graceMinutes: number;
      sessionId: string | null;
      idValue: string;
      deviceLabel?: string;
      base: ScanBase;
    },
  ) {
    const person: ReplyPerson = {
      kind: 'staff',
      name: input.person.name,
      reference: input.person.employeeNo,
    };
    const common = {
      sessionId: input.sessionId,
      kind: input.kind,
      deviceLabel: input.deviceLabel,
      scannedById: caller.sub,
      scannedAt: input.scannedAt,
    };

    const dedupKey = dedupKeyFor(input.sessionId, input.person.userId, input.kind);
    const already = await tx.attendanceScan.findUnique({
      where: { dedupKey },
      select: { id: true },
    });
    if (already) {
      return this.refuse(tx, campusId, ScanResult.DUPLICATE, input.base, common, input.idValue, {
        staffUserId: input.person.userId,
        person,
      });
    }

    const judgement = judgeScan(input.scannedAt, input.window, {
      graceMinutes: input.graceMinutes,
    });
    const date = today();
    const select = { status: true, minutesLate: true, timeIn: true, timeOut: true } as const;

    const existing = await tx.staffAttendance.findFirst({
      where: { userId: input.person.userId, date },
      select: { id: true, timeIn: true },
    });

    // Claim before applying, exactly as the student path does.
    const entry = await this.claim(
      tx,
      campusId,
      {
        ...common,
        idValue: input.idValue,
        result: ScanResult.ACCEPTED,
        staffUserId: input.person.userId,
        dedupKey,
      },
      { base: input.base, person },
    );

    const mark = existing
      ? await tx.staffAttendance.update({
          where: { id: existing.id },
          data: {
            method: AttendanceMode.SCAN,
            ...(input.kind === ScanKind.IN
              ? {
                  timeIn: existing.timeIn ?? input.scannedAt,
                  status: judgement.status,
                  minutesLate: judgement.minutesLate,
                }
              : {
                  timeOut: input.scannedAt,
                  ...(existing.timeIn
                    ? {}
                    : { status: judgement.status, minutesLate: judgement.minutesLate }),
                }),
          },
          select,
        })
      : await tx.staffAttendance.create({
          data: {
            campusId,
            userId: input.person.userId,
            date,
            status: judgement.status,
            minutesLate: judgement.minutesLate,
            timeIn: input.kind === ScanKind.IN ? input.scannedAt : null,
            timeOut: input.kind === ScanKind.OUT ? input.scannedAt : null,
            method: AttendanceMode.SCAN,
            recordedById: caller.sub,
          },
          select,
        });

    return this.reply(entry.result, input.base, {
      scannedAt: input.scannedAt,
      kind: input.kind,
      entry,
      person,
      mark,
    });
  }

  /**
   * One shape for every outcome, so the kiosk renders the same object whether
   * the scan was accepted or refused and only the tone changes. `applied` is
   * the field the UI keys off — a refusal is a normal answer, not an error.
   */
  private reply(
    result: ScanResult,
    base: ScanBase,
    extra: {
      scannedAt: Date;
      kind: ScanKind;
      entry: { id: string; result: ScanResult };
      person?: ReplyPerson;
      mark?: {
        status: AttendanceStatus;
        minutesLate: number | null;
        timeIn: Date | null;
        timeOut: Date | null;
      };
    },
  ) {
    return {
      result,
      applied: result === ScanResult.ACCEPTED,
      message: RESULT_MESSAGES[result],
      scannedAt: extra.scannedAt,
      kind: extra.kind,
      scanId: extra.entry.id || null,
      person: extra.person ?? null,
      mark: extra.mark ?? null,
      session: base,
    };
  }
}

/** Prisma's unique-constraint violation, however the driver spells it. */
function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
