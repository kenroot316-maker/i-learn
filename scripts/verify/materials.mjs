#!/usr/bin/env node
/**
 * S22 course-page materials — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/materials.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a teacher cannot post on another teacher's class", "a scheduled
 * material is invisible to learners until its date", "an archived material
 * never reaches a learner", "an edit cannot leave a material with neither a
 * note nor a link", "another campus sees nothing of this campus's course
 * pages". Each of those is a statement about what the running system does,
 * measured here.
 *
 * It is destructive by design — it creates materials on the seeded Math 7
 * course page, edits them, archives and restores them. Use it against the
 * seeded dev database and reseed afterwards:
 *
 *   npm run db:seed --workspace apps/api && npm run db:rls
 *
 * Every material it creates is archived again before the run ends (archive is
 * the module's soft delete — history stays, learners stop seeing), so a failed
 * run does not leave the demo worse than a passed one. The seeded materials
 * (visible, scheduled, archived — one of each) are never touched; they are the
 * fixture this script reads against and the owner's demonstration data.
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

function ok(name) {
  passed += 1;
  console.log(`  \x1bPASS\x1b  ${name}`);
}
function no(name, detail) {
  failures.push({ name, detail });
  console.log(`  \x1bFAIL\x1b  ${name}`);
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
  console.log(`\n\x1b== ${title} ==\x1b`);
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
  // The header is `x-tenant-id`, not `X-Campus-Id` — a campus-bound account has
  // its campus forced from the token and may only restate it, so this only
  // matters for the network-scoped caller that selects a campus on purpose.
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
 * result, and a captured value comes back as "SET\n<value>". Quiet output, and
 * the last line is taken defensively on top of that.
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
  for (const who of ['faculty', 'faculty2', 'maria', 'campusadmin', 'northadmin', 'pedro']) {
    const result = await login(who);
    // Same normalized shape as tasks.mjs — { token, user } — so the callers
    // below read session.faculty.token, not the raw accessToken field.
    session[who] = { token: result.accessToken, user: result.user };
  }
}

const created = []; // every material id this run makes — archived again at the end

/* -------------------------------- main ----------------------------------- */

async function main() {
  await signIn();

  const faculty = session.faculty;
  const faculty2 = session.faculty2;
  const maria = session.maria;
  const campusadmin = session.campusadmin;
  const northadmin = session.northadmin;
  const pedro = session.pedro;
  const hrMain = faculty.user.campusId;

  console.log(`\nAASS course materials verification — campus ${hrMain}`);

  /* ------------------------------- setup -------------------------------- */

  const loads = await call(faculty.token, '/tasks/loads');
  if (loads.status !== 200 || !Array.isArray(loads.body)) {
    throw new Error(`/tasks/loads failed: ${loads.status} ${errText(loads)}`);
  }
  const loadId = loads.body.find((load) => load.subjectCode === 'MAT-G7')?.id;
  check('the seeded Math 7 load is resolvable through the class picker', Boolean(loadId), errText(loads));
  if (!loadId) throw new Error('seeded MAT-G7 load not found — reseed and retry');

  /* ----------------------------- 1. authoring ---------------------------- */

  section('1. Authoring — what a teacher may post, and what the API refuses');

  const nowMat = await call(faculty.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: { title: 'Verify — visible now', body: 'Posted by scripts/verify/materials.mjs. Safe to archive.' },
  });
  checkOk('a teacher posts a visible-now note on their own load', nowMat);
  if (nowMat.body?.id) created.push(nowMat.body.id);

  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const scheduled = await call(faculty.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: {
      title: 'Verify — scheduled',
      body: 'Should stay invisible to learners until its date.',
      availableFrom: tomorrow,
    },
  });
  checkOk('a teacher schedules a material for tomorrow', scheduled);
  if (scheduled.body?.id) created.push(scheduled.body.id);

  const linked = await call(faculty.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: { title: 'Verify — link only', linkUrl: 'https://example.com/verify-materials' },
  });
  checkOk('a link-only material is legal (note OR link)', linked);
  if (linked.body?.id) created.push(linked.body.id);

  const empty = await call(faculty.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: { title: 'Verify — empty', body: '   ' },
  });
  checkEq('a material with neither a note nor a link is refused', empty.status, 400);

  const sneaky = await call(faculty.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: { title: 'Verify — bad link', linkUrl: 'javascript:alert(1)' },
  });
  checkEq('a javascript: href is refused — links must be http(s)', sneaky.status, 400);

  const otherLoad = await call(faculty2.token, `/tasks/loads/${loadId}/materials`, {
    method: 'POST',
    body: { title: 'Verify — not mine', body: 'Faculty2 posting on Faculty1’s load.' },
  });
  checkEq('another teacher cannot post on someone else’s load', otherLoad.status, 403);

  /* --------------------------- 2. faculty read --------------------------- */

  section('2. The author’s course page — visibility stated honestly');

  const page = await call(faculty.token, `/tasks/loads/${loadId}/materials`);
  checkEq('the author reads the course page', page.status, 200);
  checkEq('the author may author here', page.body?.canAuthor, true);
  const byTitle = (needle) => (page.body?.materials ?? []).find((m) => m.title === needle);
  const liveRow = byTitle('Verify — visible now');
  const schedRow = byTitle('Verify — scheduled');
  const seededLive = byTitle('Welcome to Mathematics 7');
  const seededArchived = byTitle('Diagnostic review handout');
  check('the just-created materials are on the page', Boolean(liveRow && schedRow && byTitle('Verify — link only')));
  check('the seeded visible material is on the page', Boolean(seededLive));
  check('the seeded archived material stays on the author’s page (history, not deletion)', Boolean(seededArchived));
  checkEq('a visible-now material states visible', liveRow?.visible, true);
  checkEq('a scheduled material states not yet visible', schedRow?.visible, false);
  checkEq('an archived material states not visible', seededArchived?.visible, false);

  const oversight = await call(campusadmin.token, `/tasks/loads/${loadId}/materials`);
  checkEq('campus oversight may read the course page', oversight.status, 200);
  checkEq('oversight reads but cannot author', oversight.body?.canAuthor, false);

  const otherTeacher = await call(faculty2.token, `/tasks/loads/${loadId}/materials`);
  checkEq('another teacher cannot even read someone else’s course page', otherTeacher.status, 403);

  /* ---------------------------- 3. learner read -------------------------- */

  section('3. The learner’s course pages — the honesty rules, server-enforced');

  const mine = await call(maria.token, '/student/materials');
  checkEq('the learner reads their course pages', mine.status, 200);
  const mathPage = (mine.body?.loads ?? []).find((load) => load.subjectCode === 'MAT-G7');
  check('the learner’s Math 7 page exists', Boolean(mathPage), JSON.stringify((mine.body?.loads ?? []).map((l) => l.subjectCode)));
  const mineTitles = (mathPage?.materials ?? []).map((m) => m.title);
  check('the learner sees the visible-now material', mineTitles.includes('Verify — visible now'), JSON.stringify(mineTitles));
  check('the learner sees the seeded visible material', mineTitles.includes('Welcome to Mathematics 7'));
  check('the learner does NOT see the scheduled material', !mineTitles.includes('Verify — scheduled'));
  check('the learner does NOT see the archived material', !mineTitles.includes('Diagnostic review handout'));
  const itPage = (mine.body?.loads ?? []).find((load) => load.subjectCode === 'IT-101');
  check('another section’s course page is not the learner’s to read', !itPage);

  /* ------------------------------ 4. edits ------------------------------- */

  section('4. Edits — a material may lose one content field, never both');

  const clearBody = await call(faculty.token, `/tasks/materials/${linked.body.id}`, {
    method: 'PATCH',
    body: { body: null },
  });
  checkOk('clearing the note of a link-only material is legal', clearBody);

  const clearBoth = await call(faculty.token, `/tasks/materials/${linked.body.id}`, {
    method: 'PATCH',
    body: { body: null, linkUrl: null },
  });
  checkEq('an edit that leaves neither note nor link is refused', clearBoth.status, 400);

  const editOthers = await call(faculty2.token, `/tasks/materials/${linked.body.id}`, {
    method: 'PATCH',
    body: { title: 'Hijacked title' },
  });
  checkEq('another teacher cannot edit someone else’s material', editOthers.status, 403);

  const hijackCheck = await call(faculty.token, `/tasks/loads/${loadId}/materials`);
  checkEq('the refused edit changed nothing', hijackCheck.body?.materials?.find((m) => m.id === linked.body.id)?.title, 'Verify — link only');

  /* ----------------------------- 5. archive ------------------------------ */

  section('5. Archive and restore — the soft delete, felt on the learner side');

  const archive = await call(faculty.token, `/tasks/materials/${liveRow.id}/archive`, { method: 'POST' });
  checkOk('the author archives the visible material', archive);

  const afterArchive = await call(maria.token, '/student/materials');
  const afterTitles = ((afterArchive.body?.loads ?? []).find((l) => l.subjectCode === 'MAT-G7')?.materials ?? []).map((m) => m.title);
  check('the learner stops seeing the archived material', !afterTitles.includes('Verify — visible now'));

  const unarchive = await call(faculty.token, `/tasks/materials/${liveRow.id}/unarchive`, { method: 'POST' });
  checkOk('the author restores it', unarchive);

  const afterRestore = await call(maria.token, '/student/materials');
  const restoredTitles = ((afterRestore.body?.loads ?? []).find((l) => l.subjectCode === 'MAT-G7')?.materials ?? []).map((m) => m.title);
  check('the learner sees it again after restore', restoredTitles.includes('Verify — visible now'));

  const othersArchive = await call(faculty2.token, `/tasks/materials/${liveRow.id}/archive`, { method: 'POST' });
  checkEq('another teacher cannot archive someone else’s material', othersArchive.status, 403);

  /* -------------------------- 6. tenancy + audit ------------------------- */

  section('6. Tenant isolation and the audit trail');

  const awayPage = await call(northadmin.token, `/tasks/loads/${loadId}/materials`, { campusId: northadmin.user.campusId });
  checkEq('another campus’s admin reads another campus’s course page as nothing', awayPage.status, 404);

  const awayStudent = await call(pedro.token, '/student/materials');
  checkEq('another campus’s learner reads their own (north) pages', awayStudent.status, 200);
  const awayTitles = (awayStudent.body?.loads ?? []).flatMap((l) => l.materials.map((m) => m.title));
  check('no hr-main material reaches a north learner', !awayTitles.some((t) => t.startsWith('Verify —') || t === 'Welcome to Mathematics 7'), JSON.stringify(awayTitles));

  const auditCount = sql(hrMain, `SELECT count(*) FROM "AuditLog" WHERE action = 'task.material.created' AND "entityId" = '${nowMat.body?.id ?? ''}'`);
  checkEq('the creation left one audit row', Number(auditCount), 1);

  const scheduledAudit = sql(hrMain, `SELECT count(*) FROM "AuditLog" WHERE action = 'task.material.updated' AND "entityId" = '${linked.body?.id ?? ''}'`);
  checkEq('the edit left its audit row too', Number(scheduledAudit), 1);

  /* ------------------------------- cleanup ------------------------------- */

  section('Cleanup — everything this run created goes back to archived');

  for (const id of created) {
    await call(faculty.token, `/tasks/materials/${id}/archive`, { method: 'POST' });
  }
  const cleaned = await call(maria.token, '/student/materials');
  const cleanedTitles = (cleaned.body?.loads ?? []).flatMap((l) => l.materials.map((m) => m.title));
  check('the learner sees none of this run’s materials after cleanup',
    !created.some((id) => cleanedTitles.some((t) => t.startsWith('Verify —'))));

  /* ------------------------------- summary ------------------------------- */

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  FAIL: ${f.name}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
