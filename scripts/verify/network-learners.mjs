#!/usr/bin/env node
/**
 * Network overview + cross-campus learner console (item #9, A6/A7) — the
 * end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/network-learners.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "only SUPER_ADMIN can open the network directory, the ops
 * comparison, or move a learner between campuses", "the directory honestly
 * folds each learner's latest enrollment and never leaks a foreign campus",
 * "the overview computes every campus inside that campus's RLS tenant session
 * and reports a failing leg instead of dying", "the transfer closes active
 * enrollments on the source campus, moves the Student row through the one
 * sanctioned SECURITY DEFINER door, brings the learner's own login along,
 * deliberately leaves guardian logins behind, and audits all of it",
 * "no RLS policy was weakened — the cross-campus rewrite is still impossible
 * for the app role under ANY tenant GUC". Each of those is a statement about
 * what the running system does, measured here.
 *
 * It is destructive by design — it moves the seeded learner Maria Santos
 * (hr-main → hr-north), which closes her seeded ENROLLED row as
 * TRANSFERRED_OUT, moves her STUDENT login, and creates one synthetic
 * organization + campus (Verify Org 2 / Verify Campus East) to prove the
 * cross-organization wall. The CI database is reseeded after this job; for
 * local runs, reseed afterwards:
 *
 *   npm run db:seed --workspace apps/api && npm run db:rls
 */

import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PSQL = process.env.PSQL ?? '/usr/bin/psql';
const DB = process.env.DB ?? process.env.PGDATABASE ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'postgres';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';
const PASSWORD = process.env.AASS_PASSWORD ?? 'ChangeMe_123';
/** The least-privilege runtime role the RLS proofs switch into. */
const APP_USER = process.env.APP_DB_USER ?? 'aass_app';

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
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

/**
 * Nest answers POST with 201 by default and the module declares no `@HttpCode`,
 * so the transfer is a 201, not a 200. Asserting 200 here would fail on a
 * working API — check the range instead.
 */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}
function checkStatus(name, response, expected) {
  checkEq(name, response.status, expected);
}

async function call(token, path, { method = 'GET', body, headers: extraHeaders } = {}) {
  const headers = { ...(extraHeaders ?? {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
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
  return { status: response.status, body: payload, raw: text, headers: response.headers };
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
 * SQL as the owner, so RLS does NOT apply — this is the negative-control lens
 * (the same table, the same tenant GUC, no role switch). Tenant-scoped reads
 * for fixtures use the API; the RLS-positive lens is sqlAsApp below.
 */
function sql(campusId, statement) {
  const out = execFileSync(
    PSQL,
    [
      '-U', DB_USER,
      '-d', DB,
      '-h', process.env.PGHOST ?? 'localhost',
      '-p', String(process.env.PGPORT ?? 5432),
      '-t', '-A', '-q',
      '-v', 'ON_ERROR_STOP=1',
      '-c', `SET app.tenant_id = '${campusId}'; ${statement}`,
    ],
    { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
  );
  const lines = out.split(/\r?\n/).map((line => line.trim())).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

/** SQL that is EXPECTED to fail — returns {failed, text} instead of throwing.
 *  `quiet: false` keeps psql's command tags (UPDATE 0) in the output. */
function sqlExpectFailure(campusId, statement, { asApp = false, quiet = true } = {}) {
  try {
    const prefix = asApp ? `BEGIN; SET LOCAL ROLE ${APP_USER}; SET LOCAL app.tenant_id = '${campusId}';` : `SET app.tenant_id = '${campusId}';`;
    const args = [
      '-U', DB_USER,
      '-d', DB,
      '-h', process.env.PGHOST ?? 'localhost',
      '-p', String(process.env.PGPORT ?? 5432),
      '-t', '-A',
      '-v', 'ON_ERROR_STOP=1',
      '-c', `${prefix} ${statement} ${asApp ? 'ROLLBACK;' : ''}`,
    ];
    if (quiet) args.splice(5, 0, '-q');
    const out = execFileSync(PSQL, args, {
      env: { ...process.env, PGPASSWORD },
      encoding: 'utf8',
    });
    return { failed: false, text: out.trim() };
  } catch (e) {
    return { failed: true, text: String(e.stderr ?? e.message ?? '') };
  }
}

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

const MARIA_LRN = '136501234567';

/* -------------------------------- main ----------------------------------- */

async function main() {
  section('Session — the roles this matrix needs');
  const session = {};
  for (const who of ['superadmin', 'campusadmin', 'northadmin', 'faculty', 'hr', 'maria', 'parent']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
    console.log(`  signed in: ${who} (${result.user.role})`);
  }
  const superadmin = session.superadmin;
  const campusadmin = session.campusadmin;
  const northadmin = session.northadmin;
  const faculty = session.faculty;
  const hr = session.hr;
  const maria = session.maria;
  const parent = session.parent;

  const hrMain = campusadmin.user.campusId;
  const hrNorth = northadmin.user.campusId;
  check('session carries two distinct campus ids', Boolean(hrMain && hrNorth && hrMain !== hrNorth), `main=${hrMain} north=${hrNorth}`);
  checkEq('the guardian is bound to hr-main', parent.user.campusId, hrMain);
  checkEq('the learner is bound to hr-main', maria.user.campusId, hrMain);

  console.log(`\nNetwork learners + overview verification — hr-main ${hrMain} / hr-north ${hrNorth}`);

  /* ------------------------------ role gates ------------------------------ */

  section('Role gates — the network surfaces are SUPER_ADMIN only');

  checkStatus('campusadmin is refused the network learner directory (403)', await call(campusadmin.token, '/users/network/learners'), 403);
  checkStatus('faculty is refused the network learner directory (403)', await call(faculty.token, '/users/network/learners'), 403);
  checkStatus('a learner is refused the network learner directory (403)', await call(maria.token, '/users/network/learners'), 403);
  checkStatus('HR_OFFICER is refused the ops overview (403 — keeps the seat-fill dashboard)', await call(hr.token, '/admin/network-overview'), 403);
  checkStatus('campusadmin is refused the ops overview (403)', await call(campusadmin.token, '/admin/network-overview'), 403);
  checkStatus('a learner is refused the ops overview (403)', await call(maria.token, '/admin/network-overview'), 403);
  checkStatus('HR_OFFICER is refused the transfer endpoint (403)', await call(hr.token, `/users/network/learners/whatever/transfer`, { method: 'POST', body: { targetCampusId: hrNorth } }), 403);

  /* ---------------------------- learner directory -------------------------- */

  section('Directory — GET /users/network/learners folds every campus honestly');

  const directory = await call(superadmin.token, '/users/network/learners');
  checkOk('SUPER_ADMIN lists the network directory', directory);
  const rows = directory.body ?? [];
  check('the directory spans both seeded campuses', rows.some((r) => r.campusId === hrMain) && rows.some((r) => r.campusId === hrNorth), `campuses=${[...new Set(rows.map((r) => r.campusId))].join(',')}`);
  const mariaRow = rows.find((r) => r.lrn === MARIA_LRN);
  check('Maria is listed with her seeded LRN', Boolean(mariaRow), rows.map((r) => r.lrn).join(','));
  check('Maria row folds the latest enrollment (G7 / JHS / ENROLLED / ACTIVE)', mariaRow?.gradeLevel === 'G7' && mariaRow?.levelType === 'JHS' && mariaRow?.enrollmentStatus === 'ENROLLED' && mariaRow?.studentStatus === 'ACTIVE', JSON.stringify(mariaRow));
  check('Maria row carries her portal login id (the transfer moves it)', Boolean(mariaRow?.userId), JSON.stringify(mariaRow));
  check('Maria row names her campus (hr-main)', rows.find((r) => r.lrn === MARIA_LRN)?.campusId === hrMain);
  const pedroRow = rows.find((r) => r.name === 'Pedro Ramos');
  check('Pedro is listed under hr-north', Boolean(pedroRow && pedroRow.campusId === hrNorth), JSON.stringify(pedroRow));
  check('rows are name-sorted', rows.every((r, i) => i === 0 || rows[i - 1].name.localeCompare(r.name) <= 0), rows.map((r) => r.name).join(' | '));

  const byName = await call(superadmin.token, '/users/network/learners?q=maria');
  checkOk('name search answers', byName);
  checkEq('q=maria narrows to her row only', (byName.body ?? []).length, 1);
  const byLrn = await call(superadmin.token, `/users/network/learners?q=${MARIA_LRN}`);
  checkEq('LRN search finds Maria', (byLrn.body ?? []).some((r) => r.lrn === MARIA_LRN), true);
  const byCampus = await call(superadmin.token, `/users/network/learners?campusId=${hrNorth}`);
  check('campus filter narrows to hr-north rows only', (byCampus.body ?? []).length > 0 && (byCampus.body ?? []).every((r) => r.campusId === hrNorth), JSON.stringify((byCampus.body ?? []).map((r) => r.campusId)));
  const graduated = await call(superadmin.token, '/users/network/learners?status=GRADUATED');
  checkEq('a status nobody holds answers honestly empty', (graduated.body ?? []).length, 0);
  const byGrade = await call(superadmin.token, '/users/network/learners?grade=G7');
  check('grade filter finds Maria', (byGrade.body ?? []).some((r) => r.lrn === MARIA_LRN), JSON.stringify((byGrade.body ?? []).map((r) => r.name)));

  /* --------------------------- ops overview + pulse ------------------------ */

  section('§5.5 ops overview + campus-pulse — per-campus legs, honest cache');

  const overview = await call(superadmin.token, '/admin/network-overview');
  checkOk('SUPER_ADMIN reads the ops overview', overview);
  const ov = overview.body ?? {};
  check('the response carries generatedAt + cacheAgeSeconds + cached', Boolean(ov.generatedAt) && typeof ov.cacheAgeSeconds === 'number' && typeof ov.cached === 'boolean', JSON.stringify({ generatedAt: ov.generatedAt, cacheAgeSeconds: ov.cacheAgeSeconds, cached: ov.cached }));
  check('campuses are the org-scoped rows (both seeded campuses, none errored)', Array.isArray(ov.campuses) && ov.campuses.length >= 2 && ov.campuses.every((c) => c.ok === true), JSON.stringify(ov.campuses?.map((c) => ({ name: c.name, ok: c.ok }))));
  check('each row carries the six metric families', ov.campuses?.every((c) => typeof c.activeStudents === 'number' && typeof c.facultyCount === 'number' && (c.attendanceWeekRatePct === null || typeof c.attendanceWeekRatePct === 'number') && typeof c.attendanceWeekMarks === 'number' && typeof c.outstandingFeesTotal === 'number' && typeof c.collectedThisMonthTotal === 'number' && typeof c.unreadNotifications === 'number'), JSON.stringify(ov.campuses?.[0]));
  const mainRow = ov.campuses?.find((c) => c.id === hrMain);
  check('hr-main shows active learners (the seeded cohort)', Number(mainRow?.activeStudents) >= 4, `activeStudents=${mainRow?.activeStudents}`);
  check('hr-main shows faculty on duty', Number(mainRow?.facultyCount) >= 1, `facultyCount=${mainRow?.facultyCount}`);
  check('outstanding is floored at 0 (never a negative debt)', ov.campuses?.every((c) => c.outstandingFeesTotal >= 0), JSON.stringify(ov.campuses?.map((c) => c.outstandingFeesTotal)));
  const okRows = (ov.campuses ?? []).filter((c) => c.ok);
  checkEq('totals sum the healthy rows only', ov.totals?.activeStudents, okRows.reduce((s, c) => s + c.activeStudents, 0));
  checkEq('totals outstanding is the rounded healthy sum', ov.totals?.outstandingFeesTotal, Math.round(okRows.reduce((s, c) => s + c.outstandingFeesTotal, 0) * 100) / 100);
  check('campuses are name-ordered', (ov.campuses ?? []).every((c, i) => i === 0 || (ov.campuses[i - 1].name.localeCompare(c.name) <= 0)), ov.campuses?.map((c) => c.name).join(' | '));

  const overviewAgain = await call(superadmin.token, '/admin/network-overview');
  check('the immediate re-read rides the 60s cache with an honest age', overviewAgain.body?.cached === true && overviewAgain.body?.cacheAgeSeconds >= 0, JSON.stringify({ cached: overviewAgain.body?.cached, age: overviewAgain.body?.cacheAgeSeconds }));

  const pulse = await call(campusadmin.token, '/academic/campus-pulse');
  checkOk('campusadmin reads the campus pulse (ACADEMIC_READ)', pulse);
  check(
    'the pulse carries the four aggregates (enrollment health, attendance trend, collections, grade distribution)',
    Boolean(pulse.body?.generatedFor)
      && typeof pulse.body?.enrollment?.totalEnrolled === 'number' && Array.isArray(pulse.body?.enrollment?.levels)
      && typeof pulse.body?.attendance?.windowDays === 'number' && Array.isArray(pulse.body?.attendance?.series)
      && Array.isArray(pulse.body?.finance?.months) && typeof pulse.body?.finance?.receivables === 'number'
      && Array.isArray(pulse.body?.grades?.distribution) && typeof pulse.body?.grades?.finalCount === 'number',
    JSON.stringify(Object.keys(pulse.body ?? {})),
  );
  const pulseNorth = await call(northadmin.token, '/academic/campus-pulse');
  checkOk('hr-north reads its own pulse', pulseNorth);
  check('pulses are campus-scoped (the two campuses answer different aggregates)', JSON.stringify(pulse.body) !== JSON.stringify(pulseNorth.body), 'identical bodies across campuses would mean the tenant header was ignored');
  checkStatus('a learner is refused the pulse (403)', await call(maria.token, '/academic/campus-pulse'), 403);

  const pulseCsv = await call(campusadmin.token, '/academic/campus-pulse.csv');
  checkOk('the accreditor-pack CSV twin answers', pulseCsv);
  check('the CSV twin carries the attachment disposition', String(pulseCsv.headers.get('content-type') ?? '').includes('text/csv') && String(pulseCsv.headers.get('content-disposition') ?? '').includes('attachment'), `${pulseCsv.headers.get('content-type')} / ${pulseCsv.headers.get('content-disposition')}`);
  check('the CSV body is the sectioned pack (comma rows, not an error page)', typeof pulseCsv.body === 'string' && pulseCsv.body.includes(',') && pulseCsv.body.length > 200, `len=${typeof pulseCsv.body === 'string' ? pulseCsv.body.length : 'n/a'}`);

  /* -------------------------- transfer refusals ---------------------------- */

  section('Transfer refusals — every guard answers honestly before any move');

  checkStatus('transferring a learner to their own campus is refused (400)', await call(superadmin.token, `/users/network/learners/${mariaRow?.id}/transfer`, { method: 'POST', body: { targetCampusId: hrMain } }), 400);
  checkStatus('an unknown learner is refused (404)', await call(superadmin.token, `/users/network/learners/nonexistent-learner/transfer`, { method: 'POST', body: { targetCampusId: hrNorth } }), 404);
  checkStatus('an unknown target campus is refused (400)', await call(superadmin.token, `/users/network/learners/${mariaRow?.id}/transfer`, { method: 'POST', body: { targetCampusId: 'nonexistent-campus' } }), 400);

  // The cross-organization wall needs a REAL foreign campus: one synthetic org
  // + campus, created through the same SUPER_ADMIN-gated tenancy endpoints
  // (the routes live under /tenancy, not /admin). Idempotent: a persistent
  // dev database may already carry the fixtures from a previous run, so reuse
  // by slug before creating.
  const orgList = await call(superadmin.token, '/tenancy/organizations');
  const org2Id = (Array.isArray(orgList.body) ? orgList.body : []).find(
    (o) => o?.slug === 'verify-org-2',
  )?.id;
  if (org2Id) {
    ok('synthetic organization reused from a previous run (verify-org-2)');
  } else {
    const org2 = await call(superadmin.token, '/tenancy/organizations', {
      method: 'POST',
      body: { name: 'Verify Org 2', slug: 'verify-org-2' },
    });
    if (!(org2.status === 200 || org2.status === 201)) {
      no('synthetic organization created for the cross-org wall', `${org2.status}: ${errText(org2)}`);
    } else {
      ok('synthetic organization created for the cross-org wall');
    }
  }
  const org2Resolved =
    org2Id ??
    (await call(superadmin.token, '/tenancy/organizations')).body?.find?.((o) => o?.slug === 'verify-org-2')?.id;
  const campusList = await call(superadmin.token, '/tenancy/campuses');
  const campus2Id = (Array.isArray(campusList.body) ? campusList.body : []).find(
    (c) => c?.slug === 'verify-east',
  )?.id;
  if (campus2Id) {
    ok('synthetic campus reused from a previous run (verify-east)');
  } else {
    const campus2 = await call(superadmin.token, '/tenancy/campuses', {
      method: 'POST',
      body: { organizationId: org2Resolved, name: 'Verify Campus East', slug: 'verify-east' },
    });
    checkOk('synthetic campus created in the foreign organization', campus2);
  }
  const campus2Resolved =
    campus2Id ??
    (await call(superadmin.token, '/tenancy/campuses')).body?.find?.((c) => c?.slug === 'verify-east')?.id;
  checkStatus('transferring across organizations is refused (403)', await call(superadmin.token, `/users/network/learners/${mariaRow?.id}/transfer`, { method: 'POST', body: { targetCampusId: campus2Resolved } }), 403);
  const foreignFilter = await call(superadmin.token, `/users/network/learners?campusId=${campus2Resolved}`);
  checkEq('a foreign-campus directory filter answers honestly empty (no leak)', (foreignFilter.body ?? []).length, 0);

  /* --------------------------- the real transfer --------------------------- */

  section('The move — Maria Santos, hr-main → hr-north');

  const transfer = await call(superadmin.token, `/users/network/learners/${mariaRow?.id}/transfer`, {
    method: 'POST',
    body: { targetCampusId: hrNorth },
  });
  checkOk('SUPER_ADMIN transfers the learner (201)', transfer);
  checkEq('the result row now names hr-north', transfer.body?.learner?.campusId, hrNorth);
  checkEq('exactly the seeded active enrollment was closed', transfer.body?.closedEnrollments, 1);

  const dirAfter = await call(superadmin.token, `/users/network/learners?q=${MARIA_LRN}`);
  const rowAfter = (dirAfter.body ?? []).find((r) => r.lrn === MARIA_LRN);
  checkEq('the directory now lists Maria under hr-north', rowAfter?.campusId, hrNorth);
  // The directory reads each campus INSIDE that campus's tenant, so the
  // destination-tenant row honestly folds NO enrollment — the closed
  // TRANSFERRED_OUT row belongs to the source tenant, and "seated on
  // hr-north" is the next enrollment decision. The closed row itself is
  // proven against the SOURCE tenant right below.
  checkEq('the destination-tenant directory row folds no enrollment yet', rowAfter?.enrollmentStatus, null);
  const closedRow = sql(
    hrMain,
    `select status from "Enrollment" where "studentId" = '${mariaRow?.id}' order by "createdAt" desc limit 1`,
  );
  checkEq('the SOURCE tenant keeps the closed row (TRANSFERRED_OUT)', closedRow, 'TRANSFERRED_OUT');

  const northEnrollments = await call(northadmin.token, '/enrollment/students');
  checkOk('hr-north admin reads its own enrollment roster', northEnrollments);
  check('hr-north sees the transferred learner in its own tenant (north admin view of students)', JSON.stringify(northEnrollments.body ?? {}).includes('Maria'), 'the moved Student row is invisible to hr-north — RLS would be binding against the move');

  const mainSees = await call(campusadmin.token, `/enrollment/students`);
  const mainStillCountsMaria = JSON.stringify(mainSees.body ?? {}).includes(MARIA_LRN);
  check('hr-main no longer lists Maria in its active roster view', !mainStillCountsMaria, 'the source campus still seeing the learner would mean the move never happened');

  // The transfer bumped the learner's auth version (campusId feeds the
  // version hash), so the pre-move token is REFUSED — that refusal is the
  // claim, and the fresh login is the proof the account followed the move.
  const staleRead = await call(maria.token, '/auth/me');
  checkEq('the stale pre-move session is refused after the move (401)', staleRead.status, 401);
  const mariaAfter = await login('maria');
  const meAfter = await call(mariaAfter.accessToken, '/auth/me');
  checkEq("the learner's own login followed the move (fresh account read)", meAfter.body?.campusId, hrNorth);

  const parentMe = await call(parent.token, '/auth/me');
  checkEq('the guardian login deliberately stayed on hr-main', parentMe.body?.campusId, hrMain);

  const notifications = await call(mariaAfter.accessToken, '/notifications');
  checkOk('the learner reads notifications on the destination campus', notifications);
  const transferNote = (notifications.body?.items ?? []).find((n) => n.type === 'ACCOUNT_TRANSFERRED');
  check('the destination-campus fan-out reached the learner', Boolean(transferNote) && String(transferNote?.title ?? '').includes('HR North Campus'), JSON.stringify(transferNote?.title));
  check('the fan-out body tells the learner to re-sign-in', Boolean(transferNote) && String(transferNote?.body ?? '').includes('Sign'), JSON.stringify(transferNote?.body));

  /* ----------------------------- audit + RLS proof ------------------------- */

  const mariaId = mariaRow?.id;

  section('Audit + RLS — the database-level proof');

  const sqlAsApp = (campusId, statement) => {
    const out = execFileSync(
      PSQL,
      [
        '-U', DB_USER,
        '-d', DB,
        '-h', process.env.PGHOST ?? 'localhost',
        '-p', String(process.env.PGPORT ?? 5432),
        '-t', '-A', '-q',
        '-v', 'ON_ERROR_STOP=1',
        '-c', `BEGIN; SET LOCAL ROLE ${APP_USER}; SET LOCAL app.tenant_id = '${campusId}'; ${statement} ROLLBACK;`,
      ],
      { env: { ...process.env, PGPASSWORD }, encoding: 'utf8' },
    );
    const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : '';
  };

  const auditCount = sqlAsApp(
    hrNorth,
    `select count(*)::int from "AuditLog" where action = 'student.transferred' and "entityId" = '${mariaId}';`,
  );
  check('the transfer audit row landed on the destination campus', Number(auditCount) >= 1, `count=${auditCount}`);
  const auditMeta = sqlAsApp(
    hrNorth,
    `select (meta->>'closedEnrollments') || '|' || (meta->'before'->>'campusId') || '|' || (meta->'after'->>'campusId') from "AuditLog" where action = 'student.transferred' and "entityId" = '${mariaId}' order by "createdAt" desc limit 1;`,
  );
  checkEq('the audit meta carries before/after campus ids + the closed count', auditMeta, `1|${hrMain}|${hrNorth}`);

  const northGuc = sqlAsApp(hrNorth, `select "campusId" from "Student" where "lrn" = '${MARIA_LRN}';`);
  checkEq('as the app role under the DESTINATION tenant GUC, the moved row is there', northGuc, hrNorth);
  const mainGuc = sqlAsApp(hrMain, `select count(*)::int from "Student" where "lrn" = '${MARIA_LRN}';`);
  checkEq('as the app role under the SOURCE tenant GUC, the moved row is gone (RLS binds)', mainGuc, '0');
  const ownerSees = sql(hrMain, `select "campusId" from "Student" where "lrn" = '${MARIA_LRN}'`);
  checkEq('negative control: the same read as the table owner sees the moved row', ownerSees, hrNorth);

  // The sanctioned door re-validates INSIDE the database — direct calls to the
  // SECURITY DEFINER function answer the same refusals the API does.
  const pedroId = sqlAsApp(hrNorth, `select s.id from "Student" s join "Person" p on p.id = s."personId" where p."lastName" = 'Ramos' limit 1;`);
  const sameCampusDb = sqlExpectFailure(hrNorth, `select aass_network_transfer_student('${pedroId}', '${hrNorth}');`);
  check('the SQL function itself refuses a same-campus move', sameCampusDb.failed && sameCampusDb.text.includes('same_campus'), sameCampusDb.text.slice(0, 200));
  const crossOrgDb = sqlExpectFailure(hrNorth, `select aass_network_transfer_student('${pedroId}', '${campus2Resolved}');`);
  check('the SQL function itself refuses a cross-organization move', crossOrgDb.failed && crossOrgDb.text.includes('cross_organization'), crossOrgDb.text.slice(0, 200));
  const unknownDb = sqlExpectFailure(hrNorth, `select aass_network_transfer_student('no-such-student', '${hrNorth}');`);
  check('the SQL function itself refuses an unknown learner', unknownDb.failed && unknownDb.text.includes('learner_not_found'), unknownDb.text.slice(0, 200));

  // No policy was weakened: the app role still cannot rewrite a Student row
  // across campuses under ANY tenant GUC (USING and WITH CHECK both bind).
  // Under the WRONG GUC the row is invisible, so Postgres answers UPDATE 0 —
  // the statement succeeds while moving nothing.
  const invisibleUpdate = sqlExpectFailure(hrMain, `update "Student" set "campusId" = '${hrNorth}' where id = '${pedroId}';`, { asApp: true, quiet: false });
  check('as the app role under the WRONG tenant GUC, the cross-campus UPDATE matches nothing (UPDATE 0 — USING binds)', !invisibleUpdate.failed && invisibleUpdate.text.includes('UPDATE 0'), invisibleUpdate.text.slice(0, 200) || '(empty output — command tag suppressed)');
  const visibleUpdate = sqlExpectFailure(hrNorth, `update "Student" set "campusId" = '${hrMain}' where id = '${pedroId}';`, { asApp: true });
  // psql prints the error MESSAGE, not the SQLSTATE — the row-level-security
  // message IS the WITH CHECK rejection (SQLSTATE 42501) and nothing else
  // produces it.
  check('as the app role under the RIGHT tenant GUC, the cross-campus UPDATE fails WITH CHECK (row-level security policy)', visibleUpdate.failed && visibleUpdate.text.includes('row-level security policy'), visibleUpdate.text.slice(0, 200));

  /* ------------------------------- summary --------------------------------- */

  console.log('');
  if (failures.length === 0) {
    console.log(`Network learners + overview verification: ALL PASS (${passed} checks)`);
    process.exit(0);
  }
  console.log(`Network learners + overview verification: ${failures.length} FAILED / ${passed} passed`);
  for (const f of failures) {
    console.log(`  FAIL  ${f.name}`);
    if (f.detail) console.log(`        ${String(f.detail).split('\n').join('\n        ')}`);
  }
  process.exit(1);
}

main().catch((error) => {
  console.error('FATAL', error);
  process.exit(1);
});
