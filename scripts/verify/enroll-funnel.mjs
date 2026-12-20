#!/usr/bin/env node
/**
 * Enrollment funnel (Wave 6 parity, work plan #4) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/enroll-funnel.mjs
 *
 * The claims that matter here cannot be proven by reading the code:
 *   - the anonymous /enroll surface answers without an account and carries
 *     ONLY marketing facts (no applicant PII anywhere in either payload);
 *   - an unknown slug is the SAME shared 404 the admissions surface throws —
 *     the route adds no existence oracle;
 *   - the OPEN enrollment period / admission windows are server-evaluated,
 *     so the seeded demo season actually reads open;
 *   - an accept WITH an explicit section enrolls the provisioned learner
 *     (source ADMISSION), capacity-checked — a full section trips
 *     SECTION_FULL so the desk can waitlist instead;
 *   - an accept WITHOUT a section places nobody (the Enrollment console owns
 *     assignment — the legacy auto-pick was deliberately not ported);
 *   - the fee assessment is built from the campus's fee items for the grade,
 *     and createAssessment=false builds none;
 *   - a grade-mismatched section is a 400 that names the mismatch;
 *   - only a SUPER_ADMIN can edit the public marketing profile, and the edit
 *     lands in the audit trail;
 *   - another campus's data stays behind RLS even for the public surface's
 *     tenant reads (proved as the least-privilege app role, with the owner
 *     read as the negative control).
 *
 * Destructive by design on the seeded demo campus, scoped to artifacts that
 * announce themselves: three '(FUNNEL)' applicants provisioned into the demo
 * year, one '(FUNNEL)' capacity change on the seeded G7 section (restored),
 * one '(FUNNEL)' marketing-profile edit (restored). The seeded OPEN season is
 * read, never closed.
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
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

function checkOk(name, response) {
  if (response.status === 200 || response.status === 201) ok(name);
  else no(name, `${response.status}: ${errText(response)}`);
}

async function call(token, path, { method = 'GET', body, headers: extra = {} } = {}) {
  const headers = { ...extra };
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

/** SQL as the tenant, no role switch — the owner-level negative control read. */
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

/** Applicant PII must never appear on the public surface — key-level sweep. */
const PII_KEYS = [
  'firstName', 'lastName', 'middleName', 'lrn', 'birthDate', 'guardianName',
  'guardianEmail', 'guardianPhone', 'applicationNo', 'reference', 'trackingCode',
  'addressStreet', 'addressBarangay', 'consentName',
];

function collectKeys(value, into) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, into);
    return into;
  }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      collectKeys(inner, into);
    }
  }
  return into;
}

function assertNoPii(name, payload) {
  const keys = collectKeys(payload, new Set());
  const leaked = PII_KEYS.filter((key) => keys.has(key));
  check(name, leaked.length === 0, `PII-shaped keys present: ${leaked.join(', ')}`);
}

/* ----------------------- the applicant journey helper -------------------- */

/**
 * One anonymous applicant, end to end, on the PUBLIC admissions surface —
 * the same journey scripts/verify/admissions.mjs proves, condensed to what
 * the decision upgrade needs: a SUBMITTED application for a given grade.
 * The internal id comes from the registrar queue (the public reference is
 * never a primary key).
 */
async function submitApplicant(registrarToken, campusCode, suffix, values) {
  const publicBase = '/admissions/public';
  const draft = await call(null, `${publicBase}/applications`, {
    method: 'POST',
    body: { campusCode },
  });
  if (draft.status !== 200 && draft.status !== 201) {
    throw new Error(`draft create failed: ${draft.status} ${errText(draft)}`);
  }
  const { reference, draftToken } = draft.body;
  const saved = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
    method: 'PATCH',
    headers: { 'x-draft-token': draftToken },
    body: { values },
  });
  if (saved.status !== 200) throw new Error(`draft save failed: ${saved.status} ${errText(saved)}`);

  const view = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}`, {
    headers: { 'x-draft-token': draftToken },
  });
  const requiredUploads = (view.body?.documents ?? []).filter(
    (item) => item.required && item.mode === 'UPLOAD',
  );
  const declaration = (view.body?.documents ?? []).find((item) => item.mode === 'DECLARE');
  for (const item of requiredUploads) {
    const deferred = await call(
      null,
      `${publicBase}/applications/${encodeURIComponent(reference)}/documents/${encodeURIComponent(item.code)}/defer`,
      { method: 'POST', headers: { 'x-draft-token': draftToken } },
    );
    if (deferred.status !== 200) throw new Error(`defer ${item.code} failed: ${deferred.status}`);
  }
  if (declaration) {
    const declared = await call(
      null,
      `${publicBase}/applications/${encodeURIComponent(reference)}/documents/${encodeURIComponent(declaration.code)}/declare`,
      { method: 'POST', headers: { 'x-draft-token': draftToken } },
    );
    if (declared.status !== 200) throw new Error(`declare failed: ${declared.status}`);
  }
  const submitted = await call(null, `${publicBase}/applications/${encodeURIComponent(reference)}/submit`, {
    method: 'POST',
    headers: { 'x-draft-token': draftToken },
    body: { consentName: values.guardianName, consentVersion: 'v1' },
  });
  if (submitted.status !== 200 && submitted.status !== 201) {
    throw new Error(`submit failed: ${submitted.status} ${errText(submitted)}`);
  }

  // The queue carries the internal id; the public reference never is one.
  const queue = await call(registrarToken, '/admissions/applications?take=200');
  if (queue.status !== 200) throw new Error(`queue read failed: ${queue.status}`);
  const row = (Array.isArray(queue.body) ? queue.body : queue.body?.items ?? [])
    .find((item) => item.applicationNo === reference);
  if (!row?.id) throw new Error(`submitted application ${reference} missing from the queue`);
  return { reference, id: row.id, trackingCode: submitted.body?.trackingCode };
}

/* -------------------------------- main ----------------------------------- */

async function main() {
  section('Session — the roles this matrix needs');
  const session = {};
  for (const who of ['superadmin', 'campusadmin', 'registrar', 'faculty', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
    console.log(`  signed in: ${who} (${result.user.role})`);
  }
  const { superadmin, campusadmin, registrar, faculty, northadmin } = session;
  const hrMain = registrar.user.campusId;
  const hrNorth = northadmin.user.campusId;
  check('session carries two tenant ids', Boolean(hrMain && hrNorth && hrMain !== hrNorth));

  /* ------------------------- the anonymous surface ------------------------- */

  section('The public campuses list — no account, no tenant header');

  const list = await call(null, '/enrollment/public/campuses');
  checkEq('GET /enrollment/public/campuses answers anonymously', list.status, 200);
  check('the list is an array of campuses', Array.isArray(list.body) && list.body.length >= 2, JSON.stringify(list.body?.length));
  const mainCard = (list.body ?? []).find((row) => row.slug === 'hr-main');
  const northCard = (list.body ?? []).find((row) => row.slug === 'hr-north');
  check('hr-main is published with its marketing profile', Boolean(mainCard?.name) && Boolean(mainCard?.address) && Boolean(mainCard?.phone), JSON.stringify(mainCard));
  check('hr-north is published too', Boolean(northCard?.name));
  check('a campus with no open season still lists (honest copy, not a 404)', Boolean(northCard));
  assertNoPii('the list carries no applicant PII keys', list.body);

  section('The public campus detail — the OPEN season reads live');

  const detail = await call(null, '/enrollment/public/campuses/hr-main');
  checkEq('GET /enrollment/public/campuses/hr-main answers anonymously', detail.status, 200);
  const d = detail.body ?? {};
  checkEq('the detail exposes the admission code (it is printed on the announcement)', d.admissionCode, 'HRMAIN');
  check('the seeded OPEN season reads open (server-evaluated dates)', Boolean(d.openPeriod?.name), JSON.stringify(d.openPeriod));
  checkEq('the open period is the seeded demo season', d.openPeriod?.name, 'SY 2026-2027 Enrollment');
  check('the open period carries the accepting flags', 'acceptingNew' in (d.openPeriod ?? {}) && 'acceptingReturning' in (d.openPeriod ?? {}));
  check('the OPEN admission windows list is present', Array.isArray(d.openWindows), JSON.stringify(d.openWindows?.length));
  check('at least one admission window is open now', (d.openWindows ?? []).length >= 1, JSON.stringify(d.openWindows));
  check('requirements are labels only, with modes', Array.isArray(d.requirements) && d.requirements.every((r) => typeof r.label === 'string' && typeof r.mode === 'string'), JSON.stringify(d.requirements?.slice(0, 2)));
  check('fees carry amounts and categories', Array.isArray(d.fees) && d.fees.every((f) => typeof f.name === 'string'), JSON.stringify(d.fees?.slice(0, 2)));
  check('stats carry real seat numbers', Number(d.stats?.sections) >= 1 && Number(d.stats?.seats) >= 1, JSON.stringify(d.stats));
  assertNoPii('the detail carries no applicant PII keys', d);

  section('Shared 404 — no slug oracle');

  const missing = await call(null, '/enrollment/public/campuses/definitely-not-a-campus');
  checkEq('an unknown slug is a 404', missing.status, 404);
  checkEq('the 404 body is the SAME shared one the admissions surface throws', errText(missing), 'Not found');

  /* --------------------- the seeded placement fixtures --------------------- */

  section('Fixtures — the seeded G7 section and the demo year');

  const sections = await call(registrar.token, '/academic/sections?levelType=JHS&gradeLevel=G7');
  checkOk('registrar reads the G7 sections', sections);
  const g7Section = (sections.body ?? [])[0];
  check('the seeded G7 section exists', Boolean(g7Section?.id), JSON.stringify(sections.body?.slice?.(0, 1)));
  const originalCapacity = g7Section?.capacity;

  /* ------------------- the accept-time placement matrix -------------------- */

  section('Decision upgrade — an explicit section enrolls, capacity-checked');

  const placed = await submitApplicant(registrar.token, 'HRMAIN', 'funnel-placed', {
    applicantType: 'NEW_STUDENT', levelType: 'JHS', gradeLevel: 'G7',
    firstName: 'Funnel', lastName: 'Placed', sex: 'F', birthDate: '2014-06-01',
    guardianName: 'Guardian Placed', guardianRelation: 'Mother',
    guardianEmail: 'funnel-placed@example.test',
    addressCity: 'Quezon City', addressProvince: 'Metro Manila',
  });
  check('applicant one (placement path) is SUBMITTED', Boolean(placed.id), JSON.stringify({ reference: placed.reference }));

  const acceptPlaced = await call(registrar.token, `/admissions/applications/${placed.id}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT', sectionId: g7Section.id },
  });
  checkOk('ACCEPT with an explicit section succeeds', acceptPlaced);
  checkEq('the response names the section', acceptPlaced.body?.sectionName, g7Section.name);
  check('the response carries the assessment (the campus prices G7)', Boolean(acceptPlaced.body?.assessmentId), JSON.stringify({ assessmentId: acceptPlaced.body?.assessmentId }));
  const provisionedOne = acceptPlaced.body?.provisionedStudentId;
  check('the accept provisioned a student', Boolean(provisionedOne));

  section('Decision upgrade — no section, no seat (the console owns placement)');

  const floating = await submitApplicant(registrar.token, 'HRMAIN', 'funnel-floating', {
    applicantType: 'NEW_STUDENT', levelType: 'JHS', gradeLevel: 'G7',
    firstName: 'Funnel', lastName: 'Floating', sex: 'M', birthDate: '2014-06-01',
    guardianName: 'Guardian Floating', guardianRelation: 'Father',
    guardianEmail: 'funnel-floating@example.test',
    addressCity: 'Quezon City', addressProvince: 'Metro Manila',
  });
  const acceptFloating = await call(registrar.token, `/admissions/applications/${floating.id}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT', createAssessment: false },
  });
  checkOk('ACCEPT without a section succeeds (placement stays with the console)', acceptFloating);
  checkEq('no seat was created for an unspecified section', acceptFloating.body?.sectionId ?? null, null);
  checkEq('createAssessment=false built no assessment', acceptFloating.body?.assessmentId ?? null, null);
  const provisionedTwo = acceptFloating.body?.provisionedStudentId;

  section('Walls — grade mismatch and SECTION_FULL');

  const wrongGrade = await submitApplicant(registrar.token, 'HRMAIN', 'funnel-wronggrade', {
    applicantType: 'NEW_STUDENT', levelType: 'JHS', gradeLevel: 'G8',
    firstName: 'Funnel', lastName: 'Wronggrade', sex: 'F', birthDate: '2013-06-01',
    guardianName: 'Guardian Wronggrade', guardianRelation: 'Mother',
    guardianEmail: 'funnel-wronggrade@example.test',
    addressCity: 'Quezon City', addressProvince: 'Metro Manila',
  });
  const acceptWrongGrade = await call(registrar.token, `/admissions/applications/${wrongGrade.id}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT', sectionId: g7Section.id },
  });
  checkEq('a G8 applicant into a G7 section is a 400', acceptWrongGrade.status, 400);
  check('the rejection names the mismatch', /G7/.test(errText(acceptWrongGrade)), errText(acceptWrongGrade));

  // Fill the section to exactly its capacity, then one more accept must trip
  // SECTION_FULL — the desk's waitlist tripwire — and the decision (including
  // its student provisioning) rolls back wholesale.
  const enrolledNow = Number(g7Section.enrolled ?? 0) + 1; // placed joined just now
  const shrink = await call(registrar.token, `/academic/sections/${g7Section.id}`, {
    method: 'PATCH',
    body: { capacity: enrolledNow },
  });
  checkOk('the fixture shrinks the section to exactly its headcount', shrink);

  const overflow = await submitApplicant(registrar.token, 'HRMAIN', 'funnel-overflow', {
    applicantType: 'NEW_STUDENT', levelType: 'JHS', gradeLevel: 'G7',
    firstName: 'Funnel', lastName: 'Overflow', sex: 'M', birthDate: '2014-06-01',
    guardianName: 'Guardian Overflow', guardianRelation: 'Father',
    guardianEmail: 'funnel-overflow@example.test',
    addressCity: 'Quezon City', addressProvince: 'Metro Manila',
  });
  const acceptOverflow = await call(registrar.token, `/admissions/applications/${overflow.id}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT', sectionId: g7Section.id },
  });
  checkEq('an accept into a full section is a 409', acceptOverflow.status, 409);
  checkEq('the 409 message is the SECTION_FULL sentinel the desk matches', errText(acceptOverflow), 'SECTION_FULL');

  const waitlisted = await call(registrar.token, `/admissions/applications/${overflow.id}/decision`, {
    method: 'POST',
    body: { action: 'WAITLIST', reason: 'Section is full; hold for a place that frees up' },
  });
  checkOk('the same application can be WAITLISTED after the full-section refusal', waitlisted);
  checkEq('the waitlist left no provisioned student', waitlisted.body?.provisionedStudentId ?? null, null);

  // Restore the fixture capacity so a reseed-free rerun sees the same section.
  const restore = await call(registrar.token, `/academic/sections/${g7Section.id}`, {
    method: 'PATCH',
    body: { capacity: originalCapacity },
  });
  checkOk('the fixture capacity is restored', restore);

  /* ------------------------ refusal + tenancy walls ------------------------ */

  section('Refusal matrix — the desk decisions and the campus profile');

  const facultyDecide = await call(faculty.token, `/admissions/applications/${overflow.id}/decision`, {
    method: 'POST',
    body: { action: 'REJECT', reason: 'No' },
  });
  checkEq('a teacher cannot decide applications', facultyDecide.status, 403);

  const adminPatch = await call(campusadmin.token, `/tenancy/campuses/${hrMain}`, {
    method: 'PATCH',
    body: { city: 'Admin City' },
  });
  checkEq('a campus admin cannot edit the public marketing profile', adminPatch.status, 403);

  const marketingEdit = await call(superadmin.token, `/tenancy/campuses/${hrMain}`, {
    method: 'PATCH',
    body: { address: '1 Funnel Verify Way (FUNNEL)', city: 'Verify City' },
  });
  checkOk('the SUPER_ADMIN edits the public marketing profile', marketingEdit);
  checkEq('the edit landed', marketingEdit.body?.city, 'Verify City');

  const publicAfterEdit = await call(null, '/enrollment/public/campuses/hr-main');
  checkEq('the public page reads the edited profile immediately', publicAfterEdit.body?.address, '1 Funnel Verify Way (FUNNEL)');

  const restoreMarketing = await call(superadmin.token, `/tenancy/campuses/${hrMain}`, {
    method: 'PATCH',
    body: { address: '123 Rosario Drive', city: 'Quezon City' },
  });
  checkOk('the marketing profile is restored', restoreMarketing);

  const northDetail = await call(null, '/enrollment/public/campuses/hr-north');
  checkEq('hr-north detail answers for its own slug', northDetail.status, 200);
  check('hr-north does not leak hr-main data', northDetail.body?.name !== detail.body?.name && northDetail.body?.slug === 'hr-north', JSON.stringify({ name: northDetail.body?.name }));

  /* --------------------- the database-level proofs ------------------------- */

  section('Database proofs — seat source, assessment, audit, RLS');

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

  if (provisionedOne) {
    const sources = sqlAsApp(hrMain, `select string_agg(distinct source, ',') from "Enrollment" where "studentId" = '${provisionedOne}';`);
    check('the placed learner carries source ADMISSION', /ADMISSION/.test(sources), `sources=${sources}`);
    const seat = sqlAsApp(hrMain, `select count(*)::int from "Enrollment" where "studentId" = '${provisionedOne}' and "sectionId" = '${g7Section.id}';`);
    checkEq('the placed learner sits in the chosen section', seat, '1');
    const assessed = sqlAsApp(hrMain, `select count(*)::int from "Assessment" where "studentId" = '${provisionedOne}';`);
    check('the placed learner has a fee assessment', Number(assessed) >= 1, `count=${assessed}`);
    const items = sqlAsApp(hrMain, `select count(*)::int from "AssessmentItem" ai join "Assessment" a on a.id = ai."assessmentId" where a."studentId" = '${provisionedOne}';`);
    check('the assessment itemises real fee items', Number(items) >= 1, `count=${items}`);
  }
  if (provisionedTwo) {
    const seats = sqlAsApp(hrMain, `select count(*)::int from "Enrollment" where "studentId" = '${provisionedTwo}';`);
    checkEq('the unplaced learner has NO enrollment row', seats, '0');
    const assessed = sqlAsApp(hrMain, `select count(*)::int from "Assessment" where "studentId" = '${provisionedTwo}';`);
    checkEq('the createAssessment=false accept built no assessment', assessed, '0');
  }

  const campusAudit = sqlAsApp(hrMain, `select count(*)::int from "AuditLog" where action = 'campus.updated' and "entityId" = '${hrMain}';`);
  check('the marketing edit landed in the audit trail', Number(campusAudit) >= 1, `count=${campusAudit}`);

  // The public service reads tenant tables inside withTenant — prove the walls
  // hold as the least-privilege role, with the owner read as negative control.
  const appMainWindows = sqlAsApp(hrMain, `select count(*)::int from "AdmissionWindow";`);
  const appNorthWindows = sqlAsApp(hrNorth, `select count(*)::int from "AdmissionWindow";`);
  const ownerWindows = sql(hrMain, `select count(*)::int from "AdmissionWindow"`);
  check('as the app role, hr-main sees its admission windows', Number(appMainWindows) >= 1, `count=${appMainWindows}`);
  checkEq('as the app role under the north tenant, ZERO of hr-main windows are visible (RLS binds per campus)', sqlAsApp(hrNorth, `select count(*)::int from "AdmissionWindow" where "campusId" = '${hrMain}';`), '0');
  check('negative control: the owner-level read sees cross-campus rows', Number(ownerWindows) > Number(appNorthWindows), `owner=${ownerWindows} north-app=${appNorthWindows}`);

  /* --------------------------------- report -------------------------------- */

  console.log(`\n${'-'.repeat(62)}`);
  console.log(`Enrollment funnel matrix: ${passed} passed, ${failures.length} failed`);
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
