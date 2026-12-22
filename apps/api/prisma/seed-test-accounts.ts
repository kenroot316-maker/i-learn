/**
 * Test-account matrix seed — 11 roles x 3 campuses (JHS / SHS / COLLEGE).
 *
 * Work plan #1 deliverable: one usable login per role per campus so the owner
 * can sign in and test every portal surface. The main seed (prisma/seed.ts)
 * stands up the two demo campuses (hr-main, hr-north); THIS script adds three
 * dedicated level campuses and their accounts WITHOUT touching any existing
 * row — every write is an upsert or a create-only-if-missing, so it is safe to
 * run before, after, or repeatedly alongside the main seed.
 *
 *   Campus-scoped roles (9) — one account on EACH of the three campuses:
 *     CAMPUS_ADMIN, REGISTRAR, PRINCIPAL, DEAN, FACULTY, STUDENT, PARENT,
 *     ACCOUNTING, FFC
 *   Network-scoped roles (2) — campusId null, act across all campuses:
 *     SUPER_ADMIN, HR_OFFICER
 *
 *   => 9 x 3 + 2 = 29 logins covering all 11 roles (docs/TEST-ACCOUNTS.md
 *      prints the full matrix; the console summary at the end does too).
 *
 * Each campus also gets the minimum academic scaffold so a login lands
 * somewhere real: an academic year, a term, one section, two subjects with
 * faculty loads, one enrolled student with a linked guardian, and course-page
 * materials (S22) demonstrating all three honest states — visible now,
 * scheduled, archived — authored by that campus's own faculty. The learner's
 * course pages therefore show content on all three campuses the moment the
 * owner signs in.
 *
 * Run:  npm run db:seed:accounts  (from apps/api or the repo root)
 * Guard: refused when NODE_ENV=production — demo accounts never reach prod,
 *        enforced here AND by scripts/db/seed-accounts-safe.mjs.
 */
import {
  AcademicLevelType,
  EnrollmentStatus,
  PrismaClient,
  Role,
  TermType,
  type Prisma,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';

if (process.env.NODE_ENV === 'production') {
  console.error('Blocked: demo test accounts must never be written to production.');
  process.exit(1);
}

const prisma = new PrismaClient();

const PASSWORD = 'ChangeMe_123';

/** UTC-midnight date literal — same rule as seed.ts's day(): Manila is UTC+8. */
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Staff working week in the SectionSubject.schedule shape (see seed.ts). */
type WorkWeek = Array<{ day: string; start: string; end: string; room: string | null }>;
const sched = (d: string, start: string, end: string, room: string): WorkWeek => [
  { day: d, start, end, room },
];

const OFFICE_WEEK: WorkWeek = [{ day: 'MTWTHF', start: '08:00', end: '17:00', room: null }];
const TEACHING_WEEK: WorkWeek = [{ day: 'MTWTHF', start: '07:30', end: '16:30', room: null }];

/** Runs a unit of work with the tenant session var set (RLS-passing writes). */
async function withTenant<T>(campusId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${campusId}, true)`;
      return fn(tx);
    },
    { timeout: 20 * 60_000, maxWait: 30_000 },
  );
}

/* ── The matrix ────────────────────────────────────────────────────────────
   Each plan is one dedicated level campus. `suffix` builds account emails
   ({role}.{suffix}@aass.local); `staff` names the nine campus-scoped roles
   in fixed order so the console summary reads as a matrix, not a list.     */

const ORG_SLUG = 'holy-rosary-network';

const FLAGS = {
  elections: { enabled: true, tier: 'ADVANCED' as const },
  tasks: { enabled: true, onlineQuizzes: true, analytics: true },
  attendance: { idScan: true },
};

/**
 * Per-campus AI gate. sfc-shs ships deliberately OFF so the AI authorization
 * matrix can prove the fail-closed default AND the real enablement path
 * (SUPER_ADMIN PATCH /tenancy/campuses/:id) against live data.
 */
function flagsFor(plan: CampusPlan) {
  return { ...FLAGS, ai: { enabled: plan.aiEnabled } };
}

interface CampusPlan {
  slug: string;
  name: string;
  suffix: string;
  admissionCode: string;
  levelType: AcademicLevelType;
  staff: Record<
    | 'CAMPUS_ADMIN'
    | 'REGISTRAR'
    | 'PRINCIPAL'
    | 'DEAN'
    | 'FACULTY'
    | 'STUDENT'
    | 'PARENT'
    | 'ACCOUNTING'
    | 'FFC',
    string
  >;
  section: { name: string; gradeLevel: string; program?: string };
  subjects: Array<{
    code: string;
    name: string;
    units: number | null;
    weightGroup: 'LANG_AP_ESP' | 'SCI_MATH' | 'MAPEH_EPP_TLE' | null;
    schedule: WorkWeek;
  }>;
  lrn: string | null;
  guardianOccupation: string;
  relationship: string;
  /** Whether the campus AI assistant flag starts enabled (see flagsFor). */
  aiEnabled: boolean;
}

const CAMPUSES: CampusPlan[] = [
  {
    slug: 'sfc-jhs',
    name: 'SFC JHS Campus',
    suffix: 'jhs',
    admissionCode: 'SFCJHS',
    levelType: AcademicLevelType.JHS,
    staff: {
      CAMPUS_ADMIN: 'Rowena Villaflor',
      REGISTRAR: 'Danilo Panganiban',
      PRINCIPAL: 'Fr. Andres Mercado',
      DEAN: 'Dr. Lorna Belen',
      FACULTY: 'Cristina Navarro',
      STUDENT: 'Miguel Fernandez',
      PARENT: 'Teresa Fernandez',
      ACCOUNTING: 'Ramon Dial',
      FFC: 'Sr. Angela Castro',
    },
    section: { name: 'St. Anne', gradeLevel: 'G7' },
    subjects: [
      { code: 'SCI-G7', name: 'Science 7', units: null, weightGroup: 'SCI_MATH', schedule: sched('MTH', '07:30', '09:00', 'Rm 201') },
      { code: 'MAT-G7', name: 'Mathematics 7', units: null, weightGroup: 'SCI_MATH', schedule: sched('MW', '09:15', '10:45', 'Rm 201') },
    ],
    lrn: '136501234601',
    guardianOccupation: 'Nurse',
    relationship: 'Mother',
    aiEnabled: true,
  },
  {
    slug: 'sfc-shs',
    name: 'SFC SHS Campus',
    suffix: 'shs',
    admissionCode: 'SFCSHS',
    levelType: AcademicLevelType.SHS,
    staff: {
      CAMPUS_ADMIN: 'Lourdes Gatmaitan',
      REGISTRAR: 'Ernesto Salazar',
      PRINCIPAL: 'Fr. Benigno Rivas',
      DEAN: 'Dr. Preciosa Lim',
      FACULTY: 'Gabriel Magsaysay',
      STUDENT: 'Andrea Ocampo',
      PARENT: 'Roberto Ocampo',
      ACCOUNTING: 'Sylvia Marquez',
      FFC: 'Sr. Cecilia Diaz',
    },
    section: { name: 'STEM-A', gradeLevel: 'G11', program: 'STEM' },
    subjects: [
      { code: 'GENBIO-11', name: 'General Biology 1', units: null, weightGroup: 'SCI_MATH', schedule: sched('MTH', '10:00', '11:30', 'Rm 304') },
      { code: 'EAPP-11', name: 'English for Academic and Professional Purposes', units: null, weightGroup: 'LANG_AP_ESP', schedule: sched('MW', '13:00', '14:30', 'Rm 305') },
    ],
    lrn: '136501234602',
    guardianOccupation: 'Engineer',
    relationship: 'Father',
    // Deliberately OFF: the AI matrix flips this through the real admin route.
    aiEnabled: false,
  },
  {
    slug: 'sfc-college',
    name: 'SFC College Campus',
    suffix: 'college',
    admissionCode: 'SFCCOLLEGE',
    levelType: AcademicLevelType.COLLEGE,
    staff: {
      CAMPUS_ADMIN: 'Antonio Villanueva',
      REGISTRAR: 'Myrna Tolentino',
      PRINCIPAL: 'Fr. Carlos Abad',
      DEAN: 'Dr. Elena Rodrigo',
      FACULTY: 'Josefa Bermudez',
      STUDENT: 'Kevin Tan',
      PARENT: 'Grace Tan',
      ACCOUNTING: 'Manuel Ortega',
      FFC: 'Sr. Rita Flores',
    },
    section: { name: 'BSIT 1-A', gradeLevel: '1st Year', program: 'BSIT' },
    subjects: [
      { code: 'IT-201', name: 'Data Structures and Algorithms', units: 3, weightGroup: null, schedule: sched('TTH', '09:00', '10:30', 'ComLab 2') },
      { code: 'ACC-101', name: 'Fundamentals of Accounting', units: 3, weightGroup: null, schedule: sched('MW', '11:00', '12:30', 'Rm 401') },
    ],
    // College learners carry no DepEd LRN — the column is optional by design.
    lrn: null,
    guardianOccupation: 'Accountant',
    relationship: 'Mother',
    aiEnabled: true,
  },
];

const STAFF_ROLES = [
  'CAMPUS_ADMIN',
  'REGISTRAR',
  'PRINCIPAL',
  'DEAN',
  'FACULTY',
  'STUDENT',
  'PARENT',
  'ACCOUNTING',
  'FFC',
] as const;

type StaffRole = (typeof STAFF_ROLES)[number];

/** Employee-number series per campus (User.employeeNo is @unique). */
function employeeNoFor(plan: CampusPlan, role: StaffRole): string | undefined {
  const series = { jhs: 'JH-71', shs: 'SH-72', college: 'CO-73' }[plan.suffix];
  const ordinal = STAFF_ROLES.indexOf(role) + 1;
  // Students and guardians hold no badge — the scanner resolves IDs through
  // employeeNo, so only people who actually carry one should have it.
  if (role === 'STUDENT' || role === 'PARENT') return undefined;
  return `${series}${String(ordinal).padStart(2, '0')}`;
}

const emailFor = (role: string, suffix: string) => `${role.toLowerCase()}.${suffix}@aass.local`;

async function main() {
  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  /* ── Organization (works even if prisma/seed.ts has not run yet) ────────── */
  const org = await prisma.organization.upsert({
    where: { slug: ORG_SLUG },
    update: {},
    create: { name: 'Holy Rosary Educational Network', slug: ORG_SLUG },
  });

  /* ── The two network-scoped roles — usable on every campus ─────────────── */
  await prisma.user.upsert({
    where: { email: 'superadmin@aass.local' },
    // Reseeding restores the documented credential (see seed.ts ensureUser —
    // rotated test-account passwords must not survive a reseed).
    update: { passwordHash, role: Role.SUPER_ADMIN, organizationId: org.id },
    create: {
      email: 'superadmin@aass.local',
      passwordHash,
      name: 'Network Super Admin',
      role: Role.SUPER_ADMIN,
      organizationId: org.id,
      employeeNo: 'NET-0001',
      workSchedule: OFFICE_WEEK,
    },
  });
  await prisma.user.upsert({
    where: { email: 'hr@aass.local' },
    update: { passwordHash, role: Role.HR_OFFICER, organizationId: org.id },
    create: {
      email: 'hr@aass.local',
      passwordHash,
      name: 'HR Officer',
      role: Role.HR_OFFICER,
      organizationId: org.id,
      employeeNo: 'NET-0002',
      workSchedule: OFFICE_WEEK,
    },
  });

  /* ── Per-campus matrix + scaffold ──────────────────────────────────────── */
  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  for (const plan of CAMPUSES) {
    const campus = await prisma.campus.upsert({
      where: { slug: plan.slug },
      update: { featureFlags: flagsFor(plan), admissionCode: plan.admissionCode, levelTypes: [plan.levelType] },
      create: {
        organizationId: org.id,
        name: plan.name,
        slug: plan.slug,
        levelTypes: [plan.levelType],
        faithFormationEnabled: true,
        featureFlags: flagsFor(plan),
        admissionCode: plan.admissionCode,
      },
    });

    /* Staff accounts — nine campus-scoped roles, one login each. */
    const users = {} as Record<StaffRole, { id: string }>;
    for (const role of STAFF_ROLES) {
      users[role] = await prisma.user.upsert({
        where: { email: emailFor(role, plan.suffix) },
        update: { passwordHash, name: plan.staff[role], role, campusId: campus.id },
        create: {
          email: emailFor(role, plan.suffix),
          passwordHash,
          name: plan.staff[role],
          role,
          campusId: campus.id,
          employeeNo: employeeNoFor(plan, role),
          // A faculty member's work week and a class's timetable are the
          // same data shape; teachers get the teaching week, offices the
          // office week — identical to the main seed's convention.
          workSchedule: role === 'FACULTY' ? TEACHING_WEEK : role === 'STUDENT' || role === 'PARENT' ? undefined : OFFICE_WEEK,
        },
      });
    }

    /* Academic scaffold inside the tenant scope. */
    await withTenant(campus.id, async (tx) => {
      // Academic year + term. JHS/SHS run quarters (Q1 live); college runs
      // semesters (S1) — matching the main seed's calendar conventions.
      const isCollege = plan.levelType === AcademicLevelType.COLLEGE;
      const ay = await tx.academicYear.upsert({
        where: { campusId_code: { campusId: campus.id, code: '2026-2027' } },
        update: {},
        create: {
          campusId: campus.id,
          code: '2026-2027',
          startsAt: day('2026-06-01'),
          endsAt: day('2027-03-31'),
        },
      });
      const term = await tx.term.upsert({
        where: { campusId_code: { campusId: campus.id, code: isCollege ? 'S1' : 'Q1' } },
        update: {},
        create: {
          campusId: campus.id,
          academicYearId: ay.id,
          type: isCollege ? TermType.SEMESTER : TermType.QUARTER,
          code: isCollege ? 'S1' : 'Q1',
          startsAt: day('2026-06-01'),
          endsAt: isCollege ? day('2026-10-23') : day('2026-08-14'),
        },
      });

      // Section — adviser is the campus's own faculty.
      const section = await tx.section.upsert({
        where: {
          campusId_academicYearId_gradeLevel_name: {
            campusId: campus.id,
            academicYearId: ay.id,
            gradeLevel: plan.section.gradeLevel,
            name: plan.section.name,
          },
        },
        update: { adviserId: users.FACULTY.id },
        create: {
          campusId: campus.id,
          academicYearId: ay.id,
          name: plan.section.name,
          gradeLevel: plan.section.gradeLevel,
          levelType: plan.levelType,
          program: plan.section.program ?? null,
          adviserId: users.FACULTY.id,
        },
      });

      // Subjects + faculty loads (two per campus — enough for the course
      // pages to show more than one class without padding the roster).
      const loads: Array<{ id: string }> = [];
      for (const s of plan.subjects) {
        const subject = await tx.subject.upsert({
          where: { campusId_code: { campusId: campus.id, code: s.code } },
          update: { name: s.name },
          create: {
            campusId: campus.id,
            code: s.code,
            name: s.name,
            levelType: plan.levelType,
            gradeLevel: plan.section.gradeLevel,
            units: s.units,
            weightGroup: s.weightGroup,
          },
        });
        const existing = await tx.sectionSubject.findFirst({
          where: { campusId: campus.id, sectionId: section.id, subjectId: subject.id, termId: term.id },
        });
        const load =
          existing ??
          (await tx.sectionSubject.create({
            data: {
              campusId: campus.id,
              sectionId: section.id,
              subjectId: subject.id,
              facultyId: users.FACULTY.id,
              termId: term.id,
              schedule: s.schedule,
            },
          }));
        loads.push({ id: load.id });
      }

      // Student + guardian identity rows. Person is cross-campus by design
      // (no campusId, outside RLS) — match on email before creating.
      const studentEmail = emailFor('STUDENT', plan.suffix);
      const parentEmail = emailFor('PARENT', plan.suffix);
      let studentPerson = await tx.person.findFirst({
        where: { email: studentEmail },
        orderBy: { createdAt: 'asc' },
      });
      if (!studentPerson) {
        const [first, ...rest] = plan.staff.STUDENT.split(' ');
        studentPerson = await tx.person.create({
          data: { firstName: first, lastName: rest.join(' '), email: studentEmail },
        });
      }
      let student = await tx.student.findFirst({ where: { personId: studentPerson.id } });
      if (!student) {
        student = await tx.student.create({
          data: { personId: studentPerson.id, campusId: campus.id, lrn: plan.lrn, userId: users.STUDENT.id },
        });
      } else {
        student = await tx.student.update({
          where: { id: student.id },
          data: { campusId: campus.id, userId: users.STUDENT.id },
        });
      }

      let guardianPerson = await tx.person.findFirst({
        where: { email: parentEmail },
        orderBy: { createdAt: 'asc' },
      });
      if (!guardianPerson) {
        const [first, ...rest] = plan.staff.PARENT.split(' ');
        guardianPerson = await tx.person.create({
          data: {
            firstName: first,
            lastName: rest.join(' '),
            email: parentEmail,
            phone: '+63 917 555 0101',
          },
        });
      }
      let guardian = await tx.guardian.findFirst({ where: { personId: guardianPerson.id } });
      if (!guardian) {
        guardian = await tx.guardian.create({
          data: {
            personId: guardianPerson.id,
            campusId: campus.id,
            userId: users.PARENT.id,
            occupation: plan.guardianOccupation,
          },
        });
      } else {
        guardian = await tx.guardian.update({
          where: { id: guardian.id },
          data: { campusId: campus.id, userId: users.PARENT.id },
        });
      }

      await tx.guardianStudent.upsert({
        where: { guardianId_studentId: { guardianId: guardian.id, studentId: student.id } },
        update: {},
        create: { guardianId: guardian.id, studentId: student.id, relationship: plan.relationship },
      });

      // Enrollment (one per student per year — the schema's own uniqueness).
      await tx.enrollment.upsert({
        where: { studentId_academicYearId: { studentId: student.id, academicYearId: ay.id } },
        update: {},
        create: {
          campusId: campus.id,
          studentId: student.id,
          sectionId: section.id,
          academicYearId: ay.id,
          status: EnrollmentStatus.ENROLLED,
        },
      });

      // College structure demo (P39) — only the college campus gets a
      // department, a degree program, the section→course link, and one
      // recorded officers row. Upserts / create-if-missing, like everything
      // else in this file, so re-runs keep the counts stable.
      if (isCollege) {
        const department = await tx.department.upsert({
          where: { campusId_code: { campusId: campus.id, code: 'CCS' } },
          update: { headUserId: users.DEAN.id },
          create: {
            campusId: campus.id,
            code: 'CCS',
            name: 'College of Computer Studies',
            headUserId: users.DEAN.id,
          },
        });
        const course = await tx.course.upsert({
          where: { campusId_code: { campusId: campus.id, code: 'BSIT' } },
          update: {},
          create: {
            campusId: campus.id,
            departmentId: department.id,
            code: 'BSIT',
            name: 'Bachelor of Science in Information Technology',
            years: 4,
          },
        });
        await tx.section.update({ where: { id: section.id }, data: { courseId: course.id } });
        const officerExists = await tx.classOfficer.findFirst({
          where: {
            campusId: campus.id,
            scope: 'SECTION',
            academicYearId: ay.id,
            sectionId: section.id,
            position: 'President',
          },
        });
        if (!officerExists) {
          await tx.classOfficer.create({
            data: {
              campusId: campus.id,
              scope: 'SECTION',
              academicYearId: ay.id,
              sectionId: section.id,
              position: 'President',
              studentId: student.id,
              recordedById: users.DEAN.id,
            },
          });
        }
        console.log('  sfc-college: CCS department, BSIT course linked, 1 class officer (President)');
      }

      /* Course-page materials (S22) — all three honest states on the first
         load, one extra note on the second, authored by the campus's own
         faculty. Create-only: re-runs keep counts stable. */
      const materialSeeds: Record<
        string,
        Array<{
          loadIndex: number;
          title: string;
          body?: string;
          linkUrl?: string;
          availableFrom?: Date;
          archivedAt?: Date;
        }>
      > = {
        'sfc-jhs': [
          { loadIndex: 0, title: 'Welcome to Science 7 — lab safety first', body: 'Bring your lab notebook every MTH. Our first meeting covers safety rules and how we record observations.' },
          { loadIndex: 0, title: 'Quarter project — leaf classification collection', body: 'Start collecting leaves this week. The rubric walks through classification criteria step by step.', linkUrl: 'https://example.com/sci7-leaf-project', availableFrom: weekAhead },
          { loadIndex: 0, title: 'Diagnostic handout (superseded)', body: 'Replaced by the task posted inside the class — kept for reference.', linkUrl: 'https://example.com/sci7-old-diagnostic', archivedAt: dayAgo },
          { loadIndex: 1, title: 'Integers practice set', body: 'Pages 4 to 9 of the workbook. We check answers together on Wednesday.' },
        ],
        'sfc-shs': [
          { loadIndex: 0, title: 'GenBio 1 — microscope lab protocol', body: 'Read the protocol before our first lab session. Handling and cleanup steps are graded.' },
          { loadIndex: 0, title: 'Position paper guidelines', body: 'Format, sources, and deadlines for the EAPP-linked output.', linkUrl: 'https://example.com/genbio-position-paper', availableFrom: weekAhead },
          { loadIndex: 0, title: 'Cell diagram pack (outdated)', body: 'Superseded by the refreshed diagrams inside the first task.', linkUrl: 'https://example.com/genbio-old-diagrams', archivedAt: dayAgo },
          { loadIndex: 1, title: 'Claim-evidence-reasoning template', body: 'Use this for every written analysis this quarter.' },
        ],
        'sfc-college': [
          { loadIndex: 0, title: 'Data structures — course roadmap', body: 'Weekly topics, references, and how the lab sessions map to lectures.' },
          { loadIndex: 0, title: 'Assignment 1 — linked list implementation', body: 'Implement from scratch; the starter repo link goes live next week.', linkUrl: 'https://example.com/it201-assignment1', availableFrom: weekAhead },
          { loadIndex: 0, title: 'Old syllabus (superseded)', body: 'Kept for reference only — the current syllabus is in the course outline task.', linkUrl: 'https://example.com/it201-old-syllabus', archivedAt: dayAgo },
          { loadIndex: 1, title: 'T-account practice worksheet', body: 'Work through the first two pages before Monday’s session.' },
        ],
      };

      const existingMaterials = await tx.learningMaterial.count({
        where: { campusId: campus.id, sectionSubjectId: { in: loads.map((l) => l.id) } },
      });
      if (existingMaterials === 0) {
        await tx.learningMaterial.createMany({
          data: materialSeeds[plan.slug].map((m) => ({
            campusId: campus.id,
            sectionSubjectId: loads[m.loadIndex].id,
            createdById: users.FACULTY.id,
            title: m.title,
            body: m.body ?? null,
            linkUrl: m.linkUrl ?? null,
            availableFrom: m.availableFrom ?? null,
            archivedAt: m.archivedAt ?? null,
          })),
        });
      }
    });

    console.log(`  ${plan.name} (${plan.slug}) — 9 accounts + scaffold + materials ok`);
  }

  /* ── Console summary — the matrix, printable ────────────────────────────── */
  console.log('');
  console.log('Test-account matrix seeded. Password for EVERY account: ' + PASSWORD);
  console.log('');
  console.log('  Network-wide (usable on all campuses):');
  console.log('    SUPER_ADMIN  superadmin@aass.local');
  console.log('    HR_OFFICER   hr@aass.local');
  console.log('');
  for (const plan of CAMPUSES) {
    console.log(`  ${plan.name} — admission code ${plan.admissionCode}`);
    for (const role of STAFF_ROLES) {
      console.log(`    ${role.padEnd(13)} ${emailFor(role, plan.suffix)}`);
    }
    console.log('');
  }
  console.log('  Course pages: sign in as student.{jhs|shs|college}@ and open Tasks —');
  console.log('  every campus shows visible, scheduled, and archived materials (S22).');
  console.log('  Faculty: sign in as faculty.{jhs|shs|college}@, pick a class, post more.');
  console.log('  Full matrix + role guide: docs/TEST-ACCOUNTS.md');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
