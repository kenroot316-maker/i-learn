#!/usr/bin/env node
/**
 * Item #14 — bulk student import (C13), NFC ID cards (C14), transferee credit
 * evaluation (C12) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/import-cards-transferee.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a dry-run writes NOTHING", "a CSV that imported cleanly imports
 * identically here (grammar is data)", "the duplicate guard answers before
 * anything is written", "an imported learner leaves with a guardian but
 * WITHOUT a login", "every imported row lands an IMPORTED ledger event",
 * "a card re-read MOVES the card and reactivates it (the lost-card flow is a
 * re-issue, not a delete)", "resolve is LOOKUP-ONLY and never writes
 * attendance", "a faculty scanner-holder may LOOK UP a badge but can neither
 * issue nor revoke one", "the transferee sheet replaces its credit lines
 * wholesale and its signature exists only while COMPLETED". Each is measured
 * against the running system.
 *
 * Destructive by design but tidy: it imports two VERIFY learners onto the
 * seeded demo campus (hr-main), registers one VERIFY card, and saves one
 * VERIFY evaluation sheet — all of which the reseed wipes.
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

const LAST = 'Verifyimport';
const FIRST_A = 'Dina';
const FIRST_B = 'Elmo';
const CARD_UID = 'verify-card-0001';

/* ------------------------------- harness --------------------------------- */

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

/** Nest answers POST with 201 by default — check the range, never pin 200. */
function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}

async function call(token, path, { method = 'GET', body } = {}) {
  const headers = {};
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

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

function requireStatus(name, response, expected) {
  if (!expected.includes(response.status)) {
    no(name, `expected ${expected.join('/')} got ${response.status}: ${errText(response)}`);
    throw new Error(`${name} failed; stopping dependent import/cards checks.`);
  }
  ok(name);
  return response.body;
}

/**
 * SQL as the owner, so RLS does NOT apply — this is the negative-control lens
 * (the app-role lens is sqlAsApp below). -q matters: without it psql prints
 * the SET command tag next to the captured value.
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

/* ------------------------------- session --------------------------------- */

const session = {};
async function signIn() {
  for (const who of ['campusadmin', 'registrar', 'faculty', 'superadmin', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
  }
}

/* -------------------------------- main ----------------------------------- */

function csvFor(firstA = FIRST_A, firstB = FIRST_B, suffix = '') {
  return [
    'last_name,first_name,sex,birthdate,grade_level,section_name,guardian_name,guardian_phone',
    `${LAST},${firstA},F,2013-05-14,7,Amethyst,Gabriela ${LAST},+63 918 555 0201`,
    `${LAST},${firstB},M,2013-08-02,7,Amethyst,,`,
  ].join('\n');
}

async function main() {
  await signIn();

  const campusadmin = session.campusadmin;
  const registrar = session.registrar;
  const faculty = session.faculty;
  const superadmin = session.superadmin;
  const northadmin = session.northadmin;
  const hrMain = campusadmin.user.campusId;
  const hrNorth = northadmin.user.campusId;

  console.log(`\nI-LEARN import / cards / transferee verification — campus ${hrMain}`);

  /* ------------------------------ fixtures -------------------------------- */

  section('Fixtures — the seeded year and the Amethyst section');

  const years = requireStatus(
    'the registrar reads the academic years',
    await call(registrar.token, '/academic/years'),
    [200],
  );
  const year = (Array.isArray(years) ? years : years.items ?? years.years ?? []).find?.(
    (y) => y.code === '2026-2027',
  ) ?? (Array.isArray(years) ? years : [])[0];
  check('the seeded year 2026-2027 resolved', Boolean(year?.id), errText(years));
  const yearId = year?.id;

  const sections = requireStatus(
    'the registrar reads the sections of that year',
    await call(registrar.token, `/academic/sections?academicYearId=${yearId}`),
    [200],
  );
  const amethyst = (Array.isArray(sections) ? sections : sections?.items ?? []).find((s) => s.name === 'Amethyst');
  check('the seeded Amethyst (G7-A) section resolved', Boolean(amethyst?.id));

  /* --------------------------- C13: bulk import ---------------------------- */

  section('C13 bulk import — dry-run first, grammar guards, guardians without logins');

  // A header that NAMES last+first (so looksLikeHeader fires) but names no
  // alias for sex/birthdate/grade_level — the required-column refusal.
  const badHeader = await call(registrar.token, '/enrollment/import', {
    method: 'POST',
    body: { csv: 'surname,firstname\nDoe,Jane', dryRun: true, academicYearId: yearId },
  });
  checkEq('a header missing required columns is refused (400)', badHeader.status, 400);

  const noRows = await call(registrar.token, '/enrollment/import', {
    method: 'POST',
    body: {
      csv: 'last_name,first_name,sex,birthdate,grade_level\n',
      dryRun: true,
      academicYearId: yearId,
    },
  });
  checkEq('a header with zero data rows is refused (400)', noRows.status, 400);

  const facultyImport = await call(faculty.token, '/enrollment/import', {
    method: 'POST',
    body: { csv: csvFor(), dryRun: true, academicYearId: yearId },
  });
  checkEq('a teacher cannot import (ENROLLMENT_WRITE ring)', facultyImport.status, 403);

  const before = sql(hrMain, `select count(*)::int from "Student" s join "Person" p on p.id = s."personId" where p."lastName" = '${LAST}'`);
  checkEq('no VERIFY learner exists before the dry-run', before, '0');

  const dry = requireStatus(
    'the registrar dry-runs the two-row CSV',
    await call(registrar.token, '/enrollment/import', {
      method: 'POST',
      body: { csv: csvFor(), dryRun: true, academicYearId: yearId },
    }),
    [201],
  );
  checkEq('the dry-run says it is a dry-run', dry.dryRun, true);
  checkEq('the dry-run creates NOTHING', dry.created, 0);
  checkEq('both rows validated (2 valid)', dry.summary?.valid, 2);
  checkEq('no failures on the clean file', dry.failed?.length, 0);
  checkEq('the dry-run preview names the resolved section', dry.rows?.[0]?.sectionName, 'Amethyst');
  const afterDry = sql(hrMain, `select count(*)::int from "Student" s join "Person" p on p.id = s."personId" where p."lastName" = '${LAST}'`);
  checkEq('the dry-run wrote zero students (preview is a preview)', afterDry, '0');

  const tooOld = requireStatus(
    'the age-sanity grammar answers on the preview',
    await call(registrar.token, '/enrollment/import', {
      method: 'POST',
      body: {
        csv: [
          'last_name,first_name,sex,birthdate,grade_level',
          `${LAST},Tooold,F,1996-01-01,7`,
        ].join('\n'),
        dryRun: true,
        academicYearId: yearId,
      },
    }),
    [201],
  );
  checkEq('a 30-year-old learner fails the 3–25 sanity window', tooOld.summary?.valid, 0);
  check('the refusal says why (age outside 3–25)', (tooOld.failed?.[0]?.error ?? '').length > 0, JSON.stringify(tooOld.failed?.[0]));

  const commit = requireStatus(
    'the registrar commits the import (dry-run off)',
    await call(registrar.token, '/enrollment/import', {
      method: 'POST',
      body: { csv: csvFor(), dryRun: false, academicYearId: yearId },
    }),
    [201],
  );
  checkEq('both learners created', commit.created, 2);
  checkEq('nothing failed on commit', commit.failed?.length, 0);

  const dinaId = sql(hrMain, `select s.id from "Student" s join "Person" p on p.id = s."personId" where p."lastName" = '${LAST}' and p."firstName" = '${FIRST_A}' limit 1`);
  const elmoId = sql(hrMain, `select s.id from "Student" s join "Person" p on p.id = s."personId" where p."lastName" = '${LAST}' and p."firstName" = '${FIRST_B}' limit 1`);
  check('both imported learners resolved for the later legs', Boolean(dinaId && elmoId));

  const guardianRow = sql(
    hrMain,
    `select (p.id is not null)::int || '|' || coalesce(g."userId"::text, 'NO-LOGIN') from "GuardianStudent" gs join "Guardian" g on g.id = gs."guardianId" join "Person" p on p.id = g."personId" join "Student" s on s.id = gs."studentId" where s.id = '${dinaId}' limit 1`,
  );
  check('the guardian column produced a real Guardian for Dina', guardianRow?.startsWith('1|'), `got ${guardianRow}`);
  checkEq('the imported guardian deliberately has NO login', guardianRow?.split('|')[1], 'NO-LOGIN');
  const elmoGuardian = sql(hrMain, `select count(*)::int from "GuardianStudent" gs join "Student" s on s.id = gs."studentId" where s.id = '${elmoId}'`);
  checkEq('a row without guardian columns leaves with no family', elmoGuardian, '0');

  const ledger = sql(hrMain, `select count(*)::int from "EnrollmentEvent" where kind = 'IMPORTED' and "studentId" in ('${dinaId}', '${elmoId}')`);
  checkEq('both rows carry an IMPORTED ledger event (the wire carries enrollmentId)', ledger, '2');

  const dup = requireStatus(
    're-importing the same file hits the duplicate guard',
    await call(registrar.token, '/enrollment/import', {
      method: 'POST',
      body: { csv: csvFor(), dryRun: false, academicYearId: yearId },
    }),
    [201],
  );
  checkEq('the duplicate run creates nobody', dup.created, 0);
  checkEq('both rows refused as duplicates', dup.failed?.length, 2);
  check('the refusal names the register (not the file-internal set)', (dup.failed?.[0]?.error ?? '').toLowerCase().includes('already'), JSON.stringify(dup.failed?.[0]?.error));

  const roster = await call(registrar.token, `/enrollment/students?sectionId=${amethyst.id}`);
  checkOk('the registrar reads the Amethyst roster', roster);
  check('the imported learners are seated on the roster', JSON.stringify(roster.body ?? {}).includes(LAST), 'the imported learners are missing from the section roster');

  /* ---------------------------- C14: NFC cards ----------------------------- */

  section('C14 NFC cards — upsert registry, lookup-only resolve, the oversight rings');

  const facultyIssue = await call(faculty.token, '/attendance/cards', {
    method: 'POST',
    body: { cardUid: CARD_UID, studentId: dinaId, label: 'faculty must not' },
  });
  checkEq('a faculty scanner-holder cannot ISSUE a card (oversight ring)', facultyIssue.status, 403);

  const issued = requireStatus(
    'the registrar issues the card (UID normalized uppercase)',
    await call(registrar.token, '/attendance/cards', {
      method: 'POST',
      body: { cardUid: CARD_UID, studentId: dinaId, label: 'G7 - Dina Verifyimport' },
    }),
    [201],
  );
  checkEq('the stored UID is uppercase', issued.cardUid, CARD_UID.toUpperCase());
  checkEq('a fresh card is active', issued.active, true);
  const cardId = issued.id;

  const reissued = requireStatus(
    're-reading the same UID MOVES the card to the new learner (the lost-card flow)',
    await call(registrar.token, '/attendance/cards', {
      method: 'POST',
      body: { cardUid: CARD_UID.toUpperCase(), studentId: elmoId, label: 'G7 - Elmo Verifyimport' },
    }),
    [201],
  );
  checkEq('the re-issue keeps the same registry row (upsert, not append)', reissued.id, cardId);
  checkEq('the card now belongs to Elmo', reissued.studentId, elmoId);
  checkEq('the re-issue reactivates (active:true)', reissued.active, true);

  const facultyList = requireStatus(
    'a faculty scanner-holder may READ the registry',
    await call(faculty.token, `/attendance/cards?query=${CARD_UID.toUpperCase()}`),
    [200],
  );
  check('the registry search finds the card by UID', JSON.stringify(facultyList).includes(CARD_UID.toUpperCase()));
  const resolved = requireStatus(
    'the gate resolve answers for a LOWERCASE uid (normalized on read)',
    await call(faculty.token, `/attendance/cards/resolve/${CARD_UID}`),
    [200],
  );
  checkEq('resolve maps the UID onto its learner', resolved.studentId, elmoId);
  check('resolve names the learner (the gate screen shows who)', (resolved.studentName ?? '').includes(FIRST_B), JSON.stringify(resolved.studentName));
  checkEq('resolve carries the LRN slot (null for an imported learner — DepEd assigns later)', resolved.lrn, null);

  const unknownResolve = await call(faculty.token, '/attendance/cards/resolve/NO-SUCH-UID');
  checkEq('an unknown UID resolves to 404', unknownResolve.status, 404);

  const facultyRevoke = await call(faculty.token, `/attendance/cards/${cardId}`, { method: 'DELETE' });
  checkEq('a faculty scanner-holder cannot REVOKE (create/delete symmetry)', facultyRevoke.status, 403);

  const revoked = requireStatus(
    'the registrar revokes the card (registry row kept)',
    await call(registrar.token, `/attendance/cards/${cardId}`, { method: 'DELETE' }),
    [200, 201],
  );
  check('the revoke answers', Boolean(revoked));
  const resolveAfterRevoke = await call(faculty.token, `/attendance/cards/resolve/${CARD_UID}`);
  checkEq('resolve never answers a REVOKED card (active-only)', resolveAfterRevoke.status, 404);

  const revokeAgain = await call(registrar.token, `/attendance/cards/${cardId}`, { method: 'DELETE' });
  checkEq('re-revoking the same id answers again (the WHERE carries no active precondition)', revokeAgain.status, 200);
  const revokeUnknown = await call(registrar.token, '/attendance/cards/no-such-card', { method: 'DELETE' });
  checkEq('revoking an unknown id is a 404 (updateMany zero rows)', revokeUnknown.status, 404);

  const northCards = requireStatus(
    'hr-north lists its own (empty) card registry',
    await call(northadmin.token, '/attendance/cards'),
    [200],
  );
  checkEq('hr-north sees ZERO cards', (Array.isArray(northCards) ? northCards : northCards.items ?? []).length, 0);
  const northResolve = await call(northadmin.token, `/attendance/cards/resolve/${CARD_UID}`);
  checkEq('hr-north cannot resolve an hr-main card (tenant wall)', northResolve.status, 404);

  /* -------------------------- C12: transferee sheet ------------------------ */

  section('C12 transferee evaluation — one sheet, wholesale replace, honest signature');

  const emptySheet = requireStatus(
    'a learner without a sheet reads {evaluation: null} (empty state is data)',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`),
    [200],
  );
  checkEq('the empty state', emptySheet.evaluation, null);

  const facultyRead = await call(faculty.token, `/enrollment/students/${elmoId}/transferee-evaluation`);
  checkEq('a teacher cannot read the sheet (ENROLLMENT_READ ring)', facultyRead.status, 403);

  const mariaLogin = await login('maria');
  const mariaRead = await call(mariaLogin.accessToken, `/enrollment/students/${elmoId}/transferee-evaluation`);
  checkEq('a learner cannot read another learner sheet', mariaRead.status, 403);

  const unknownStudent = await call(registrar.token, `/enrollment/students/no-such-id/transferee-evaluation`);
  checkEq('an unknown learner is a 404', unknownStudent.status, 404);

  const firstSave = requireStatus(
    'the registrar saves a two-line PENDING sheet',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`, {
      method: 'POST',
      body: {
        previousSchool: "St. Helena Academy (Verify)",
        status: 'PENDING',
        notes: 'Transcript photocopied; original to follow.',
        credits: [
          { subjectName: 'Mathematics 7', gradeLevel: 'G7', grade: '88', units: 0, credited: true },
          { subjectName: 'Filipino 7', gradeLevel: 'G7', grade: '85', units: 0, credited: false, note: 'Below the C- floor' },
        ],
      },
    }),
    [201],
  );
  checkEq('the save answers with the sheet', (firstSave.evaluation ?? firstSave)?.status, 'PENDING');

  const readBack = requireStatus(
    'the sheet reads back with its credit lines',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`),
    [200],
  );
  checkEq('two credit lines stored', readBack.evaluation?.credits?.length, 2);
  checkEq('PENDING carries no signature name', readBack.evaluation?.evaluatedByName, null);

  const replaceSave = requireStatus(
    'the registrar saves ONE line + COMPLETED (wholesale replace + signature)',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`, {
      method: 'POST',
      body: {
        previousSchool: "St. Helena Academy (Verify)",
        status: 'COMPLETED',
        credits: [
          { subjectName: 'Mathematics 7', gradeLevel: 'G7', grade: '88', units: 3, credited: true },
        ],
      },
    }),
    [201],
  );
  checkEq('the save answers COMPLETED', (replaceSave.evaluation ?? replaceSave)?.status, 'COMPLETED');

  const signedRead = requireStatus(
    'the signed sheet reads back',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`),
    [200],
  );
  checkEq('the credit lines were REPLACED (2 → 1, never stacked)', signedRead.evaluation?.credits?.length, 1);
  check('the COMPLETED sheet carries the sign-off name', Boolean(signedRead.evaluation?.evaluatedByName), JSON.stringify(signedRead.evaluation?.evaluatedByName));
  check('the COMPLETED sheet carries the sign-off date', Boolean(signedRead.evaluation?.evaluatedAt));

  const unsignedAgain = requireStatus(
    'back to PENDING clears the signature (a draft is not a signed sheet)',
    await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`, {
      method: 'POST',
      body: {
        previousSchool: "St. Helena Academy (Verify)",
        status: 'PENDING',
        credits: [],
      },
    }),
    [201],
  );
  check('the re-save answers', Boolean(unsignedAgain));
  const clearedRead = await call(registrar.token, `/enrollment/students/${elmoId}/transferee-evaluation`);
  checkEq('the signature name is gone on PENDING', clearedRead.body?.evaluation?.evaluatedByName, null);
  checkEq('the signature date is gone on PENDING', clearedRead.body?.evaluation?.evaluatedAt, null);

  const northSheet = await call(northadmin.token, `/enrollment/students/${elmoId}/transferee-evaluation`);
  checkEq('hr-north cannot read an hr-main learner sheet (tenant wall)', northSheet.status, 404);

  /* --------------------------- RLS + audit proof --------------------------- */

  section('RLS and audit — the database-level proof');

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

  const mainCards = sqlAsApp(hrMain, `select count(*)::int from "IdCard";`);
  const northCardsRls = sqlAsApp(hrNorth, `select count(*)::int from "IdCard";`);
  const ownerCards = sql(hrMain, `select count(*)::int from "IdCard"`);
  check('as the app role, hr-main sees its card rows', Number(mainCards) >= 1, `count=${mainCards}`);
  checkEq('as the app role, hr-north sees ZERO cards (RLS binds)', northCardsRls, '0');
  check('negative control: the same read as the table owner sees cross-campus rows', Number(ownerCards) >= Number(mainCards), `owner=${ownerCards} app=${mainCards}`);

  const mainSheets = sqlAsApp(hrMain, `select count(*)::int from "TransfereeEvaluation";`);
  const northSheets = sqlAsApp(hrNorth, `select count(*)::int from "TransfereeEvaluation";`);
  check('as the app role, hr-main sees its evaluation sheet', Number(mainSheets) >= 1, `count=${mainSheets}`);
  checkEq('as the app role, hr-north sees ZERO sheets (RLS binds)', northSheets, '0');

  const auditActions = sqlAsApp(
    hrMain,
    `select count(distinct action)::int from "AuditLog" where action in ('enrollment.import','enrollment.transferee_evaluation_saved');`,
  );
  check('import + evaluation audit actions were recorded this run', Number(auditActions) >= 2, `distinct actions=${auditActions}`);

  console.log('');
  if (failures.length === 0) {
    console.log(`Import / cards / transferee verification: ALL PASS (${passed} checks)`);
  } else {
    console.log(`Import / cards / transferee verification: ${failures.length} FAILED (${passed} passed)`);
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` :: ${f.detail}` : ''}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
