import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { requireTenantCampusId } from '../../common/tenant-context';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  AtRiskQueryDto,
  Sf9CsvQueryDto,
  Sf9BatchCsvQueryDto,
  Sf9BatchQueryDto,
  Sf5QueryDto,
  Sf6QueryDto,
  Sf9QueryDto,
  Sf10CsvQueryDto,
  Sf10QueryDto,
  RemarksSuggestionQueryDto,
  HonorsQueryDto,
} from './reports.dto';
import {
  ReportsService,
  Sf10Report,
  Sf5Report,
  Sf6Report,
  Sf9Report,
  HonorsReport,
} from './reports.service';
import { AtRiskContext, AtRiskReport, AtRiskService } from './reports.atrisk';

/**
 * Registrar + read-only academic leadership. Network admins may read too —
 * reports print from live data and none of these routes mutate anything.
 */
const REPORTS_ROLES: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];

/**
 * The I4 remarks suggestion is also a faculty tool — advisers pull it from the
 * gradebook finalize modal before locking a term's class record. It is a pure
 * read over the learner's own section rows, so FACULTY may call it.
 */
const REMARKS_ROLES: Role[] = [...REPORTS_ROLES, Role.FACULTY];

/**
 * The at-risk watchlist audience — registrar-grade roles PLUS PRINCIPAL: the
 * watchlist legitimately sits on the registrar desk and the principal's
 * early-warning duty, so both read it (legacy's AT_RISK_ROLES verbatim; no
 * @Roles() ring beyond this — the service does the tenant scoping).
 */
const AT_RISK_ROLES: Role[] = [
  Role.SUPER_ADMIN,
  Role.PRINCIPAL,
  Role.REGISTRAR,
  Role.DEAN,
  Role.CAMPUS_ADMIN,
];

/**
 * DepEd report forms — Report card (SF9), Promotion report (SF5), Promotion
 * summary (SF6). JSON renders the on-screen sheets; the `.csv` siblings render
 * the same payload for a spreadsheet, so the two can never disagree (the same
 * one-builder-per-report rule the finance aging report follows).
 *
 * The CSV routes carry their ids as QUERY params (`sf9.csv?enrollmentId=…`),
 * mirroring `enrollment/sf1.csv` and `finance/reports/aging.csv`. A path
 * variant (`sf9/:enrollmentId.csv`) is a trap here: the JSON route's
 * `:enrollmentId` param matches dots, so it swallows the `.csv` suffix.
 */
@Controller('academic/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /* ------------------------------ CSV downloads ----------------------------- */

  @Get('sf9.csv')
  @Roles(...REPORTS_ROLES)
  async sf9Csv(@Query() query: Sf9CsvQueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.reports.sf9(
      requireTenantCampusId(),
      query.enrollmentId,
      query.termId,
    );
    const filename = `SF9_${fileSafe(report.learner.name)}_${report.term.code}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.sf9CsvBody(report);
  }

  @Get('sf9-batch.csv')
  @Roles(...REPORTS_ROLES)
  async sf9BatchCsv(
    @Query() query: Sf9BatchCsvQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const reports = await this.reports.sf9Batch(
      requireTenantCampusId(),
      query.sectionId,
      query.termId,
    );
    const filename = `SF9-batch_${fileSafe(reports[0]?.section.name ?? 'section')}_${
      reports[0]?.term.code ?? 'term'
    }.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.sf9BatchCsvBody(reports);
  }

  @Get('sf10.csv')
  @Roles(...REPORTS_ROLES)
  async sf10Csv(@Query() query: Sf10CsvQueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.reports.sf10(requireTenantCampusId(), query.studentId);
    const filename = `SF10_${fileSafe(report.learner.name)}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.sf10CsvBody(report);
  }

  @Get('sf5.csv')
  @Roles(...REPORTS_ROLES)
  async sf5Csv(@Query() query: Sf5QueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.reports.sf5(requireTenantCampusId(), query.sectionId, query.termId);
    const filename = `SF5_${fileSafe(report.section.name)}_${report.term.code}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.sf5CsvBody(report);
  }

  @Get('sf6.csv')
  @Roles(...REPORTS_ROLES)
  async sf6Csv(@Query() query: Sf6QueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.reports.sf6(
      requireTenantCampusId(),
      query.gradeLevel,
      query.termId,
      query.levelType,
    );
    const filename = `SF6_${fileSafe(report.gradeLevel)}_${report.term.code}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.sf6CsvBody(report);
  }

  /* ------------------------------ JSON payloads ----------------------------- */

  /** Report card (SF9) — one learner's quarterly card for one term. */
  @Get('sf9/:enrollmentId')
  @Roles(...REPORTS_ROLES)
  sf9(@Param('enrollmentId') enrollmentId: string, @Query() query: Sf9QueryDto) {
    return this.reports.sf9(requireTenantCampusId(), enrollmentId, query.termId);
  }

  /** Report card class set (SF9) — one card per enrolled learner of a section. */
  @Get('sf9-batch/:sectionId')
  @Roles(...REPORTS_ROLES)
  sf9Batch(@Param('sectionId') sectionId: string, @Query() query: Sf9BatchQueryDto) {
    return this.reports.sf9Batch(requireTenantCampusId(), sectionId, query.termId);
  }

  /**
   * Permanent record (SF10, Form 137) — the learner's whole Basic Ed history,
   * one school-year block per enrollment.
   */
  @Get('sf10/:studentId')
  @Roles(...REPORTS_ROLES)
  sf10(@Param('studentId') studentId: string) {
    return this.reports.sf10(requireTenantCampusId(), studentId);
  }

  /**
   * I4 remarks assistant — a deterministic, editable suggestion built from the
   * same live rows the SF9 card prints. FACULTY included (gradebook finalize).
   */
  @Get('remarks-suggestion')
  @Roles(...REMARKS_ROLES)
  async remarksSuggestion(@Query() query: RemarksSuggestionQueryDto) {
    const suggested = await this.reports.remarksSuggestion(
      requireTenantCampusId(),
      query.enrollmentId,
      query.termId,
    );
    return { suggested };
  }

  /** Promotion report (SF5) — one section's learner-by-subject matrix. */
  @Get('sf5')
  @Roles(...REPORTS_ROLES)
  sf5(@Query() query: Sf5QueryDto) {
    return this.reports.sf5(requireTenantCampusId(), query.sectionId, query.termId);
  }

  /** Promotion summary (SF6) — every section of one grade level, rolled up. */
  @Get('sf6')
  @Roles(...REPORTS_ROLES)
  sf6(@Query() query: Sf6QueryDto) {
    return this.reports.sf6(
      requireTenantCampusId(),
      query.gradeLevel,
      query.termId,
      query.levelType,
    );
  }

  /**
   * Honors (DO 36 s. 2016, with the DO 15 s. 2026 single award riding along)
   * — one section's Academic Excellence Award sheet: whole-number finals,
   * GWA and the award per learner. JSON only — the sheet is a working
   * document the awards committee edits before printing, not a fixed form.
   */
  @Get('honors')
  @Roles(...REPORTS_ROLES)
  honors(@Query() query: HonorsQueryDto): Promise<HonorsReport> {
    return this.reports.honors(requireTenantCampusId(), query.sectionId, query.academicYearId);
  }

  /* ------------------------------- CSV bodies ------------------------------- */

  private sf9BatchCsvBody(reports: Sf9Report[]): string {
    const escape = csvEscape();
    // One row per learner. Every card in a class set shares the section's
    // subject columns, so the header comes from the first card.
    const subjects = reports[0]?.subjects ?? [];
    const lines: string[] = [
      `Report card class set (SF9) - ${reports[0]?.school.name ?? ''} (${
        reports[0]?.school.code ?? ''
      })`,
      `Section,${reports[0]?.section.name ?? ''}`,
      `Grade level,${reports[0]?.section.gradeLevel ?? ''}`,
      `School year,${reports[0]?.academicYear.code ?? ''}`,
      `Term,${reports[0]?.term.code ?? ''}`,
      '',
      [
        'No',
        'LRN',
        'Learner',
        'Sex',
        ...subjects.map((subject) => `${subject.name} (${subject.code})`),
        'GWA',
        'Present',
        'Late',
        'Absent',
        'Excused',
      ]
        .map(escape)
        .join(','),
    ];
    reports.forEach((report, index) => {
      lines.push(
        [
          index + 1,
          report.learner.lrn,
          report.learner.name,
          report.learner.sex,
          ...subjects.map(
            (subject) =>
              report.subjects.find((row) => row.subjectId === subject.subjectId)?.quarterly ?? '',
          ),
          report.gwa ?? '',
          report.attendance.present,
          report.attendance.late,
          report.attendance.absent,
          report.attendance.excused,
        ]
          .map(escape)
          .join(','),
      );
    });
    lines.push('');
    lines.push(`${reports.length} learners in the class set`);
    return lines.join('\n');
  }

  private sf10CsvBody(report: Sf10Report): string {
    const escape = csvEscape();
    const lines: string[] = [
      `Permanent record (SF10 / Form 137) - ${report.school.name} (${report.school.code})`,
      `Learner,${escape(report.learner.name)}`,
      `LRN,${report.learner.lrn ?? ''}`,
      `Sex,${report.learner.sex ?? ''}`,
      `Birth date,${report.learner.birthDate ?? ''}`,
    ];
    for (const year of report.years) {
      lines.push('');
      lines.push(`School year,${year.academicYear.code}`);
      lines.push(`Grade level,${year.section.gradeLevel}`);
      lines.push(`Section,${escape(year.section.name)}`);
      lines.push(`Adviser,${escape(year.section.adviserName ?? '')}`);
      lines.push(
        [
          'Learning area',
          ...year.terms.map((term) => term.code),
          'Final',
          'Remarks',
        ]
          .map(escape)
          .join(','),
      );
      for (const row of year.finals) {
        lines.push(
          [
            row.name,
            ...year.terms.map(
              (term) =>
                term.subjects.find((cell) => cell.subjectId === row.subjectId)?.quarterly ?? '',
            ),
            row.final ?? '',
            row.remark ?? '',
          ]
            .map(escape)
            .join(','),
        );
      }
      lines.push(`General average,${year.generalAverage ?? ''}`);
      lines.push(
        `Attendance,Present ${year.attendance.present},Late ${year.attendance.late},Absent ${year.attendance.absent},Excused ${year.attendance.excused}`,
      );
      lines.push(`Eligibility,${year.eligibility ?? ''}`);
    }
    return lines.join('\n');
  }

  private sf9CsvBody(report: Sf9Report): string {
    const escape = csvEscape();
    const lines: string[] = [
      `Report card (SF9) - ${report.school.name} (${report.school.code})`,
      `Learner,${escape(report.learner.name)}`,
      `LRN,${report.learner.lrn ?? ''}`,
      `Level,${report.section.gradeLevel}`,
      `Section,${escape(report.section.name)}`,
      `School year,${report.academicYear.code}`,
      `Term,${report.term.code}`,
      `Adviser,${escape(report.adviser ?? '')}`,
      '',
      'Learning area,Code,Quarterly grade,Remarks',
    ];
    for (const subject of report.subjects) {
      lines.push(
        [subject.name, subject.code, subject.quarterly ?? '', subject.remarks ?? '']
          .map(escape)
          .join(','),
      );
    }
    lines.push('');
    lines.push(`General weighted average (GWA),${report.gwa ?? ''}`);
    lines.push(
      `Attendance,Present ${report.attendance.present},Late ${report.attendance.late},Absent ${report.attendance.absent},Excused ${report.attendance.excused}`,
    );
    return lines.join('\n');
  }

  private sf5CsvBody(report: Sf5Report): string {
    const escape = csvEscape();
    const lines: string[] = [
      `Promotion report (SF5) - ${report.school.name} (${report.school.code})`,
      `Section,${report.section.name}`,
      `Grade level,${report.section.gradeLevel}`,
      `School year,${report.academicYear.code}`,
      `Term,${report.term.code}`,
      `Adviser,${report.section.adviserName ?? ''}`,
      '',
      [
        'No',
        'LRN',
        'Learner',
        ...report.subjects.map((subject) => `${subject.name} (${subject.code})`),
        'GWA',
        'Remarks',
      ]
        .map(escape)
        .join(','),
    ];
    for (const row of report.rows) {
      lines.push(
        [
          row.no,
          row.lrn,
          row.name,
          ...row.grades.map((cell) => cell.quarterly ?? ''),
          row.gwa ?? '',
          row.decision,
        ]
          .map(escape)
          .join(','),
      );
    }
    lines.push('');
    lines.push(
      `Summary: ${report.summary.enrolled} enrolled, ${report.summary.promoted} promoted, ${report.summary.retained} retained, ${report.summary.incomplete} incomplete`,
    );
    return lines.join('\n');
  }

  private sf6CsvBody(report: Sf6Report): string {
    const escape = csvEscape();
    const lines: string[] = [
      `Promotion summary (SF6) - ${report.school.name} (${report.school.code})`,
      `Grade level,${report.gradeLevel}`,
      `School year,${report.academicYear.code}`,
      `Term,${report.term.code}`,
      '',
      'Section,Level,Program,Adviser,Enrolled,Promoted,Retained,Incomplete,Repetition rate %',
    ];
    for (const row of report.sections) {
      lines.push(
        [
          row.name,
          row.levelType,
          row.program ?? '',
          row.adviserName ?? '',
          row.enrolled,
          row.promoted,
          row.retained,
          row.incomplete,
          row.repetitionRate ?? '',
        ]
          .map(escape)
          .join(','),
      );
    }
    lines.push('');
    lines.push(
      [
        'Totals',
        '',
        '',
        '',
        report.totals.enrolled,
        report.totals.promoted,
        report.totals.retained,
        report.totals.incomplete,
        report.totals.repetitionRate ?? '',
      ]
        .map(escape)
        .join(','),
    );
    return lines.join('\n');
  }
}

/**
 * Track C C-b early-warning routes — the at-risk watchlist (JSON + CSV).
 *
 * A second controller class in this file (not more routes on
 * ReportsController) because ReportsController is pinned to
 * 'academic/reports' and the frozen C-b contract paths are
 * `/v1/academic/at-risk` + `/v1/academic/at-risk.csv` — the same prefix
 * AcademicController serves. Same conventions as the SF routes above: query
 * params on the CSV route, passthrough `res`, one builder per report so JSON
 * and CSV cannot disagree.
 *
 * PORT SCOPE (named): legacy's EarlyWarningController also serves
 * `/academic/faculty-loads` (the teaching-load table). That surface is not
 * part of workplan item #13 and lands as its own follow-up if the owner
 * wants it — this controller carries the at-risk half only.
 */
@Controller('academic')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EarlyWarningController {
  constructor(private readonly atRiskReports: AtRiskService) {}

  /**
   * At-risk watchlist — grade and/or attendance flags for one section's
   * enrolled learners, most-severe first. `termId` optionally overrides the
   * basis term; the `basis` flag stays honest either way.
   */
  @Get('at-risk')
  @Roles(...AT_RISK_ROLES)
  atRisk(@Query() query: AtRiskQueryDto): Promise<AtRiskReport> {
    return this.atRiskReports.report(requireTenantCampusId(), query.sectionId, query.termId);
  }

  /** The same rows as a spreadsheet download (apiText()/downloadText() shape). */
  @Get('at-risk.csv')
  @Roles(...AT_RISK_ROLES)
  async atRiskCsv(@Query() query: AtRiskQueryDto, @Res({ passthrough: true }) res: Response) {
    const context = await this.atRiskReports.csv(
      requireTenantCampusId(),
      query.sectionId,
      query.termId,
    );
    const filename = `AtRisk_${fileSafe(context.sectionName)}_${context.termCode ?? 'term'}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return this.atRiskCsvBody(context);
  }

  private atRiskCsvBody(context: AtRiskContext): string {
    const escape = csvEscape();
    const report = context.report;
    const lines: string[] = [
      `At-risk watchlist - ${context.school.name} (${context.school.code})`,
      `Section,${context.sectionName}`,
      `Grade level,${context.gradeLevel}`,
      `Term,${context.termCode ?? ''}`,
      // 'locked' | 'current' — the honesty flag travels with the download.
      `Basis,${context.basis}`,
      '',
      ['No', 'LRN', 'Learner', 'Failing subjects', 'Attendance %', 'Absences', 'Reasons']
        .map(escape)
        .join(','),
    ];
    report.rows.forEach((row, index) => {
      lines.push(
        [
          index + 1,
          row.lrn,
          row.name,
          row.gradeFlags.map((flag) => `${flag.subjectCode} ${flag.final}`).join('; '),
          // rate is already the shared percent figure (66.7-style) — print
          // it as-is with one decimal, never ×100 again.
          row.attendance?.rate === null || row.attendance?.rate === undefined
            ? ''
            : row.attendance.rate.toFixed(1),
          row.attendance?.absences ?? '',
          row.reasons.join('; '),
        ]
          .map(escape)
          .join(','),
      );
    });
    lines.push('');
    lines.push(`${report.rows.length} at-risk learners`);
    return lines.join('\n');
  }
}

/** Quote anything that could break the CSV grid: comma, quote, newline. */
function csvEscape(): (value: unknown) => string {
  return (value: unknown): string => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
}

/** 'Santos, Maria' → 'Santos-Maria' — a filename-safe form of a label. */
function fileSafe(text: string): string {
  return (
    text
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'learner'
  );
}
