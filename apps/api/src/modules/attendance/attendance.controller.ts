import {
  Body,
  Controller,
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
/**
 * Manual attendance changes and session lifecycle are operational actions,
 * not read-only oversight. Teachers manage their own classes in the service;
 * the Registrar administers records campus-wide. Campus Admin, Principal and
 * Dean retain visibility but do not directly alter learner attendance.
 */
const ATTENDANCE_WRITE: Role[] = [Role.SUPER_ADMIN, Role.REGISTRAR, Role.FACULTY];
/**
 * Who may hold a scanner. Deliberately broader than "owns this class": manning
 * a station is not taking your own attendance, and a learner or a parent is
 * deliberately excluded — otherwise a student account could mark a teacher
 * present at the gate.
 */
const ATTENDANCE_SCAN: Role[] = ATTENDANCE_READ;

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
  sf2(@Query() query: Sf2QueryDto) {
    return this.attendance.sf2(requireTenantCampusId(), query);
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
  @Roles(...ATTENDANCE_READ)
  recentScans(@Query() query: ScanLogQueryDto, @Req() req: { user: AuthUser }) {
    return this.scans.recent(requireTenantCampusId(), query.limit, req.user);
  }

  /** The ledger, read back — refusals included, which is the point of it. */
  @Get('scan-log')
  @Roles(...ATTENDANCE_READ)
  scanLog(@Query() query: ScanLogQueryDto, @Req() req: { user: AuthUser }) {
    return this.sessions.scanLog(requireTenantCampusId(), query, req.user);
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
}
