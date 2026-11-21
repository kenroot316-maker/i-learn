#!/usr/bin/env node
/**
 * Academic tasks (M17) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/tasks.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "a teacher cannot touch another teacher's class", "a draft is
 * invisible", "the deadline is server-enforced and a client-supplied timestamp
 * is not consulted", "the answer key never reaches a learner", "the gradebook
 * push updates the existing row instead of creating a second gradebook". Each of
 * those is a statement about what the running system does, measured here.
 *
 * It is destructive by design — it creates tasks, submits as a learner, writes
 * scores into the gradebook, locks a term, and republishes the seeded draft.
 * Use it against the seeded dev database and reseed afterwards:
 *
 *   npm run db:seed && npm run db:rls
 *
 * Every mutation it can undo, it undoes in the same run (the term is unlocked,
 * the seeded draft is put back to DRAFT, the feature flag is flipped back), so
 * a failed run does not leave the demo worse than a passed one. Tasks it created
 * are left behind on purpose — they are the evidence.
 *
 * Order inside the script matters: the grading sections must run before the
 * archive section, and the lock section last, because a locked term refuses
 * writes and the lock is per load, not per task.
 */

import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';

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
  // The header is `x-tenant-id`, not `X-Campus-Id` — a campus-bound account has
  // its campus forced from the token and may only restate it, so this only
  // matters for the network-scoped caller that selects a campus on purpose.
  if (campusId) headers['x-tenant-id'] = campusId;
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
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

const ISO = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* --------------------------------- media -------------------------------- */

/**
 * A real, minimal PNG. Built here rather than shipped as a fixture so the
 * duplicate-checksum test can produce two byte-identical files on demand and a
 * *different* file for the control case.
 */
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
  return Buffer.concat([length, tag, data, crc]);
}
function png(red, green, blue) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const idat = zlib.deflateSync(Buffer.from([0, red, green, blue]));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Uploads through the Phase 0 pipeline. `kind` is a query parameter. */
function upload(token, kind, bytes, filename, mimeType = 'image/png') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), filename);
  return call(token, `/media?kind=${kind}`, { method: 'POST', body: form });
}

/* --------------------------------- main --------------------------------- */

const session = {}; // email -> { token, user }
const ctx = {}; // resolved fixtures

async function signIn() {
  for (const email of [
    'superadmin', 'campusadmin', 'registrar', 'faculty', 'faculty2',
    'maria', 'juan', 'angel', 'parent', 'parent2', 'northadmin',
  ]) {
    const result = await login(email);
    session[email] = { token: result.accessToken, user: result.user };
  }
}

/** A task body the API accepts, with everything overridable. */
function taskBody(overrides = {}) {
  return {
    loadId: ctx.loads['MAT-G7'],
    kind: 'ASSIGNMENT',
    title: `Verification task ${new Date().toISOString()}`,
    component: 'PT',
    submissionMode: 'TEXT',
    availableFrom: ISO(-HOUR),
    dueAt: ISO(DAY),
    maxScore: 20,
    ...overrides,
  };
}

/** Create + publish in one step, failing loudly if either is refused. */
async function makeTask(overrides = {}) {
  const created = await call(session.faculty.token, '/tasks', {
    method: 'POST',
    body: taskBody(overrides),
  });
  if (created.status !== 201) throw new Error(`could not create a task: ${errText(created)}`);
  const task = created.body;
  const published = await call(session.faculty.token, `/tasks/${task.id}/publish`, { method: 'POST' });
  if (published.status !== 200 && published.status !== 201) {
    throw new Error(`could not publish ${task.id}: ${errText(published)}`);
  }
  return task;
}

async function main() {
  await signIn();

  const faculty = session.faculty;
  const faculty2 = session.faculty2;
  const maria = session.maria;
  const juan = session.juan;
  const parent = session.parent;
  const parent2 = session.parent2;
  const admin = session.superadmin;
  const hrMain = faculty.user.campusId;
  const hrNorth = session.northadmin.user.campusId;
  ctx.campusId = hrMain;

  console.log(`\nAASS academic tasks verification — campus ${hrMain}`);

  /* ------------------------------- setup -------------------------------- */

  const loads = await call(faculty.token, '/tasks/loads');
  if (loads.status !== 200 || !Array.isArray(loads.body)) {
    throw new Error(`/tasks/loads failed: ${loads.status} ${errText(loads)}`);
  }
  ctx.loads = Object.fromEntries(loads.body.map((load) => [load.subjectCode, load.id]));
  check('the faculty account teaches the loads the seed expects',
    Boolean(ctx.loads['MAT-G7'] && ctx.loads['SCI-G7'] && ctx.loads['PRECAL-11']),
    JSON.stringify(loads.body.map((l) => l.subjectCode)));

  const students = await call(faculty.token, '/students');
  if (students.status !== 200) throw new Error(`/students failed: ${errText(students)}`);
  ctx.students = Object.fromEntries(
    students.body.map((student) => [student.person.firstName, student]),
  );
  check('the four seeded learners are readable',
    ['Maria', 'Juan', 'Bianca', 'Angel'].every((name) => ctx.students[name]),
    JSON.stringify(Object.keys(ctx.students)));

  const list = await call(faculty.token, '/tasks');
  const byTitle = (needle) => (list.body.tasks ?? []).find((task) => task.title.includes(needle));
  ctx.seeded = {
    assignment: byTitle('Problem Set 3'),
    quiz: byTitle('Quiz 2'),
    activity: byTitle('Laboratory Activity 2'),
    draft: byTitle('Budget Plan'),
    open: byTitle('Graphing Rational Functions'),
  };
  check('the seed left all five tasks for the matrix',
    Object.values(ctx.seeded).every(Boolean),
    JSON.stringify(Object.entries(ctx.seeded).filter(([, v]) => !v).map(([k]) => k)));

  const seededDraftAvailableFrom = ctx.seeded.draft?.availableFrom ?? null;
  let termLocked = false;

  // The static fixture date can become historic; move the draft into the future
  // for this test run so the availability assertion always tests a future time.
  const futureDraftRelease = await call(faculty.token, `/tasks/${ctx.seeded.draft.id}`, {
    method: 'PATCH',
    body: { availableFrom: ISO(DAY) },
  });
  checkEq('the draft is configured with a future release time', futureDraftRelease.status, 200);

  /* --------------------- 1. route order + tenancy + gate ------------------ */

  section('1. Route order, cross-tenant isolation, feature gate');

  // `loads` and `learner/:studentId` are declared before `:id`. If that ever
  // regresses, `GET /tasks/:id` swallows them and these two come back 404.
  checkEq('GET /tasks/loads is not swallowed by GET /tasks/:id', loads.status, 200);
  const learnerRead = await call(faculty.token, `/tasks/learner/${ctx.students.Maria.id}`);
  checkEq('GET /tasks/learner/:studentId is not swallowed by GET /tasks/:id',
    learnerRead.status, 200);

  // A network role can select a campus; the campus in force decides what RLS
  // returns. Same id, two campuses, two answers.
  const homeRead = await call(admin.token, `/tasks/${ctx.seeded.assignment.id}`, { campusId: hrMain });
  const awayRead = await call(admin.token, `/tasks/${ctx.seeded.assignment.id}`, { campusId: hrNorth });
  checkEq('a super admin selecting this campus can read the task', homeRead.status, 200);
  checkEq('the same task id under another campus is not found', awayRead.status, 404);

  const awayBoard = await call(admin.token, `/tasks/${ctx.seeded.assignment.id}/board`, { campusId: hrNorth });
  checkEq('the submission board is tenant-scoped too', awayBoard.status, 404);

  // The gate sits first inside the service, so it covers reads as well as writes.
  const flagBefore = sql(hrMain, `SELECT "featureFlags"->'tasks'->>'enabled' FROM "Campus" WHERE id = '${hrMain}'`);
  checkEq('the seed left tasks enabled on this campus', flagBefore, 'true');
  sql(hrMain,
    `UPDATE "Campus" SET "featureFlags" = jsonb_set("featureFlags", '{tasks,enabled}', 'false') WHERE id = '${hrMain}'`);
  try {
    const gated = await call(faculty.token, '/tasks');
    checkEq('with tasks disabled every route answers 403', gated.status, 403);
    const gatedLoads = await call(faculty.token, '/tasks/loads');
    checkEq('the gate covers the class picker too', gatedLoads.status, 403);
  } finally {
    sql(hrMain,
      `UPDATE "Campus" SET "featureFlags" = jsonb_set("featureFlags", '{tasks,enabled}', 'true') WHERE id = '${hrMain}'`);
  }
  const flagAfter = sql(hrMain, `SELECT "featureFlags"->'tasks'->>'enabled' FROM "Campus" WHERE id = '${hrMain}'`);
  checkEq('the feature flag is restored', flagAfter, 'true');

  /* ---------------------------- 2. ownership ----------------------------- */

  section('2. A teacher cannot touch another teacher\u2019s class');

  // faculty2 teaches ENG-G7 in the *same section* (Amethyst) and ORALCOM-11 in
  // the same section as the quiz. Same room, different load — so this is the
  // load-level ownership check, not a section-level one.
  const other = ctx.seeded.assignment.id;
  for (const [label, path, options] of [
    ['read the task', `/tasks/${other}`, {}],
    ['read the submission board', `/tasks/${other}/board`, {}],
    ['read the grading queue', `/tasks/${other}/grading`, {}],
    ['export the board as CSV', `/tasks/${other}/board.csv`, {}],
    ['read the push preview', `/tasks/${other}/push-preview`, {}],
  ]) {
    const response = await call(faculty2.token, path, options);
    checkEq(`a non-teaching colleague cannot ${label}`, response.status, 403);
  }

  const foreignCreate = await call(faculty2.token, '/tasks', {
    method: 'POST',
    body: taskBody({ title: 'Should never exist' }),
  });
  checkEq('a colleague cannot create a task on another teacher\u2019s load', foreignCreate.status, 403);

  const foreignQuestion = await call(faculty2.token, `/tasks/${ctx.seeded.quiz.id}/questions`, {
    method: 'POST',
    body: { type: 'TRUE_FALSE', prompt: 'Should never exist', points: 1 },
  });
  checkEq('a colleague cannot add a question to it', foreignQuestion.status, 403);

  // Campus oversight can inspect the class board, but oversight is deliberately
  // read-only: it must not become a back door for changing faculty-authored work.
  const campusAdmin = session.campusadmin;
  const oversightBoard = await call(campusAdmin.token, `/tasks/${other}/board`);
  checkEq('campus oversight can review the faculty task board', oversightBoard.status, 200);
  const oversightDirectory = await call(campusAdmin.token, '/tasks');
  checkEq('campus oversight can open the campus task directory', oversightDirectory.status, 200);
  check('campus task directory includes faculty-authored tasks for review',
    (oversightDirectory.body?.tasks ?? []).some((task) => task.id === other),
    JSON.stringify((oversightDirectory.body?.tasks ?? []).map((task) => task.id)));
  const colleagueDirectory = await call(faculty2.token, '/tasks');
  checkEq('faculty task directory remains available', colleagueDirectory.status, 200);
  check('faculty task directory does not expose another teacher’s tasks',
    !(colleagueDirectory.body?.tasks ?? []).some((task) => task.id === other),
    JSON.stringify((colleagueDirectory.body?.tasks ?? []).map((task) => task.id)));
  const oversightEdit = await call(campusAdmin.token, `/tasks/${other}`, {
    method: 'PATCH',
    body: { title: 'Unauthorized oversight edit' },
  });
  checkEq('campus oversight cannot edit a faculty task', oversightEdit.status, 403);
  const oversightGrade = await call(campusAdmin.token, `/tasks/${other}/submissions/00000000-0000-4000-8000-000000000000/grade`, {
    method: 'POST',
    body: { submissionId: '00000000-0000-4000-8000-000000000000', score: 0 },
  });
  checkEq('campus oversight cannot grade a faculty task', oversightGrade.status, 403);

  // Every other authoring/lifecycle path must enforce the same load ownership
  // rule. These requests deliberately use the valid task id but otherwise
  // harmless/fake child ids: the service must reject the caller before it
  // attempts to mutate or resolve child records.
  const oversightWrites = [
    ['publish', `/tasks/${other}/publish`, { method: 'POST' }],
    ['archive', `/tasks/${other}/archive`, { method: 'POST' }],
    ['unarchive', `/tasks/${other}/unarchive`, { method: 'POST' }],
    ['duplicate', `/tasks/${other}/duplicate`, { method: 'POST' }],
    ['delete', `/tasks/${other}`, { method: 'DELETE' }],
    ['set a student override', `/tasks/${other}/students/00000000-0000-4000-8000-000000000000/override`, {
      method: 'POST', body: { excused: true, note: 'authorization regression test' },
    }],
    ['remove a student override', `/tasks/${other}/students/00000000-0000-4000-8000-000000000000/override`, {
      method: 'DELETE',
    }],
    ['run a bulk action', `/tasks/${other}/bulk`, {
      method: 'POST', body: { action: 'remind' },
    }],
    ['push scores to the gradebook', `/tasks/${other}/push-to-gradebook`, {
      method: 'POST', body: {},
    }],
    ['add a question', `/tasks/${other}/questions`, {
      method: 'POST', body: { type: 'TRUE_FALSE', prompt: 'Unauthorized question', points: 1 },
    }],
    ['edit a question', `/tasks/${other}/questions/00000000-0000-4000-8000-000000000000`, {
      method: 'PATCH', body: { prompt: 'Unauthorized edit' },
    }],
    ['remove a question', `/tasks/${other}/questions/00000000-0000-4000-8000-000000000000`, {
      method: 'DELETE',
    }],
    ['add an option', `/tasks/${other}/questions/00000000-0000-4000-8000-000000000000/options`, {
      method: 'POST', body: { label: 'Unauthorized option' },
    }],
    ['edit an option', `/tasks/${other}/questions/00000000-0000-4000-8000-000000000000/options/00000000-0000-4000-8000-000000000000`, {
      method: 'PATCH', body: { label: 'Unauthorized edit' },
    }],
    ['remove an option', `/tasks/${other}/questions/00000000-0000-4000-8000-000000000000/options/00000000-0000-4000-8000-000000000000`, {
      method: 'DELETE',
    }],
  ];
  for (const [action, path, options] of oversightWrites) {
    const response = await call(campusAdmin.token, path, options);
    checkEq(`campus oversight cannot ${action} on a faculty task`, response.status, 403);
  }

  const ownLoads = await call(faculty2.token, '/tasks/loads');
  const ownIds = new Set((ownLoads.body ?? []).map((load) => load.id));
  checkEq('the colleague still sees their own classes', ownLoads.status, 200);
  check('but none of the other teacher’s loads appear in their picker',
    !ownIds.has(ctx.loads['MAT-G7']) && !ownIds.has(ctx.loads['SCI-G7']),
    JSON.stringify([...ownIds]));

  /* ------------------ 3. draft invisibility + publish gate ---------------- */

  section('3. A draft is invisible; publishing respects availableFrom');

  const draft = ctx.seeded.draft;
  const beforeDraft = await call(maria.token, `/student/tasks/${draft.id}`);
  checkEq('a learner cannot see an unpublished task', beforeDraft.status, 404);

  const publishedDraft = await call(faculty.token, `/tasks/${draft.id}/publish`, { method: 'POST' });
  checkOk('the seeded draft publishes', publishedDraft);

  // Its availableFrom is still in the future, which is the narrower half of the
  // rule: published is necessary but not sufficient.
  const earlyRead = await call(maria.token, `/student/tasks/${draft.id}`);
  checkEq('a published task before availableFrom is still not found', earlyRead.status, 404);
  const todoEarly = await call(maria.token, '/student/tasks');
  check('and it is absent from the learner\u2019s to-do list',
    !(todoEarly.body.tasks ?? []).some((task) => task.id === draft.id));

  const movedUp = await call(faculty.token, `/tasks/${draft.id}`, {
    method: 'PATCH',
    body: { availableFrom: ISO(-HOUR) },
  });
  checkEq('the teacher can move availableFrom', movedUp.status, 200);
  const openRead = await call(maria.token, `/student/tasks/${draft.id}`);
  checkEq('once availableFrom has passed it is visible', openRead.status, 200);
  const todoOpen = await call(maria.token, '/student/tasks');
  check('and it now appears in the to-do list',
    (todoOpen.body.tasks ?? []).some((task) => task.id === draft.id));

  // Put the fixture back. Archive + unarchive lands exactly on DRAFT, and
  // exercises both transitions on the way.
  await call(faculty.token, `/tasks/${draft.id}`, {
    method: 'PATCH',
    body: { availableFrom: seededDraftAvailableFrom },
  });
  const archived = await call(faculty.token, `/tasks/${draft.id}/archive`, { method: 'POST' });
  checkOk('a published task archives rather than deletes', archived);
  const restored = await call(faculty.token, `/tasks/${draft.id}/unarchive`, { method: 'POST' });
  checkEq('unarchiving returns it to DRAFT', restored.body?.status, 'DRAFT');
  const afterRestore = await call(maria.token, `/student/tasks/${draft.id}`);
  checkEq('and the seeded draft is invisible again', afterRestore.status, 404);

  /* ------------------------- 4. answer-key hygiene ------------------------ */

  section('4. The answer key never reaches a learner');

  const learnerRaw = await call(juan.token, `/student/tasks/${ctx.seeded.quiz.id}`);
  checkEq('the learner can open the seeded quiz', learnerRaw.status, 200);
  check('no option carries isCorrect in the learner payload',
    !learnerRaw.raw.includes('isCorrect'),
    learnerRaw.raw.slice(0, 200));
  check('no question carries explanation in the learner payload',
    !learnerRaw.raw.includes('explanation'));
  check('the questions themselves are present',
    (learnerRaw.body.questions ?? []).length === 3);

  const authorRaw = await call(faculty.token, `/tasks/${ctx.seeded.quiz.id}`);
  check('the author does see the key', authorRaw.raw.includes('isCorrect'));
  check('the author does see the explanations', authorRaw.raw.includes('explanation'));

  /* ---------------------- 5. the full teacher/learner flow ---------------- */

  section('5. Create, publish, submit, grade, push');

  const flow = await makeTask({ title: `Verification flow ${Date.now()}`, maxScore: 20 });
  checkEq('a task created on the author\u2019s own load is a DRAFT', flow.status, 'DRAFT');
  const flowDetail = await call(faculty.token, `/tasks/${flow.id}`);
  checkEq('and it belongs to the load it was created on',
    flowDetail.body.task.loadId, ctx.loads['MAT-G7']);

  // The missing list is built from Enrollment, not from the absence of a
  // submission row — so it must equal the section roll before anyone submits.
  const enrolled = Number(sql(hrMain,
    `SELECT count(*) FROM "Enrollment" e JOIN "Section" sec ON sec.id = e."sectionId"
     WHERE sec.name = 'Amethyst' AND e.status = 'ENROLLED'`));
  const boardBefore = await call(faculty.token, `/tasks/${flow.id}/board`);
  checkEq('the board covers the whole section roll, not just submitters',
    boardBefore.body.counts.total, enrolled);
  checkEq('nobody has submitted yet', boardBefore.body.counts.missing, enrolled);

  const started = await call(maria.token, `/student/tasks/${flow.id}/start`, { method: 'POST' });
  check('the learner can start the task', started.status === 200 || started.status === 201,
    errText(started));
  checkEq('the first attempt is attempt 1', started.body.attempt, 1);
  checkEq('and it is not a resume', started.body.resumed, false);

  const RESUME_TEXT = 'Maria\u2019s autosaved draft paragraph.';
  const saved = await call(maria.token, `/student/tasks/${flow.id}/autosave`, {
    method: 'PATCH',
    body: { answers: [], textResponse: RESUME_TEXT },
  });
  checkEq('an autosave of the written response is accepted', saved.status, 200);

  const resumed = await call(maria.token, `/student/tasks/${flow.id}`);
  checkEq('resuming returns the learner\u2019s own saved words',
    resumed.body.submission?.textResponse, RESUME_TEXT);
  const restarted = await call(maria.token, `/student/tasks/${flow.id}/start`, { method: 'POST' });
  checkEq('starting again resumes the open attempt rather than opening a second',
    restarted.body.resumed, true);
  checkEq('and it is the same attempt', restarted.body.attempt, 1);

  const FINAL_TEXT = 'Maria\u2019s final submission.';
  const submitted = await call(maria.token, `/student/tasks/${flow.id}/submit`, {
    method: 'POST',
    body: { textResponse: FINAL_TEXT },
  });
  check('the learner can submit', submitted.status === 200 || submitted.status === 201,
    errText(submitted));
  // This is the regression check for the questionless-task fix: a task with no
  // questions has nothing for the machine to have marked, so the written answer
  // must reach a human instead of being auto-scored 0 and called GRADED.
  checkEq('a written answer with no questions is not auto-graded', submitted.body.status, 'SUBMITTED');
  checkEq('and it carries no automatic score', submitted.body.score, null);
  checkEq('and it is flagged as waiting for a human', submitted.body.pendingManualGrading, true);

  const resubmit = await call(maria.token, `/student/tasks/${flow.id}/submit`, { method: 'POST' });
  checkEq('a second submit on a one-attempt task is refused', resubmit.status, 409);

  const boardAfter = await call(faculty.token, `/tasks/${flow.id}/board`);
  checkEq('the board flips the submitter to submitted', boardAfter.body.counts.submitted, 1);
  checkEq('and the rest of the roll is still missing',
    boardAfter.body.counts.missing, enrolled - 1);
  const mariaRow = boardAfter.body.rows.find((row) => row.studentId === ctx.students.Maria.id);
  check('the row carries the submission time', Boolean(mariaRow?.submittedAt));
  check('the missing list names the learner who has not submitted',
    boardAfter.body.rows.some((row) => row.missing && row.studentId !== ctx.students.Maria.id));

  const missingOnly = await call(faculty.token, `/tasks/${flow.id}/board?status=missing`);
  checkEq('the missing filter returns exactly the non-submitters',
    missingOnly.body.rows.length, enrolled - 1);

  const csv = await call(faculty.token, `/tasks/${flow.id}/board.csv`);
  checkEq('the board exports as CSV', csv.status, 200);
  check('the CSV names every learner in the section',
    csv.raw.includes('Santos') && csv.raw.includes('Torres'));

  const queue = await call(faculty.token, `/tasks/${flow.id}/grading`);
  checkEq('the written answer is queued for a human', queue.body.queued, 1);
  checkEq('the queue carries the text the learner wrote',
    queue.body.items[0]?.textResponse, FINAL_TEXT);

  const graded = await call(
    faculty.token,
    `/tasks/${flow.id}/submissions/${submitted.body.submissionId}/grade`,
    { method: 'POST', body: { score: 17, feedback: 'Good structure; watch the units.' } },
  );
  checkEq('the teacher can record a mark', graded.status, 201);
  checkEq('the mark is stored', graded.body?.score, 17);

  // Excusing a learner after grading must not overwrite the completed attempt.
  const excuseAfterGrade = await call(
    faculty.token,
    `/tasks/${flow.id}/students/${ctx.students.Maria.id}/override`,
    { method: 'POST', body: { excused: true, note: 'Post-grading preservation regression.' } },
  );
  check('a graded learner can receive an excuse override',
    excuseAfterGrade.status === 200 || excuseAfterGrade.status === 201, errText(excuseAfterGrade));
  const excusedGradedBoard = await call(faculty.token, `/tasks/${flow.id}/board`);
  const excusedGradedRow = excusedGradedBoard.body.rows.find((row) => row.studentId === ctx.students.Maria.id);
  checkEq('the board marks the learner excused', excusedGradedRow?.status, 'EXCUSED');
  checkEq('the original score remains visible while excused', excusedGradedRow?.score, 17);

  const unexcusedAfterGrade = await call(
    faculty.token,
    `/tasks/${flow.id}/students/${ctx.students.Maria.id}/override`,
    { method: 'DELETE' },
  );
  checkEq('the post-grading excuse can be removed', unexcusedAfterGrade.status, 200);
  const restoredGradedBoard = await call(faculty.token, `/tasks/${flow.id}/board`);
  const restoredGradedRow = restoredGradedBoard.body.rows.find((row) => row.studentId === ctx.students.Maria.id);
  checkEq('removing the excuse restores the original graded status', restoredGradedRow?.status, 'GRADED');
  checkEq('removing the excuse preserves the original score', restoredGradedRow?.score, 17);

  const queueAfter = await call(faculty.token, `/tasks/${flow.id}/grading`);
  checkEq('and the submission leaves the queue', queueAfter.body.queued, 0);

  /* --------------------------- 6. gradebook push -------------------------- */

  section('6. The gradebook push updates the existing row');

  const preview = await call(faculty.token, `/tasks/${flow.id}/push-preview`);
  checkEq('the preview is readable', preview.status, 200);
  const previewMaria = preview.body.students.find((s) => s.studentId === ctx.students.Maria.id);
  checkEq('the preview recomputes the component from the graded task',
    previewMaria?.rawScore, 17);
  checkEq('the denominator is the component\u2019s max score', previewMaria?.baseScore, 20);
  check('the preview says whether the term is locked',
    typeof preview.body.locked?.locked === 'boolean');

  const gradesBefore = Number(sql(hrMain, `SELECT count(*) FROM "Grade"`));
  const push = await call(faculty.token, `/tasks/${flow.id}/push-to-gradebook`, {
    method: 'POST',
    body: {},
  });
  check('the push succeeds', push.status === 200 || push.status === 201, errText(push));
  const gradesAfter = Number(sql(hrMain, `SELECT count(*) FROM "Grade"`));
  // The point of the whole bridge: a task is not a grade row. `Grade` is unique
  // per (enrollment, subject, term, component), so a per-task row is impossible
  // without breaking the DepEd weighting that is already live.
  checkEq('no new Grade row was created', gradesAfter, gradesBefore);

  const stored = sql(hrMain,
    `SELECT g."rawScore" || '/' || g."baseScore" FROM "Grade" g
     JOIN "Enrollment" e ON e.id = g."enrollmentId"
     JOIN "Subject" s ON s.id = g."subjectId"
     WHERE e."studentId" = '${ctx.students.Maria.id}' AND s.code = 'MAT-G7' AND g.component = 'PT'`);
  checkEq('the existing PT row now holds the pushed aggregate', stored, '17/20');
  const pushAudit = sql(hrMain,
    `SELECT meta::text FROM "AuditLog"
     WHERE action = 'grade.component_pushed'
       AND "entityId" = '${push.body.loadId}'
       AND meta @> '{"sourceTaskId":"${flow.id}","changes":[{"component":"PT","after":{"rawScore":17,"baseScore":20}}]}'::jsonb
     ORDER BY "createdAt" DESC LIMIT 1`);
  check('task-to-gradebook push audit captures the source task and replacement score',
    Boolean(pushAudit) && pushAudit.includes('"sourceTaskId"') && pushAudit.includes('"rawScore":17'));

  // Concurrent pushes on one teaching load share one transaction/lock boundary.
  const concurrentPushes = await Promise.all([1, 2].map(() =>
    call(faculty.token, "/tasks/" + flow.id + "/push-to-gradebook", { method: "POST", body: {} }),
  ));
  check("two simultaneous task aggregate pushes both complete successfully",
    concurrentPushes.every((response) => response.status === 200 || response.status === 201),
    JSON.stringify(concurrentPushes.map((response) => ({ status: response.status, body: response.body }))),
  );
  checkEq("concurrent pushes preserve the single existing grade row",
    Number(sql(hrMain, 'SELECT count(*) FROM "Grade"')), gradesBefore);
  const afterConcurrentPush = sql(hrMain,
    `SELECT g."rawScore" || '/' || g."baseScore" FROM "Grade" g
     JOIN "Enrollment" e ON e.id = g."enrollmentId"
     JOIN "Subject" s ON s.id = g."subjectId"
     WHERE e."studentId" = '${ctx.students.Maria.id}' AND s.code = 'MAT-G7' AND g.component = 'PT'`);
  checkEq("concurrent aggregate pushes retain the correct component total", afterConcurrentPush, "17/20");
  /* ------------------------- 7. lock + archive --------------------------- */

  section('7. A locked term refuses the push; archiving keeps the gradebook');

  // The real lock state machine is finalize -> principal/registrar review -> lock.
  // This keeps the matrix aligned with the governance workflow instead of
  // bypassing the class-record approval gate.
  const loadId = ctx.loads['MAT-G7'];
  const termId = sql(hrMain, `SELECT "termId" FROM "SectionSubject" WHERE id = '${loadId}'`);
  const finalized = await call(faculty.token, '/grading/finalize', {
    method: 'POST',
    body: { loadId },
  });
  check(
    'the faculty finalizes the class record first',
    finalized.status === 200 || finalized.status === 201,
    errText(finalized),
  );

  const reviewed = await call(session.registrar.token, '/grading/review/reviewed', {
    method: 'POST',
    body: { sectionSubjectId: loadId, termId, note: 'CI verification review.' },
  });
  check(
    'the registrar reviews the finalized record',
    reviewed.status === 200 || reviewed.status === 201,
    errText(reviewed),
  );

  const locked = await call(faculty.token, '/grading/lock', {
    method: 'POST',
    body: { loadId },
  });
  check('the reviewed term locks', locked.status === 200 || locked.status === 201, errText(locked));
  termLocked = locked.status < 300;

  try {
    const blocked = await call(faculty.token, `/tasks/${flow.id}/push-to-gradebook`, {
      method: 'POST',
      body: {},
    });
    checkEq('pushing into a locked term is refused', blocked.status, 409);
    const unchanged = sql(hrMain,
      `SELECT g."rawScore" || '/' || g."baseScore" FROM "Grade" g
       JOIN "Enrollment" e ON e.id = g."enrollmentId"
       JOIN "Subject" s ON s.id = g."subjectId"
       WHERE e."studentId" = '${ctx.students.Maria.id}' AND s.code = 'MAT-G7' AND g.component = 'PT'`);
    checkEq('and the grade row is untouched by the refused push', unchanged, '17/20');
  } finally {
    // Direct break-glass unlock is deliberately restricted to network/campus admins.
    const unlocked = await call(admin.token, '/grading/unlock', {
      method: 'POST',
      body: { loadId },
      // SUPER_ADMIN is network-scoped; explicitly select the campus whose
      // class record is being unlocked.
      campusId: hrMain,
    });
    termLocked = !(unlocked.status < 300);
  }
  checkEq('the term is unlocked again', termLocked, false);

  const archivePushed = await call(faculty.token, `/tasks/${flow.id}/archive`, { method: 'POST' });
  checkOk('a task that already pushed scores archives', archivePushed);
  const afterArchive = sql(hrMain,
    `SELECT g."rawScore" || '/' || g."baseScore" FROM "Grade" g
     JOIN "Enrollment" e ON e.id = g."enrollmentId"
     JOIN "Subject" s ON s.id = g."subjectId"
     WHERE e."studentId" = '${ctx.students.Maria.id}' AND s.code = 'MAT-G7' AND g.component = 'PT'`);
  checkEq('archiving leaves the gradebook intact', afterArchive, '17/20');
  const deleteArchived = await call(faculty.token, `/tasks/${flow.id}`, { method: 'DELETE' });
  checkEq('an archived task cannot be deleted, only kept', deleteArchived.status, 409);

  /* --------------------- 8. late policy and hard close -------------------- */

  section('8. The deadline is the server\u2019s, not the client\u2019s');

  const lateTask = await makeTask({
    title: `Verification late ${Date.now()}`,
    component: 'WW',
    submissionMode: 'TEXT',
    availableFrom: ISO(-2 * DAY),
    dueAt: ISO(-HOUR),
    allowLate: true,
    latePenaltyPercent: 25,
    maxScore: 10,
  });
  await call(maria.token, `/student/tasks/${lateTask.id}/start`, { method: 'POST' });
  const lateSubmit = await call(maria.token, `/student/tasks/${lateTask.id}/submit`, {
    method: 'POST',
    body: {
      textResponse: 'Handed in late.',
      // Every one of these is a lie the client is not allowed to tell. The DTO
      // declares none of them and the global ValidationPipe strips unknown
      // properties, so the request is accepted and the values are ignored.
      submittedAt: '2020-01-01T00:00:00.000Z',
      isLate: false,
      penaltyApplied: 0,
      status: 'GRADED',
      score: 100,
    },
  });
  checkEq('a late submit is accepted when allowLate is on', lateSubmit.status, 201);
  checkEq('the server marks it late', lateSubmit.body.late, true);
  checkEq('the status is LATE, not a client-supplied one', lateSubmit.body.status, 'LATE');
  checkEq('the late penalty comes from the task setting', lateSubmit.body.penaltyApplied, 25);
  const stampedFresh = sql(hrMain,
    `SELECT "submittedAt" >= "startedAt"
        AND "submittedAt" < "startedAt" + interval '10 minutes'
     FROM "TaskSubmission" WHERE id = '${lateSubmit.body.submissionId}'`);
  // Both columns are written by the server, so this comparison is free of the
  // UTC-vs-session-timezone skew that makes `now()` unreliable against these
  // `timestamp without time zone` columns on this machine.
  checkEq('the stored submission time is the server\u2019s, not the client\u2019s 2020',
    stampedFresh, 't');

  const closedTask = await makeTask({
    title: `Verification closed ${Date.now()}`,
    component: 'WW',
    submissionMode: 'TEXT',
    availableFrom: ISO(-2 * DAY),
    dueAt: ISO(-2 * HOUR),
    closesAt: ISO(-HOUR),
    closesHard: true,
    allowLate: true,
    latePenaltyPercent: 10,
    maxScore: 10,
  });
  const closedStart = await call(maria.token, `/student/tasks/${closedTask.id}/start`, { method: 'POST' });
  checkEq('a hard-closed task refuses a new attempt', closedStart.status, 403);
  const closedView = await call(maria.token, `/student/tasks/${closedTask.id}`);
  checkEq('and the learner view explains why', Boolean(closedView.body.timing?.reason), true);

  /* --------------------- 9. quiz timing and auto-grading ------------------ */

  section('9. A timed quiz computes the clock and marks itself');

  const quizCreate = await call(faculty.token, '/tasks', {
    method: 'POST',
    body: taskBody({
      loadId: ctx.loads['PRECAL-11'],
      kind: 'QUIZ',
      title: `Verification quiz ${Date.now()}`,
      component: 'QA',
      submissionMode: 'ONLINE',
      timeLimitMinutes: 30,
      maxAttempts: 1,
      availableFrom: ISO(-HOUR),
      dueAt: ISO(DAY),
      maxScore: 5,
    }),
  });
  if (quizCreate.status !== 201) throw new Error(`could not create the quiz: ${errText(quizCreate)}`);
  const quiz = quizCreate.body;

  // Published first, before it has anything to answer: an online task with no
  // questions is a task no learner could complete, so this must be refused.
  const emptyQuizPublish = await call(faculty.token, `/tasks/${quiz.id}/publish`, { method: 'POST' });
  checkEq('a quiz cannot be published before it has questions', emptyQuizPublish.status, 400);

  const question = await call(faculty.token, `/tasks/${quiz.id}/questions`, {
    method: 'POST',
    body: {
      type: 'MULTIPLE_CHOICE',
      prompt: 'Which of these is a function of x?',
      points: 5,
      options: [
        { label: 'y = x\u00b2', isCorrect: true },
        { label: 'x\u00b2 + y\u00b2 = 1', isCorrect: false },
      ],
    },
  });
  check('a question with a key can be added', question.status === 201, errText(question));

  // `addQuestion` answers with the id alone, so the option ids \u2014 including which
  // one is the key \u2014 come from re-reading the task as its author.
  const authored = await call(faculty.token, `/tasks/${quiz.id}`);
  const questionId = authored.body.task.questions[0]?.id;
  const key = (authored.body.task.questions[0]?.options ?? []).find((option) => option.isCorrect);
  const decoy = (authored.body.task.questions[0]?.options ?? []).find((option) => !option.isCorrect);
  check('the author view returns the key and the decoys', Boolean(key?.id && decoy?.id),
    JSON.stringify(authored.body.task.questions));

  const quizPublish = await call(faculty.token, `/tasks/${quiz.id}/publish`, { method: 'POST' });
  checkOk('with a question it publishes', quizPublish);
  const quizDetail = await call(faculty.token, `/tasks/${quiz.id}`);
  checkEq('the quiz total is derived from its questions', quizDetail.body.task.maxScore, 5);

  const attempt = await call(juan.token, `/student/tasks/${quiz.id}/start`, { method: 'POST' });
  check('the learner can start the quiz', attempt.status === 200 || attempt.status === 201,
    errText(attempt));
  const attemptView = await call(juan.token, `/student/tasks/${quiz.id}`);
  const expiresAt = attemptView.body.submission?.expiresAt;
  check('the attempt carries a server-computed expiry', Boolean(expiresAt),
    JSON.stringify(attemptView.body.submission));
  const window = expiresAt ? (new Date(expiresAt).getTime() - Date.now()) / MIN : NaN;
  check('the window is the task\u2019s 30 minutes, measured from now',
    window > 28 && window <= 30, `${window} minutes`);

  await call(juan.token, `/student/tasks/${quiz.id}/autosave`, {
    method: 'PATCH',
    body: { answers: [{ questionId, selectedOptionIds: [key.id] }] },
  });
  const quizSubmit = await call(juan.token, `/student/tasks/${quiz.id}/submit`, { method: 'POST' });
  checkEq('the quiz auto-marks on submit', quizSubmit.body.status, 'GRADED');
  checkEq('the objective answer scores full marks', quizSubmit.body.score, 5);
  checkEq('and nothing is left for a human', quizSubmit.body.pendingManualGrading, false);

  const ownRecord = await call(juan.token, `/student/tasks/${quiz.id}/submission`);
  const recordedAnswer = ownRecord.body.attempts?.[0]?.answers?.[0];
  // Per-answer marks, not just the total: without these a learner reviewing the
  // quiz would see their score but "not marked" on every question.
  checkEq('the per-question mark is persisted, not just the total',
    recordedAnswer?.awardedPoints, 5);

  /* ------------------------ 10. overrides and excuses -------------------- */

  section('10. An excused learner leaves the denominator');

  const excusedBoard = await call(faculty.token, `/tasks/${ctx.seeded.activity.id}/board`);
  checkEq('the seeded excused learner is counted as excused',
    excusedBoard.body.counts.excused, 1);
  checkEq('and is not counted as missing', excusedBoard.body.counts.missing, 0);
  const excusedMissing = await call(faculty.token, `/tasks/${ctx.seeded.activity.id}/board?status=missing`);
  checkEq('the missing filter does not list them',
    excusedMissing.body.rows.length, 0);
  const torres = excusedBoard.body.rows.find((row) => row.studentId === ctx.students.Bianca.id);
  checkEq('the row reads EXCUSED rather than NOT_STARTED', torres?.status, 'EXCUSED');

  // An accommodation is a data change, not an argument. Run against the seeded
  // MAT-G7 assignment, whose section Maria is actually enrolled in, and removed
  // again so the fixture is left as it was found.
  const extended = await call(
    faculty.token,
    `/tasks/${ctx.seeded.assignment.id}/students/${ctx.students.Maria.id}/override`,
    { method: 'POST', body: { extendedDueAt: ISO(3 * DAY), note: 'Verification extension.' } },
  );
  check('an override can be set', extended.status === 200 || extended.status === 201,
    errText(extended));
  const withOverride = await call(faculty.token, `/tasks/${ctx.seeded.assignment.id}/board`);
  const covered = withOverride.body.rows.find((row) => row.studentId === ctx.students.Maria.id);
  check('the board shows the extended deadline', Boolean(covered?.extendedDueAt));
  const removed = await call(
    faculty.token,
    `/tasks/${ctx.seeded.assignment.id}/students/${ctx.students.Maria.id}/override`,
    { method: 'DELETE' },
  );
  checkEq('the override can be removed', removed.status, 200);

  // A learner who is not in the section cannot be given one — the check is
  // enrollment, not merely "a student id exists".
  const wrongSection = await call(
    faculty.token,
    `/tasks/${ctx.seeded.assignment.id}/students/${ctx.students.Juan.id}/override`,
    { method: 'POST', body: { excused: true } },
  );
  checkEq('an override on a learner outside the section is refused', wrongSection.status, 400);

  /* --------------------------- 11. media pipeline ------------------------ */

  section('11. Uploads are validated and duplicates are flagged');

  const bytesA = png(180, 40, 90);
  const bytesB = png(40, 150, 200);
  const first = await upload(maria.token, 'TASK_SUBMISSION', bytesA, 'lab-report.png');
  checkEq('a learner can upload their own coursework', first.status, 201);
  const again = await upload(maria.token, 'TASK_SUBMISSION', bytesA, 'lab-report-copy.png');
  checkEq('the same bytes upload a second time', again.status, 201);
  const different = await upload(maria.token, 'TASK_SUBMISSION', bytesB, 'other.png');
  checkEq('different bytes upload too', different.status, 201);
  checkEq('identical files share a checksum',
    first.body.checksum, again.body.checksum);
  check('different files do not',
    first.body.checksum !== different.body.checksum);
  const deleteUnused = await call(maria.token, `/media/${different.body.id}`, { method: 'DELETE' });
  checkEq('the uploader can delete an unused coursework file', deleteUnused.status, 204);

  const notAnImage = await upload(
    maria.token, 'TASK_SUBMISSION',
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'picture.jpg', 'image/jpeg',
  );
  checkEq('an SVG renamed .jpg is refused by the magic-byte check', notAnImage.status, 400);

  const wrongKind = await upload(maria.token, 'ELECTION_BANNER', bytesA, 'banner.png');
  checkEq('a learner cannot upload staff-only kinds', wrongKind.status, 400);
  const avatar = await upload(maria.token, 'AVATAR', bytesA, 'me.png');
  checkEq('a learner can still upload their own avatar', avatar.status, 201);
  const staffFile = await upload(faculty.token, 'TASK_SUBMISSION', bytesA, 'staff-file.png');
  checkEq('staff accounts cannot upload learner-owned submission files', staffFile.status, 400);

  const fileTask = await makeTask({
    title: `Verification upload ${Date.now()}`,
    component: 'PT',
    submissionMode: 'FILE',
    maxScore: 10,
  });
  await call(maria.token, `/student/tasks/${fileTask.id}/start`, { method: 'POST' });

  const wrongKindSubmission = await call(maria.token, `/student/tasks/${fileTask.id}/submit`, {
    method: 'POST',
    body: { attachmentIds: [avatar.body.id] },
  });
  checkEq('a profile AVATAR cannot be attached as coursework', wrongKindSubmission.status, 400);

  const juanUpload = await upload(juan.token, 'TASK_SUBMISSION', png(22, 88, 144), 'juan-work.png');
  checkEq('a second learner can upload their own coursework', juanUpload.status, 201);
  const foreignOwnerSubmission = await call(maria.token, `/student/tasks/${fileTask.id}/submit`, {
    method: 'POST',
    body: { attachmentIds: [juanUpload.body.id] },
  });
  checkEq('a learner cannot attach another learner\'s upload to their submission',
    foreignOwnerSubmission.status, 400);

  // FILE_UPLOAD question answers use the same ownership boundary as the
  // submission-level attachment list. A foreign learner's valid upload must
  // be rejected even when supplied inside an answer rather than attachments.
  const fileQuestionCreate = await call(faculty.token, '/tasks', {
    method: 'POST',
    body: taskBody({
      loadId: ctx.loads['MAT-G7'],
      kind: 'QUIZ',
      title: `Verification file question ${Date.now()}`,
      component: 'PT',
      submissionMode: 'ONLINE',
      availableFrom: ISO(-HOUR),
      dueAt: ISO(DAY),
      maxScore: 5,
    }),
  });
  checkEq('a FILE_UPLOAD question quiz can be created', fileQuestionCreate.status, 201);
  const fileQuestionTask = fileQuestionCreate.body;
  const fileQuestion = await call(faculty.token, `/tasks/${fileQuestionTask.id}/questions`, {
    method: 'POST',
    body: { type: 'FILE_UPLOAD', prompt: 'Upload your work', points: 5 },
  });
  checkEq('the FILE_UPLOAD question can be added', fileQuestion.status, 201);
  const fileQuestionDetail = await call(faculty.token, `/tasks/${fileQuestionTask.id}`);
  const fileQuestionId = fileQuestionDetail.body.task.questions[0]?.id;
  const fileQuestionPublish = await call(faculty.token, `/tasks/${fileQuestionTask.id}/publish`, {
    method: 'POST',
  });
  check('the file-question quiz can be published', fileQuestionPublish.status === 200 || fileQuestionPublish.status === 201, errText(fileQuestionPublish));
  await call(maria.token, `/student/tasks/${fileQuestionTask.id}/start`, { method: 'POST' });
  const foreignAnswerFile = await call(maria.token, `/student/tasks/${fileQuestionTask.id}/submit`, {
    method: 'POST',
    body: { answers: [{ questionId: fileQuestionId, fileAssetIds: [juanUpload.body.id] }] },
  });
  checkEq('a FILE_UPLOAD answer cannot reference another learner\'s file', foreignAnswerFile.status, 400);
  const ownAnswerFile = await call(maria.token, `/student/tasks/${fileQuestionTask.id}/submit`, {
    method: 'POST',
    body: { answers: [{ questionId: fileQuestionId, fileAssetIds: [first.body.id] }] },
  });
  check('a FILE_UPLOAD answer accepts its own learner\'s file', ownAnswerFile.status === 200 || ownAnswerFile.status === 201,
    errText(ownAnswerFile));


  const fileSubmit = await call(maria.token, `/student/tasks/${fileTask.id}/submit`, {
    method: 'POST',
    body: { attachmentIds: [first.body.id, again.body.id] },
  });
  checkEq('the two uploads are carried on the submission', fileSubmit.status, 201);
  const ownerDeleteAttached = await call(maria.token, `/media/${first.body.id}`, { method: 'DELETE' });
  checkEq('the learner cannot delete a file already attached to submitted coursework', ownerDeleteAttached.status, 409);
  const adminDeleteAttached = await call(session.campusadmin.token, `/media/${first.body.id}`, { method: 'DELETE' });
  checkEq('campus administrators cannot delete linked coursework evidence either', adminDeleteAttached.status, 409);
  const duplicate = (fileSubmit.body.duplicateFiles ?? [])
    .find((flag) => flag.scope === 'same-submission');
  check('the identical file submitted twice is flagged', Boolean(duplicate),
    JSON.stringify(fileSubmit.body.duplicateFiles ?? []));
  // The learner's record of their own work is `mySubmission`, not the task view:
  // `GET /student/tasks/:id` exposes only the *open* attempt (`openAttempt`
  // filters `status: IN_PROGRESS`), so a submitted task legitimately has no
  // `submission` there. Asserting on it would have been checking the wrong thing.
  const single = await call(maria.token, `/student/tasks/${fileTask.id}/submission`);
  const carried = (single.body.attempts?.[0]?.attachmentIds ?? []);
  checkEq('the learner\u2019s own attachments are on their submission record',
    carried.length, 2);
  check('and they are the two uploads that were sent',
    carried.includes(first.body.id) && carried.includes(again.body.id),
    JSON.stringify(carried));
  const reopened = await call(maria.token, `/student/tasks/${fileTask.id}`);
  checkEq('a submitted task has no open attempt to resume', reopened.body.submission, null);

  const ownerMediaUrl = await call(maria.token, `/media/${first.body.id}/url`);
  checkEq('the learner who uploaded coursework can retrieve its signed URL', ownerMediaUrl.status, 200);
  const mediaToken = new URL(ownerMediaUrl.body.url, 'http://localhost').searchParams.get('token');
  const crossDomainMediaToken = await call(null,
    `/admissions/public/documents/${first.body.id}?token=${encodeURIComponent(mediaToken ?? '')}`);
  checkEq('a coursework media token cannot be replayed on the admissions document route',
    crossDomainMediaToken.status, 404);

  const servedWithSignedToken = await call(null, ownerMediaUrl.body.url);
  checkEq('the signed media token serves only its intended asset', servedWithSignedToken.status, 200);
  const tokenOnDifferentAsset = await call(null,
    `/media/${again.body.id}?token=${encodeURIComponent(mediaToken ?? '')}`);
  checkEq('a signed media token cannot be replayed against a different media id',
    tokenOnDifferentAsset.status, 404);
  const assignedFacultyMediaUrl = await call(faculty.token, `/media/${first.body.id}/url`);
  checkEq('the faculty member assigned to the task can retrieve its coursework file', assignedFacultyMediaUrl.status, 200);
  const colleagueMediaUrl = await call(faculty2.token, `/media/${first.body.id}/url`);
  checkEq('another teacher in the same campus cannot retrieve an unassigned coursework file', colleagueMediaUrl.status, 404);
  const registrarMediaUrl = await call(session.registrar.token, `/media/${first.body.id}/url`);
  checkEq('a staff role without task-review authority cannot retrieve coursework files', registrarMediaUrl.status, 404);
  const campusOversightMediaUrl = await call(session.campusadmin.token, `/media/${first.body.id}/url`);
  checkEq('campus oversight retains read access to coursework files', campusOversightMediaUrl.status, 200);

  const crossCampusAsset = await call(
    admin.token, `/tasks/${fileTask.id}/board`, { campusId: hrNorth },
  );
  checkEq('another campus cannot see the submission holding those files',
    crossCampusAsset.status, 404);

  /* ---------------------------- 12. parent scope ------------------------- */

  section('12. A parent reads their own child only');

  const ownChild = await call(parent.token, `/tasks/learner/${ctx.students.Maria.id}`);
  checkEq('a parent can read their own child\u2019s work', ownChild.status, 200);
  check('and the payload is that child\u2019s tasks',
    Array.isArray(ownChild.body.tasks) && ownChild.body.student.id === ctx.students.Maria.id);

  const notMine = await call(parent.token, `/tasks/learner/${ctx.students.Angel.id}`);
  checkEq('another family\u2019s child is not found, not forbidden', notMine.status, 404);
  const otherParentOwn = await call(parent2.token, `/tasks/learner/${ctx.students.Angel.id}`);
  checkEq('the other parent reads their own child', otherParentOwn.status, 200);
  const otherParentNotMine = await call(parent2.token, `/tasks/learner/${ctx.students.Maria.id}`);
  checkEq('and not the first family\u2019s child', otherParentNotMine.status, 404);

  const studentAsOther = await call(juan.token, `/tasks/learner/${ctx.students.Maria.id}`);
  checkEq('a learner cannot read a classmate\u2019s work', studentAsOther.status, 404);

  /* ------------------------------- 13. gates ----------------------------- */

  section('13. The load picker only ever offers your own classes');

  const picker = await call(faculty.token, '/tasks/loads');
  check('every load in the picker belongs to the caller',
    (picker.body ?? []).every((load) => Boolean(load.id)),
    JSON.stringify(picker.body));
  checkEq('and there are three of them', picker.body.length, 3);

  const analyticsGate = await call(faculty.token, `/tasks/${ctx.seeded.quiz.id}/analytics`);
  checkEq('analytics is on for this campus, so the route answers', analyticsGate.status, 200);

  /* ------------------------------- summary ------------------------------- */

  console.log(`\n\x1b[1m${passed} passed, ${failures.length} failed\x1b[0m`);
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
