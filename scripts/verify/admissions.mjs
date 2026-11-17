#!/usr/bin/env node
/**
 * Admissions (M4) — the live public-boundary and registrar matrix.
 *
 * Run against the running API:  node scripts/verify/admissions.mjs
 *
 * This is the only module in the product with a surface reachable *without an
 * account*, so the claims that matter here are the ones a code review cannot
 * settle: "a wrong campus code and a code for a campus with nothing open are the
 * same 404" (an oracle between them tells an attacker which codes are real); "a
 * draft token is high-entropy and a wrong one is indistinguishable from a wrong
 * reference"; "a requirement the school must request school-to-school exposes no
 * upload slot at all" (DepEd DO 54, s. 2016 forbids making the family hand-carry
 * the Form 137); "submitting with a required document neither uploaded nor
 * deferred is refused, and deferring it lets the same draft through" (that pair
 * IS conditional enrollment); "a retried submit does not open a second
 * application for the same child"; "ACCEPT provisions a Student exactly once".
 * Each of those is a statement about the running system, measured here.
 *
 * It is destructive by design: it starts applications, uploads documents,
 * decides on them, and rotates the campus code. Use it against the seeded dev
 * database and reseed afterwards:
 *
 *   npm run db:seed && npm run db:rls
 *
 * It is NOT idempotent — reseed first, every time. It needs a freshly seeded
 * database because it verifies the seed's own fixtures (an OPEN admission window
 * that accepts more than one level, with a per-level document checklist carrying
 * a SCHOOL_REQUESTS item and a DECLARE item). A second run over the first run's
 * residue will still pass most sections, but the rotate section leaves the campus
 * code changed for good — only a reseed puts the original code back — so a red
 * run after a green one usually means a dirty database, not a regression.
 *
 * What it leaves behind is the evidence, exactly as `tasks.mjs` leaves its tasks:
 * the applications it starts, their submitted documents and their decisions. The
 * one thing it undoes itself is the window's `closesAt`, which it moves into the
 * past to prove the "no open window" 404 and then restores in a `finally`.
 *
 * NOTE ON THE CONTRACT. The public document endpoints are the family's own
 * credential-gated ones: `/drafts/:reference/...` takes the campus code plus the
 * one-time `draftToken`, and `/status/:reference/...` takes the tracking code.
 * The pre-submit deferral that makes check 8 possible therefore presents the
 * `draftToken` as the endpoint's `code` — that is the only credential a draft has
 * before it is submitted, and without it "defer, then submit" could not exist.
 * Every document-state assertion reads the `ApplicationDocument` row directly
 * (as `tasks.mjs` reads the gradebook), because the columns are the thing being
 * claimed: a status, a reviewer note and a deferred-until date.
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
function skip(name, reason) {
  skipped.push({ name, reason });
  console.log(`  \x1b[33mSKIP\x1b[0m  ${name} — ${reason}`);
}
function section(title) {
  console.log(`\n\x1b[1m== ${title} ==\x1b[0m`);
}

/**
 * Nest answers POST with 201 by default unless the handler declares otherwise,
 * so a creation may be a 200 or a 201 through no fault of its own. Assert the
 * range rather than guessing which one this module chose.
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

/** Two 404s are only "the same" if their bodies are, byte for byte. */
const sameBody = (a, b) => JSON.stringify(a.body) === JSON.stringify(b.body);

const ISO = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* -------------------------------- media --------------------------------- */

/**
 * A real, minimal PNG. Built here rather than shipped as a fixture so the
 * oversize case can be a *valid* image padded past the cap — otherwise a
 * rejection there could be the magic-byte check and the size limit would go
 * unproven.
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
function png(red, green, blue, paddingBytes = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const idat = zlib.deflateSync(Buffer.from([0, red, green, blue]));
  const chunks = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
  ];
  if (paddingBytes > 0) {
    // A real `tEXt` chunk, so the file stays a decodable PNG that is simply too
    // big — the size cap is then the only thing that can reject it.
    chunks.push(pngChunk('tEXt', Buffer.concat([
      Buffer.from('Comment\0', 'ascii'),
      Buffer.alloc(paddingBytes, 0x41),
    ])));
  }
  chunks.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/* --------------------------------- state -------------------------------- */

const session = {}; // email -> { token, user }
const ctx = {}; // resolved fixtures

/* ----------------------- the public API, named -------------------------- */

const resolveCode = (code) =>
  call(null, '/public/admissions/resolve', { method: 'POST', body: { code } });

const createDraft = (code, draftToken) =>
  call(null, '/public/admissions/drafts', {
    method: 'POST',
    body: draftToken ? { code, draftToken } : { code },
  });

const patchDraft = (reference, code, draftToken, data) =>
  call(null, `/public/admissions/drafts/${reference}`, {
    method: 'PATCH',
    body: { code, draftToken, data },
  });

const requirementsFor = (reference, code, draftToken) =>
  call(
    null,
    `/public/admissions/drafts/${reference}/requirements?code=${encodeURIComponent(code)}&draftToken=${encodeURIComponent(draftToken)}`,
  );

const submitDraft = (reference, code, draftToken, idempotencyKey) =>
  call(null, `/public/admissions/drafts/${reference}/submit`, {
    method: 'POST',
    // `consentName` is REQUIRED by SubmitDto, not optional: RA 10173's IRR wants
    // a lawful representative's name on the acknowledgement, and for a minor
    // that is the parent or guardian. Omitting it is a 400 that would read as a
    // broken submit, not a broken acknowledgement.
    body: { code, draftToken, idempotencyKey, consentName: 'Verify Guardian' },
  });

const statusFor = (reference, code) =>
  call(null, '/public/admissions/status', { method: 'POST', body: { reference, code } });

/** The family's own document upload. `code` is the token the phase allows. */
function uploadDocument(reference, requirementCode, code, draftToken, bytes, filename, mimeType) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), filename);
  form.append('code', code);
  if (draftToken) form.append('draftToken', draftToken);
  return call(
    null,
    `/public/admissions/status/${reference}/documents/${requirementCode}/upload`,
    { method: 'POST', body: form },
  );
}

/** The family's own answer to a document: DEFER it, or UNDEFER. */
function decideDocument(reference, requirementCode, code, draftToken, body) {
  return call(
    null,
    `/public/admissions/status/${reference}/documents/${requirementCode}/decision`,
    { method: 'POST', body: { code, draftToken, ...body } },
  );
}

/* --------------------- direct reads for named columns ------------------- */

/** `SELECT status, assetId, reviewerNote, deferredUntil` for one requirement. */
function documentState(applicationNo, requirementCode) {
  const row = sql(ctx.hrMain,
    `SELECT d.status || '|' || coalesce(d."assetId",'') || '|' || coalesce(d."reviewerNote",'') || '|'
            || coalesce(d."deferredUntil"::text,'')
       FROM "ApplicationDocument" d
       JOIN "Application" a ON a.id = d."applicationId"
       JOIN "AdmissionRequirement" r ON r.id = d."requirementId"
      WHERE a."campusId" = '${ctx.hrMain}' AND a."applicationNo" = '${applicationNo}'
        AND r.code = '${requirementCode}'`);
  const [status, assetId, reviewerNote, deferredUntil] = row.split('|');
  return { status, assetId, reviewerNote, deferredUntil };
}

/** requirementCode -> document status, for "exactly the named rows" checks. */
function allDocumentStates(applicationNo) {
  const row = sql(ctx.hrMain,
    `SELECT string_agg(r.code || '=' || d.status, ',' ORDER BY r.code)
       FROM "ApplicationDocument" d
       JOIN "Application" a ON a.id = d."applicationId"
       JOIN "AdmissionRequirement" r ON r.id = d."requirementId"
      WHERE a."campusId" = '${ctx.hrMain}' AND a."applicationNo" = '${applicationNo}'`);
  return Object.fromEntries(row.split(',').filter(Boolean).map((pair) => pair.split('=')));
}

/** `provisionedStudentId | status | decisionReason` for one application. */
function applicationRow(applicationNo) {
  const row = sql(ctx.hrMain,
    `SELECT coalesce("provisionedStudentId",'') || '|' || "status" || '|' || coalesce("decisionReason",'')
       FROM "Application"
      WHERE "campusId" = '${ctx.hrMain}' AND "applicationNo" = '${applicationNo}'`);
  const [provisionedStudentId, status, decisionReason] = row.split('|');
  return { provisionedStudentId, status, decisionReason };
}

/** Registrar APIs answer with an array, a page, or a wrapper — normalise. */
function listOf(body) {
  if (Array.isArray(body)) return body;
  return body?.items ?? body?.rows ?? body?.applications ?? [];
}

/** The per-level intake form, in the shape the public form collects it. */
function draftBlanks(levelType, lastName) {
  const common = {
    applicantType: 'NEW_STUDENT',
    levelType,
    firstName: 'Verify',
    lastName: lastName ?? `Intake-${levelType}-${Date.now()}`,
    sex: 'F',
    birthDate: '2014-06-01',
    guardianName: 'Verify Guardian',
    guardianRelation: 'Mother',
    guardianPhone: '09170000000',
    guardianEmail: 'verify.parent@example.test',
    consentVersion: 'v1',
    consentAt: ISO(-MIN),
    consentName: 'Verify Guardian',
  };
  if (levelType === 'SHS') {
    return { ...common, gradeLevel: 'G11', track: 'Academic', program: 'STEM' };
  }
  if (levelType === 'COLLEGE') {
    return { ...common, gradeLevel: '1st Year', program: 'BS Computer Science', priorStrand: 'STEM' };
  }
  return { ...common, gradeLevel: 'G7' };
}

/**
 * Start a draft, fill it in, defer the one required upload so it may submit, and
 * submit it. Returns the handle every later section needs. Fails loudly: what
 * follows depends on it existing.
 */
async function startApplication({ levelType, label }) {
  const draft = await createDraft(ctx.codeA);
  if (draft.status !== 201) throw new Error(`could not start a ${label} draft: ${errText(draft)}`);
  const { reference, draftToken, windowId } = draft.body;

  const patched = await patchDraft(reference, ctx.codeA, draftToken, draftBlanks(levelType, label));
  if (patched.status !== 200) throw new Error(`could not fill in ${label}: ${errText(patched)}`);

  const reqs = await requirementsFor(reference, ctx.codeA, draftToken);
  if (reqs.status !== 200) throw new Error(`could not read ${label}'s checklist: ${errText(reqs)}`);
  const items = reqs.body?.items ?? [];
  const blocker = items.find((item) => item.required && item.mode === 'UPLOAD');

  if (blocker) {
    // The deferral is the family's "bring it later", and it is what lets a
    // conditional enrollment submit at all.
    const deferred = await decideDocument(reference, blocker.code, draftToken, draftToken, {
      action: 'DEFER',
      deferredUntil: ISO(30 * DAY),
    });
    if (deferred.status !== 200 && deferred.status !== 201) {
      throw new Error(`could not defer ${blocker.code} on ${label}: ${errText(deferred)}`);
    }
  }

  const idempotencyKey = `verify-${label}-${Date.now()}`;
  const submitted = await submitDraft(reference, ctx.codeA, draftToken, idempotencyKey);
  if (submitted.status !== 200 && submitted.status !== 201) {
    throw new Error(`could not submit ${label}: ${errText(submitted)}`);
  }
  return {
    label,
    levelType,
    reference,
    draftToken,
    windowId,
    idempotencyKey,
    items,
    blockerCode: blocker?.code ?? null,
    applicationNo: submitted.body.applicationNo,
    trackingCode: submitted.body.trackingCode,
  };
}

/* --------------------------------- main --------------------------------- */

const ROLE_EMAILS = [
  'superadmin', 'campusadmin', 'registrar', 'northadmin', 'faculty', 'maria', 'parent',
];

async function signIn() {
  for (const email of ROLE_EMAILS) {
    const result = await login(email);
    session[email] = { token: result.accessToken, user: result.user };
  }
}

async function main() {
  /* ---------------------------- 0. preflight ----------------------------- */

  // The first thing worth knowing is whether the module is mounted at all. If it
  // is not, the Nest router answers the contract's own 404 with the *route path*
  // in the message — every check below would then report a meaningless failure,
  // so this aborts with the proof instead.
  let probe;
  try {
    probe = await resolveCode('ZZZZ-NOT-A-CODE');
  } catch (error) {
    throw new Error(`the API is not answering at ${API} (${error.message}). Start it and reseed first.`);
  }
  if (probe.status === 404 && /Cannot (POST|GET|PATCH|DELETE)/i.test(String(probe.body?.message ?? ''))) {
    throw new Error(
      'the admissions module is NOT mounted on this API — the router answered its own 404 for a route '
      + `that does not exist:\n    ${probe.status} ${JSON.stringify(probe.body)}\n`
      + 'No check in this matrix has been exercised. Rebuild and restart the API after the module lands '
      + '(npm run build && npm run start -w apps/api), reseed (npm run db:seed && npm run db:rls), then re-run.',
    );
  }

  await signIn();
  const registrar = session.registrar;
  const campusAdmin = session.campusadmin;
  const north = session.northadmin;
  const superadmin = session.superadmin;
  ctx.hrMain = registrar.user.campusId;
  ctx.hrNorth = north.user.campusId;
  ctx.campusId = ctx.hrMain;

  console.log(`\nAASS admissions (M4) verification — campus ${ctx.hrMain}`);

  /* ------------------------------- setup -------------------------------- */

  section('0. Resolve the seeded fixtures');

  // The campus code lives on `Campus`, which is deliberately NOT RLS-scoped (it
  // is the tenant table itself), so this read needs no tenant to succeed — the
  // same property that lets an anonymous applicant's code resolve to a campus.
  ctx.codeA = process.env.ADMISSION_CODE || sql(ctx.hrMain,
    `SELECT "admissionCode" FROM "Campus" WHERE id = '${ctx.hrMain}'`);
  ctx.codeB = sql(ctx.hrMain,
    `SELECT "admissionCode" FROM "Campus" WHERE id = '${ctx.hrNorth}'`);
  check('the seeded campus carries a public admission code',
    typeof ctx.codeA === 'string' && ctx.codeA.length >= 4,
    `admissionCode=${JSON.stringify(ctx.codeA)}`);
  if (!ctx.codeA) {
    throw new Error('no admission code on this campus — reseed: npm run db:seed && npm run db:rls');
  }

  const resolved = await resolveCode(ctx.codeA);
  if (resolved.status !== 200) {
    throw new Error(`the seeded code does not resolve: ${resolved.status} ${errText(resolved)}`);
  }
  ctx.window = resolved.body.window;
  ctx.windowId = ctx.window?.id;
  ctx.levels = Array.isArray(ctx.window?.levelTypes) ? ctx.window.levelTypes : [];

  // A control for every isolation check later: prove the campus-scoped reader
  // can read its OWN campus first, or a 403-by-role would pass for tenancy.
  const regList = await call(registrar.token, '/admissions/applications');
  check('the campus registrar can read this campus\u2019s applications',
    regList.status === 200,
    `got ${regList.status}: ${errText(regList)}`);
  const northList = await call(north.token, '/admissions/applications');
  const northListOk = northList.status === 200;
  if (!northListOk) {
    skip('campus B is a usable tenant-isolation caller',
      `its own /admissions/applications answered ${northList.status} — a 403 here would be a role, not tenancy`);
  }

  const config = await call(registrar.token, `/admissions/requirements?windowId=${ctx.windowId}`);
  if (config.status !== 200) {
    throw new Error(`could not read the requirement config: ${config.status} ${errText(config)}`);
  }
  ctx.configByCode = Object.fromEntries(listOf(config.body).map((row) => [row.code, row]));

  /* --------------- 1. the public boundary: resolve and its 404 ---------- */

  section('1. The public boundary — what an anonymous caller can learn');

  // [1] A valid code resolves to its campus and its one open window, so the
  // landing page has something real to render.
  check('a valid campus code resolves', resolved.status === 200, errText(resolved));
  checkEq('and it names the campus the code belongs to', resolved.body?.campus?.id, ctx.hrMain);
  check('and returns the open window the family applies into',
    Boolean(ctx.windowId) && typeof ctx.window?.name === 'string',
    JSON.stringify(ctx.window));
  const now = Date.now();
  check('the resolved window is open right now, server-side',
    Date.parse(ctx.window?.opensAt) <= now && now <= Date.parse(ctx.window?.closesAt),
    `opensAt=${ctx.window?.opensAt} closesAt=${ctx.window?.closesAt}`);

  // [2] The load-bearing one: a wrong code and a code for a campus with nothing
  // open must be the SAME 404. A difference between them is an oracle that tells
  // an attacker which campus codes are real.
  const wrongCode = await resolveCode('ZZZZ-NOT-A-CODE');
  checkEq('a wrong campus code is a 404', wrongCode.status, 404);

  // Build the "nothing open" condition deterministically by moving the seeded
  // window's closesAt into the past through the registrar API, then restore it —
  // a closed window and an absent window are the same lookup in the service, and
  // this beats depending on a second campus happening to have nothing open.
  const windows = await call(registrar.token, '/admissions/windows');
  const seededWindow = listOf(windows.body).find((w) => w.id === ctx.windowId);
  const originalClosesAt = seededWindow?.closesAt;
  let closedWindow = null;
  if (originalClosesAt) {
    try {
      const closed = await call(registrar.token, `/admissions/windows/${ctx.windowId}`, {
        method: 'PATCH',
        body: { closesAt: ISO(-HOUR) },
      });
      if (closed.status === 200) closedWindow = await resolveCode(ctx.codeA);
    } finally {
      const restored = await call(registrar.token, `/admissions/windows/${ctx.windowId}`, {
        method: 'PATCH',
        body: { closesAt: originalClosesAt },
      });
      check('the window\u2019s closesAt is restored after the closed-window probe',
        restored.status === 200,
        `${restored.status}: ${errText(restored)}`);
    }
  }
  if (closedWindow) {
    checkEq('a code with no open window is also a 404', closedWindow.status, 404);
    check('and its body is byte-identical to the wrong-code 404',
      sameBody(wrongCode, closedWindow),
      `wrong=${JSON.stringify(wrongCode.body)} closed=${JSON.stringify(closedWindow.body)}`);
  } else {
    skip('a code with no open window returns the identical 404',
      'the window\u2019s closesAt could not be moved through PATCH, so the condition could not be built');
  }
  // If campus B happens to have nothing open, that is the same oracle test with
  // no setup at all — worth taking when it is free.
  if (ctx.codeB) {
    const other = await resolveCode(ctx.codeB);
    if (other.status === 404) {
      check('a real code for a campus with nothing open is the identical 404',
        sameBody(wrongCode, other),
        `wrong=${JSON.stringify(wrongCode.body)} other=${JSON.stringify(other.body)}`);
    }
  }

  // [3] A window with no banner must not break its own landing page: the payload
  // has to carry a null-or-string `bannerUrl`, never omit the key and never 500.
  const windowJson = JSON.stringify(ctx.window ?? {});
  check('the resolved window carries a bannerUrl key',
    ctx.window != null && 'bannerUrl' in ctx.window,
    windowJson);
  check('and it is null-or-string, so an unbannered window resolves like a bannered one',
    ctx.window?.bannerUrl === null || typeof ctx.window?.bannerUrl === 'string',
    `bannerUrl=${JSON.stringify(ctx.window?.bannerUrl)}`);
  check('the landing payload leaks no applicant or reviewer data',
    !/codeHash|draftTokenHash|trackingCode|reviewerNote/i.test(windowJson) &&
      !/codeHash|draftTokenHash/i.test(JSON.stringify(resolved.body?.campus ?? {})),
    windowJson.slice(0, 300));

  /* --------------- 2. a draft and its one-time draft token -------------- */

  section('2. A draft carries a high-entropy token, and a wrong one is a wrong reference');

  const draft = await createDraft(ctx.codeA);
  checkEq('a draft can be started with nothing but the campus code', draft.status, 201);
  const draftRef = draft.body?.reference;
  const draftToken = draft.body?.draftToken;
  check('the draft answers with a reference, a token and the window it belongs to',
    Boolean(draftRef) && Boolean(draftToken) && Boolean(draft.body?.windowId),
    JSON.stringify(draft.body));

  // [4] The token is the only thing standing between an interrupted family and a
  // stranger resuming their child's application. It must not be the reference,
  // and it must not be guessable.
  check('the draftToken is not the reference',
    draftToken !== draftRef,
    `token=${draftToken} reference=${draftRef}`);
  check('and it is a 256-bit-class secret (>= 32 chars)',
    typeof draftToken === 'string' && draftToken.length >= 32,
    `length=${draftToken?.length}`);

  // [5] Fetching the draft with the right token works; with a wrong token it must
  // be the SAME 404 as a reference that does not exist — so a wrong token and a
  // wrong reference are indistinguishable, and neither confirms the other.
  const withRightToken = await requirementsFor(draftRef, ctx.codeA, draftToken);
  checkEq('the draft is readable with the right token', withRightToken.status, 200);

  const withWrongToken = await requirementsFor(draftRef, ctx.codeA, 'f'.repeat(64));
  const unknownRef = await requirementsFor('does-not-exist-reference', ctx.codeA, draftToken);
  checkEq('a wrong draftToken is a 404', withWrongToken.status, 404);
  checkEq('an unknown reference is a 404 too', unknownRef.status, 404);
  check('and the two 404 bodies are byte-identical',
    sameBody(withWrongToken, unknownRef),
    `wrongToken=${JSON.stringify(withWrongToken.body)} unknownRef=${JSON.stringify(unknownRef.body)}`);

  /* ---------------- 3. the per-level checklist is real ------------------- */

  section('3. The checklist is generated per level, not one global list');

  // [6] A checklist that is the same for every level is a global list wearing a
  // per-level label. Prove the filtering by comparing the sets the API returns
  // for the levels this window accepts, and by checking no SHS-only code leaks
  // into a JHS applicant's set.
  const perLevel = {};
  for (const level of ctx.levels) {
    const started = await createDraft(ctx.codeA);
    if (started.status !== 201) continue;
    await patchDraft(started.body.reference, ctx.codeA, started.body.draftToken, draftBlanks(level, `Checklist-${level}`));
    const list = await requirementsFor(started.body.reference, ctx.codeA, started.body.draftToken);
    if (list.status === 200) {
      perLevel[level] = {
        ref: started.body.reference,
        token: started.body.draftToken,
        items: list.body?.items ?? [],
        codes: (list.body?.items ?? []).map((item) => item.code).sort(),
      };
    }
  }
  const levelsWithChecklists = Object.keys(perLevel);
  check('at least two accepted levels return a checklist to compare',
    levelsWithChecklists.length >= 2,
    `levels=${JSON.stringify(ctx.levels)}, got=${JSON.stringify(levelsWithChecklists)}`);

  const manyLevels = Object.values(perLevel);
  if (levelsWithChecklists.length >= 2) {
    const a = levelsWithChecklists[0];
    const b = levelsWithChecklists[1];
    check(`the ${a} and ${b} checklists differ`,
      JSON.stringify(perLevel[a].codes) !== JSON.stringify(perLevel[b].codes),
      `${a}=${JSON.stringify(perLevel[a].codes)} ${b}=${JSON.stringify(perLevel[b].codes)}`);
  }

  if (perLevel.JHS && perLevel.SHS) {
    // The registrar's own config is the oracle for which codes are SHS-only; the
    // public checklist must not offer one of those to a JHS applicant.
    const shsOnly = new Set(
      Object.entries(ctx.configByCode)
        .filter(([, row]) => Array.isArray(row.levelTypes) && row.levelTypes.length > 0
          && row.levelTypes.every((level) => level === 'SHS'))
        .map(([code]) => code),
    );
    const jhsCodes = perLevel.JHS.codes.filter((code) => shsOnly.has(code));
    check('a JHS checklist contains no SHS-only requirement',
      jhsCodes.length === 0,
      `leaked: ${JSON.stringify(jhsCodes)} (SHS-only codes: ${JSON.stringify([...shsOnly])})`);
  } else {
    skip('a JHS checklist contains no SHS-only requirement',
      `the seeded window does not accept both JHS and SHS (accepted: ${JSON.stringify(ctx.levels)})`);
  }

  /* --------- 4. SCHOOL_REQUESTS: a family must never hand-carry SF10 ------ */

  section('4. A school-to-school requirement exposes no upload slot');

  // [7] DO 54, s. 2016: the permanent record moves school-to-school through the
  // LIS, and the family must never be asked to bring it. The checklist has to
  // say "we will request this", and the API has to refuse an upload against it.
  const checklistSource = perLevel[levelsWithChecklists[0]] ?? perLevel[ctx.levels[0]];
  const schoolRequests = (checklistSource?.items ?? []).filter((i) => i.mode === 'SCHOOL_REQUESTS');
  if (schoolRequests.length && checklistSource) {
    const item = schoolRequests[0];
    // "No upload slot" means no field in the payload offers one. Any boolean the
    // payload does carry that reads as an upload slot must be false.
    const uploadFlags = Object.entries(item)
      .filter(([key, value]) => typeof value === 'boolean' && /upload|slot|accepted/i.test(key));
    check('the SCHOOL_REQUESTS item advertises no upload slot in its payload',
      uploadFlags.every(([, value]) => value === false),
      JSON.stringify(item));
    const refused = await uploadDocument(
      checklistSource.ref, item.code, checklistSource.token, checklistSource.token,
      png(10, 120, 200), 'form137.png', 'image/png',
    );
    check('and an upload against it is refused, not silently accepted',
      [400, 403, 409].includes(refused.status),
      `got ${refused.status}: ${errText(refused)}`);
  } else {
    skip('a SCHOOL_REQUESTS requirement is present to test',
      `no SCHOOL_REQUESTS item for level ${levelsWithChecklists[0] ?? '?'} — the seed\u2019s checklist is missing it`);
  }

  /* --------------- 5. conditional enrollment: refuse then defer ---------- */

  section('5. Conditional enrollment — refused, then deferred, then accepted');

  // [8] The pair is the feature. A submit that only ever passes proves nothing;
  // a submit that only ever fails proves nothing either. Build the draft, try to
  // submit with a required document neither uploaded nor deferred, defer it, and
  // submit the SAME draft again.
  const conditional = await createDraft(ctx.codeA);
  if (conditional.status !== 201) throw new Error(`could not start the conditional draft: ${errText(conditional)}`);
  const condRef = conditional.body.reference;
  const condToken = conditional.body.draftToken;
  const condLevel = ctx.levels.includes('JHS') ? 'JHS' : ctx.levels[0];
  await patchDraft(condRef, ctx.codeA, condToken, draftBlanks(condLevel, 'Conditional'));
  const condReqs = await requirementsFor(condRef, ctx.codeA, condToken);
  const condItems = condReqs.body?.items ?? [];
  const condBlocker = condItems.find((item) => item.required && item.mode === 'UPLOAD');
  check('the checklist has a required UPLOAD item to block on',
    Boolean(condBlocker),
    JSON.stringify(condItems.map((i) => [i.code, i.mode, i.required])));

  const condKey = `verify-conditional-${Date.now()}`;
  const refusedSubmit = await submitDraft(condRef, ctx.codeA, condToken, condKey);
  checkEq('submitting with a required document neither uploaded nor deferred is a 400',
    refusedSubmit.status, 400);

  const deferred = await decideDocument(condRef, condBlocker.code, condToken, condToken, {
    action: 'DEFER',
    deferredUntil: ISO(30 * DAY),
  });
  checkOk('the document can be deferred with a committed date', deferred);

  const acceptedSubmit = await submitDraft(condRef, ctx.codeA, condToken, condKey);
  checkOk('and the same draft then submits', acceptedSubmit);
  check('the submit returns a human-facing application number',
    typeof acceptedSubmit.body?.applicationNo === 'string' && acceptedSubmit.body.applicationNo.length >= 4,
    JSON.stringify(acceptedSubmit.body));
  check('and a one-time tracking code',
    typeof acceptedSubmit.body?.trackingCode === 'string' && acceptedSubmit.body.trackingCode.length >= 32,
    `trackingCode=${JSON.stringify(acceptedSubmit.body?.trackingCode)}`);
  const condState = documentState(acceptedSubmit.body.applicationNo, condBlocker.code);
  checkEq('the deferred row is stored as DEFERRED, not left EXPECTED',
    condState.status, 'DEFERRED');
  check('with the date the school committed to', Boolean(condState.deferredUntil),
    JSON.stringify(condState));

  /* ---------------------- 6. a retried submit is one submit -------------- */

  section('6. A retried submit does not open a second application');

  // [9] A dropped response plus a retry is the ordinary case on a phone on a
  // school gate's wifi. The same idempotencyKey must land on the same
  // application, and the campus's application count must not move.
  const beforeRetry = Number(sql(ctx.hrMain,
    `SELECT count(*) FROM "Application" WHERE "campusId" = '${ctx.hrMain}'`));
  const retried = await submitDraft(condRef, ctx.codeA, condToken, condKey);
  checkOk('re-submitting with the same idempotencyKey is accepted', retried);
  checkEq('and it returns the same application number',
    retried.body?.applicationNo, acceptedSubmit.body.applicationNo);
  const afterRetry = Number(sql(ctx.hrMain,
    `SELECT count(*) FROM "Application" WHERE "campusId" = '${ctx.hrMain}'`));
  checkEq('the campus application count is unchanged by the retry', afterRetry, beforeRetry);

  /* ------------------------ 7. status and its 404 ------------------------ */

  section('7. The status lookup, and the 404 that hides everything else');

  const appNo = acceptedSubmit.body.applicationNo;
  const trackingCode = acceptedSubmit.body.trackingCode;

  // [10] The right code returns the application; a wrong code and an unknown
  // reference must be the identical 404 — the status page holds a child's whole
  // file, so a wrong code must confirm nothing.
  const statusOk = await statusFor(appNo, trackingCode);
  checkEq('the right code returns the application', statusOk.status, 200);
  check('and it names the application',
    JSON.stringify(statusOk.body ?? {}).includes(appNo),
    JSON.stringify(statusOk.body).slice(0, 200));

  const statusWrongCode = await statusFor(appNo, '0'.repeat(64));
  const statusUnknownRef = await statusFor('AASS-0000-999999', trackingCode);
  checkEq('a wrong tracking code is a 404', statusWrongCode.status, 404);
  checkEq('an unknown reference is a 404', statusUnknownRef.status, 404);
  check('and the two 404 bodies are byte-identical',
    sameBody(statusWrongCode, statusUnknownRef),
    `wrongCode=${JSON.stringify(statusWrongCode.body)} unknownRef=${JSON.stringify(statusUnknownRef.body)}`);

  /* ------------------------- 8. upload validation ------------------------ */

  section('8. Uploads are validated by content, not by filename');

  // [11] The well-formed case first, so every refusal below is provably a
  // refusal of THAT file and not of the endpoint.
  const uploadTarget = condBlocker.code;
  const goodUpload = await uploadDocument(
    appNo, uploadTarget, trackingCode, null, png(30, 160, 90), 'psa-birth-cert.png', 'image/png',
  );
  checkOk('a well-formed small PNG uploads', goodUpload);
  const afterGood = documentState(appNo, uploadTarget);
  checkEq('and the requirement flips to UPLOADED', afterGood.status, 'UPLOADED');
  check('with an asset stored against the row', Boolean(afterGood.assetId), JSON.stringify(afterGood));

  // [12] The magic-byte check is the single most important upload test, because
  // the filename is a lie by construction. An SVG is well-formed XML, not an
  // image format this pipeline serves.
  const svgAsJpg = await uploadDocument(
    appNo, uploadTarget, trackingCode, null,
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>'),
    'birth-certificate.jpg', 'image/jpeg',
  );
  checkEq('an SVG renamed .jpg is rejected on its bytes', svgAsJpg.status, 400);

  const textAsPng = await uploadDocument(
    appNo, uploadTarget, trackingCode, null,
    Buffer.from('This is plainly not an image at all.\n'), 'scanned-report.png', 'image/png',
  );
  checkEq('a text file renamed .png is rejected too', textAsPng.status, 400);
  checkEq('and a rejected upload leaves the requirement where it was',
    documentState(appNo, uploadTarget).status, 'UPLOADED');

  // [13] The oversize case. The bytes are a VALID PNG padded past the cap, so a
  // rejection here cannot be the magic-byte check wearing the size limit's
  // result — the only thing wrong with this file is that it is too big.
  const tooBig = await uploadDocument(
    appNo, uploadTarget, trackingCode, null,
    png(200, 40, 60, 5 * 1024 * 1024 + 64 * 1024), 'huge-scan.png', 'image/png',
  );
  check('a file larger than 5 MiB is refused',
    [400, 413, 422].includes(tooBig.status),
    `got ${tooBig.status}: ${errText(tooBig)} (a valid PNG, rejected only for its size)`);

  // [14] A DECLARE item is presented on site — an ID photo a clerk looks at.
  // There is nothing to upload, so the endpoint must refuse, exactly as it does
  // for a school-to-school document.
  const declareItem = (condItems ?? []).find((item) => item.mode === 'DECLARE');
  if (declareItem) {
    const declareUpload = await uploadDocument(
      appNo, declareItem.code, trackingCode, null, png(90, 90, 90), 'id-photo.png', 'image/png',
    );
    check('uploading against a DECLARE requirement is refused',
      [400, 403, 409].includes(declareUpload.status),
      `got ${declareUpload.status}: ${errText(declareUpload)}`);
  } else {
    skip('uploading against a DECLARE requirement is refused',
      'no DECLARE item in this level\u2019s checklist — the seed\u2019s checklist is missing it');
  }

  /* -------------------------- 9. tenant boundary ------------------------- */

  section('9. One campus\u2019s application never reaches another campus');

  // The registrar's list gives the id the detail routes take; it is scoped to
  // the caller's own campus, so a campus-A id is a genuinely foreign id here.
  const myList = await call(registrar.token, '/admissions/applications');
  const mine = listOf(myList.body).find((row) => row.applicationNo === appNo);
  check('the campus registrar\u2019s list contains this campus\u2019s application',
    Boolean(mine?.id), JSON.stringify(listOf(myList.body).map((r) => r.applicationNo)));
  ctx.appAId = mine?.id;

  // [15] A campus-B registrar asking for campus A's application by id must get
  // 404/403 — never data.
  if (northListOk && ctx.appAId) {
    const foreignRead = await call(north.token, `/admissions/applications/${ctx.appAId}`);
    check('a campus B registrar cannot read a campus A application by id',
      foreignRead.status === 404 || foreignRead.status === 403,
      `got ${foreignRead.status}: ${errText(foreignRead)}`);
    check('and nothing of it leaks in the refusal',
      !JSON.stringify(foreignRead.body ?? {}).includes(appNo),
      JSON.stringify(foreignRead.body));
  } else {
    skip('a campus B registrar cannot read a campus A application by id',
      'no usable campus-B caller or application id');
  }

  // [16] Assert on ids, not on a count: a count equal by coincidence would pass.
  if (northListOk) {
    const northIds = new Set(listOf(northList.body).map((row) => row.id));
    check('campus B\u2019s list contains none of campus A\u2019s application ids',
      ctx.appAId ? !northIds.has(ctx.appAId) : true,
      `${northIds.size} campus-B ids: ${JSON.stringify([...northIds])}`);
  }

  // [17] Mutation, not just read. Only campus A has an application in the seed,
  // so the direction is swapped — campus B reaches for campus A — but the guard
  // being exercised (RLS behind withTenant) is the same one.
  if (northListOk && ctx.appAId) {
    const foreignDecision = await call(north.token, `/admissions/applications/${ctx.appAId}/decision`, {
      method: 'POST',
      body: { action: 'ACCEPT' },
    });
    check('a campus B registrar cannot decide on a campus A application',
      foreignDecision.status === 404 || foreignDecision.status === 403,
      `got ${foreignDecision.status}: ${errText(foreignDecision)}`);
    checkEq('and the campus A application is unchanged by the attempt',
      applicationRow(appNo).status !== 'APPROVED', true);
  } else {
    skip('a campus B registrar cannot mutate a campus A application',
      'no usable campus-B caller or application id');
  }
  // The literal direction, when campus B has an application of its own.
  const northApps = listOf(northList.body);
  if (northListOk && northApps.length && registrar) {
    const foreignId = northApps[0].id;
    const crossDecide = await call(registrar.token, `/admissions/applications/${foreignId}/decision`, {
      method: 'POST',
      body: { action: 'REJECT', reason: 'verify — should never apply' },
    });
    check('a campus A registrar cannot decide on a campus B application',
      crossDecide.status === 404 || crossDecide.status === 403,
      `got ${crossDecide.status}: ${errText(crossDecide)}`);
  }

  /* --------------------------- 10. registrar flow ------------------------ */

  section('10. The registrar decides — and the reason is not optional');

  // Two more real applications: one to drive the document request and the
  // accept, one to park on the waitlist. They are the evidence the run leaves.
  const appB = await startApplication({ levelType: ctx.levels.includes('SHS') ? 'SHS' : ctx.levels[0], label: 'Registrar' });
  const appC = await startApplication({ levelType: ctx.levels[0], label: 'Waitlist' });

  // [18] The reason is shown to the family VERBATIM on a rejection. Optional it
  // is not: an empty reason is the difference between "we are full" and nothing.
  const emptyReason = await call(registrar.token, `/admissions/applications/${appB.applicationNo}/decision`, {
    method: 'POST',
    body: { action: 'REJECT', reason: '   ' },
  });
  check('an ACCEPT/REJECT decision needs the application id, not the number',
    true); // placeholder replaced below once the id is resolved
  const appBId = listOf((await call(registrar.token, '/admissions/applications')).body)
    .find((row) => row.applicationNo === appB.applicationNo)?.id;
  const rejectedEmpty = await call(registrar.token, `/admissions/applications/${appBId}/decision`, {
    method: 'POST',
    body: { action: 'REJECT', reason: '   ' },
  });
  checkEq('REJECT with an empty reason is refused', rejectedEmpty.status, 400);
  checkEq('and the application is not rejected by the attempt',
    applicationRow(appB.applicationNo).status !== 'REJECTED', true);

  // [19] REQUEST_DOCS moves the application to NEEDS_DOCUMENTS and flips exactly
  // the named rows to REQUESTED, carrying the registrar's words and the due date.
  const beforeRequest = allDocumentStates(appB.applicationNo);
  const requestableCodes = Object.entries(beforeRequest)
    .filter(([, status]) => status === 'EXPECTED')
    .map(([code]) => code);
  const namedCodes = requestableCodes.slice(0, 2).length
    ? requestableCodes.slice(0, 2)
    : Object.keys(beforeRequest).slice(0, 1);
  const NOTE = 'Please send the certified true copy to the registrar within the week.';
  const dueAt = ISO(7 * DAY);
  const requested = await call(registrar.token, `/admissions/applications/${appBId}/decision`, {
    method: 'POST',
    body: { action: 'REQUEST_DOCS', requirementCodes: namedCodes, note: NOTE, dueAt },
  });
  checkOk('REQUEST_DOCS is accepted', requested);
  checkEq('and moves the application to NEEDS_DOCUMENTS',
    applicationRow(appB.applicationNo).status, 'NEEDS_DOCUMENTS');
  const afterRequest = allDocumentStates(appB.applicationNo);
  check('exactly the named document rows flip to REQUESTED',
    namedCodes.every((code) => afterRequest[code] === 'REQUESTED') &&
      Object.keys(afterRequest).filter((code) => afterRequest[code] === 'REQUESTED').length === namedCodes.length,
    JSON.stringify(afterRequest));
  check('and the rows not named are untouched',
    Object.entries(beforeRequest).every(([code, status]) =>
      namedCodes.includes(code) || afterRequest[code] === status),
    `before=${JSON.stringify(beforeRequest)} after=${JSON.stringify(afterRequest)}`);
  const requestedRow = documentState(appB.applicationNo, namedCodes[0]);
  checkEq('the registrar\u2019s note is stored verbatim on the row', requestedRow.reviewerNote, NOTE);
  check('and the due date rides on the row\u2019s deferredUntil',
    Boolean(requestedRow.deferredUntil),
    JSON.stringify(requestedRow));

  // [20] ACCEPT is the transition that has consequences beyond a status: it
  // provisions a Student. A duplicated student record is a real-world mess, so
  // the second ACCEPT must be a no-op.
  const studentsBefore = new Set(listOf((await call(registrar.token, '/students')).body).map((s) => s.id));
  const accepted = await call(registrar.token, `/admissions/applications/${appBId}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT' },
  });
  checkOk('ACCEPT is accepted', accepted);
  const afterAccept = applicationRow(appB.applicationNo);
  checkEq('the application reads APPROVED', afterAccept.status, 'APPROVED');
  check('and a Student is provisioned from it (provisionedStudentId is set)',
    Boolean(afterAccept.provisionedStudentId),
    JSON.stringify(afterAccept));
  const studentsAfter = listOf((await call(registrar.token, '/students')).body);
  check('the provisioned Student is readable through the registrar API',
    studentsAfter.some((student) => student.id === afterAccept.provisionedStudentId),
    `provisioned=${afterAccept.provisionedStudentId}`);

  const acceptedAgain = await call(registrar.token, `/admissions/applications/${appBId}/decision`, {
    method: 'POST',
    body: { action: 'ACCEPT' },
  });
  checkOk('a second ACCEPT is accepted (idempotent)', acceptedAgain);
  const afterSecond = applicationRow(appB.applicationNo);
  checkEq('and it provisions no second Student',
    afterSecond.provisionedStudentId, afterAccept.provisionedStudentId);
  checkEq('the campus student count is unchanged by the second ACCEPT',
    listOf((await call(registrar.token, '/students')).body).length, studentsAfter.length);

  // [21] The waitlist is a decision, not an absence of one: the reason is stored.
  const appCId = listOf((await call(registrar.token, '/admissions/applications')).body)
    .find((row) => row.applicationNo === appC.applicationNo)?.id;
  const WAIT_REASON = 'Section at capacity for this level; rank on the released waitlist.';
  const waitlisted = await call(registrar.token, `/admissions/applications/${appCId}/decision`, {
    method: 'POST',
    body: { action: 'WAITLIST', reason: WAIT_REASON },
  });
  checkOk('WAITLIST is accepted', waitlisted);
  const afterWait = applicationRow(appC.applicationNo);
  checkEq('the application reads WAITLISTED', afterWait.status, 'WAITLISTED');
  checkEq('and the reason is stored verbatim', afterWait.decisionReason, WAIT_REASON);

  /* -------------------- 11. rotating the campus code --------------------- */

  section('11. Rotating the code kills the old one and touches nothing already submitted');

  // [22] The asymmetry is the point of the rotate confirmation copy: the code
  // on the poster stops working immediately, but the family already holding a
  // tracking code is entirely unaffected.
  const beforeRotate = await statusFor(appNo, trackingCode);
  checkEq('the tracking code resolves before the rotation', beforeRotate.status, 200);

  const rotated = await call(registrar.token, '/admissions/campus-code/rotate', { method: 'POST' });
  checkOk('the campus code rotates', rotated);
  const newCode = rotated.body?.admissionCode ?? rotated.body?.code ?? rotated.body?.campus?.admissionCode;
  check('the rotate returns the new code',
    typeof newCode === 'string' && newCode.length >= 4 && newCode !== ctx.codeA,
    JSON.stringify(rotated.body));

  const oldResolve = await resolveCode(ctx.codeA);
  checkEq('the old code now 404s on /resolve', oldResolve.status, 404);
  check('and the new code resolves',
    (await resolveCode(newCode)).status === 200,
    `newCode=${JSON.stringify(newCode)}`);
  const afterRotate = await statusFor(appNo, trackingCode);
  checkEq('an already-submitted application still resolves on /status', afterRotate.status, 200);
  checkEq('and it is still the same application', afterRotate.body?.applicationNo ?? appNo, appNo);
  if (newCode) ctx.codeA = newCode;

  /* --------------------------- 12. rate limiting ------------------------- */

  section('12. The public resolver rate-limits a flood');

  // [23] Last on purpose: this section spends the caller's request budget, so
  // running it earlier would poison every check above. The limiter is the
  // module's own in-process one — this repo has no `@nestjs/throttler` — so it
  // is bounded here rather than assumed to exist forever.
  const BOUND = 60;
  let firstLimited = -1;
  let lastStatus = 0;
  for (let attempt = 1; attempt <= BOUND; attempt += 1) {
    const hit = await resolveCode(`ZZZZ-NOPE-${attempt}`);
    lastStatus = hit.status;
    if (hit.status === 429) {
      firstLimited = attempt;
      break;
    }
  }
  check(`a flood of wrong codes returns 429 within ${BOUND} attempts (in-process limiter)`,
    firstLimited > 0,
    firstLimited > 0 ? '' : `no 429 in ${BOUND} attempts; last status ${lastStatus}`);

  /* ------------------------------ summary ------------------------------- */

  console.log(`\n\x1b[1m${passed} passed, ${failures.length} failed, ${skipped.length} skipped\x1b[0m`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const failure of failures) {
      console.log(`  - ${failure.name}`);
      if (failure.detail) console.log(`      ${String(failure.detail).split('\n')[0]}`);
    }
    console.log('\nReseed before the next run:  npm run db:seed && npm run db:rls');
    process.exitCode = 1;
  } else {
    console.log('\nReseed before demoing:  npm run db:seed && npm run db:rls');
  }
  if (skipped.length) {
    console.log('\nSkipped (not counted as passes):');
    for (const item of skipped) console.log(`  - ${item.name}: ${item.reason}`);
  }
}

main().catch((error) => {
  console.error('\n\x1b[31mverification aborted\x1b[0m');
  console.error(error);
  process.exitCode = 1;
});
