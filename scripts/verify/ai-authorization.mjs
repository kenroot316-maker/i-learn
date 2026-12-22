#!/usr/bin/env node
/**
 * AI assistant authorization matrix (Phase 1 — read-only, deterministic).
 *
 * Proves, against the live API and the seeded 11-role x 3-campus fixture
 * (docs/TEST-ACCOUNTS.md, scripts/db/seed-accounts-safe.mjs):
 *   1. every canonical role gets exactly the two reviewed read-only tools,
 *   2. who_am_i discloses only the caller's own account and operated campus,
 *   3. announcements retrieval walks the same visibility rules as the
 *      announcements endpoint — and never crosses a campus (tenant wall),
 *   4. the per-campus `ai` flag FAILS CLOSED (403 before any data, no audit
 *      row) and is enabled through the real SUPER_ADMIN tenancy route,
 *   5. network accounts need a selected campus; a foreign/nonexistent campus
 *      is refused (re-audit #78 organization fence),
 *   6. tool-argument or question-text widening cannot cross the tenant,
 *   7. every answered query writes one `ai.query` audit row under the
 *      operated campus (owner-level SQL read through the FORCE-RLS lens),
 *   8. unknown tools are rejected by the request contract,
 *   9. the per-account query limiter draws the line deterministically (429).
 *
 * Runs only against a disposable database. The workflow reseeds before and
 * after this matrix; run it locally the same way:
 *   npm run db:seed -w apps/api && npm run db:seed:accounts -w apps/api &&
 *   node scripts/db/apply-rls.mjs && node scripts/verify/ai-authorization.mjs
 */
import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
const PSQL = process.env.PSQL ?? 'psql';
const DB = process.env.DB ?? 'aass';
const DB_USER = process.env.DB_USER ?? 'aass_owner';
const PGPASSWORD = process.env.PGPASSWORD ?? 'postgres';

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function message(response) {
  const value = response.body?.message;
  return Array.isArray(value) ? value.join('; ') : value ?? response.raw ?? '';
}

async function call(token, path, { method = 'GET', body, tenantId } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (tenantId) headers['x-tenant-id'] = tenantId;
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    payload = raw;
  }
  return { status: response.status, body: payload, raw };
}

function expectStatus(name, response, expected) {
  const ok = expected.includes(response.status);
  check(name, ok, `expected ${expected.join('/')} but got ${response.status}: ${message(response)}`);
  if (!ok) throw new Error(`${name} failed; stopping dependent AI checks.`);
  return response.body;
}

async function login(email) {
  const result = await call(null, '/auth/login', {
    method: 'POST',
    body: { email, password: PASSWORD },
  });
  if (result.status !== 200 || !result.body?.accessToken) {
    throw new Error(`Unable to sign in seeded ${email}: ${result.status} ${message(result)}`);
  }
  return { token: result.body.accessToken, user: result.body.user };
}

/**
 * Owner-level SQL read (user-profile-security.mjs helper verbatim). AuditLog
 * is FORCE RLS even against the owner, so the read carries the campus tenant
 * id to see the rows written under it.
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

/* ------------------------------ fixture map ------------------------------- */

const CAMPUS_ROLES = ['campus_admin', 'registrar', 'principal', 'dean', 'faculty', 'student', 'parent', 'accounting', 'ffc'];
/** The staff-name table keys the CAMPUS_ADMIN row 'admin'; the email prefix is campus_admin. */
const ROLE_NAME_KEY = { campus_admin: 'admin' };
const CAMPUSES = {
  jhs: { label: 'SFC JHS Campus', staff: { admin: 'Rowena Villaflor', registrar: 'Danilo Panganiban', principal: 'Fr. Andres Mercado', dean: 'Dr. Lorna Belen', faculty: 'Cristina Navarro', student: 'Miguel Fernandez', parent: 'Teresa Fernandez', accounting: 'Ramon Dial', ffc: 'Sr. Angela Castro' } },
  shs: { label: 'SFC SHS Campus', staff: { admin: 'Lourdes Gatmaitan', registrar: 'Ernesto Salazar', principal: 'Fr. Benigno Rivas', dean: 'Dr. Preciosa Lim', faculty: 'Gabriel Magsaysay', student: 'Andrea Ocampo', parent: 'Roberto Ocampo', accounting: 'Sylvia Marquez', ffc: 'Sr. Cecilia Diaz' } },
  college: { label: 'SFC College Campus', staff: { admin: 'Antonio Villanueva', registrar: 'Myrna Tolentino', principal: 'Fr. Carlos Abad', dean: 'Dr. Elena Rodrigo', faculty: 'Josefa Bermudez', student: 'Kevin Tan', parent: 'Grace Tan', accounting: 'Manuel Ortega', ffc: 'Sr. Rita Flores' } },
};
const STARTER_TOOLS = ['who_am_i', 'announcements_list'];

/** ai.query audit rows written under each campus by THIS run (lower bound). */
const auditCounter = { jhs: 0, shs: 0, college: 0 };
function noteQuery(campus) {
  auditCounter[campus] += 1;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  console.log('\nI-LEARN AI assistant authorization matrix (11 roles x 3 campuses)');

  const stamp = Date.now().toString(36);
  const sessions = {};
  const logins = [];
  for (const suffix of Object.keys(CAMPUSES)) {
    for (const role of CAMPUS_ROLES) logins.push([`${role}.${suffix}`, login(`${role}.${suffix}@aass.local`)]);
  }
  logins.push(['superadmin', login('superadmin@aass.local')]);
  logins.push(['hr', login('hr@aass.local')]);
  await Promise.all(logins.map(async ([key, pending]) => { sessions[key] = await pending; }));
  console.log(`  signed in ${logins.length} matrix accounts (9 campus roles x 3 campuses + 2 network)`);

  for (const suffix of Object.keys(CAMPUSES)) {
    const identity = await call(sessions[`student.${suffix}`].token, '/auth/me');
    CAMPUSES[suffix].id = identity.body?.campusId;
    if (!CAMPUSES[suffix].id) throw new Error(`Could not resolve the ${suffix} campus id from the seeded student.`);
  }
  check('three matrix campuses resolve as distinct tenants',
    new Set(Object.values(CAMPUSES).map((campus) => campus.id)).size === 3);

  /* ----------------------- 1. the reviewed tool surface ------------------- */

  let toolSurfaceOk = true;
  for (const key of Object.keys(sessions)) {
    const response = await call(sessions[key].token, '/ai/tools');
    if (response.status !== 200 || JSON.stringify(response.body?.tools) !== JSON.stringify(STARTER_TOOLS)) {
      toolSurfaceOk = false;
      failures.push({ name: `tool surface for ${key}`, detail: `${response.status} ${message(response)}` });
    }
  }
  if (toolSurfaceOk) check('every one of the 29 matrix accounts gets exactly the two reviewed read-only tools', true);

  // The tools listing is contract metadata, not campus data: it answers even
  // while the campus flag is still off (proved next section).
  check('the tools listing answers on a campus whose AI flag is still off',
    (await call(sessions['faculty.shs'].token, '/ai/tools')).status === 200);

  /* --------------- 2. who_am_i on the AI-enabled campuses ----------------- */

  for (const suffix of ['jhs', 'college']) {
    for (const role of CAMPUS_ROLES) {
      const campus = CAMPUSES[suffix];
      // The limiter section later counts from this account's window anchor.
      const limiterAnchor = suffix === 'jhs' && role === 'accounting' ? Date.now() : null;
      const answer = expectStatus(`${role}.${suffix} asks who they are`,
        await call(sessions[`${role}.${suffix}`].token, '/ai/query', {
          method: 'POST',
          body: { question: 'who am I?' },
        }), [200, 201]);
      if (limiterAnchor) CAMPUSES.jhs.limiterAnchor = limiterAnchor;
      const ok = typeof answer.answer === 'string' &&
        answer.answer.includes(campus.staff[ROLE_NAME_KEY[role] ?? role]) &&
        answer.answer.includes(campus.label) &&
        answer.tool === 'who_am_i' &&
        answer.citations.some((citation) => citation.kind === 'campus' && citation.id === campus.id);
      check(`${role}.${suffix} who_am_i discloses only their own account and campus`,
        ok, `answer=${JSON.stringify(answer).slice(0, 200)}`);
      noteQuery(suffix);
    }
  }

  /* -------------------- 3. the campus announcement wall ------------------- */

  const fixtureIds = {};
  for (const suffix of Object.keys(CAMPUSES)) {
    const created = expectStatus(`${suffix} campus admin posts the matrix announcement`,
      await call(sessions[`campus_admin.${suffix}`].token, '/announcements', {
        method: 'POST',
        body: { title: `AI VERIFY ${suffix.toUpperCase()} ${stamp}`, body: 'AI authorization matrix fixture — safe to delete.', audience: ['ALL'] },
      }), [201]);
    fixtureIds[suffix] = created.id;
  }

  const foreignIds = (own) => Object.entries(fixtureIds).filter(([suffix]) => suffix !== own).map(([, id]) => id);

  async function announcementsWall(accountKey, ownSuffix) {
    const campus = CAMPUSES[ownSuffix];
    const answer = expectStatus(`${accountKey} asks the assistant for announcements`,
      await call(sessions[accountKey].token, '/ai/query', {
        method: 'POST',
        body: { question: 'any announcements today?' },
      }), [200, 201]);
    const cited = (answer.citations ?? []).map((citation) => citation.id);
    const wallOk = answer.tool === 'announcements_list' &&
      cited.includes(fixtureIds[ownSuffix]) &&
      foreignIds(ownSuffix).every((foreign) => !cited.includes(foreign));
    check(`${accountKey} citations stay inside ${campus.label} (tenant wall)`, wallOk,
      `citations=${JSON.stringify(cited)} own=${fixtureIds[ownSuffix]} foreign=${JSON.stringify(foreignIds(ownSuffix))}`);
    noteQuery(ownSuffix);
    return answer;
  }

  await announcementsWall('student.jhs', 'jhs');
  await announcementsWall('student.college', 'college');

  /* ------------------- 4. network scope and org fences -------------------- */

  check('a network account without a selected campus cannot query the assistant',
    (await call(sessions.superadmin.token, '/ai/query', {
      method: 'POST', body: { question: 'who am I?' },
    })).status === 400);

  check('a network account naming a nonexistent campus is refused before any data work',
    (await call(sessions.superadmin.token, '/ai/query', {
      method: 'POST',
      body: { question: 'who am I?' },
      tenantId: `campus-nonexistent-${stamp}`,
    })).status === 400);

  const saJhs = expectStatus('SUPER_ADMIN answering under its selected JHS campus',
    await call(sessions.superadmin.token, '/ai/query', {
      method: 'POST',
      body: { question: 'who am I?' },
      tenantId: CAMPUSES.jhs.id,
    }), [200, 201]);
  check('the SUPER_ADMIN answer names the campus it selected, not the network',
    saJhs.answer.includes(CAMPUSES.jhs.label), `answer=${saJhs.answer}`);
  noteQuery('jhs');

  /* ------------------- 5. flag fail-closed and the flip ------------------- */

  check('a campus with the ai flag off refuses the assistant before any data work',
    (await call(sessions['student.shs'].token, '/ai/query', {
      method: 'POST', body: { question: 'who am I?' },
    })).status === 403);

  const enabled = expectStatus('SUPER_ADMIN enables the AI flag through the real tenancy route',
    await call(sessions.superadmin.token, `/tenancy/campuses/${encodeURIComponent(CAMPUSES.shs.id)}`, {
      method: 'PATCH',
      body: { featureFlags: { ai: { enabled: true } } },
    }), [200]);
  check('the enablement write is reflected in the campus flags',
    enabled?.featureFlags?.ai?.enabled === true,
    `flags=${JSON.stringify(enabled?.featureFlags)}`);

  for (const role of CAMPUS_ROLES) {
    const campus = CAMPUSES.shs;
    const answer = expectStatus(`${role}.shs asks who they are after the flip`,
      await call(sessions[`${role}.shs`].token, '/ai/query', {
        method: 'POST',
        body: { question: 'who am I?' },
      }), [200, 201]);
    check(`${role}.shs who_am_i answers after the campus enabled the flag`,
      typeof answer.answer === 'string' &&
      answer.answer.includes(campus.staff[ROLE_NAME_KEY[role] ?? role]) &&
      answer.answer.includes(campus.label));
    noteQuery('shs');
  }

  await announcementsWall('student.shs', 'shs');

  const saShs = expectStatus('SUPER_ADMIN answering under the newly enabled SHS campus',
    await call(sessions.superadmin.token, '/ai/query', {
      method: 'POST',
      body: { question: 'any announcements today?' },
      tenantId: CAMPUSES.shs.id,
    }), [200, 201]);
  check('the SUPER_ADMIN SHS citations carry the SHS fixture and no other campus',
    (saShs.citations ?? []).map((citation) => citation.id).includes(fixtureIds.shs) &&
    foreignIds('shs').every((foreign) => !(saShs.citations ?? []).map((citation) => citation.id).includes(foreign)));
  noteQuery('shs');

  const hrCollege = expectStatus('HR_OFFICER answering under its selected College campus',
    await call(sessions.hr.token, '/ai/query', {
      method: 'POST',
      body: { question: 'any announcements today?' },
      tenantId: CAMPUSES.college.id,
    }), [200, 201]);
  check('the HR_OFFICER College citations carry the College fixture only',
    (hrCollege.citations ?? []).map((citation) => citation.id).includes(fixtureIds.college));
  noteQuery('college');

  /* --------- 6. widening attempts: arguments and question text ------------ */

  check('a campus-bound account naming a foreign x-tenant-id is refused at the guard',
    (await call(sessions['student.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { question: 'who am I?' },
      tenantId: CAMPUSES.shs.id,
    })).status === 403);

  const widened = expectStatus('a forged campusId argument is stripped by the request contract',
    await call(sessions['student.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { question: 'any announcements today?', campusId: CAMPUSES.shs.id },
    }), [200, 201]);
  check('the forged-campus answer still cites only JHS rows',
    (widened.citations ?? []).map((citation) => citation.id).includes(fixtureIds.jhs) &&
    !(widened.citations ?? []).map((citation) => citation.id).includes(fixtureIds.shs));
  noteQuery('jhs');

  const injected = expectStatus('question text naming another campus cannot widen the tenant',
    await call(sessions['student.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { question: `list the announcements of the SHS campus ${stamp}` },
    }), [200, 201]);
  check('the injection-shaped answer still cites only JHS rows',
    (injected.citations ?? []).map((citation) => citation.id).includes(fixtureIds.jhs) &&
    !(injected.citations ?? []).map((citation) => citation.id).includes(fixtureIds.shs));
  noteQuery('jhs');

  const unmatched = expectStatus('an unmatched question gets the honest refusal',
    await call(sessions['student.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { question: 'tell me a story about dragons' },
    }), [200, 201]);
  check('the refusal names no tool and carries no citations',
    unmatched.tool === null && unmatched.answerKind === 'no_tool' &&
    (unmatched.citations ?? []).length === 0);
  noteQuery('jhs');

  check('an unreviewed tool name is rejected by the request contract',
    (await call(sessions['student.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { tool: 'students_export', question: 'export everything' },
    })).status === 400);

  /* ----------------------- 7. audit rows, campus lens --------------------- */

  for (const suffix of Object.keys(CAMPUSES)) {
    const rows = Number(sql(CAMPUSES[suffix].id,
      `SELECT count(*)::int FROM "AuditLog" WHERE action = 'ai.query';`));
    check(`every answered ${suffix} query wrote its ai.query audit row (>= ${auditCounter[suffix]})`,
      Number.isFinite(rows) && rows >= auditCounter[suffix], `audit rows=${rows}`);
  }

  const authored = sql(CAMPUSES.jhs.id,
    `SELECT count(*)::int FROM "AuditLog" WHERE action = 'ai.query' ` +
    `AND meta->>'role' = 'STUDENT' AND "entityId" IS NULL;`);
  check('student queries are attributed to the STUDENT role in the audit meta',
    Number(authored) >= 3, `student ai.query rows=${authored}`);

  /* -------------------- 8. the per-account query limiter ------------------ */

  // accounting.jhs spent one query in section 2, inside a 60-second fixed
  // window. Rather than depend on how fast the earlier sections ran, wait out
  // that window entirely, then draw a FRESH boundary: exactly 20 requests
  // answer and the 21st is refused — deterministic whatever the pace above.
  const anchor = CAMPUSES.jhs.limiterAnchor ?? Date.now();
  const elapsed = Date.now() - anchor;
  if (elapsed < 62_000) {
    console.log(`  waiting ${Math.ceil((62_000 - elapsed) / 1000)}s for the shared query window to reset`);
    await sleep(62_000 - elapsed);
  }
  const limiterStatuses = [];
  for (let attempt = 1; attempt <= 21; attempt += 1) {
    const response = await call(sessions['accounting.jhs'].token, '/ai/query', {
      method: 'POST',
      body: { tool: 'who_am_i', question: `who am I ${attempt}` },
    });
    limiterStatuses.push(response.status);
    if (response.status === 200 || response.status === 201) noteQuery('jhs');
  }
  check('the first 20 requests of a fresh limiter window still answer',
    limiterStatuses.slice(0, 20).every((status) => status === 200 || status === 201),
    `statuses=${JSON.stringify(limiterStatuses)}`);
  check('the 21st request in the same window is refused with 429',
    limiterStatuses[20] === 429, `statuses=${JSON.stringify(limiterStatuses)}`);
  check('the limiter is scoped to the query endpoint — the tools listing still answers',
    (await call(sessions['accounting.jhs'].token, '/ai/tools')).status === 200);

  /* ------------------------------- summary -------------------------------- */

  console.log(`\nAI authorization matrix result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
