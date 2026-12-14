import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AcademicLevelType,
  AttendanceStatus,
  EnrollmentStatus,
  GradeComponent,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { isoDay } from './academic.util';
import { PASSING_MARK, percentOf } from '../grading/grading.transmutation';
import { buildSf9Remarks } from './reports.remarks';
import {
  GradeLikeRow,
  PromotionDecision,
  gwaOf,
  promotionDecision,
  quarterlyGrade,
  remarkFor,
  repetitionRate,
} from './reports.promotion';
import {
  computeDo15Honors,
  computeHonors,
  honorsAwardLabel,
  honorsSchemeForYear,
  roundForReport,
  type GradingSchemeId,
  type HonorsAward,
} from './reports.honors';

type Tx = Prisma.TransactionClient;

/* --------------------------------- payloads -------------------------------- */

/** A learning-area column on SF5/SF6 (one row per subject the section takes). */
export interface ReportSubject {
  subjectId: string;
  code: string;
  name: string;
}

export interface Sf9SubjectRow extends ReportSubject {
  units: number | null;
  quarterly: number | null;
  remarks: string | null;
  source: 'FINAL' | 'COMPUTED' | null;
}

export interface Sf9Report {
  school: { name: string; code: string };
  learner: {
    studentId: string;
    lrn: string | null;
    /** Roster form — 'LastName, FirstName MiddleName'. */
    name: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    birthDate: string | null;
  };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: AcademicLevelType;
    program: string | null;
  };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string; startsAt: Date; endsAt: Date };
  /** Section adviser, falling back to the term's subject teacher — null when the model has neither. */
  adviser: string | null;
  subjects: Sf9SubjectRow[];
  gwa: number | null;
  attendance: { present: number; late: number; absent: number; excused: number; marked: number };
}

export interface Sf5Row {
  no: number;
  enrollmentId: string;
  studentId: string;
  lrn: string | null;
  /** Roster form — 'LastName, FirstName MiddleName'. */
  name: string;
  sex: string | null;
  /** One cell per subject column, same order as `subjects`. */
  grades: Array<{ subjectId: string; quarterly: number | null; remarks: string | null }>;
  gwa: number | null;
  failedCount: number;
  decision: PromotionDecision;
}

export interface Sf5Report {
  school: { name: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: AcademicLevelType;
    program: string | null;
    adviserName: string | null;
  };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string };
  subjects: ReportSubject[];
  rows: Sf5Row[];
  summary: { enrolled: number; promoted: number; retained: number; incomplete: number };
}

/* ---------------------------------- SF10 ---------------------------------- */

/** One quarter/semester column on a SF10 school-year table. */
export interface Sf10TermEntry {
  termId: string;
  code: string;
  type: string;
  /** One cell per subject of the year, same order as `subjects`. */
  subjects: Array<{ subjectId: string; quarterly: number | null }>;
  gwa: number | null;
}

export interface Sf10FinalRow extends ReportSubject {
  /** Final grade for the school year — the mean of the quarter grades. */
  final: number | null;
  /** Passed/Failed against the 75 passing mark (null while ungraded). */
  remark: string | null;
}

/** One school year of the permanent record — one enrollment, one section. */
export interface Sf10YearEntry {
  enrollmentId: string;
  enrollmentStatus: EnrollmentStatus;
  academicYear: { id: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: AcademicLevelType;
    program: string | null;
    adviserName: string | null;
  };
  /** Row order: the year's subjects, name-sorted (deduplicated across terms). */
  subjects: ReportSubject[];
  /** Column set — the AY's terms that actually carry loads/grades, in order. */
  terms: Sf10TermEntry[];
  finals: Sf10FinalRow[];
  generalAverage: number | null;
  attendance: { present: number; late: number; absent: number; excused: number; marked: number };
  /** SF5-style decision from the year's finals — null when nothing is judged. */
  eligibility: PromotionDecision | null;
}

export interface Sf10Report {
  school: { name: string; code: string };
  learner: {
    studentId: string;
    lrn: string | null;
    /** Roster form — 'LastName, FirstName MiddleName'. */
    name: string;
    firstName: string;
    lastName: string;
    middleName: string | null;
    sex: string | null;
    birthDate: string | null;
  };
  /** Ordered by school-year start — the permanent record reads chronologically. */
  years: Sf10YearEntry[];
}

export interface Sf6SectionRow {
  sectionId: string;
  name: string;
  levelType: AcademicLevelType;
  program: string | null;
  adviserName: string | null;
  enrolled: number;
  promoted: number;
  retained: number;
  incomplete: number;
  repetitionRate: number | null;
}

export interface Sf6Report {
  school: { name: string; code: string };
  academicYear: { id: string; code: string };
  term: { id: string; code: string; type: string };
  gradeLevel: string;
  sections: Sf6SectionRow[];
  totals: {
    enrolled: number;
    promoted: number;
    retained: number;
    incomplete: number;
    repetitionRate: number | null;
  };
}

/* --------------------------------- honors ---------------------------------- */

/** A collapsed learning-area column of the honors sheet (MAPEH once). */
export interface HonorsSubject {
  subjectId: string;
  code: string;
  name: string;
}

/** One learner of the honors sheet — whole-number finals and the DO 36 award. */
export interface HonorsRow {
  studentId: string;
  enrollmentId: string;
  lrn: string | null;
  /** Roster form — 'LastName, FirstName MiddleName'. */
  name: string;
  /** One final per entry of `subjects`, same order — null while ungraded. */
  finalBySubject: Array<{ subjectId: string; final: number | null }>;
  /** General Average as a whole number — null when nothing is graded. */
  gwa: number | null;
  /** Award under the section's ACTIVE grading scheme (DO 36 bands or the DO 15 single award). */
  award: HonorsAward | 'ACADEMIC_EXCELLENCE';
  /** Print label of `award` — 'With Honors' / 'Academic Excellence Award' / '—'. */
  awardLabel: string;
  /** DO 36 s. 2016 band — computed for every Basic Ed row (the comparison column). */
  do36Award: HonorsAward;
  /** DO 15 s. 2026 single award (GA ≥ 90, no FG < 80) — computed for every Basic Ed row. */
  do15Award: 'ACADEMIC_EXCELLENCE' | null;
  /** True only when the GWA qualifies AND every learning area is graded and passed. */
  eligible: boolean;
  /** Why the learner does not qualify — empty exactly when eligible. */
  reasons: string[];
}

export interface HonorsReport {
  school: { name: string; code: string };
  section: {
    id: string;
    name: string;
    gradeLevel: string;
    levelType: AcademicLevelType;
    program: string | null;
    adviserName: string | null;
  };
  academicYear: { id: string; code: string };
  /** The grading scheme the section's school year runs on ('DO8' default). */
  scheme: GradingSchemeId;
  /** Collapsed learning-area columns (MAPEH once), name-sorted. */
  subjects: HonorsSubject[];
  /** Sorted GWA descending, ties alphabetical; ungraded learners last. */
  rows: HonorsRow[];
  summary: {
    learners: number;
    eligible: number;
    highestHonors: number;
    highHonors: number;
    withHonors: number;
    /** DO 15 single-award qualifiers (always computed for Basic Ed). */
    do15Eligible: number;
  };
}

/** Shape of the Section rows `sf6()` reads (kept for the CSV builder's typing). */
interface SectionLite {
  id: string;
  name: string;
  levelType: AcademicLevelType;
  program: string | null;
  adviser: { name: string } | null;
}

/**
 * DepEd school forms built from live data — read-only over the grade, roster
 * and attendance tables. Grading arithmetic is never duplicated here: stored
 * transmuted grades are used as-is, and the sanctioned fallback routes through
 * the one transmutation table in modules/grading (see reports.promotion.ts).
 *
 * Forms: Report card SF9 (single learner + class set), Permanent record SF10
 * (Form 137, Basic Ed), Promotion report SF5, Promotion summary SF6, plus the
 * I4 remarks assistant that reads the same SF9 rows.
 *
 * Every read runs inside withTenant(), so RLS (scripts/db/001-rls.sql) makes
 * cross-campus ids look like missing rows — reported as honest 404s.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /* --------------------------------- SF9 ----------------------------------- */

  /** Report card (SF9, Form 138) — one learner, one term. */
  async sf9(campusId: string, enrollmentId: string, termId: string): Promise<Sf9Report> {
    return withTenant(this.prisma, campusId, async (tx) => this.sf9Card(tx, enrollmentId, termId));
  }

  /**
   * SF9 class set — the same per-learner payload `sf9()` returns, one card per
   * ENROLLED learner of the section in roster order, so batch printing can
   * never disagree with the single card (one shared builder below).
   * Section-scale loops are the documented SF6 precedent: each learner costs
   * 2–3 indexed queries inside the same tenant transaction.
   */
  async sf9Batch(campusId: string, sectionId: string, termId: string): Promise<Sf9Report[]> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const term = await tx.term.findUnique({ where: { id: termId }, select: { id: true } });
      if (!term) throw new NotFoundException('Term not found');
      const section = await tx.section.findUnique({
        where: { id: sectionId },
        select: { id: true },
      });
      if (!section) throw new NotFoundException('Section not found');

      const enrollments = await tx.enrollment.findMany({
        where: { sectionId, status: EnrollmentStatus.ENROLLED },
        select: {
          id: true,
          student: { select: { person: { select: { lastName: true, firstName: true } } } },
        },
      });
      enrollments.sort((a, b) =>
        `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
          `${b.student.person.lastName} ${b.student.person.firstName}`,
        ),
      );

      const cards: Sf9Report[] = [];
      for (const enrollment of enrollments) {
        cards.push(await this.sf9Card(tx, enrollment.id, termId));
      }
      return cards;
    });
  }

  /**
   * The I4 remarks assistant fed from live data — the exact rows the SF9 card
   * prints (transmuted finals, GWA, attendance), run through the deterministic
   * template builder in reports.remarks.ts. Faculty calls this from the
   * gradebook finalize modal; the registrar sees the same text as a preview.
   */
  async remarksSuggestion(campusId: string, enrollmentId: string, termId: string): Promise<string> {
    const report = await this.sf9(campusId, enrollmentId, termId);
    return buildSf9Remarks({
      learnerName: report.learner.firstName,
      gwa: report.gwa,
      subjectFinals: report.subjects.map((subject) => ({
        subject: subject.name,
        final: subject.quarterly,
      })),
      absences: report.attendance.absent,
      tardies: report.attendance.late,
      levelType: report.section.levelType,
    });
  }

  /** One SF9 card from live rows — the single builder behind sf9()/sf9Batch(). */
  private async sf9Card(tx: Tx, enrollmentId: string, termId: string): Promise<Sf9Report> {
    const term = await tx.term.findUnique({
      where: { id: termId },
      select: {
        id: true,
        code: true,
        type: true,
        startsAt: true,
        endsAt: true,
        academicYear: { select: { id: true, code: true } },
        campus: { select: { name: true, slug: true } },
      },
    });
    if (!term) throw new NotFoundException('Term not found');

    const enrollment = await tx.enrollment.findUnique({
      where: { id: enrollmentId },
      select: {
        id: true,
        status: true,
        student: {
          select: {
            id: true,
            lrn: true,
            person: {
              select: {
                firstName: true,
                lastName: true,
                middleName: true,
                sex: true,
                birthDate: true,
              },
            },
          },
        },
        section: {
          select: {
            id: true,
            name: true,
            gradeLevel: true,
            levelType: true,
            program: true,
            adviser: { select: { name: true } },
          },
        },
      },
    });
    if (!enrollment) throw new NotFoundException('Learner enrollment not found');

    const loads = await tx.sectionSubject.findMany({
      where: { sectionId: enrollment.section.id, termId },
      select: {
        subject: { select: { id: true, code: true, name: true, units: true } },
        faculty: { select: { name: true } },
      },
    });
    const grades = await tx.grade.findMany({
      where: { enrollmentId, termId },
      select: {
        subjectId: true,
        component: true,
        rawScore: true,
        baseScore: true,
        transmuted: true,
        remarks: true,
      },
    });
    const attendance = await tx.attendanceRecord.findMany({
      // @db.Date values are pinned to UTC midnight and term bounds are too,
      // so gte startsAt / lte endsAt is exactly the term's calendar days.
      where: { enrollmentId, date: { gte: term.startsAt, lte: term.endsAt } },
      select: { status: true },
    });

    const bySubject = new Map<string, GradeLikeRow[]>();
    for (const grade of grades) {
      const bucket = bySubject.get(grade.subjectId) ?? [];
      bucket.push(grade);
      bySubject.set(grade.subjectId, bucket);
    }

    const subjects = loads
      .slice()
      .sort((a, b) => a.subject.name.localeCompare(b.subject.name))
      .map((load) => {
        const quarterly = quarterlyGrade(
          enrollment.section.levelType,
          bySubject.get(load.subject.id) ?? [],
        );
        return {
          subjectId: load.subject.id,
          code: load.subject.code,
          name: load.subject.name,
          units: load.subject.units,
          ...quarterly,
        };
      });

    // Adviser: the section's named adviser. The model has no separate
    // advisory table, so when the section has none we fall back to a subject
    // teacher of the term — and stay honest with null when neither exists.
    const adviser =
      enrollment.section.adviser?.name ??
      loads.map((load) => load.faculty?.name).find((name): name is string => Boolean(name)) ??
      null;

    const counts: Record<AttendanceStatus, number> = {
      PRESENT: 0,
      LATE: 0,
      ABSENT: 0,
      EXCUSED: 0,
    };
    for (const record of attendance) counts[record.status] += 1;

    const person = enrollment.student.person;
    return {
      school: { name: term.campus.name, code: term.campus.slug },
      learner: {
        studentId: enrollment.student.id,
        lrn: enrollment.student.lrn,
        name: rosterName(person),
        firstName: person.firstName,
        lastName: person.lastName,
        middleName: person.middleName,
        sex: person.sex,
        birthDate: person.birthDate ? isoDay(person.birthDate) : null,
      },
      section: {
        id: enrollment.section.id,
        name: enrollment.section.name,
        gradeLevel: enrollment.section.gradeLevel,
        levelType: enrollment.section.levelType,
        program: enrollment.section.program,
      },
      academicYear: { id: term.academicYear.id, code: term.academicYear.code },
      term: {
        id: term.id,
        code: term.code,
        type: term.type,
        startsAt: term.startsAt,
        endsAt: term.endsAt,
      },
      adviser,
      subjects,
      gwa: gwaOf(subjects.map((subject) => subject.quarterly)),
      attendance: {
        present: counts.PRESENT,
        late: counts.LATE,
        absent: counts.ABSENT,
        excused: counts.EXCUSED,
        marked: attendance.length,
      },
    };
  }

  /* --------------------------------- SF10 ---------------------------------- */

  /**
   * Permanent record (SF10, Form 137) — every Basic Ed (JHS/SHS) enrollment of
   * one learner, ordered by school year, each with the per-term transmuted
   * grades, the year's final grades, attendance and the derivable promotion
   * decision. College records are deliberately excluded: the SF10 is a Basic
   * Education form (DepEd), and a college transcript is a different document.
   */
  async sf10(campusId: string, studentId: string): Promise<Sf10Report> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        select: {
          id: true,
          lrn: true,
          person: {
            select: {
              firstName: true,
              lastName: true,
              middleName: true,
              sex: true,
              birthDate: true,
            },
          },
        },
      });
      if (!student) throw new NotFoundException('Student not found');

      const campus = await tx.campus.findUnique({
        where: { id: campusId },
        select: { name: true, slug: true },
      });
      if (!campus) throw new NotFoundException('Campus not found');

      const enrollments = await tx.enrollment.findMany({
        where: { studentId },
        select: {
          id: true,
          status: true,
          academicYear: {
            select: { id: true, code: true, startsAt: true, endsAt: true },
          },
          section: {
            select: {
              id: true,
              name: true,
              gradeLevel: true,
              levelType: true,
              program: true,
              adviser: { select: { name: true } },
            },
          },
        },
      });
      const basicEd = enrollments
        .filter((enrollment) => enrollment.section.levelType !== AcademicLevelType.COLLEGE)
        .sort(
          (a, b) => a.academicYear.startsAt.getTime() - b.academicYear.startsAt.getTime(),
        );
      if (!basicEd.length) {
        throw new NotFoundException(
          'No Basic Education (JHS/SHS) enrollment on record for this learner — the SF10 permanent record applies to Basic Ed only',
        );
      }

      const years: Sf10YearEntry[] = [];
      for (const enrollment of basicEd) {
        years.push(await this.sf10Year(tx, enrollment));
      }

      const person = student.person;
      return {
        school: { name: campus.name, code: campus.slug },
        learner: {
          studentId: student.id,
          lrn: student.lrn,
          name: rosterName(person),
          firstName: person.firstName,
          lastName: person.lastName,
          middleName: person.middleName,
          sex: person.sex,
          birthDate: person.birthDate ? isoDay(person.birthDate) : null,
        },
        years,
      };
    });
  }

  /** One school-year block of the SF10 — one enrollment, its terms and grades. */
  private async sf10Year(
    tx: Tx,
    enrollment: {
      id: string;
      status: EnrollmentStatus;
      academicYear: { id: string; code: string };
      section: {
        id: string;
        name: string;
        gradeLevel: string;
        levelType: AcademicLevelType;
        program: string | null;
        adviser: { name: string } | null;
      };
    },
  ): Promise<Sf10YearEntry> {
    const terms = await tx.term.findMany({
      where: { academicYearId: enrollment.academicYear.id },
      select: { id: true, code: true, type: true, startsAt: true },
      orderBy: { startsAt: 'asc' },
    });
    const termIds = terms.map((term) => term.id);

    const loads = termIds.length
      ? await tx.sectionSubject.findMany({
          where: { sectionId: enrollment.section.id, termId: { in: termIds } },
          select: { termId: true, subject: { select: { id: true, code: true, name: true } } },
        })
      : [];
    const grades = termIds.length
      ? await tx.grade.findMany({
          where: { enrollmentId: enrollment.id, termId: { in: termIds } },
          select: {
            termId: true,
            subjectId: true,
            component: true,
            rawScore: true,
            baseScore: true,
            transmuted: true,
            remarks: true,
          },
        })
      : [];
    const attendance = await tx.attendanceRecord.findMany({
      where: { enrollmentId: enrollment.id },
      select: { status: true },
    });

    // Rows: the year's subjects — loads may repeat the subject per term, so
    // dedupe by id exactly like the SF5 matrix does.
    const subjectById = new Map<string, ReportSubject>();
    for (const load of loads) {
      if (!subjectById.has(load.subject.id)) {
        subjectById.set(load.subject.id, {
          subjectId: load.subject.id,
          code: load.subject.code,
          name: load.subject.name,
        });
      }
    }
    const subjects = [...subjectById.values()].sort((a, b) => a.name.localeCompare(b.name));

    // Grade rows bucketed by term + subject, mirroring the sf9 bucketing.
    const byTerm = new Map<string, Map<string, GradeLikeRow[]>>();
    for (const grade of grades) {
      const subjectBucket = byTerm.get(grade.termId) ?? new Map<string, GradeLikeRow[]>();
      const rows = subjectBucket.get(grade.subjectId) ?? [];
      rows.push(grade);
      subjectBucket.set(grade.subjectId, rows);
      byTerm.set(grade.termId, subjectBucket);
    }

    // Columns: only the terms that actually carry loads or grades — a summer
    // term with nothing scheduled prints no empty quarter column.
    const termsWithData = new Set<string>([
      ...loads.map((load) => load.termId),
      ...grades.map((grade) => grade.termId),
    ]);
    const termEntries: Sf10TermEntry[] = terms
      .filter((term) => termsWithData.has(term.id))
      .map((term) => {
        const bucket = byTerm.get(term.id);
        const cells = subjects.map((subject) => ({
          subjectId: subject.subjectId,
          quarterly: quarterlyGrade(
            enrollment.section.levelType,
            bucket?.get(subject.subjectId) ?? [],
          ).quarterly,
        }));
        return {
          termId: term.id,
          code: term.code,
          type: term.type,
          subjects: cells,
          gwa: gwaOf(cells.map((cell) => cell.quarterly)),
        };
      });

    // Final grade per subject: the mean of the quarter grades that exist —
    // the same plain-mean rule as the GWA (gwaOf), never a re-transmutation.
    const finals: Sf10FinalRow[] = subjects.map((subject) => {
      const final = gwaOf(
        termEntries.map(
          (entry) =>
            entry.subjects.find((cell) => cell.subjectId === subject.subjectId)?.quarterly ?? null,
        ),
      );
      return { ...subject, final, remark: final === null ? null : remarkFor(final) };
    });
    const finalValues = finals.map((row) => row.final);
    const failedCount = finalValues.filter(
      (value) => value !== null && value < PASSING_MARK,
    ).length;
    const hasIncomplete = subjects.length === 0 || finalValues.some((value) => value === null);

    const counts: Record<AttendanceStatus, number> = {
      PRESENT: 0,
      LATE: 0,
      ABSENT: 0,
      EXCUSED: 0,
    };
    for (const record of attendance) counts[record.status] += 1;

    return {
      enrollmentId: enrollment.id,
      enrollmentStatus: enrollment.status,
      academicYear: { id: enrollment.academicYear.id, code: enrollment.academicYear.code },
      section: {
        id: enrollment.section.id,
        name: enrollment.section.name,
        gradeLevel: enrollment.section.gradeLevel,
        levelType: enrollment.section.levelType,
        program: enrollment.section.program,
        adviserName: enrollment.section.adviser?.name ?? null,
      },
      subjects,
      terms: termEntries,
      finals,
      generalAverage: gwaOf(finalValues),
      attendance: {
        present: counts.PRESENT,
        late: counts.LATE,
        absent: counts.ABSENT,
        excused: counts.EXCUSED,
        marked: attendance.length,
      },
      // Nothing scheduled at all in a year = no basis for a decision — the
      // sheet prints a blank eligibility box instead of a hollow judgement.
      eligibility: subjects.length === 0 ? null : promotionDecision(failedCount, hasIncomplete),
    };
  }

  /* --------------------------------- SF5 ----------------------------------- */

  /** Promotion report (SF5) — one section, one term, one row per learner. */
  async sf5(campusId: string, sectionId: string, termId: string): Promise<Sf5Report> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const term = await tx.term.findUnique({
        where: { id: termId },
        select: {
          id: true,
          code: true,
          type: true,
          academicYear: { select: { id: true, code: true } },
          campus: { select: { name: true, slug: true } },
        },
      });
      if (!term) throw new NotFoundException('Term not found');

      const section = await tx.section.findUnique({
        where: { id: sectionId },
        select: {
          id: true,
          name: true,
          gradeLevel: true,
          levelType: true,
          program: true,
          adviser: { select: { name: true } },
          academicYear: { select: { id: true, code: true } },
        },
      });
      if (!section) throw new NotFoundException('Section not found');

      const matrix = await this.sectionMatrix(tx, section, termId);

      return {
        school: { name: term.campus.name, code: term.campus.slug },
        section: {
          id: section.id,
          name: section.name,
          gradeLevel: section.gradeLevel,
          levelType: section.levelType,
          program: section.program,
          adviserName: section.adviser?.name ?? null,
        },
        academicYear: { id: term.academicYear.id, code: term.academicYear.code },
        term: { id: term.id, code: term.code, type: term.type },
        subjects: matrix.subjects,
        rows: matrix.rows,
        summary: matrix.summary,
      };
    });
  }

  /* --------------------------------- SF6 ----------------------------------- */

  /**
   * Promotion summary (SF6) — every section of one grade level for one term,
   * with the promotion counts and repetition rate per section. Sections in a
   * grade level number in the low tens, so the per-section matrix reads are
   * deliberately simple (each is 2–3 indexed queries inside the same tx).
   */
  async sf6(
    campusId: string,
    gradeLevel: string,
    termId: string,
    levelType?: AcademicLevelType,
  ): Promise<Sf6Report> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const term = await tx.term.findUnique({
        where: { id: termId },
        select: {
          id: true,
          code: true,
          type: true,
          academicYear: { select: { id: true, code: true } },
          campus: { select: { name: true, slug: true } },
        },
      });
      if (!term) throw new NotFoundException('Term not found');

      const sections: SectionLite[] = await tx.section.findMany({
        where: { gradeLevel, ...(levelType ? { levelType } : {}) },
        select: {
          id: true,
          name: true,
          levelType: true,
          program: true,
          adviser: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
      });

      const rows: Sf6SectionRow[] = [];
      for (const section of sections) {
        const matrix = await this.sectionMatrix(tx, section, termId);
        rows.push({
          sectionId: section.id,
          name: section.name,
          levelType: section.levelType,
          program: section.program,
          adviserName: section.adviser?.name ?? null,
          enrolled: matrix.summary.enrolled,
          promoted: matrix.summary.promoted,
          retained: matrix.summary.retained,
          incomplete: matrix.summary.incomplete,
          repetitionRate: repetitionRate(matrix.summary.retained, matrix.summary.enrolled),
        });
      }

      const totals = {
        enrolled: rows.reduce((sum, row) => sum + row.enrolled, 0),
        promoted: rows.reduce((sum, row) => sum + row.promoted, 0),
        retained: rows.reduce((sum, row) => sum + row.retained, 0),
        incomplete: rows.reduce((sum, row) => sum + row.incomplete, 0),
      };
      return {
        school: { name: term.campus.name, code: term.campus.slug },
        academicYear: { id: term.academicYear.id, code: term.academicYear.code },
        term: { id: term.id, code: term.code, type: term.type },
        gradeLevel,
        sections: rows,
        totals: { ...totals, repetitionRate: repetitionRate(totals.retained, totals.enrolled) },
      };
    });
  }

  /* -------------------------------- honors ---------------------------------- */

  /**
   * Honors (DO 36 s. 2016 Academic Excellence Award, with the DO 15 s. 2026
   * single award riding along) — one section, one academic year. For every
   * ENROLLED learner: the FINAL grades of ALL the AY's terms, collapsed per
   * subject and per MAPEH family (the parent's FINAL rollup is the learning-
   * area grade — the same folding the SF9's subject-groups view applies, so
   * MAPEH counts ONCE in the GWA); each subject final is the mean of its term
   * finals rounded to the whole number the form reports; the GWA and award
   * come from reports.honors.computeHonors / computeDo15Honors.
   *
   * Section scale is the documented SF6 precedent — a handful of indexed
   * reads inside the same tenant transaction, no per-learner loops.
   */
  async honors(campusId: string, sectionId: string, academicYearId: string): Promise<HonorsReport> {
    return withTenant(this.prisma, campusId, async (tx) => {
      const year = await tx.academicYear.findUnique({
        where: { id: academicYearId },
        select: { id: true, code: true, startsAt: true },
      });
      if (!year) throw new NotFoundException('Academic year not found');
      // No gradingScheme column in this build — the year's code decides
      // (SY 2026-27 onwards runs DO 15; see reports.honors.honorsSchemeForYear).
      const scheme = honorsSchemeForYear(year.code, year.startsAt);

      const campus = await tx.campus.findUnique({
        where: { id: campusId },
        select: { name: true, slug: true },
      });
      if (!campus) throw new NotFoundException('Campus not found');

      const section = await tx.section.findUnique({
        where: { id: sectionId },
        select: {
          id: true,
          name: true,
          gradeLevel: true,
          levelType: true,
          program: true,
          adviser: { select: { name: true } },
        },
      });
      if (!section) throw new NotFoundException('Section not found');

      const terms = await tx.term.findMany({
        where: { academicYearId },
        select: { id: true },
      });
      const termIds = terms.map((term) => term.id);

      const enrollments = await tx.enrollment.findMany({
        where: { sectionId, status: EnrollmentStatus.ENROLLED, academicYearId },
        select: {
          id: true,
          studentId: true,
          student: {
            select: {
              id: true,
              lrn: true,
              person: { select: { firstName: true, lastName: true, middleName: true } },
            },
          },
        },
      });
      enrollments.sort((a, b) =>
        `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
          `${b.student.person.lastName} ${b.student.person.firstName}`,
        ),
      );
      const enrollmentIds = enrollments.map((enrollment) => enrollment.id);

      // Columns: the section's loads across ALL AY terms, deduplicated by
      // subject. A component (Music/Arts/PE/Health) whose parent MAPEH subject
      // is also loaded collapses under it — the parent carries the rollup
      // FINAL — so MAPEH is one learning-area column, like the SF9 prints.
      const loads = termIds.length
        ? await tx.sectionSubject.findMany({
            where: { sectionId, termId: { in: termIds } },
            select: {
              subject: { select: { id: true, code: true, name: true, parentSubjectId: true } },
            },
          })
        : [];
      const subjectById = new Map<string, ReportSubject & { parentSubjectId: string | null }>();
      for (const load of loads) {
        if (!subjectById.has(load.subject.id)) {
          subjectById.set(load.subject.id, {
            subjectId: load.subject.id,
            code: load.subject.code,
            name: load.subject.name,
            parentSubjectId: load.subject.parentSubjectId,
          });
        }
      }
      const subjects: HonorsSubject[] = [...subjectById.values()]
        .filter(
          (subject) =>
            !(subject.parentSubjectId && subjectById.has(subject.parentSubjectId)),
        )
        .map(({ subjectId, code, name }) => ({ subjectId, code, name }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const grades =
        termIds.length && enrollmentIds.length
          ? await tx.grade.findMany({
              where: {
                enrollmentId: { in: enrollmentIds },
                termId: { in: termIds },
                component: GradeComponent.FINAL,
              },
              select: {
                enrollmentId: true,
                subjectId: true,
                transmuted: true,
                rawScore: true,
                baseScore: true,
              },
            })
          : [];
      const finalsByKey = new Map<string, number[]>();
      for (const grade of grades) {
        // Stored transmuted FINAL wins; the sanctioned percentage fallback
        // covers a FINAL row typed before the transmutation ran.
        const fg = grade.transmuted ?? percentOf(grade.rawScore, grade.baseScore);
        if (fg === null) continue;
        const key = `${grade.enrollmentId}:${grade.subjectId}`;
        const bucket = finalsByKey.get(key) ?? [];
        bucket.push(fg);
        finalsByKey.set(key, bucket);
      }

      const rows: HonorsRow[] = enrollments.map((enrollment) => {
        const finalBySubject = subjects.map((subject) => ({
          subjectId: subject.subjectId,
          // Mean of the term finals, as the whole number the form reports.
          final: roundForReport(
            gwaOf(finalsByKey.get(`${enrollment.id}:${subject.subjectId}`) ?? []),
            section.levelType,
          ),
        }));
        const graded = finalBySubject
          .map((cell) => cell.final)
          .filter((value): value is number => value !== null);
        // Both DepEd rules are computed for every Basic Ed row: the DO 36
        // three-band ladder (in force through SY 2025-26) and the DO 15
        // single Academic Excellence Award (GA ≥ 90 AND no FG < 80, from SY
        // 2026-27). The ACTIVE scheme decides which one `award` carries.
        const outcome = computeHonors(graded);
        const do15 = computeDo15Honors(graded);
        const completeRecord = subjects.length > 0 && graded.length === subjects.length;

        if (section.levelType === AcademicLevelType.COLLEGE) {
          // DO 36/DO 15 are Basic Education orders — College rows stay
          // honest, not banded: no award, and the reason says why.
          return {
            studentId: enrollment.student.id,
            enrollmentId: enrollment.id,
            lrn: enrollment.student.lrn,
            name: rosterName(enrollment.student.person),
            finalBySubject,
            gwa: graded.length ? outcome.gwa : null,
            award: null,
            awardLabel: '—',
            do36Award: null,
            do15Award: null,
            eligible: false,
            reasons: ['Honors applies to Basic Education sections only (DO 36 s. 2016)'],
          };
        }

        const activeAward =
          scheme === 'DO15'
            ? do15.eligible && completeRecord
              ? do15.award
              : null
            : outcome.eligible && completeRecord
              ? outcome.award
              : null;
        const reasons = [...(scheme === 'DO15' ? do15.reasons : outcome.reasons)];
        if (graded.length && !completeRecord) {
          reasons.push('Ungraded learning areas on record');
        }
        return {
          studentId: enrollment.student.id,
          enrollmentId: enrollment.id,
          lrn: enrollment.student.lrn,
          name: rosterName(enrollment.student.person),
          finalBySubject,
          gwa: graded.length ? outcome.gwa : null,
          // The award under the year's active scheme (DO 36 needs a final
          // grade in ALL learning areas; DO 15 the same completeness gate).
          award: activeAward,
          awardLabel: honorsAwardLabel(activeAward),
          do36Award: outcome.eligible && completeRecord ? outcome.award : null,
          do15Award: do15.eligible && completeRecord ? do15.award : null,
          eligible: activeAward !== null,
          reasons,
        };
      });

      rows.sort((a, b) => {
        if (a.gwa === null && b.gwa === null) return a.name.localeCompare(b.name);
        if (a.gwa === null) return 1;
        if (b.gwa === null) return -1;
        if (b.gwa !== a.gwa) return b.gwa - a.gwa;
        return a.name.localeCompare(b.name);
      });

      return {
        school: { name: campus.name, code: campus.slug },
        section: {
          id: section.id,
          name: section.name,
          gradeLevel: section.gradeLevel,
          levelType: section.levelType,
          program: section.program,
          adviserName: section.adviser?.name ?? null,
        },
        academicYear: { id: year.id, code: year.code },
        scheme,
        subjects,
        rows,
        summary: {
          learners: rows.length,
          eligible: rows.filter((row) => row.eligible).length,
          highestHonors: rows.filter((row) => row.do36Award === 'HIGHEST_HONORS').length,
          highHonors: rows.filter((row) => row.do36Award === 'HIGH_HONORS').length,
          withHonors: rows.filter((row) => row.do36Award === 'WITH_HONORS').length,
          do15Eligible: rows.filter((row) => row.do15Award === 'ACADEMIC_EXCELLENCE').length,
        },
      };
    });
  }

  /* -------------------------------- helpers -------------------------------- */

  /**
   * The SF5 matrix for one section + term: subject columns (the section's
   * loads for the term), one row per ENROLLED learner with their quarterly
   * grades, GWA and the DO 8 promotion decision, plus the summary counts.
   */
  private async sectionMatrix(
    tx: Tx,
    section: { id: string; levelType: AcademicLevelType },
    termId: string,
  ): Promise<{ subjects: ReportSubject[]; rows: Sf5Row[]; summary: Sf5Report['summary'] }> {
    const loads = await tx.sectionSubject.findMany({
      where: { sectionId: section.id, termId },
      select: { subject: { select: { id: true, code: true, name: true } } },
    });
    // A subject may appear twice on a section's schedule set (two loads) — the
    // report card grades the SUBJECT once, so columns are deduplicated by id.
    const subjectById = new Map<string, ReportSubject>();
    for (const load of loads) {
      if (!subjectById.has(load.subject.id)) {
        subjectById.set(load.subject.id, {
          subjectId: load.subject.id,
          code: load.subject.code,
          name: load.subject.name,
        });
      }
    }
    const subjects = [...subjectById.values()].sort((a, b) => a.name.localeCompare(b.name));

    const enrollments = await tx.enrollment.findMany({
      where: { sectionId: section.id, status: EnrollmentStatus.ENROLLED },
      select: {
        id: true,
        studentId: true,
        student: {
          select: {
            id: true,
            lrn: true,
            person: { select: { firstName: true, lastName: true, middleName: true, sex: true } },
          },
        },
      },
    });
    enrollments.sort((a, b) =>
      `${a.student.person.lastName} ${a.student.person.firstName}`.localeCompare(
        `${b.student.person.lastName} ${b.student.person.firstName}`,
      ),
    );

    const enrollmentIds = enrollments.map((enrollment) => enrollment.id);
    const grades = enrollmentIds.length
      ? await tx.grade.findMany({
          where: { enrollmentId: { in: enrollmentIds }, termId },
          select: {
            enrollmentId: true,
            subjectId: true,
            component: true,
            rawScore: true,
            baseScore: true,
            transmuted: true,
            remarks: true,
          },
        })
      : [];

    const byEnrollment = new Map<string, Map<string, GradeLikeRow[]>>();
    for (const grade of grades) {
      const subjectBucket = byEnrollment.get(grade.enrollmentId) ?? new Map<string, GradeLikeRow[]>();
      const rows = subjectBucket.get(grade.subjectId) ?? [];
      rows.push(grade);
      subjectBucket.set(grade.subjectId, rows);
      byEnrollment.set(grade.enrollmentId, subjectBucket);
    }

    const rows: Sf5Row[] = enrollments.map((enrollment, index) => {
      const bucket = byEnrollment.get(enrollment.id);
      const cells = subjects.map((subject) =>
        quarterlyGrade(section.levelType, bucket?.get(subject.subjectId) ?? []),
      );
      const values = cells.map((cell) => cell.quarterly);
      const failedCount = values.filter((value) => value !== null && value < PASSING_MARK).length;
      // No subjects at all means there is nothing to judge the learner on —
      // reported honestly as Incomplete, never as an automatic Promoted.
      const hasIncomplete = subjects.length === 0 || values.some((value) => value === null);
      return {
        no: index + 1,
        enrollmentId: enrollment.id,
        studentId: enrollment.student.id,
        lrn: enrollment.student.lrn,
        name: rosterName(enrollment.student.person),
        sex: enrollment.student.person.sex,
        grades: subjects.map((subject, i) => ({
          subjectId: subject.subjectId,
          quarterly: cells[i].quarterly,
          remarks: cells[i].remarks,
        })),
        gwa: gwaOf(values),
        failedCount,
        decision: promotionDecision(failedCount, hasIncomplete),
      };
    });

    const summary = {
      enrolled: rows.length,
      promoted: rows.filter((row) => row.decision === 'Promoted').length,
      retained: rows.filter((row) => row.decision === 'Retained').length,
      incomplete: rows.filter((row) => row.decision === 'Incomplete').length,
    };
    return { subjects, rows, summary };
  }
}

/** 'LastName, FirstName MiddleName' — the roster form DepEd forms print. */
function rosterName(person: {
  firstName: string;
  lastName: string;
  middleName: string | null;
}): string {
  return [person.lastName, person.firstName, person.middleName].filter(Boolean).join(', ');
}
