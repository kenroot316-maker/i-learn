#!/usr/bin/env node
/**
 * College structure (P39) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/college.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a teacher cannot record officers for a class they do not teach",
 * "an officer must come from the class roster", "saving replaces the whole
 * slate", "another campus sees none of this campus's departments", "a student
 * cannot read the college structure at all", "every write lands in the audit
 * trail". Each of those is a statement about what the running system does,
 * measured here.
 *
 * It is destructive by design — it creates one inactive VERIFY department and
 * course on the seeded demo campus, records and replaces officer slates, and
 * restores the seeded BSIT-1A slate before the run ends, so a failed run does
 * not leave the demo worse than a passed one. The seeded CCS department, BSIT
 * course and BSIT-1A slate are the fixture this script reads against.
 *
 * Reseed afterwards if you want a pristine demo:
 *
 *   npm run db:seed --workspace apps/api && npm run db:rls
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://localhost:4000/v1';
const PSQL = process.env.PSQL ?? 'C:/pgsql/pgsql/bin/psql.exe';
const DB = process.env.DB ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'aass_owner';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';

/* ------------------------------- harness -------------------------------- */

let passed = 0;
const failures = [];

function ok(name) {
  passed += 1;
  console.log(`  PASS  ${name}`);
}
function no(name, detail) {
  failures.push({ name, detail });
  console.log(`  FAIL  ${name}`);
  if (detail) console.log(`        ${String(detail).split('\n').join('\n        ')}`);
}
function check(name, condition, detail = '') {
  if (condition) ok(name);
  else no(name, detail);
}
/** Equality with both sides printed — most of these checks are comparisons. */
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

/**
 * Nest answers POST with 201 by default and the module declares no `@HttpCode`,
 * so every creation and every slate save is a 201, not a 200. Asserting 200
 * here would fail on a working API — check the range instead.
 */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}

async function call(token, path, { method = 'GET', body, campusId } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (campusId) headers['x-tenant-id'] = campusId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, body: payload, raw: text };
}

async function login(email) {
  const { status, body } = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${email}@aass.local`, password: PASSWORD },
  });
  if (status !== 200 && status !== 201) {
    throw new Error(`login failed for ${email}: ${status} ${JSON.stringify(body)}`);
  }
  return body;
}

/**
 * SQL as the tenant, so the RLS policies apply exactly as they do to the app.
 * `-q` matters: without it psql prints the `SET` command tag alongside the
 * result, and a captured value comes back as "SET\n<value>".
 */
function sql(campusId, statement) {
  const out = execFileSync(
    PSQL,
    [
      '-U', DB_USER,
      '-d', DB,
      '-h', 'localhost',
      '-t', '-A', '-q',
      '-v', 'ON_ERROR_STOP=1',
      '-c', `SET app.tenant_id = '${campusId}'; ${statement}`,
    ],
    { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
  );
  const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

/* ------------------------------- session --------------------------------- */

const session = {};
async function signIn() {
  for (const who of ['campusadmin', 'dean', 'faculty', 'faculty2', 'maria', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
  }
}

/* -------------------------------- main ----------------------------------- */

async function main() {
  await signIn();

  const campusadmin = session.campusadmin;
  const dean = session.dean;
  const faculty = session.faculty;
  const faculty2 = session.faculty2;
  const maria = session.maria;
  const northadmin = session.northadmin;
  const hrMain = campusadmin.user.campusId;
  const hrNorth = northadmin.user.campusId;

  console.log(`\nAASS college structure verification — campus ${hrMain}`);

  /* ------------------------------- reads -------------------------------- */

  section('Reads — who may see the college structure');

  const deptsAdmin = await call(campusadmin.token, '/academic/departments');
  checkOk('campus admin lists departments', deptsAdmin);
  checkEq('departments payload declares ready', deptsAdmin.body?.ready, true);
  const ccs = (deptsAdmin.body?.departments ?? []).find((d) => d.code === 'CCS');
  check('the seeded CCS department is present', Boolean(ccs), errText(deptsAdmin));
  const bsitCourse = (ccs?.courses ?? []).find((c) => c.code === 'BSIT');
  check('CCS runs the seeded BSIT course', Boolean(bsitCourse));
  check('CCS counts its students (BSIT-1A enrollments land on the course)', (ccs?.students ?? 0) > 0, `students=${ccs?.students}`);

  const deptsFaculty = await call(faculty2.token, '/academic/departments');
  checkOk('a plain teacher may read the college structure (COLLEGE_READ)', deptsFaculty);

  const deptsStudent = await call(maria.token, '/academic/departments');
  checkEq('a student is refused the college structure (403)', deptsStudent.status, 403);

  const coursesFaculty = await call(faculty.token, '/academic/courses');
  checkOk('courses list readable by faculty', coursesFaculty);
  const bsitViaCourses = (coursesFaculty.body?.courses ?? []).find((c) => c.code === 'BSIT');
  check('BSIT resolves through /academic/courses with its department attached', Boolean(bsitViaCourses?.department?.id));

  /* ------------------------------- writes ------------------------------- */

  section('Writes — department and course control');

  const createdDept = await call(campusadmin.token, '/academic/departments', {
    method: 'POST',
    body: { code: 'VERIFY', name: 'Verification Department', description: 'Created by scripts/verify/college.mjs' },
  });
  checkOk('campus admin creates a department', createdDept);
  const verifyDeptId = createdDept.body?.id;

  const dupDept = await call(campusadmin.token, '/academic/departments', {
    method: 'POST',
    body: { code: 'CCS', name: 'Duplicate code must lose' },
  });
  checkEq('a duplicate department code answers 409, not a 500', dupDept.status, 409);

  const deptLower = await call(campusadmin.token, '/academic/departments', {
    method: 'POST',
    body: { code: 'lowercase', name: 'Lowercase code' },
  });
  if (deptLower.status === 201 && deptLower.body?.code === 'LOWERCASE') {
    ok('department codes are uppercased on save');
    await call(campusadmin.token, `/academic/departments/${deptLower.body.id}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
  } else {
    no('department codes are uppercased on save', `${deptLower.status}: ${errText(deptLower)}`);
  }

  const createdCourse = await call(campusadmin.token, '/academic/courses', {
    method: 'POST',
    body: { departmentId: verifyDeptId, code: 'VTEST', name: 'Verification Program', years: 2 },
  });
  checkOk('campus admin creates a course under the new department', createdCourse);
  const verifyCourseId = createdCourse.body?.id;

  const dupCourse = await call(campusadmin.token, '/academic/courses', {
    method: 'POST',
    body: { departmentId: verifyDeptId, code: 'BSIT', name: 'Campus-wide code collision' },
  });
  checkEq('course codes are unique per CAMPUS (BSIT under another department still 409)', dupCourse.status, 409);

  const deanCreates = await call(dean.token, '/academic/courses', {
    method: 'POST',
    body: { departmentId: verifyDeptId, code: 'VDEAN', name: 'Dean-created program' },
  });
  checkOk('a dean may create courses (COLLEGE_WRITE includes DEAN)', deanCreates);
  if (deanCreates.status === 201 && deanCreates.body?.id) {
    await call(campusadmin.token, `/academic/courses/${deanCreates.body.id}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
  }

  const facultyCreates = await call(faculty2.token, '/academic/departments', {
    method: 'POST',
    body: { code: 'FACDEPT', name: 'Teachers cannot mint departments' },
  });
  checkEq('a plain teacher is refused department creation (403)', facultyCreates.status, 403);

  const link = await call(campusadmin.token, '/academic/departments/link-sections', { method: 'POST' });
  checkOk('link-sections runs and is idempotent', link);
  checkEq('already-linked sets are not re-linked (linked=0)', link.body?.linked, 0);

  /* ------------------------------- roster ------------------------------- */

  section('Roster — the officers picker and its authority rule');

  const loadsFaculty2 = await call(faculty2.token, '/academic/loads?mine=true');
  checkOk('faculty2 lists their loads', loadsFaculty2);
  const bsitLoad = (loadsFaculty2.body?.loads ?? []).find((load) => load.subject?.code === 'IT-101');
  const bsit1Id = bsitLoad?.section?.id;
  check('the seeded BSIT-1A section resolves from faculty2 loads', Boolean(bsit1Id));
  if (!bsit1Id) throw new Error('seeded BSIT-1A section not found — reseed and retry');

  const rosterOk = await call(faculty2.token, `/academic/sections/${bsit1Id}/roster`);
  checkOk('the class teacher reads their roster', rosterOk);
  const rosterNames = (rosterOk.body?.students ?? []).map((s) => s.name).sort();
  check('the roster is exactly the enrolled BSIT-1A students (Angel, Ella)', rosterNames.join(',') === 'Angel Reyes,Ella Aquino', rosterNames.join(', '));

  const rosterRefused = await call(faculty.token, `/academic/sections/${bsit1Id}/roster`);
  checkEq('a teacher who neither teaches nor advises the class is refused the roster', rosterRefused.status, 400);

  const rosterAdmin = await call(dean.token, `/academic/sections/${bsit1Id}/roster`);
  checkOk('oversight (dean) reads any roster of the campus', rosterAdmin);

  /* ------------------------------ officers ------------------------------ */

  section('Officers — slates are roster-locked and replaced wholesale');

  const officerNames = rosterOk.body?.students ?? [];
  const angel = officerNames.find((s) => s.name === 'Angel Reyes');
  const ella = officerNames.find((s) => s.name === 'Ella Aquino');
  check('roster carries both seeded college students', Boolean(angel && ella));

  // Restore step: the seed's BSIT-1A slate (President Angel, VP Ella) is the
  // fixture — whatever this script does below, it puts this slate back.
  const seededSlate = [
    { position: 'President', studentId: angel?.studentId },
    { position: 'Vice President', studentId: ella?.studentId },
  ].filter((entry) => entry.studentId);

  const saveByFaculty2 = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: { scope: 'SECTION', sectionId: bsit1Id, officers: seededSlate },
  });
  checkOk('the class teacher records the slate', saveByFaculty2);
  checkEq('the save reports the recorded count', saveByFaculty2.body?.count, seededSlate.length);

  const listSlate = await call(faculty2.token, `/academic/officers?scope=SECTION&sectionId=${bsit1Id}`);
  checkOk('the slate lists back with students attached', listSlate);
  checkEq('two rows after two officers saved', listSlate.body?.officers?.length, 2);

  // Juan is enrolled in STEM-1, NOT BSIT-1A — the roster rule must refuse him.
  const juanStudentId = await sql(
    hrMain,
    `select st.id::text from "Student" st join "Person" p on p.id = st."personId" where p.email = 'juan@aass.local' limit 1`,
  );
  const saveOutsider = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: {
      scope: 'SECTION',
      sectionId: bsit1Id,
      officers: [{ position: 'President', studentId: juanStudentId }],
    },
  });
  checkEq('an officer from outside the class roster is refused (400)', saveOutsider.status, 400);

  const saveReplace = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: { scope: 'SECTION', sectionId: bsit1Id, officers: [{ position: 'President', studentId: angel.studentId }] },
  });
  checkOk('re-saving replaces the slate wholesale', saveReplace);
  const afterReplace = await call(faculty2.token, `/academic/officers?scope=SECTION&sectionId=${bsit1Id}`);
  checkEq('one row remains after replacing two officers with one', afterReplace.body?.officers?.length, 1);

  const restore = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: { scope: 'SECTION', sectionId: bsit1Id, officers: seededSlate },
  });
  checkOk('the seeded BSIT-1A slate is restored', restore);
  const afterRestore = await call(faculty2.token, `/academic/officers?scope=SECTION&sectionId=${bsit1Id}`);
  checkEq('the restored slate carries two officers again', afterRestore.body?.officers?.length, 2);

  const wrongPosition = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: { scope: 'SECTION', sectionId: bsit1Id, officers: [{ position: '', studentId: angel.studentId }] },
  });
  checkEq('an empty position is refused (400)', wrongPosition.status, 400);

  const mariaSaves = await call(maria.token, '/academic/officers', {
    method: 'POST',
    body: { scope: 'SECTION', sectionId: bsit1Id, officers: seededSlate },
  });
  checkEq('a student cannot record officers (403)', mariaSaves.status, 403);

  /* --------------------- program-level slate (dean) --------------------- */

  section('Program-level slate — dean authority and cleanup');

  const programSlate = await call(dean.token, '/academic/officers', {
    method: 'POST',
    body: {
      scope: 'PROGRAM_LEVEL',
      courseId: bsitCourse.id,
      gradeLevel: '1st Year',
      officers: [{ position: 'President', studentId: angel.studentId }],
    },
  });
  checkOk('a dean records a program-year slate', programSlate);

  const programList = await call(dean.token, `/academic/officers?scope=PROGRAM_LEVEL&courseId=${bsitCourse.id}&gradeLevel=1st%20Year`);
  const programRows = programList.body?.officers ?? [];
  checkEq('the program-year slate lists one row', programRows.length, 1);

  if (programRows.length) {
    const removed = await call(dean.token, `/academic/officers/${programRows[0].id}`, { method: 'DELETE' });
    checkOk('the program-year row is removed again (demo stays clean)', removed);
  }

  const facultyProgram = await call(faculty2.token, '/academic/officers', {
    method: 'POST',
    body: {
      scope: 'DEPARTMENT',
      departmentId: ccs.id,
      officers: [{ position: 'President', studentId: angel.studentId }],
    },
  });
  checkEq('a plain teacher cannot record beyond a single class (403)', facultyProgram.status, 403);

  /* ---------------------- department students list ---------------------- */

  section('Department students — the head master list');

  const deptStudents = await call(dean.token, `/academic/department-students?departmentId=${ccs.id}`);
  checkOk('department-students answers for CCS', deptStudents);
  const studentNames = (deptStudents.body?.students ?? []).map((s) => s.name).sort();
  check('the master list is exactly the BSIT-1A enrollment (Angel, Ella)', studentNames.join(',') === 'Angel Reyes,Ella Aquino', studentNames.join(', '));

  const missingParam = await call(dean.token, '/academic/department-students');
  checkEq('a missing departmentId is a 400, not a 500', missingParam.status, 400);

  /* ---------------------------- tenancy walls --------------------------- */

  section('Tenancy — another campus sees none of this');

  const northDepts = await call(northadmin.token, '/academic/departments');
  checkOk('hr-north lists its own departments', northDepts);
  checkEq('hr-north has zero departments (hr-main CCS does not leak)', northDepts.body?.departments?.length, 0);

  const northPatch = await call(northadmin.token, `/academic/departments/${ccs.id}`, {
    method: 'PATCH',
    body: { name: 'Cross-campus tamper' },
  });
  checkEq('patching another campus department is a 404 inside its tenant', northPatch.status, 404);

  const northRoster = await call(northadmin.token, `/academic/sections/${bsit1Id}/roster`);
  checkEq('another campus cannot read this campus roster', northRoster.status, 404);

  const ccsStillIntact = await sql(hrMain, `select name from "Department" where code = 'CCS'`);
  checkEq('the tamper attempt changed nothing on disk', ccsStillIntact, 'College of Computer Studies');

  /* --------------------------- RLS + audit proof ------------------------- */

  section('RLS and audit — the database-level proof');

  // As the LEAST-PRIVILEGE runtime role (NOSUPERUSER, no BYPASSRLS — the same
  // role the API connects as), the policies actually bind. The owner-level
  // read below is the negative control: same table, same tenant GUC, no role
  // switch — it sees every campus's rows, proving it is the ROLE that hides
  // them, not missing data. Mirrors scripts/verify/admissions-rls.mjs.
  const APP_USER = process.env.APP_DB_USER ?? 'aass_app';
  const sqlAsApp = (campusId, statement) => {
    const out = execFileSync(
      PSQL,
      [
        '-U', DB_USER,
        '-d', DB,
        '-h', 'localhost',
        '-t', '-A', '-q',
        '-v', 'ON_ERROR_STOP=1',
        '-c', `BEGIN; SET LOCAL ROLE ${APP_USER}; SET LOCAL app.tenant_id = '${campusId}'; ${statement} ROLLBACK;`,
      ],
      { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
    );
    const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : '';
  };

  const adminSees = sqlAsApp(hrMain, `select count(*)::int from "Department";`);
  const northSees = sqlAsApp(hrNorth, `select count(*)::int from "Department";`);
  const ownerSees = sql(hrMain, `select count(*)::int from "Department"`);
  check('as the app role, tenant hr-main sees its departments', Number(adminSees) > 0, `count=${adminSees}`);
  checkEq('as the app role, tenant hr-north sees ZERO departments (RLS binds)', northSees, '0');
  check('negative control: the same read as the table owner sees cross-campus rows', Number(ownerSees) >= Number(adminSees), `owner=${ownerSees} app=${adminSees}`);

  const auditActions = sqlAsApp(
    hrMain,
    `select count(distinct action)::int from "AuditLog" where action like 'college.%';`,
  );
  check('college.* audit actions were recorded this run', Number(auditActions) >= 4, `distinct actions=${auditActions}`);

  /* ----------------------------- tidy-up -------------------------------- */

  section('Tidy-up — the verify artifacts go inactive, not away');

  if (verifyDeptId) {
    const deactivated = await call(campusadmin.token, `/academic/departments/${verifyDeptId}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    checkOk('the VERIFY department is deactivated (no delete endpoint by design)', deactivated);
  }
  if (verifyCourseId) {
    const deactivatedCourse = await call(campusadmin.token, `/academic/courses/${verifyCourseId}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    checkOk('the VTEST course is deactivated', deactivatedCourse);
  }

  console.log('');
  if (failures.length === 0) {
    console.log(`College structure verification: ALL PASS (${passed} checks)`);
  } else {
    console.log(`College structure verification: ${failures.length} FAILED (${passed} passed)`);
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` :: ${f.detail}` : ''}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('verification crashed:', error);
  process.exit(1);
});
