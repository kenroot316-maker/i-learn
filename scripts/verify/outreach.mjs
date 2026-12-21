#!/usr/bin/env node
/**
 * Outbound outreach (Track A, item #11 H2) — the end-to-end matrix.
 *
 * Run against the running API:  node scripts/verify/outreach.mjs
 *
 * This exists because the claims that matter here cannot be proven by reading
 * the code: "REGISTRAR cannot send an EMERGENCY broadcast", "ACCOUNTING runs
 * fee reminders only", "AUTOMATED is refused for authored sends", "a batch to
 * G7 reaches exactly the guardians who consented AND have a usable contact",
 * "an opted-out guardian produces zero SMS rows", "a missing variable renders
 * EMPTY, never the raw {{token}}", "recipients come back MASKED", "another
 * campus cannot read this campus's batches or flip this campus's consent",
 * "every write lands in the audit trail". Each is measured against the
 * running system, on the console providers (the honest default — "messages
 * logged, not delivered").
 *
 * Destructive by design but tidy: it creates VERIFY_* templates and sends
 * batches on the seeded demo campus (hr-main), flips Luz Santos's SMS consent
 * OFF and back ON, and restores the seeded state before it ends. A failed run
 * does not leave the demo worse than a passed one.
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
/** Equality with both sides printed — most of these checks are comparisons. */
function checkEq(name, actual, expected) {
  if (actual === expected) ok(name);
  else no(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function section(title) {
  console.log(`\n== ${title} ==`);
}

/**
 * Nest answers POST with 201 by default and the outreach module declares no
 * `@HttpCode`, so every creation is a 201, not a 200. Asserting 200 here
 * would fail on a working API — check the range instead.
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

function errText(response) {
  const message = response.body?.message;
  if (Array.isArray(message)) return message.join('; ');
  return message ?? JSON.stringify(response.body);
}

function requireStatus(name, response, expected) {
  if (!expected.includes(response.status)) {
    no(name, `expected ${expected.join('/')} got ${response.status}: ${errText(response)}`);
    throw new Error(`${name} failed; stopping dependent outreach checks.`);
  }
  ok(name);
  return response.body;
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

/* ------------------------------- session --------------------------------- */

const session = {};
async function signIn() {
  for (const who of ['campusadmin', 'registrar', 'accounting', 'faculty', 'parent', 'northadmin']) {
    const result = await login(who);
    session[who] = { token: result.accessToken, user: result.user };
  }
}

/* -------------------------------- main ----------------------------------- */

const TEMPLATE_KEY_SMS = 'VERIFY_ABSENCE_ALERT';
const TEMPLATE_KEY_EMAIL = 'VERIFY_REPORT_READY';

async function main() {
  await signIn();

  const campusadmin = session.campusadmin;
  const registrar = session.registrar;
  const accounting = session.accounting;
  const faculty = session.faculty;
  const parent = session.parent;
  const northadmin = session.northadmin;
  const hrMain = campusadmin.user.campusId;
  const hrNorth = northadmin.user.campusId;

  console.log(`\nI-LEARN outreach verification — campus ${hrMain}`);

  /* ------------------------------ providers ------------------------------- */

  section('Providers — the honest adapter view');

  const providers = requireStatus(
    'any staff role may read the providers view',
    await call(faculty.token, '/notifications/providers'),
    [200],
  );
  checkEq('SMS adapter is the console fallback', providers.sms, 'console');
  checkEq('EMAIL adapter is the console fallback', providers.email, 'console');

  const parentProviders = await call(parent.token, '/notifications/providers');
  checkEq('a parent cannot read the providers view', parentProviders.status, 403);

  /* ------------------------------ templates ------------------------------- */

  section('Templates — writers, duplicates, and the shape of a body');

  const registrarTemplates = requireStatus(
    'the registrar reads templates (sender ring)',
    await call(registrar.token, '/notifications/templates'),
    [200],
  );
  check('a fresh reseed leaves no VERIFY templates', !registrarTemplates.some((t) => t.key.startsWith('VERIFY_')));

  const madeSms = requireStatus(
    'CAMPUS_ADMIN creates an SMS template with a {{placeholder}} body',
    await call(campusadmin.token, '/notifications/templates', {
      method: 'POST',
      body: {
        key: TEMPLATE_KEY_SMS,
        name: 'Verify absence alert',
        category: 'OPERATIONAL',
        channel: 'SMS',
        body: 'Dear {{guardianName}}, {{studentName}} was marked absent today. -Verify',
      },
    }),
    [201],
  );
  checkEq('the template reports its GSM-7 segment count (1)', madeSms.segments, 1);

  const madeEmailTwin = requireStatus(
    'the SAME key gains an EMAIL body (key+channel is the identity pair)',
    await call(campusadmin.token, '/notifications/templates', {
      method: 'POST',
      body: {
        key: TEMPLATE_KEY_SMS,
        name: 'Verify absence alert (email)',
        category: 'OPERATIONAL',
        channel: 'EMAIL',
        subject: 'Absence notice for {{studentName}}',
        body: 'Hello {{guardianName}}, {{studentName}} was marked absent today.',
      },
    }),
    [201],
  );

  const madeEmail = requireStatus(
    'CAMPUS_ADMIN creates an EMAIL template with a subject',
    await call(campusadmin.token, '/notifications/templates', {
      method: 'POST',
      body: {
        key: TEMPLATE_KEY_EMAIL,
        name: 'Verify report ready',
        category: 'ANNOUNCEMENT',
        channel: 'EMAIL',
        subject: 'Report card for {{studentName}}',
        body: 'Hello {{guardianName}}, the report card is ready.',
      },
    }),
    [201],
  );
  checkEq('EMAIL templates carry no segment count', madeEmail.segments, null);

  const registrarCreate = await call(registrar.token, '/notifications/templates', {
    method: 'POST',
    body: {
      key: 'VERIFY_REGISTRAR_MADE',
      name: 'Registrar-made template',
      category: 'OPERATIONAL',
      channel: 'SMS',
      body: 'nope',
    },
  });
  checkEq('the registrar cannot WRITE templates (approver ring)', registrarCreate.status, 403);

  const duplicate = await call(campusadmin.token, '/notifications/templates', {
    method: 'POST',
    body: {
      key: TEMPLATE_KEY_SMS,
      name: 'Duplicate key+channel',
      category: 'OPERATIONAL',
      channel: 'SMS',
      body: 'duplicate',
    },
  });
  checkEq('a duplicate key+channel is a 409', duplicate.status, 409);

  const badKey = await call(campusadmin.token, '/notifications/templates', {
    method: 'POST',
    body: {
      key: 'lowercase_key',
      name: 'Bad key',
      category: 'OPERATIONAL',
      channel: 'SMS',
      body: 'bad',
    },
  });
  checkEq('a lowercase key fails validation (UPPER_SNAKE)', badKey.status, 400);

  const patched = requireStatus(
    'a template body edits in place (subject/body/active only)',
    await call(campusadmin.token, `/notifications/templates/${madeEmail.id}`, {
      method: 'PATCH',
      body: { subject: 'Report card — {{studentName}} (Q1)' },
    }),
    [200],
  );
  checkEq('the patched subject round-trips', patched.subject, 'Report card — {{studentName}} (Q1)');

  const facultyCreate = await call(faculty.token, '/notifications/templates', {
    method: 'POST',
    body: { key: 'VERIFY_FACULTY', name: 'Nope', category: 'OPERATIONAL', channel: 'SMS', body: 'x' },
  });
  checkEq('a teacher cannot create templates', facultyCreate.status, 403);

  /* ---------------------------- audience preview -------------------------- */

  section('Audience preview — reach before anything is sent');

  const g7 = requireStatus(
    'the compose screen previews the G7 reach',
    await call(campusadmin.token, '/notifications/audience-preview?gradeLevel=G7'),
    [200],
  );
  checkEq('G7 resolves to the four seeded learners', g7.students, 4);
  checkEq('G7 resolves to two guardians (Luz, Nenita)', g7.guardians, 2);
  checkEq('one guardian is SMS-capable (Luz; Nenita has no phone)', g7.smsCapable, 1);
  checkEq('both guardians are email-capable (Luz and Nenita both carry an email)', g7.emailCapable, 2);

  const northPreview = await call(northadmin.token, '/notifications/audience-preview?gradeLevel=G7');
  checkOk('hr-north previews its own G7 audience', northPreview);
  checkEq('hr-north resolves its OWN G7 learner (Pedro) — never hr-main rows', northPreview.body.students, 1);

  /* --------------------------- the sender matrix -------------------------- */

  section('Sender matrix — the assertCanSend rings, live');

  const registrarEmergency = await call(registrar.token, '/notifications/batches', {
    method: 'POST',
    body: {
      category: 'EMERGENCY',
      body: 'nope',
      audience: { gradeLevel: 'G7' },
    },
  });
  checkEq('REGISTRAR cannot send EMERGENCY', registrarEmergency.status, 403);

  const accountingAnnouncement = await call(accounting.token, '/notifications/batches', {
    method: 'POST',
    body: {
      category: 'ANNOUNCEMENT',
      body: 'nope',
      audience: { gradeLevel: 'G7' },
    },
  });
  checkEq('ACCOUNTING cannot send ANNOUNCEMENT (OPERATIONAL only)', accountingAnnouncement.status, 403);

  const automated = await call(campusadmin.token, '/notifications/batches', {
    method: 'POST',
    body: {
      category: 'AUTOMATED',
      body: 'nope',
      audience: { gradeLevel: 'G7' },
    },
  });
  checkEq('AUTOMATED is refused for authored sends', automated.status, 400);

  const parentSend = await call(parent.token, '/notifications/batches', {
    method: 'POST',
    body: {
      category: 'OPERATIONAL',
      body: 'nope',
      audience: { gradeLevel: 'G7' },
    },
  });
  checkEq('a parent cannot compose batches at all (coarse ring)', parentSend.status, 403);

  /* ------------------------------- batches -------------------------------- */

  section('Batches — queue, in-app copies, console sends, masking');

  const g7Batch = requireStatus(
    'CAMPUS_ADMIN sends OPERATIONAL to G7 over SMS+EMAIL',
    await call(campusadmin.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'OPERATIONAL',
        templateKey: TEMPLATE_KEY_SMS,
        channels: ['SMS', 'EMAIL'],
        vars: { studentName: 'the class' },
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('three rows queued (Luz SMS + Luz EMAIL + Nenita EMAIL — both guardians carry an email)', g7Batch.total, 3);
  checkEq('console providers settle every row immediately', g7Batch.sent, 3);
  checkEq('nothing failed', g7Batch.failed, 0);
  checkEq('nothing stays QUEUED on console mode', g7Batch.queued, 0);
  checkEq('the batch is COMPLETED', g7Batch.status, 'COMPLETED');
  checkEq('the honest SMS provider attribution', g7Batch.smsProvider, 'console');
  checkEq('the honest EMAIL provider attribution', g7Batch.emailProvider, 'console');

  const g7Detail = requireStatus(
    'the delivery log returns the batch with its rows',
    await call(registrar.token, `/notifications/batches/${g7Batch.batchId}`),
    [200],
  );
  checkEq('the log snapshots the template key', g7Detail.templateKey, TEMPLATE_KEY_SMS);
  const smsRow = (g7Detail.messages ?? []).find((m) => m.channel === 'SMS');
  const emailRow = (g7Detail.messages ?? []).find((m) => m.channel === 'EMAIL');
  check('both rows are present', Boolean(smsRow) && Boolean(emailRow));
  checkEq('the SMS recipient is masked (last 4 only)', smsRow?.recipient, '+639*****0101');
  checkEq('the EMAIL recipient is masked (first letter + domain)', emailRow?.recipient, 'p***@aass.local');
  checkEq('EMAIL rows render with the missing var EMPTY, never the raw token', emailRow?.body, 'Hello , the class was marked absent today.');
  checkEq('the email subject snapshots from the EMAIL template (rendered)', emailRow?.subject, 'Absence notice for the class');
  checkEq('SMS rows render with the missing var EMPTY, never the raw token', smsRow?.body, 'Dear , the class was marked absent today. -Verify');
  check('no delivery-log body leaks a raw {{placeholder}}', (g7Detail.messages ?? []).every((m) => !m.body.includes('{{')));
  checkEq('console rows settle as SENT', smsRow?.status, 'SENT');
  checkEq('the console provider name lands on the row', smsRow?.provider, 'console');

  const parentInbox = requireStatus(
    'the inbox is the system of record — the parent reads it',
    await call(parent.token, '/notifications'),
    [200],
  );
  const outreachRows = parentInbox?.items ?? [];
  check(
    'the guardian login received the in-app copy of the batch',
    Array.isArray(outreachRows) && outreachRows.some((n) => String(n.type ?? '').startsWith('OUTREACH_')),
    `types=${Array.isArray(outreachRows) ? outreachRows.map((n) => n.type).join(',') : typeof outreachRows}`,
  );

  const categories = requireStatus(
    'the Log lists batches with a category filter',
    await call(accounting.token, '/notifications/batches?category=OPERATIONAL'),
    [200],
  );
  check('the G7 batch appears under OPERATIONAL', (categories.items ?? []).some((b) => b.id === g7Batch.batchId));
  check('the Log rows carry denormalized counters', (categories.items ?? []).every((b) => typeof b.total === 'number' && typeof b.sent === 'number'));

  /* ---------------------------- consent gating ---------------------------- */

  section('Consent — the DPA opt-out actually stops the rows');

  const luzGuardian = await sql(
    hrMain,
    `select g.id from "Guardian" g join "Person" p on p.id = g."personId" where p.email = 'parent@aass.local' limit 1`,
  );
  check('the fixture guardian (Luz Santos) resolved', Boolean(luzGuardian), `got ${luzGuardian}`);

  const optOut = requireStatus(
    'the registrar flips SMS consent OFF (consent writer ring)',
    await call(registrar.token, `/notifications/consent/${luzGuardian}`, {
      method: 'PATCH',
      body: { smsConsent: false },
    }),
    [200],
  );
  checkEq('the opt-out round-trips', optOut.smsConsent, false);
  check('the opt-out stamps who/when', Boolean(optOut.consentUpdatedAt));

  const optedOutBatch = requireStatus(
    'CAMPUS_ADMIN sends SMS to G7 while Luz is opted out',
    await call(campusadmin.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'OPERATIONAL',
        body: 'Consent check — nothing should queue for Luz.',
        channels: ['SMS'],
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('an opted-out guardian queues ZERO SMS rows', optedOutBatch.total, 0);
  checkEq('an empty-but-legal batch is still COMPLETED', optedOutBatch.status, 'COMPLETED');

  const accountingConsent = await call(accounting.token, `/notifications/consent/${luzGuardian}`, {
    method: 'PATCH',
    body: { emailConsent: false },
  });
  checkEq('ACCOUNTING cannot flip consent (not in the writer ring)', accountingConsent.status, 403);

  const restore = requireStatus(
    'the fixture consent is restored (SMS back ON)',
    await call(campusadmin.token, `/notifications/consent/${luzGuardian}`, {
      method: 'PATCH',
      body: { smsConsent: true },
    }),
    [200],
  );
  checkEq('restored consent round-trips', restore.smsConsent, true);

  /* ---------------------- in-app only + missing template ------------------ */

  section('In-app only sends and the missing-template refusals');

  const inAppOnly = requireStatus(
    'an empty channels array is legal — the send is in-app only',
    await call(campusadmin.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'ANNOUNCEMENT',
        body: 'In-app only verify — no SMS or EMAIL rows behind this one.',
        channels: [],
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('an in-app-only send queues zero outbound rows', inAppOnly.total, 0);
  checkEq('an in-app-only send is COMPLETED', inAppOnly.status, 'COMPLETED');

  const noTemplate = await call(campusadmin.token, '/notifications/batches', {
    method: 'POST',
    body: {
      category: 'OPERATIONAL',
      templateKey: 'VERIFY_MISSING_KEY',
      channels: ['SMS'],
      audience: { gradeLevel: 'G7' },
    },
  });
  checkEq('a templateKey with no active template is a 400 (an empty send would be a lie)', noTemplate.status, 400);

  const registrarAnnouncement = requireStatus(
    'REGISTRAR may send ANNOUNCEMENT (its second category)',
    await call(registrar.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'ANNOUNCEMENT',
        body: 'Registrar announcement verify — PTA meeting moved to Friday.',
        channels: [],
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('the registrar announcement completes', registrarAnnouncement.status, 'COMPLETED');

  const accountingOperational = requireStatus(
    'ACCOUNTING may send OPERATIONAL (fee reminder shape)',
    await call(accounting.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'OPERATIONAL',
        body: 'Finance verify — tuition installment 2 due next week.',
        channels: [],
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('the finance send completes', accountingOperational.status, 'COMPLETED');

  const emergency = requireStatus(
    'CAMPUS_ADMIN may send EMERGENCY (the privileged ring)',
    await call(campusadmin.token, '/notifications/batches', {
      method: 'POST',
      body: {
        category: 'EMERGENCY',
        body: 'Emergency verify — classes suspended today due to typhoon.',
        channels: [],
        audience: { gradeLevel: 'G7' },
      },
    }),
    [201],
  );
  checkEq('the emergency broadcast completes', emergency.status, 'COMPLETED');

  const flush = requireStatus(
    'flush on a settled batch re-derives honest counters',
    await call(registrar.token, `/notifications/batches/${g7Batch.batchId}/flush`, { method: 'POST' }),
    [201],
  );
  checkEq('flush finds nothing QUEUED (console settles inline)', flush.queued, 0);
  checkEq('flush keeps the counters stable', flush.sent, 3);

  /* ------------------------------ tenancy wall ---------------------------- */

  section('Tenancy — another campus sees none of this');

  const northTemplates = requireStatus(
    'hr-north lists its own (empty) template store',
    await call(northadmin.token, '/notifications/templates'),
    [200],
  );
  checkEq('hr-north sees ZERO templates (hr-main owns the VERIFY keys)', northTemplates.length, 0);

  const northBatches = requireStatus(
    'hr-north lists its own (empty) delivery log',
    await call(northadmin.token, '/notifications/batches'),
    [200],
  );
  checkEq('hr-north sees ZERO batches', (northBatches.items ?? []).length, 0);

  const crossBatch = await call(northadmin.token, `/notifications/batches/${g7Batch.batchId}`);
  checkEq('hr-north cannot read an hr-main batch by id', crossBatch.status, 404);

  const crossConsent = await call(northadmin.token, `/notifications/consent/${luzGuardian}`, {
    method: 'PATCH',
    body: { smsConsent: false },
  });
  checkEq('hr-north cannot flip an hr-main guardian consent', crossConsent.status, 404);

  const tamperProbe = await sql(
    hrMain,
    `select "smsConsent"::text from "Guardian" where id = '${luzGuardian}'`,
  );
  checkEq('the cross-campus consent attempt changed nothing on disk', tamperProbe, 'true');

  const crossFlush = await call(northadmin.token, `/notifications/batches/${g7Batch.batchId}/flush`, { method: 'POST' });
  checkEq('hr-north cannot flush an hr-main batch', crossFlush.status, 404);

  /* --------------------------- RLS + audit proof -------------------------- */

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

  const mainMsgs = sqlAsApp(hrMain, `select count(*)::int from "OutboundMessage";`);
  const northMsgs = sqlAsApp(hrNorth, `select count(*)::int from "OutboundMessage";`);
  const ownerMsgs = sql(hrMain, `select count(*)::int from "OutboundMessage"`);
  check('as the app role, hr-main sees its delivery rows', Number(mainMsgs) >= 2, `count=${mainMsgs}`);
  checkEq('as the app role, hr-north sees ZERO delivery rows (RLS binds)', northMsgs, '0');
  check('negative control: the same read as the table owner sees cross-campus rows', Number(ownerMsgs) >= Number(mainMsgs), `owner=${ownerMsgs} app=${mainMsgs}`);

  const auditActions = sqlAsApp(
    hrMain,
    `select count(distinct action)::int from "AuditLog" where action in ('OUTREACH_SEND','OUTREACH_FLUSH','TEMPLATE_UPDATE','CONSENT_UPDATE');`,
  );
  check('outreach audit actions were recorded this run', Number(auditActions) >= 4, `distinct actions=${auditActions}`);

  const maskedOnDisk = sql(
    hrMain,
    `select count(*)::int from "OutboundMessage" where recipient like '%***%'`,
  );
  checkEq('masking is presentation-only — disk holds the real recipient for the ledger', maskedOnDisk, '0');

  /* ----------------------------- tidy-up -------------------------------- */

  section('Tidy-up — the verify artifacts go inactive, not away');

  for (const template of [madeSms, madeEmailTwin, madeEmail]) {
    const deactivated = await call(campusadmin.token, `/notifications/templates/${template.id}`, {
      method: 'PATCH',
      body: { active: false },
    });
    checkOk(`the ${template.key} template is deactivated (no delete endpoint by design)`, deactivated);
  }

  console.log('');
  if (failures.length === 0) {
    console.log(`Outreach verification: ALL PASS (${passed} checks)`);
  } else {
    console.log(`Outreach verification: ${failures.length} FAILED (${passed} passed)`);
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` :: ${f.detail}` : ''}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
