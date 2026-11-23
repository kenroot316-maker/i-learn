#!/usr/bin/env node
/**
 * Attendance 2.0 (Phase 2) — the end-to-end scan matrix.
 *
 * Run against the running API:  node scripts/verify/attendance.mjs
 *
 * The claims that matter here cannot be settled by reading the code, because
 * every one of them is a statement about what the running system does with a
 * clock, a database race and a nullable unique index:
 *
 *   - a second read of the same badge is a DUPLICATE and produces ONE mark,
 *     for a learner and for a member of staff alike;
 *   - a refusal is RECORDED (UNKNOWN / WRONG_SECTION / NOT_ENROLLED / TOO_EARLY /
 *     CLOSED), never silently dropped, and a refusal never claims the dedup key;
 *   - lateness is measured against the session's own window, and the number the
 *     ledger shows is the number the clock implies;
 *   - IN then OUT sets `timeOut` on the same row rather than a second one;
 *   - the one-session-per-class-per-day rule holds for a homeroom, where the
 *     schema's `@@unique` does NOT constrain it — the partial index does.
 *
 * It is destructive by design. It opens four sessions, scans into them, writes a
 * throwaway learner's row directly in SQL, and leaves the ledger behind as the
 * evidence. Reseed afterwards:
 *
 *   npm run db:seed && npm run db:rls
 *
 * The timing cases are dated to make the clock behave rather than to model a
 * school day: `early` is dated TOMORROW so the bell is always more than an hour
 * away (TOO_EARLY holds whatever time of day this runs) and `late` is dated
 * YESTERDAY so the bell is unambiguously in the past. A test that only passes
 * before 23:00 is not a test.
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://localhost:4000/v1';
const PSQL = process.env.PSQL ?? 'C:/pgsql/pgsql/bin/psql.exe';
const DB = process.env.DB ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'aass_owner';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';
const PASSWORD = 'ChangeMe_123';

/* ------------------------------- harness -------------------------------- */

let passed = 0;
const failures = [];
/** Checks the run could not make, with the reason — never counted as passes. */
const skipped = [];

function ok(name) {
  passed += 1;
  console.log(`  \x1b[32mPASS\x1b[0m  ${name}`);
}
function no(name, detail) {
  failures.push({ name, detail });
  console.log(`  \x1b[31mFAIL\x1b[0m  ${name}`);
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
  console.log(`\n\x1b[1m== ${title} ==\x1b[0m`);
}

/**
 * Nest answers POST with 201 by default and the module declares no `@HttpCode`,
 * so every creation and every state transition is a 201, not a 200. Asserting
 * 200 here would fail on a working API — check the range instead.
 */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}

async function call(token, path, { method = 'GET', body, campusId } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  // `x-tenant-id`, not `X-Campus-Id`. A campus-bound account has its campus
  // forced from the token and may only restate it, so this is sent solely for
  // the network-scoped caller that selects a campus on purpose.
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
 *
 * `-q` matters: without it psql prints the `SET` command tag alongside the
 * result, and a captured value would come back as "SET\n<value>". Quiet output,
 * and the last line is taken defensively on top of that.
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

const MIN = 60_000;

/* -------------------------------- clock --------------------------------- */

/**
 * Manila is UTC+8 year-round, and the API's day helpers are pinned to that
 * calendar — `today()` reads the host's local date components, which on this
 * host are Manila's. Formatting through an explicit +8 shift keeps this script
 * honest about which clock it is speaking, even though the two agree here.
 */
const MANILA_OFFSET = 8 * 60 * MIN;
const manilaNow = (offsetMinutes = 0) => new Date(Date.now() + MANILA_OFFSET + offsetMinutes * MIN);

/** `'HH:MM'` in Manila, `offsetMinutes` from now. */
function manilaHm(offsetMinutes = 0) {
  const d = manilaNow(offsetMinutes);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** `'YYYY-MM-DD'` in Manila, `offsetDays` from today. */
function manilaDay(offsetDays = 0) {
  const d = manilaNow(offsetDays * 24 * 60);
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${month}-${day}`;
}

/** The instant a Manila wall-clock time happens on a Manila calendar day. */
function manilaInstant(day, hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hours, minutes) - MANILA_OFFSET);
}

/* -------------------------------- state --------------------------------- */

const session = {};
const ctx = {};

/** The window the timing cases are judged against. */
const BELL = { startsAt: '07:30', endsAt: '08:30' };

async function signIn() {
  for (const email of [
    'superadmin', 'campusadmin', 'faculty', 'faculty2', 'maria', 'juan',
    'parent', 'northadmin',
  ]) {
    const result = await login(email);
    session[email] = { token: result.accessToken, user: result.user };
  }
}

/** Open a session and fail loudly if the API refuses — every later step needs it. */
async function open(scope, extra = {}) {
  const created = await call(session.faculty.token, '/attendance/sessions', {
    method: 'POST',
    body: { ...scope, ...extra },
  });
  if (created.status !== 201) {
    throw new Error(`could not open a session: ${created.status} ${errText(created)}`);
  }
  return created.body.session;
}

async function scan(sessionId, idValue, kind = 'IN', token = session.faculty.token) {
  return call(token, '/attendance/scan', {
    method: 'POST',
    body: { sessionId, idValue, kind, deviceLabel: 'verify.mjs' },
  });
}

/** The row for one learner on a board, by last name. */
const rowFor = (board, lastName) =>
  (board?.rows ?? []).find((row) => row.lastName === lastName) ?? null;

/* --------------------------------- main --------------------------------- */

async function main() {
  await signIn();

  const faculty = session.faculty;
  const faculty2 = session.faculty2;
  const maria = session.maria;
  const admin = session.superadmin;
  const campusAdmin = session.campusadmin;
  const north = session.northadmin;
  const hrMain = faculty.user.campusId;
  const hrNorth = north.user.campusId;

  console.log(`\nAASS attendance 2.0 verification — campus ${hrMain}`);
  console.log(`  run at ${manilaHm()} Manila, ${manilaDay()} (UTC+8)`);

  /* ------------------------------- setup -------------------------------- */

  section('0. Resolve the seeded fixtures');

  const today = await call(faculty.token, '/attendance/sessions');
  checkEq('GET /attendance/sessions answers (not swallowed by /sessions/:id)', today.status, 200);
  checkEq('the default day is today', today.body.date, manilaDay());
  checkEq('and the API says so too', today.body.isToday, true);

  ctx.open = (today.body.sessions ?? []).find((s) => s.subjectCode === 'MAT-G7');
  ctx.seededClosed = (today.body.sessions ?? []).find((s) => s.subjectCode === 'SCI-G7');
  check('the seed left an OPEN MAT-G7 session for today', Boolean(ctx.open));
  check('and a CLOSED SCI-G7 session', Boolean(ctx.seededClosed));
  if (!ctx.open || !ctx.seededClosed) {
    throw new Error('the attendance seed is missing — run: npm run db:seed && npm run db:rls');
  }
  ctx.sectionId = ctx.open.sectionId;
  ctx.loadId = ctx.open.loadId;

  const northSessions = await call(north.token, '/attendance/sessions');
  const foreignClass = (northSessions.body.sessions ?? []).find((row) => row.loadId && row.sectionId);
  check('the second campus has a class fixture for tenant-boundary testing', Boolean(foreignClass));
  if (foreignClass) {
    const foreignLoadOpen = await call(faculty.token, '/attendance/sessions', {
      method: 'POST',
      body: { loadId: foreignClass.loadId, date: manilaDay(3), ...BELL },
    });
    checkEq('a faculty member cannot resolve a teaching load from another campus', foreignLoadOpen.status, 404);
    const foreignSectionOpen = await call(faculty.token, '/attendance/sessions', {
      method: 'POST',
      body: { sectionId: foreignClass.sectionId, date: manilaDay(3), ...BELL },
    });
    checkEq('a faculty member cannot resolve a homeroom section from another campus', foreignSectionOpen.status, 404);
  }
  const campusAdminManualMark = await call(campusAdmin.token, '/attendance/mark', {
    method: 'POST',
    body: { loadId: ctx.loadId, date: manilaDay(), records: [] },
  });
  checkEq('Campus Admin can oversee but cannot manually alter learner attendance',
    campusAdminManualMark.status, 403);
  const campusAdminOpenSession = await call(campusAdmin.token, '/attendance/sessions', {
    method: 'POST',
    body: { loadId: ctx.loadId, date: manilaDay() },
  });
  checkEq('Campus Admin cannot open a faculty roll-call session',
    campusAdminOpenSession.status, 403);
  checkEq('the seeded session carries a timetable window', ctx.open.startsAt !== null, true);

  const students = await call(faculty.token, '/students');
  if (students.status !== 200) throw new Error(`/students failed: ${errText(students)}`);
  ctx.students = Object.fromEntries(
    students.body.map((student) => [student.person.firstName, student]),
  );
  check('Maria and Juan are readable, with LRNs',
    Boolean(ctx.students.Maria?.lrn && ctx.students.Juan?.lrn),
    JSON.stringify(Object.keys(ctx.students)));

  const leadership = await call(campusAdmin.token, '/attendance/sessions');
  check('a campus admin sees the whole campus day, not one teacher\u2019s',
    leadership.body.sessions.length >= today.body.sessions.length);

  /* ------------------------- 1. the seeded board ------------------------- */

  section('1. The live board reads the seeded ledger');

  const board = await call(faculty.token, `/attendance/sessions/${ctx.open.id}`);
  checkEq('GET /attendance/sessions/:id answers', board.status, 200);
  checkEq('every enrolled learner is listed, marked or not', board.body.summary.total, 4);
  checkEq('two are marked', board.body.summary.marked, 2);
  checkEq('the board names the section', board.body.session.sectionName, 'Amethyst');
  checkEq('and the subject', board.body.session.subjectCode, 'MAT-G7');

  const mariaRow = rowFor(board.body, 'Santos');
  const biancaRow = rowFor(board.body, 'Torres');
  checkEq('Maria is PRESENT', mariaRow?.status, 'PRESENT');
  checkEq('with an IN time', mariaRow?.timeIn !== null, true);
  checkEq('and an OUT time — IN then OUT wrote one row, not two', mariaRow?.timeOut !== null, true);
  checkEq('Bianca is LATE', biancaRow?.status, 'LATE');
  checkEq('with the lateness the window implies (07:52 against a 07:30 bell, 15m grace)',
    biancaRow?.minutesLate, 22);
  check('the seed\u2019s refusals are in the board\u2019s own scan list',
    (board.body.scans ?? []).some((s) => s.result === 'DUPLICATE') &&
    (board.body.scans ?? []).some((s) => s.result === 'UNKNOWN') &&
    (board.body.scans ?? []).some((s) => s.result === 'WRONG_SECTION'));

  /* ---------------------------- 2. refusals ------------------------------ */

  section('2. Every kind of refusal is recorded, and none of them claims a key');

  const unknown = await scan(ctx.open.id, '999999999999');
  checkEq('an ID resolving to nobody is UNKNOWN', unknown.body.result, 'UNKNOWN');
  checkEq('and is not applied', unknown.body.applied, false);
  checkEq('with the operator-facing reason', unknown.body.message, 'ID not recognised');

  // Juan is enrolled — in STEM-1, not Amethyst. Right campus, wrong class.
  const wrongSection = await scan(ctx.open.id, ctx.students.Juan.lrn);
  checkEq('another section\u2019s learner is WRONG_SECTION', wrongSection.body.result, 'WRONG_SECTION');
  checkEq('and is named, so the operator knows who to redirect',
    wrongSection.body.person?.name, 'Juan Dela Cruz');

  // A learner on NO roster at all. The demo campus has no such person, because
  // inventing one would put a student row in front of every other view — so the
  // precondition is built here, measured, and removed again.
  const NO_ROSTER_LRN = 'VERIFY-NOROSTER-1';
  sql(hrMain, `INSERT INTO "Person" (id, "firstName", "lastName") VALUES ('verify-noroster-person', 'Verify', 'NoRoster') ON CONFLICT (id) DO NOTHING`);
  sql(hrMain, `INSERT INTO "Student" (id, "personId", "campusId", lrn) VALUES ('verify-noroster-student', 'verify-noroster-person', '${hrMain}', '${NO_ROSTER_LRN}') ON CONFLICT (id) DO NOTHING`);
  const noRoster = await scan(ctx.open.id, NO_ROSTER_LRN);
  checkEq('an LRN on no roster at all is NOT_ENROLLED', noRoster.body.result, 'NOT_ENROLLED');
  sql(hrMain, `DELETE FROM "AttendanceScan" WHERE "studentId" = 'verify-noroster-student'`);
  sql(hrMain, `DELETE FROM "Student" WHERE id = 'verify-noroster-student'`);
  sql(hrMain, `DELETE FROM "Person" WHERE id = 'verify-noroster-person'`);
  checkEq('the throwaway learner is gone again',
    sql(hrMain, `SELECT count(*)::text FROM "Student" WHERE id = 'verify-noroster-student'`), '0');

  const closedSeed = await scan(ctx.seededClosed.id, ctx.students.Maria.lrn);
  checkEq('a CLOSED session refuses with CLOSED rather than an error', closedSeed.body.result, 'CLOSED');
  checkEq('and says so', closedSeed.body.message, 'Session closed');

  // Refusals must not carry a dedup key. If they did, the UNKNOWN above would
  // have poisoned a key a later real badge might need — and the whole "record
  // the refusal" design would start blocking legitimate scans.
  checkEq('no refusal ever claims the dedup key',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceScan" WHERE "dedupKey" IS NOT NULL AND "result" <> 'ACCEPTED'`),
    '0');
  checkEq('and every acceptance does claim one',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceScan" WHERE "dedupKey" IS NULL AND "result" = 'ACCEPTED'`),
    '0');
  check('the ledger kept the raw ID that was read',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceScan" WHERE "idValue" = '999999999999'`) !== '0');

  /* --------------------- 3. the clock decides the mark ------------------- */

  section('3. The window, not the scanner, decides PRESENT / LATE / TOO_EARLY');

  // Dated YESTERDAY: the bell is unambiguously behind us whatever the hour.
  const yesterday = manilaDay(-1);
  const late = await open({ loadId: ctx.loadId }, { date: yesterday, graceMinutes: 15, ...BELL });

  const lateScan = await scan(late.id, ctx.students.Maria.lrn, 'IN');
  checkEq('a scan well past the bell is ACCEPTED', lateScan.body.result, 'ACCEPTED');
  checkEq('and reads LATE', lateScan.body.mark?.status, 'LATE');

  // The API's own arithmetic, recomputed here: whole minutes from the bell.
  const bell = manilaInstant(yesterday, BELL.startsAt);
  const expectedLate = Math.round((Date.now() - bell.getTime()) / MIN);
  check('the lateness reported is the real minutes since the bell',
    Math.abs((lateScan.body.mark?.minutesLate ?? -1) - expectedLate) <= 1,
    `expected ~${expectedLate}, got ${lateScan.body.mark?.minutesLate}`);

  // The same badge again, in the same session, on the same kind. This is the
  // deterministic duplicate: unlike the seeded one it cannot be TOO_EARLY,
  // because the window it is judged against is already hours behind us.
  const lateAgain = await scan(late.id, ctx.students.Maria.lrn, 'IN');
  checkEq('the same badge twice in one session is DUPLICATE', lateAgain.body.result, 'DUPLICATE');
  checkEq('and REPORTS the person it refused', lateAgain.body.person?.name, 'Maria Santos');
  checkEq('the refusal sits in the ledger beside the acceptance',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceScan" WHERE "sessionId" = '${late.id}' AND "result" = 'DUPLICATE'`),
    '1');
  checkEq('and exactly one mark was written for it',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceRecord" WHERE "enrollmentId" = '${mariaRow.enrollmentId}' AND "loadId" = '${ctx.loadId}' AND "date" = '${yesterday}'`),
    '1');

  const outScan = await scan(late.id, ctx.students.Maria.lrn, 'OUT');
  checkEq('a scan OUT is ACCEPTED', outScan.body.result, 'ACCEPTED');
  checkEq('and sets timeOut on the row the IN created', outScan.body.mark?.timeOut !== null, true);
  checkEq('rather than opening a second row',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceRecord" WHERE "enrollmentId" = '${mariaRow.enrollmentId}' AND "loadId" = '${ctx.loadId}' AND "date" = '${yesterday}'`),
    '1');

  // Dated TOMORROW: the bell is always more than the 60-minute early margin away.
  const tomorrow = manilaDay(1);
  const early = await open({ loadId: ctx.loadId }, { date: tomorrow, graceMinutes: 15, ...BELL });
  const earlyScan = await scan(early.id, ctx.students.Maria.lrn, 'IN');
  checkEq('a scan more than an hour before the bell is TOO_EARLY', earlyScan.body.result, 'TOO_EARLY');
  checkEq('and is not applied', earlyScan.body.applied, false);
  const earlyBoard = await call(faculty.token, `/attendance/sessions/${early.id}`);
  checkEq('so no mark was written', earlyBoard.body.summary.marked, 0);
  checkEq('though the read is still in that session\u2019s ledger', earlyBoard.body.scans.length, 1);

  /* --------------------------- 4. staff badges --------------------------- */

  section('4. Staff badges: one row per day, and the same dedup');

  // User rows have no RLS policy. A globally unique employee number from a
  // different campus must not resolve inside this campus's scanner tenant.
  const foreignStaffId = 'verify-foreign-campus-staff';
  const foreignEmployeeNo = 'VERIFY-NORTH-STAFF-1';
  sql(hrMain, `DELETE FROM "AttendanceScan" WHERE "idValue" = '${foreignEmployeeNo}' OR "staffUserId" = '${foreignStaffId}'`);
  sql(hrMain, `DELETE FROM "StaffAttendance" WHERE "userId" = '${foreignStaffId}'`);
  sql(hrMain, `DELETE FROM "User" WHERE id = '${foreignStaffId}'`);
  sql(hrNorth, `INSERT INTO "User" (id, email, "passwordHash", name, role, "campusId", "employeeNo")
    VALUES ('${foreignStaffId}', 'verify-foreign-staff@north.invalid', 'not-a-login-hash', 'Foreign Campus Staff', 'FACULTY', '${hrNorth}', '${foreignEmployeeNo}')`);
  const foreignStaffScan = await scan(ctx.open.id, foreignEmployeeNo);
  checkEq('a badge belonging to another campus is UNKNOWN in this campus', foreignStaffScan.body.result, 'UNKNOWN');
  checkEq('and cannot create a foreign staff attendance row',
    sql(hrMain, `SELECT count(*)::text FROM "StaffAttendance" WHERE "userId" = '${foreignStaffId}'`), '0');
  sql(hrMain, `DELETE FROM "AttendanceScan" WHERE "idValue" = '${foreignEmployeeNo}' OR "staffUserId" = '${foreignStaffId}'`);
  sql(hrMain, `DELETE FROM "StaffAttendance" WHERE "userId" = '${foreignStaffId}'`);
  sql(hrMain, `DELETE FROM "User" WHERE id = '${foreignStaffId}'`);


  // The seed already recorded faculty's gate IN this morning, so the identical
  // read now must come back DUPLICATE rather than writing a second row.
  const staffRepeat = await call(faculty.token, '/attendance/staff/scan', {
    method: 'POST',
    body: { idValue: 'HRM-1005', kind: 'IN', deviceLabel: 'verify.mjs' },
  });
  checkEq('the staff badge the seed already scanned is DUPLICATE', staffRepeat.body.result, 'DUPLICATE');
  checkEq('and reports the employee number it refused', staffRepeat.body.person?.reference, 'HRM-1005');
  checkEq('so the seed\u2019s staff row is still the only one',
    sql(hrMain, `SELECT count(*)::text FROM "StaffAttendance" WHERE "userId" = '${faculty.user.id}' AND "date" = '${manilaDay()}'`),
    '1');

  // faculty2 has not scanned today: expect a real write, then a real duplicate.
  const staffFirst = await call(faculty2.token, '/attendance/staff/scan', {
    method: 'POST',
    body: { kind: 'IN', deviceLabel: 'verify.mjs' },
  });
  checkEq('a staff member tapping their own account is ACCEPTED', staffFirst.body.result, 'ACCEPTED');
  checkEq('and it names them', staffFirst.body.person?.name, 'Rafael Lim');
  const staffSecond = await call(faculty2.token, '/attendance/staff/scan', {
    method: 'POST',
    body: { kind: 'IN', deviceLabel: 'verify.mjs' },
  });
  checkEq('scanned again the same day is DUPLICATE', staffSecond.body.result, 'DUPLICATE');
  checkEq('so exactly one StaffAttendance row exists for today',
    sql(hrMain, `SELECT count(*)::text FROM "StaffAttendance" WHERE "userId" = '${faculty2.user.id}' AND "date" = '${manilaDay()}'`),
    '1');

  const staffMe = await call(faculty.token, '/attendance/staff/me');
  checkEq('GET /attendance/staff/me answers for any signed-in account', staffMe.status, 200);
  checkEq('and carries the employee number', staffMe.body.employeeNo, 'HRM-1005');
  checkEq('and the working week the scanner judges against',
    Array.isArray(staffMe.body.workSchedule) && staffMe.body.workSchedule.length > 0, true);
  check('with today\u2019s row in the month',
    (staffMe.body.rows ?? []).some((row) => row.date === manilaDay()));

  /* ------------------- 5. one session per class per day ------------------ */

  section('5. One session per class per day — including a homeroom');

  const sameLoadAgain = await call(faculty.token, '/attendance/sessions', {
    method: 'POST',
    body: { loadId: ctx.loadId, graceMinutes: 15 },
  });
  checkEq('re-opening the seeded class is refused', sameLoadAgain.status, 409);

  // A homeroom session: no loadId. The schema's `@@unique([sectionId, loadId,
  // date])` does NOT constrain this case, because Postgres treats NULLs as
  // distinct. Race two first-time opens to prove the advisory lock protects
  // the nullable homeroom scope before either transaction can create a row.
  const homeroomBody = {
    sectionId: ctx.sectionId,
    date: manilaDay(),
    graceMinutes: 15,
    startsAt: manilaHm(-30),
    endsAt: manilaHm(30),
  };
  const homeroomOpens = await Promise.all([
    call(faculty.token, '/attendance/sessions', { method: 'POST', body: homeroomBody }),
    call(faculty.token, '/attendance/sessions', { method: 'POST', body: homeroomBody }),
  ]);
  const homeroomWinners = homeroomOpens.filter((response) => response.status === 201);
  const homeroomLosers = homeroomOpens.filter((response) => response.status === 409);
  check('two simultaneous homeroom opens produce exactly one session',
    homeroomWinners.length === 1 && homeroomLosers.length === 1,
    homeroomOpens.map((response) => `${response.status}: ${errText(response)}`).join(' | '));
  const homeroom = homeroomWinners[0]?.body;
  if (!homeroom?.id) throw new Error('Concurrent homeroom-open race did not return the winning session.');
  checkEq('the winning homeroom session has no subject load', homeroom.loadId, null);
  checkEq('and only one homeroom session exists for it',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceSession" WHERE "sectionId" = '${ctx.sectionId}' AND "loadId" IS NULL AND "date" = '${manilaDay()}'`),
    '1');

  const reclose = await call(faculty.token, `/attendance/sessions/${homeroom.id}/close`, { method: 'PATCH' });
  checkOk('a session closes', reclose);
  checkEq('and reports itself CLOSED', reclose.body.session.status, 'CLOSED');
  const recloseAgain = await call(faculty.token, `/attendance/sessions/${homeroom.id}/close`, { method: 'PATCH' });
  checkEq('closing it twice is a conflict, not an error', recloseAgain.status, 409);
  const afterClose = await scan(homeroom.id, ctx.students.Maria.lrn);
  checkEq('and a scan into it is refused with CLOSED', afterClose.body.result, 'CLOSED');
  checkEq('writing no mark',
    sql(hrMain, `SELECT count(*)::text FROM "AttendanceRecord" WHERE "sessionId" = '${homeroom.id}'`), '0');

  /* ------------------------- 6. tenancy + ownership ---------------------- */

  section('6. Ownership, roles and tenant isolation');

  const notMine = await call(faculty2.token, '/attendance/sessions', {
    method: 'POST',
    body: { loadId: ctx.loadId, date: manilaDay(3), ...BELL },
  });
  checkEq('a teacher cannot open another teacher\u2019s class', notMine.status, 403);

  const notMyBoard = await call(faculty2.token, `/attendance/sessions/${ctx.open.id}`);
  checkEq('nor read its board — 404, so an id cannot be probed for existence', notMyBoard.status, 404);

  const awayBoard = await call(north.token, `/attendance/sessions/${ctx.open.id}`);
  checkEq('another campus cannot read this session', awayBoard.status, 404);
  const awayList = await call(north.token, '/attendance/sessions');
  checkEq('and its own day does not contain it', awayList.body.sessions.length, 0);
  const networkAway = await call(admin.token, `/attendance/sessions/${ctx.open.id}`, { campusId: hrNorth });
  checkEq('even a network admin, with the other campus in force, gets 404', networkAway.status, 404);
  const networkHome = await call(admin.token, `/attendance/sessions/${ctx.open.id}`, { campusId: hrMain });
  checkEq('the same id under the right campus answers', networkHome.status, 200);

  // Learners and parents are deliberately excluded: a student account holding a
  // scanner could otherwise mark a teacher present at the gate.
  const studentScan = await scan(ctx.open.id, ctx.students.Maria.lrn, 'IN', maria.token);
  checkEq('a learner cannot scan at all', studentScan.status, 403);
  const parentScan = await call(session.parent.token, '/attendance/scan', {
    method: 'POST',
    body: { sessionId: ctx.open.id, idValue: ctx.students.Maria.lrn, kind: 'IN' },
  });
  checkEq('nor a parent', parentScan.status, 403);
  const studentStaff = await call(maria.token, '/attendance/staff/scan', {
    method: 'POST',
    body: { kind: 'IN' },
  });
  checkEq('and a learner cannot mark staff attendance', studentStaff.status, 403);

  // A station is open to whoever holds it, even for a class they do not teach:
  // registering a presence is not the same act as taking your own roll.
  const otherStation = await scan(ctx.open.id, ctx.students.Juan.lrn, 'IN', faculty2.token);
  checkEq('a teacher who does not own the class may still man its station', otherStation.status, 201);
  checkEq('and the refusal is about the learner, not the operator', otherStation.body.result, 'WRONG_SECTION');

  // Whole-campus staff attendance is a different question from "my own record",
  // so it gets a different role list — a teacher reads their own and no further.
  const staffAsFaculty = await call(faculty.token, '/attendance/staff');
  checkEq('a teacher cannot read the whole faculty’s attendance', staffAsFaculty.status, 403);
  const staffAsLearner = await call(maria.token, '/attendance/staff');
  checkEq('nor a learner', staffAsLearner.status, 403);
  const staffDay = await call(campusAdmin.token, '/attendance/staff');
  checkEq('the campus admin can', staffDay.status, 200);
  check('and every active staff account is listed, not only those with a row',
    (staffDay.body.rows ?? []).length >= 2,
    `${(staffDay.body.rows ?? []).length} rows`);
  check('no learner or parent account leaks into the staff list',
    (staffDay.body.rows ?? []).every((row) => row.role !== 'STUDENT' && row.role !== 'PARENT'));
  check('the summary counts the same rows it returns',
    staffDay.body.summary.staff === (staffDay.body.rows ?? []).length &&
    staffDay.body.summary.recorded + staffDay.body.summary.notIn === staffDay.body.summary.staff,
    JSON.stringify(staffDay.body.summary));

  /* --------------------------- 7. the ledger ----------------------------- */

  section('7. The ledger reads back, refusals included');

  const log = await call(faculty.token, '/attendance/scan-log?limit=200');
  checkEq('GET /attendance/scan-log answers', log.status, 200);
  check('it counts what it returns',
    log.body.summary.total === log.body.scans.length,
    `${log.body.summary.total} vs ${log.body.scans.length}`);
  check('accepted + rejected accounts for every row',
    log.body.summary.accepted + log.body.summary.rejected === log.body.summary.total);
  check('the refusals are still there — that is the point of keeping them',
    (log.body.scans ?? []).some((s) => s.result === 'WRONG_SECTION') &&
    (log.body.scans ?? []).some((s) => s.result === 'UNKNOWN') &&
    (log.body.scans ?? []).some((s) => s.result === 'TOO_EARLY') &&
    (log.body.scans ?? []).some((s) => s.result === 'CLOSED'));
  check('and the raw ID that was read is kept verbatim',
    (log.body.scans ?? []).some((s) => s.idValue === '999999999999'));
  check('a refusal names nobody it could not resolve',
    (log.body.scans ?? []).find((s) => s.idValue === '999999999999')?.personName === null);

  const scoped = await call(faculty.token, `/attendance/scan-log?sessionId=${ctx.open.id}`);
  check('filtering by session narrows to that session',
    (scoped.body.scans ?? []).every((s) => s.sessionId === ctx.open.id) &&
    scoped.body.scans.length < log.body.scans.length,
    `${scoped.body.scans.length} of ${log.body.scans.length}`);

  const recent = await call(faculty.token, '/attendance/scans/recent');
  checkEq('the kiosk ticker answers', recent.status, 200);
  check('newest first', (recent.body.scans ?? []).length === 0 ||
    Date.parse(recent.body.scans[0].scannedAt) >= Date.parse(recent.body.scans.at(-1).scannedAt));

  /* --------------------------- 8. the feature gate ------------------------ */

  // Every Phase 2 entry point must refuse on a campus that has not bought the
  // module. Both seeded campuses have `idScan: true`, so this section has to
  // flip the flag itself to prove the gate is wired to anything at all — a gate
  // that is present but unread passes every other test in this file.
  //
  // The flag is restored in a `finally`, because leaving it false would make the
  // next run of this script fail in ways that look like regressions.
  section('8. The gate closes every Phase 2 route when the campus lacks the module');

  sql(hrMain, `UPDATE "Campus" SET "featureFlags" = jsonb_set("featureFlags", '{attendance,idScan}', 'false') WHERE id = '${hrMain}'`);
  checkEq('the flag was actually turned off (a no-op update would fake this whole section)',
    sql(hrMain, `SELECT "featureFlags"->'attendance'->>'idScan' FROM "Campus" WHERE id = '${hrMain}'`), 'false');

  try {
    const gated = [
      ['POST /attendance/sessions', '/attendance/sessions', { method: 'POST', body: { loadId: ctx.loadId, date: manilaDay() } }],
      ['PATCH /attendance/sessions/:id/close', `/attendance/sessions/${ctx.open.id}/close`, { method: 'PATCH' }],
      ['GET /attendance/sessions/:id', `/attendance/sessions/${ctx.open.id}`, {}],
      ['GET /attendance/sessions', '/attendance/sessions', {}],
      ['POST /attendance/scan', '/attendance/scan', { method: 'POST', body: { sessionId: ctx.open.id, idValue: ctx.students.Maria.lrn, kind: 'IN' } }],
      ['GET /attendance/scans/recent', '/attendance/scans/recent', {}],
      ['GET /attendance/scan-log', '/attendance/scan-log', {}],
      ['POST /attendance/staff/scan', '/attendance/staff/scan', { method: 'POST', body: { kind: 'IN' } }],
      ['GET /attendance/staff/me', '/attendance/staff/me', {}],
      // The oversight route is 403 for a teacher by *role* as well as by gate,
      // so it is probed as the campus admin — otherwise the row would pass for
      // the wrong reason and stop testing the gate at all.
      ['GET /attendance/staff', '/attendance/staff', {}, campusAdmin.token],
    ];

    for (const [name, path, init, actor = faculty.token] of gated) {
      const res = await call(actor, path, init);
      checkEq(`${name} → 403`, res.status, 403);
    }

    // A 403 is only honest if it is the *gate* refusing. A role guard would also
    // produce 403, so check the message names the module — otherwise this section
    // would still pass with the gates deleted and the roles tightened.
    const message = (await call(faculty.token, '/attendance/sessions', {})).body?.message ?? '';
    check('and the refusal says which module is missing',
      typeof message === 'string' && /not enabled/i.test(message),
      message);

    // The gate must not leak across tenants: hr-north still has its own flag on.
    const northSessions = await call(north.token, '/attendance/sessions', {});
    checkEq('another campus is unaffected — the flag is per-campus', northSessions.status, 200);
  } finally {
    sql(hrMain, `UPDATE "Campus" SET "featureFlags" = jsonb_set("featureFlags", '{attendance,idScan}', 'true') WHERE id = '${hrMain}'`);
    checkEq('the flag was restored',
      sql(hrMain, `SELECT "featureFlags"->'attendance'->>'idScan' FROM "Campus" WHERE id = '${hrMain}'`), 'true');
  }

  const reopened = await call(faculty.token, '/attendance/scans/recent');
  checkEq('and the module works again once the flag is back', reopened.status, 200);

  /* ------------------------------ summary ------------------------------- */

  console.log(`\n\x1b[1m${passed} passed, ${failures.length} failed, ${skipped.length} skipped\x1b[0m`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const failure of failures) {
      console.log(`  - ${failure.name}`);
      if (failure.detail) console.log(`      ${String(failure.detail).split('\n')[0]}`);
    }
    process.exitCode = 1;
  } else {
    console.log('\nReseed before demoing:  npm run db:seed && npm run db:rls');
  }
}

main().catch((error) => {
  console.error('\n\x1b[31mverification aborted\x1b[0m');
  console.error(error);
  process.exitCode = 1;
});
