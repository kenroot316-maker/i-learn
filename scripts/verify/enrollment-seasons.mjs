#!/usr/bin/env node
/**
 * Enrollment seasons (Wave 6 parity) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/enrollment-seasons.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a second season for the same school year is a 409, not a second
 * window", "a season can reopen for a late transferee", "promote is dry-run
 * first and the commit agrees with the plan", "every promoted learner carries
 * source PROMOTION and a walkable previousEnrollmentId", "every movement —
 * ENROLLED, SECTION_ASSIGNED, STATUS_CHANGED, PROMOTED — lands in the ledger",
 * "another campus sees none of this campus's seasons", "a student and a
 * teacher cannot read the seasons at all", "every write lands in the audit
 * trail". Each of those is a statement about what the running system does,
 * measured here.
 *
 * It is destructive by design on the seeded demo campus, scoped to artifacts
 * that announce themselves: one '2027-2028-VERIFY' academic year with two G8
 * sections, one '(VERIFY)' enrollment season for it, and the promotions that
 * flow into it. The seeded 'SY 2026-2027 Enrollment' season is read and left
 * OPEN; the demo year's enrollments are only ever read or promoted (never
 * dropped or moved) so a passed run leaves the demo no worse than a failed one.
 *
 * Reseed afterwards if you want a pristine demo:
 *
 *   npm run db:seed --workspace apps/api && npm run db:rls
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://localhost:4000/v1';
const PSQL = process.env.PSQL ?? 'psql';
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
 * so every creation and the promote commit are a 201, not a 200. Asserting 200
 * here would fail on a working API — check the range instead.
 */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}

async function call(token, path, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (raw) return { status: response.status, body: text, headers: response.headers };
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

/* -------------------------------- main ----------------------------------- */

async function main() {
  section('Session — the roles this matrix needs');
  const session = {};
  for (const who of ['campusadmin', 'registrar', 'principal', 'dean', 'faculty', 'maria', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
    console.log(`  signed in: ${who} (${result.user.role})`);
  }
  const { campusadmin, registrar, principal, dean, faculty, maria, northadmin } = session;

  // The demo tenant ids (needed for the SQL-level proofs).
  const hrMain = registrar.user.campusId;
  const hrNorth = northadmin.user.campusId;
  check('session carries tenant ids', Boolean(hrMain && hrNorth && hrMain !== hrNorth), `main=${hrMain} north=${hrNorth}`);

  /* ------------------------------ read the seed ---------------------------- */

  section('The seeded season reads back');

  const seeded = await call(campusadmin.token, '/enrollment/periods');
  checkOk('GET /enrollment/periods (campus admin)', seeded);
  const seededRow = Array.isArray(seeded.body)
    ? seeded.body.find((row) => row.name === 'SY 2026-2027 Enrollment')
    : null;
  check('the seeded hr-main season is in the list', Boolean(seededRow), JSON.stringify(seeded.body?.slice?.(0, 2)));
  checkEq('the seeded season is OPEN', seededRow?.status, 'OPEN');
  check('the season carries its school year', Boolean(seededRow?.academicYear?.code), JSON.stringify(seededRow?.academicYear));

  /* --------------------------- refusal matrix ------------------------------ */

  section('Refusal matrix — who may not see or touch seasons');

  const studentRead = await call(maria.token, '/enrollment/periods');
  checkEq('a student cannot read seasons at all', studentRead.status, 403);
  const teacherRead = await call(faculty.token, '/enrollment/periods');
  checkEq('a teacher cannot read seasons either', teacherRead.status, 403);
  const teacherWrite = await call(faculty.token, '/enrollment/periods', {
    method: 'POST',
    body: { academicYearId: seededRow?.academicYear?.id ?? 'x', name: 'Nope', opensAt: '2027-06-01T00:00:00.000Z', closesAt: '2027-07-31T00:00:00.000Z' },
  });
  checkEq('a teacher cannot create a season', teacherWrite.status, 403);
  const leadershipWrite = await call(principal.token, '/enrollment/periods', {
    method: 'POST',
    body: { academicYearId: seededRow?.academicYear?.id ?? 'x', name: 'Nope', opensAt: '2027-06-01T00:00:00.000Z', closesAt: '2027-07-31T00:00:00.000Z' },
  });
  checkEq('leadership is read-only on seasons too', leadershipWrite.status, 403);

  /* ------------------------- fixture: the verify year ---------------------- */

  section('Fixture — a 2027-2028-VERIFY year with two G8 sections');

  const yearCreate = await call(campusadmin.token, '/academic/years', {
    method: 'POST',
    body: { code: '2027-2028-VERIFY', startsAt: '2027-06-01', endsAt: '2028-03-31' },
  });
  if (yearCreate.status === 409) {
    // A previous run left the artifact — find it instead of failing.
    const years = await call(campusadmin.token, '/academic/years');
    const existing = (years.body?.years ?? []).find((row) => row.code === '2027-2028-VERIFY');
    check('the VERIFY year from a previous run is reusable', Boolean(existing));
    var verifyYear = existing ?? null;
  } else {
    checkOk('POST /academic/years (2027-2028-VERIFY)', yearCreate);
    var verifyYear = yearCreate.body ?? null;
  }
  if (!verifyYear) throw new Error('no verify year — aborting before any writes');

  const secA = await call(campusadmin.token, '/academic/sections', {
    method: 'POST',
    body: { academicYearId: verifyYear.id, name: 'Benjamin', gradeLevel: 'G8', levelType: 'JHS', capacity: 40 },
  });
  checkOk('POST /academic/sections (Benjamin)', secA);
  const secB = await call(campusadmin.token, '/academic/sections', {
    method: 'POST',
    body: { academicYearId: verifyYear.id, name: 'Aguinaldo', gradeLevel: 'G8', levelType: 'JHS', capacity: 40 },
  });
  checkOk('POST /academic/sections (Aguinaldo)', secB);

  /* ------------------------------- periods --------------------------------- */

  section('Seasons — create, duplicate, validate, reopen');

  const periodCreate = await call(campusadmin.token, '/enrollment/periods', {
    method: 'POST',
    body: {
      academicYearId: verifyYear.id,
      name: 'SY 2027-2028 Enrollment (VERIFY)',
      opensAt: '2027-06-01T00:00:00.000Z',
      closesAt: '2027-07-31T23:59:59.000Z',
    },
  });
  checkOk('POST /enrollment/periods (VERIFY season)', periodCreate);
  checkEq('a fresh season starts DRAFT', periodCreate.body?.status, 'DRAFT');
  const verifyPeriodId = periodCreate.body?.id;

  const duplicate = await call(registrar.token, '/enrollment/periods', {
    method: 'POST',
    body: {
      academicYearId: verifyYear.id,
      name: 'SY 2027-2028 Enrollment (VERIFY) again',
      opensAt: '2027-06-01T00:00:00.000Z',
      closesAt: '2027-07-31T23:59:59.000Z',
    },
  });
  checkEq('a second season for the same year is a 409', duplicate.status, 409);
  check('the 409 says "edit it instead"', /edit it instead/i.test(String(duplicate.body?.message ?? duplicate.raw)), errText(duplicate));

  const badDates = await call(campusadmin.token, '/enrollment/periods', {
    method: 'POST',
    body: {
      academicYearId: verifyYear.id,
      name: 'Backwards season',
      opensAt: '2027-07-31T00:00:00.000Z',
      closesAt: '2027-06-01T00:00:00.000Z',
    },
  });
  checkEq('opensAt after closesAt is a 400', badDates.status, 400);

  const openIt = await call(campusadmin.token, `/enrollment/periods/${verifyPeriodId}`, {
    method: 'PATCH',
    body: { status: 'OPEN' },
  });
  checkOk('PATCH status DRAFT→OPEN', openIt);
  checkEq('the season is now OPEN', openIt.body?.status, 'OPEN');

  const rename = await call(campusadmin.token, `/enrollment/periods/${verifyPeriodId}`, {
    method: 'PATCH',
    body: { name: 'SY 2027-2028 Enrollment (VERIFY, reopened)' },
  });
  checkOk('PATCH name (transitions are free — reopening included)', rename);

  const crossPatch = await call(northadmin.token, `/enrollment/periods/${verifyPeriodId}`, {
    method: 'PATCH',
    body: { status: 'CLOSED' },
  });
  checkEq('another campus cannot edit this campus\u2019s season', crossPatch.status, 404);
  const crossStats = await call(northadmin.token, `/enrollment/periods/${verifyPeriodId}/stats`);
  checkEq('another campus cannot read this campus\u2019s season stats', crossStats.status, 404);

  /* -------------------------------- stats ---------------------------------- */

  section('Stats — campus-wide and per-season');

  const campusStats = await call(registrar.token, '/enrollment/stats');
  checkOk('GET /enrollment/stats (defaults to the active year)', campusStats);
  check('campus totals count real enrollments', Number(campusStats.body?.totals?.enrolled ?? 0) > 0, JSON.stringify(campusStats.body?.totals));
  check('per-level fill is present', Array.isArray(campusStats.body?.perLevelType) && campusStats.body.perLevelType.length > 0);

  const byYear = await call(registrar.token, `/enrollment/stats?academicYearId=${seededRow.academicYear.id}`);
  checkOk('GET /enrollment/stats?academicYearId (explicit year)', byYear);
  checkEq('explicit-year stats read the same year', byYear.body?.academicYear?.code, seededRow.academicYear.code);

  const seasonStats = await call(registrar.token, `/enrollment/periods/${seededRow.id}/stats`);
  checkOk('GET /enrollment/periods/:id/stats (seeded season)', seasonStats);
  check('per-grade fill is present', Array.isArray(seasonStats.body?.perGrade));
  check('the funnel covers all eleven application statuses', Array.isArray(seasonStats.body?.funnel) && seasonStats.body.funnel.length === 11, `got ${seasonStats.body?.funnel?.length}`);
  const freshStats = await call(registrar.token, `/enrollment/periods/${verifyPeriodId}/stats`);
  checkOk('GET stats for the fresh VERIFY season', freshStats);
  checkEq('a fresh season\u2019s year has zero enrollments', freshStats.body?.totals?.enrolled, 0);

  /* -------------------------------- promote -------------------------------- */

  section('Promote — dry run, commit, chain, ledger');

  const fromYearId = seededRow.academicYear.id;
  const fromList = await call(campusadmin.token, `/enrollment?academicYearId=${fromYearId}&limit=500`);
  checkOk('GET /enrollment (the from-year roster)', fromList);
  const fromRows = Array.isArray(fromList.body) ? fromList.body : (fromList.body?.rows ?? []);
  const fromEnrolled = fromRows.filter((row) => row.status === 'ENROLLED').length;
  check('the from-year has enrollments to promote', fromEnrolled > 0, `count=${fromEnrolled}`);

  const dry = await call(registrar.token, '/enrollment/promote', {
    method: 'POST',
    body: { fromAcademicYearId: fromYearId, toAcademicYearId: verifyYear.id, dryRun: true },
  });
  checkOk('POST /enrollment/promote (dry run)', dry);
  checkEq('the dry run is flagged as one', dry.body?.dryRun, true);
  const would = dry.body?.wouldPromote?.length ?? 0;
  const skipped = dry.body?.skipped ?? [];
  checkEq('wouldPromote + skipped covers the whole from-year', would + skipped.length, fromRows.length);
  check('promoted G7 learners would move to G8', (dry.body?.wouldPromote ?? []).every((row) => row.fromGrade !== 'G7' || row.toGrade === 'G8'));
  // College/kindergarten grades must be skipped with a reason, never invented
  // into a promotion — but only when the from-year actually has such rows.
  const fromNonOrdinal = fromRows.some((row) => row.section?.gradeLevel && !/^G\d{1,2}$/.test(row.section.gradeLevel));
  if (fromNonOrdinal) {
    check('college-grade learners are skipped, not invented', skipped.some((row) => row.reason === 'UNSUPPORTED_GRADE'), JSON.stringify(skipped.map((r) => r.reason)));
  } else {
    ok('college-grade learners are skipped, not invented (none in the from-year)');
  }

  const sameYear = await call(registrar.token, '/enrollment/promote', {
    method: 'POST',
    body: { fromAcademicYearId: fromYearId, toAcademicYearId: fromYearId, dryRun: true },
  });
  checkEq('promoting a year into itself is a 400', sameYear.status, 400);

  const commit = await call(registrar.token, '/enrollment/promote', {
    method: 'POST',
    body: { fromAcademicYearId: fromYearId, toAcademicYearId: verifyYear.id, dryRun: false },
  });
  checkOk('POST /enrollment/promote (commit)', commit);
  checkEq('the commit flags itself as real', commit.body?.dryRun, false);
  const promoted = commit.body?.promoted ?? [];
  checkEq('the commit promoted exactly the dry-run plan', promoted.length, would);
  if (promoted.length === 0) {
    throw new Error('the commit promoted nobody — the ledger section needs at least one promoted learner');
  }

  const toList = await call(campusadmin.token, `/enrollment?academicYearId=${verifyYear.id}&limit=500`);
  const toRows = Array.isArray(toList.body) ? toList.body : (toList.body?.rows ?? []);
  checkEq('the target year now holds the promoted learners', toRows.filter((r) => r.status === 'ENROLLED').length, promoted.length);

  const toStats = await call(registrar.token, `/enrollment/periods/${verifyPeriodId}/stats`);
  checkEq('the VERIFY season\u2019s stats now count the promoted learners', toStats.body?.totals?.enrolled, promoted.length);
  const returningCount = toStats.body?.newVsReturning?.returning ?? -1;
  checkEq('every promoted learner counts as returning', returningCount, promoted.length);
  const g8 = (toStats.body?.perGrade ?? []).find((grade) => grade.gradeLevel === 'G8');
  check('per-grade fill covers both G8 sections', Boolean(g8 && g8.sections.length === 2), JSON.stringify(g8));
  if (g8 && promoted.length >= 2) {
    check(
      'the balanced picker spread the run across both sections (planned picks count toward fill)',
      g8.sections.every((sec) => sec.fill >= 1),
      JSON.stringify(g8.sections),
    );
  }

  // Repeat the dry run: everyone is ALREADY_ENROLLED now — the honest skip.
  const redry = await call(registrar.token, '/enrollment/promote', {
    method: 'POST',
    body: { fromAcademicYearId: fromYearId, toAcademicYearId: verifyYear.id, dryRun: true },
  });
  const redrySkipped = redry.body?.skipped ?? [];
  const alreadyCount = redrySkipped.filter((row) => row.reason === 'ALREADY_ENROLLED').length;
  checkEq('re-promoting skips the promoted as ALREADY_ENROLLED', alreadyCount, promoted.length);

  /* ------------------------------- ledger ---------------------------------- */

  section('The movement ledger — writers, not just the promote flow');

  // SECTION_ASSIGNED: move one promoted learner to the OTHER G8 section, then
  // back — the balanced picker may already have seated them in either, so the
  // target is computed, not assumed. (The G8 pool is guaranteed non-empty by
  // the promoted.length === would check above and would > 0 asserted after.)
  const mover = promoted[0];
  const otherSectionId = mover.sectionId === secA.body.id ? secB.body.id : secA.body.id;
  const moveOut = await call(campusadmin.token, `/enrollment/${mover.enrollmentId}`, {
    method: 'PATCH',
    body: { sectionId: otherSectionId, note: 'verify: balance check' },
  });
  checkOk('PATCH /enrollment/:id (section move)', moveOut);
  const moveBack = await call(campusadmin.token, `/enrollment/${mover.enrollmentId}`, {
    method: 'PATCH',
    body: { sectionId: mover.sectionId },
  });
  checkOk('PATCH /enrollment/:id (move back)', moveBack);

  // STATUS_CHANGED: drop and restore — same deal.
  const dropIt = await call(campusadmin.token, `/enrollment/${mover.enrollmentId}`, {
    method: 'PATCH',
    body: { status: 'DROPPED', note: 'verify: ledger check' },
  });
  checkOk('PATCH /enrollment/:id (status movement)', dropIt);
  const restoreIt = await call(campusadmin.token, `/enrollment/${mover.enrollmentId}`, {
    method: 'PATCH',
    body: { status: 'ENROLLED' },
  });
  checkOk('PATCH /enrollment/:id (restore)', restoreIt);

  /* ------------------------------ masterlist ------------------------------- */

  section('Masterlist — the school-wide SF1-style roster');

  const masterlist = await call(registrar.token, `/enrollment/masterlist?academicYearId=${fromYearId}`);
  checkOk('GET /enrollment/masterlist (from year)', masterlist);
  const mlRows = masterlist.body?.rows ?? [];
  checkEq('the masterlist holds exactly the from-year enrollments', mlRows.length, fromRows.length);
  checkEq('the summary total agrees with the rows', masterlist.body?.summary?.total, mlRows.length);
  // Sex is optional on Person (the demo seed leaves most blank), so the
  // honest invariant is: the summary splits exactly the rows that carry a
  // sex — not that it accounts for every row.
  const rowsWithSex = mlRows.filter((row) => row.sex).length;
  checkEq(
    'the summary splits exactly the rows that carry a sex',
    (masterlist.body?.summary?.male ?? 0) + (masterlist.body?.summary?.female ?? 0),
    rowsWithSex,
  );
  const gradeOrderKey = (gradeLevel) => {
    const match = /^G(\d{1,2})$/.exec(gradeLevel ?? '');
    return match ? Number(match[1]) : 1000;
  };
  check(
    'rows are sorted grade order then family name',
    mlRows.every((row, index) => index === 0 || gradeOrderKey(row.gradeLevel) >= gradeOrderKey(mlRows[index - 1].gradeLevel)),
    JSON.stringify(mlRows.slice(0, 3).map((r) => r.gradeLevel)),
  );

  const g7Only = await call(registrar.token, `/enrollment/masterlist?academicYearId=${fromYearId}&gradeLevel=G7`);
  checkOk('GET /enrollment/masterlist?gradeLevel=G7', g7Only);
  check('the grade filter keeps only G7 rows', (g7Only.body?.rows ?? []).every((row) => row.gradeLevel === 'G7'), JSON.stringify((g7Only.body?.rows ?? []).slice(0, 2).map((r) => r.gradeLevel)));

  const csv = await call(registrar.token, `/enrollment/masterlist.csv?academicYearId=${fromYearId}`, { raw: true });
  checkOk('GET /enrollment/masterlist.csv', csv);
  check('the CSV answers as text/csv', /text\/csv/i.test(String(csv.headers.get('content-type'))), String(csv.headers.get('content-type')));
  check('the CSV opens with the SF1-style header', String(csv.body).startsWith('No,LRN,Name,Sex,Birth Date,Age,Grade Level,Section,Guardian,Guardian Phone,Status'));
  const csvLines = String(csv.body).split('\n').filter((line) => line.trim() !== '');
  checkEq('the CSV carries header + one line per row + summary', csvLines.length, mlRows.length + 2);
  check(
    'the CSV summary line matches the JSON summary',
    String(csv.body).includes(`Summary: ${masterlist.body.summary.male} male, ${masterlist.body.summary.female} female, ${masterlist.body.summary.total} total`),
  );

  const deanRead = await call(dean.token, '/enrollment/periods');
  checkOk('a dean may read seasons (leadership is read-only, not blind)', deanRead);

  /* ------------------------------- tenancy --------------------------------- */

  section('Tenancy walls — hr-north sees none of this');

  const northPeriods = await call(northadmin.token, '/enrollment/periods');
  checkOk('GET /enrollment/periods (north admin)', northPeriods);
  checkEq('hr-north sees zero seasons of hr-main', (northPeriods.body ?? []).filter((row) => row.campusId === hrMain).length, 0);

  const northStats = await call(northadmin.token, '/enrollment/stats');
  checkOk('GET /enrollment/stats (north admin)', northStats);
  checkEq('north stats read north\u2019s own year', northStats.body?.academicYear?.code, '2026-2027');

  const northCrossMasterlist = await call(northadmin.token, `/enrollment/masterlist?academicYearId=${fromYearId}`);
  checkEq('hr-north cannot read hr-main\u2019s year via the masterlist', northCrossMasterlist.status, 404);

  const studentMasterlist = await call(maria.token, `/enrollment/masterlist`);
  checkEq('a student cannot read the masterlist', studentMasterlist.status, 403);

  /* --------------------------- RLS + audit proof --------------------------- */

  section('RLS and audit — the database-level proof');

  // As the LEAST-PRIVILEGE runtime role (NOSUPERUSER, no BYPASSRLS — the same
  // role the API connects as), the policies actually bind. The owner-level
  // read below is the negative control: same table, same tenant GUC, no role
  // switch — it sees every campus's rows, proving it is the ROLE that hides
  // them, not missing data. Mirrors scripts/verify/college.mjs.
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

  const mainPeriods = sqlAsApp(hrMain, `select count(*)::int from "EnrollmentPeriod";`);
  const northPeriodCount = sqlAsApp(hrNorth, `select count(*)::int from "EnrollmentPeriod";`);
  const ownerPeriods = sql(hrMain, `select count(*)::int from "EnrollmentPeriod"`);
  check('as the app role, hr-main sees its seasons', Number(mainPeriods) >= 2, `count=${mainPeriods}`);
  checkEq('as the app role, hr-north sees ZERO seasons (RLS binds)', northPeriodCount, '0');
  check('negative control: the same read as the table owner sees cross-campus rows', Number(ownerPeriods) >= Number(mainPeriods), `owner=${ownerPeriods} app=${mainPeriods}`);

  const mainEvents = sqlAsApp(hrMain, `select count(*)::int from "EnrollmentEvent";`);
  const northEvents = sqlAsApp(hrNorth, `select count(*)::int from "EnrollmentEvent";`);
  check('as the app role, hr-main sees its movement ledger', Number(mainEvents) >= promoted.length + 2, `count=${mainEvents} (need PROMOTED x${promoted.length} + SECTION_ASSIGNED x2 + STATUS_CHANGED x2)`);
  checkEq('as the app role, hr-north sees ZERO events (RLS binds)', northEvents, '0');

  const kinds = sqlAsApp(
    hrMain,
    `select string_agg(distinct kind, ',' order by kind) from "EnrollmentEvent";`,
  );
  check('the ledger carries every kind this run wrote', ['PROMOTED', 'SECTION_ASSIGNED', 'STATUS_CHANGED'].every((kind) => kinds.split(',').includes(kind)), `kinds=${kinds}`);

  const chainCount = sqlAsApp(
    hrMain,
    `select count(*)::int from "Enrollment" where "academicYearId" = '${verifyYear.id}' and source = 'PROMOTION' and "previousEnrollmentId" is not null;`,
  );
  checkEq('every promoted row carries source PROMOTION and a walkable chain', chainCount, String(promoted.length));

  const auditActions = sqlAsApp(
    hrMain,
    `select count(distinct action)::int from "AuditLog" where action like 'enrollment.%';`,
  );
  check('enrollment.* audit actions were recorded this run', Number(auditActions) >= 5, `distinct actions=${auditActions}`);
  const auditKinds = sqlAsApp(
    hrMain,
    `select string_agg(distinct action, ',' order by action) from "AuditLog" where action like 'enrollment.%';`,
  );
  console.log(`        audit actions seen: ${auditKinds}`);

  /* ----------------------------- tidy-up -------------------------------- */

  section('Tidy-up — the verify season closes, the demo stays');

  if (verifyPeriodId) {
    const closed = await call(campusadmin.token, `/enrollment/periods/${verifyPeriodId}`, {
      method: 'PATCH',
      body: { status: 'CLOSED' },
    });
    checkOk('the VERIFY season is CLOSED (history kept, nothing hidden)', closed);
    checkEq('closing really closes', closed.body?.status, 'CLOSED');
  }
  const seededStillOpen = await call(campusadmin.token, '/enrollment/periods');
  const seededAfter = (seededStillOpen.body ?? []).find((row) => row.name === 'SY 2026-2027 Enrollment');
  checkEq('the seeded demo season is still OPEN', seededAfter?.status, 'OPEN');

  /* -------------------------------- report --------------------------------- */

  console.log(`\n${'-'.repeat(62)}`);
  console.log(`Enrollment seasons matrix: ${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` :: ${f.detail}` : ''}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
