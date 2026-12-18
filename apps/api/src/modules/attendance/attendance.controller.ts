import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { isoDay, today } from '../academic/academic.util';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  MarkAttendanceDto,
  OpenSessionDto,
  RegisterCardDto,
  RosterQueryDto,
  ScanDto,
  ScanLogQueryDto,
  SessionQueryDto,
  Sf2QueryDto,
  StaffScanDto,
  SummaryQueryDto,
} from './attendance.dto';
import { AttendanceService } from './attendance.service';
import { AttendanceSessionsService } from './attendance-sessions.service';
import { AttendanceScansService } from './attendance-scans.service';

/** Faculty take their own classes; registrar and leadership may read/write all. */
const ATTENDANCE_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
];
const ATTENDANCE_WRITE: Role[] = ATTENDANCE_READ;
/**
 * Who may hold a scanner. Deliberately broader than "owns this class": manning
 * a station is not taking your own attendance, and a learner or a parent is
 * deliberately excluded — otherwise a student account could mark a teacher
 * present at the gate.
 */
const ATTENDANCE_SCAN: Role[] = ATTENDANCE_WRITE;

/**
 * Who may read the *whole campus's* staff attendance.
 *
 * Narrower than `ATTENDANCE_READ` on purpose: a teacher reads their own record
 * through `staff/me` and has no business reading the rest of the faculty's. This
 * is the principal's and the registrar's view.
 */
const ATTENDANCE_OVERSIGHT: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];

/**
 * M5/M7 attendance — faculty sheet, homeroom sheet, per-learner summary and
 * DepEd SF2. Tenant-scoped through withTenant(); a FACULTY caller is further
 * limited to their own load (or advised section) inside the service.
 *
 * Phase 2 adds the scan station: roll-call sessions, the scan hot path, the
 * ledger, and staff attendance. Opening a session carries the same ownership
 * rule as the sheet; scanning into an already-open one does not, on purpose.
 * The NFC ID-card registry (item #14, C14) rides the same rings as the legacy
 * module: reads ATTENDANCE_READ, the gate resolve ATTENDANCE_SCAN, and
 * issue/revoke ATTENDANCE_OVERSIGHT (create/delete symmetry).
 */
@Controller('attendance')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly sessions: AttendanceSessionsService,
    private readonly scans: AttendanceScansService,
  ) {}

  /* ------------------------------- M5/M7 sheets ------------------------------ */

  /** Roster for a load (or homeroom section) on a date, with marks already made. */
  @Get('roster')
  @Roles(...ATTENDANCE_READ)
  roster(@Query() query: RosterQueryDto, @Req() req: { user: AuthUser }) {
    return this.attendance.roster(requireTenantCampusId(), query, req.user);
  }

  /** One save of the whole class for one date. */
  @Post('mark')
  @Roles(...ATTENDANCE_WRITE)
  mark(@Body() dto: MarkAttendanceDto, @Req() req: { user: AuthUser }) {
    return this.attendance.mark(requireTenantCampusId(), dto, req.user);
  }

  /** Per-learner attendance totals for a load or section. */
  @Get('summary')
  @Roles(...ATTENDANCE_READ)
  summary(@Query() query: SummaryQueryDto, @Req() req: { user: AuthUser }) {
    return this.attendance.summary(requireTenantCampusId(), query, req.user);
  }

  /** DepEd SF2 — Daily Attendance Report of Learners (section × month). */
  @Get('sf2')
  @Roles(...ATTENDANCE_READ)
  sf2(@Query() query: Sf2QueryDto, @Req() req: { user: AuthUser }) {
    return this.attendance.sf2(requireTenantCampusId(), query, req.user);
  }

  /* ------------------------------ Phase 2 sessions --------------------------- */

  /** Sessions for a day (default today). Static route — declared before :id. */
  @Get('sessions')
  @Roles(...ATTENDANCE_READ)
  listSessions(@Query() query: SessionQueryDto, @Req() req: { user: AuthUser }) {
    return this.sessions.list(requireTenantCampusId(), query, req.user);
  }

  /** Open a roll-call window for one class on one day. */
  @Post('sessions')
  @Roles(...ATTENDANCE_WRITE)
  openSession(@Body() dto: OpenSessionDto, @Req() req: { user: AuthUser }) {
    return this.sessions.open(requireTenantCampusId(), dto, req.user);
  }

  /** The live board: the roster as it stands, plus the scans behind it. */
  @Get('sessions/:id')
  @Roles(...ATTENDANCE_READ)
  sessionBoard(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.sessions.board(requireTenantCampusId(), id, req.user);
  }

  /** Stop accepting scans for this session. */
  @Patch('sessions/:id/close')
  @Roles(...ATTENDANCE_WRITE)
  closeSession(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.sessions.close(requireTenantCampusId(), id, req.user);
  }

  /* ------------------------------- Phase 2 scans ----------------------------- */

  /** The hot path: one read of an ID at a station. */
  @Post('scan')
  @Roles(...ATTENDANCE_SCAN)
  scan(@Body() dto: ScanDto, @Req() req: { user: AuthUser }) {
    return this.scans.scan(requireTenantCampusId(), dto, req.user);
  }

  /** The kiosk's own ticker. */
  @Get('scans/recent')
  @Roles(...ATTENDANCE_OVERSIGHT)
  recentScans(@Query() query: ScanLogQueryDto) {
    return this.scans.recent(requireTenantCampusId(), query.limit);
  }

  /** The ledger, read back — refusals included, which is the point of it. */
  @Get('scan-log')
  @Roles(...ATTENDANCE_OVERSIGHT)
  scanLog(@Query() query: ScanLogQueryDto) {
    return this.sessions.scanLog(requireTenantCampusId(), query);
  }

  /* ------------------------------- staff attendance -------------------------- */

  /** A staff badge at a gate. `idValue` omitted means the caller's own badge. */
  @Post('staff/scan')
  @Roles(...ATTENDANCE_SCAN)
  staffScan(@Body() dto: StaffScanDto, @Req() req: { user: AuthUser }) {
    return this.scans.staffScan(requireTenantCampusId(), dto, req.user);
  }

  /** My own attendance for a month. Any signed-in account may read its own. */
  @Get('staff/me')
  staffMe(@Query('month') month: string, @Req() req: { user: AuthUser }) {
    return this.sessions.staffMonth(
      requireTenantCampusId(),
      req.user,
      // Default month = the current MANILA calendar month, not the host's UTC month.
      month || isoDay(today()).slice(0, 7),
    );
  }

  /**
   * Who is in today, campus-wide.
   *
   * `ATTENDANCE_OVERSIGHT`, not `ATTENDANCE_READ`: a teacher may read their own
   * staff record (the route above) but not the whole faculty's. This is the
   * principal's view, and it is a different question from "my own" in the way
   * that matters.
   */
  @Get('staff')
  @Roles(...ATTENDANCE_OVERSIGHT)
  staffDay(@Query('date') date: string) {
    return this.sessions.staffDay(requireTenantCampusId(), date);
  }

  /* ------------------------------ NFC ID cards ------------------------------ */
  /* The registry behind native NFC gate scanning (Android app only — browsers */
  /* cannot reach NFC). Lookup-only by design: resolve maps a UID onto a       */
  /* student, and the scan itself still rides the dedup'd scan pipeline.       */

  /** Register or re-issue a physical card onto a student (registrar's desk).
   * OVERSIGHT, matching revoke below and the IdCardsTab UI ring — issuing and
   * revoking are the same trust level (create/delete symmetry,
   * tightened 2026-10-29). */
  @Post('cards')
  @Roles(...ATTENDANCE_OVERSIGHT)
  registerCard(@Body() dto: RegisterCardDto) {
    return this.scans.registerCard(requireTenantCampusId(), dto);
  }

  /** The registry — search by card UID or student name. */
  @Get('cards')
  @Roles(...ATTENDANCE_READ)
  listCards(@Query('query') query?: string) {
    return this.scans.listCards(requireTenantCampusId(), query);
  }

  /** The gate lookup the Android app calls after reading a card's UID. */
  @Get('cards/resolve/:cardUid')
  @Roles(...ATTENDANCE_SCAN)
  resolveCard(@Param('cardUid') cardUid: string) {
    return this.scans.resolveCard(requireTenantCampusId(), cardUid);
  }

  /** Revoke a lost card. OVERSIGHT, not the broader WRITE ring: issuing and
   * revoking are the same trust level (the UI's CARD_WRITE_ROLES already says
   * so) — a faculty scanner-holder must not be able to kill another desk's
   * card records (create/delete symmetry, found 2026-10-29). */
  @Delete('cards/:id')
  @Roles(...ATTENDANCE_OVERSIGHT)
  revokeCard(@Param('id') id: string) {
    return this.scans.revokeCard(requireTenantCampusId(), id);
  }
}
