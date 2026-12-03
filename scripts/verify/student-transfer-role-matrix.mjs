#!/usr/bin/env node
import pg from 'pg';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = process.env.AASS_PASSWORD;
if (!PASSWORD) throw new Error('AASS_PASSWORD must be provided by the CI environment.');
const failures = [];
let passed = 0;

const identities = [
  { username: 'superadmin', role: 'SUPER_ADMIN' },
  { username: 'campusadmin', role: 'CAMPUS_ADMIN' },
  { username: 'registrar', role: 'REGISTRAR' },
  { username: 'principal', role: 'PRINCIPAL' },
  { username: 'dean', role: 'DEAN' },
  { username: 'faculty', role: 'FACULTY' },
  { username: 'juan', role: 'STUDENT' },
  { username: 'parent', role: 'PARENT' },
  { username: 'accounting', role: 'ACCOUNTING' },
  { username: 'ffc', role: 'FFC' },
  { username: 'hr', role: 'HR_OFFICER' },
];

const loginBatches = [
  identities.slice(0, 5),
  identities.slice(5, 10),
  identities.slice(10),
];

const officeChecks = [
  { name: 'destination directory', method: 'GET', path: '/student-transfers/destinations' },
  { name: 'office ledger', method: 'GET', path: '/student-transfers' },
  { name: 'office detail', method: 'GET', path: () => `/student-transfers/${cryptoRandomId()}` },
];

const forbiddenOfficeActions = [
  { name: 'destination directory', method: 'GET', path: '/student-transfers/destinations' },
  { name: 'office ledger', method: 'GET', path: '/student-transfers' },
  { name: 'office detail', method: 'GET', path: () => `/student-transfers/${cryptoRandomId()}` },
  { name: 'create request', method: 'POST', path: '/student-transfers', body: {} },
  { name: 'source release', method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/source-release`, body: {} },
  { name: 'destination acceptance', method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/accept`, body: {} },
  { name: 'destination rejection', method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/reject`, body: {} },
  { name: 'participant cancellation', method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/cancel`, body: {} },
];

const parentOnlyActions = [
  { name: 'guardian consent inbox', method: 'GET', path: '/student-transfers/guardian-pending' },
  { name: 'guardian consent detail', method: 'GET', path: () => `/student-transfers/${cryptoRandomId()}/guardian-view` },
  { name: 'guardian acknowledgement', method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/guardian-acknowledge`, body: {} },
];

function cryptoRandomId() {
  return globalThis.crypto.randomUUID();
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function responseMessage(body, raw) {
  const message = body?.message;
  return Array.isArray(message) ? message.join('; ') : message ?? raw ?? '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function login(identity) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `${identity.username}@aass.local`,
      password: PASSWORD,
    }),
  });
  const raw = await response.text();
  let body;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }

  if (response.status !== 200 || !body?.accessToken) {
    throw new Error(
      `login failed for ${identity.username}: HTTP ${response.status} ${responseMessage(body, raw)}`,
    );
  }
  if (body.user?.role !== identity.role) {
    throw new Error(
      `seeded ${identity.username} has role ${body.user?.role}; expected ${identity.role}`,
    );
  }
  console.log(`  AUTH  ${identity.role} identity verified`);
  return { ...identity, token: body.accessToken };
}

async function request(identity, campusId, action) {
  const path = typeof action.path === 'function' ? action.path() : action.path;
  const headers = {
    Authorization: `Bearer ${identity.token}`,
    'x-tenant-id': campusId,
  };
  if (action.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
    method: action.method,
    headers,
    body: action.body === undefined ? undefined : JSON.stringify(action.body),
  });
  const raw = await response.text();
  let body;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
  return { status: response.status, body, raw, path };
}

async function expectStatus(identity, campusId, action, expected, label) {
  const result = await request(identity, campusId, action);
  check(
    `${identity.role} ${label}`,
    result.status === expected,
    `expected HTTP ${expected}, got ${result.status}: ${responseMessage(result.body, result.raw)}`,
  );
}

async function main() {
  const database = new pg.Client({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    database: process.env.PGDATABASE ?? process.env.DB ?? 'ilearn_test',
    user: process.env.PGUSER ?? process.env.DB_USER ?? 'postgres',
    password: process.env.PGPASSWORD ?? 'postgres',
    application_name: 'ilearn-student-transfer-role-matrix-ci',
  });

  let campusId;
  try {
    await database.connect();
    const result = await database.query(
      'SELECT id FROM public."Campus" WHERE slug = $1 LIMIT 1',
      ['hr-main'],
    );
    campusId = result.rows[0]?.id;
    if (!campusId) throw new Error('The synthetic hr-main campus fixture is missing.');
  } finally {
    await database.end().catch(() => undefined);
  }

  console.log('\nI-LEARN student-transfer 11-role authorization matrix');
  console.log('All requests target the synthetic hr-main tenant; mutation routes must be rejected before service execution.');

  const sessions = new Map();
  for (let index = 0; index < loginBatches.length; index += 1) {
    const batch = loginBatches[index];
    const authenticated = await Promise.all(batch.map(login));
    for (const identity of authenticated) sessions.set(identity.username, identity);
    if (index < loginBatches.length - 1) {
      console.log('  WAIT  allowing the shared per-IP login throttle to reset');
      await sleep(65_000);
    }
  }

  const officeRoles = new Set(['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR']);
  for (const username of ['superadmin', 'campusadmin', 'registrar']) {
    const identity = sessions.get(username);
    for (const action of officeChecks) {
      const expected = action.name === 'office detail' ? 404 : 200;
      await expectStatus(identity, campusId, action, expected, `may access ${action.name}`);
    }
  }

  for (const identity of sessions.values()) {
    if (identity.role === 'PARENT') continue;
    for (const action of parentOnlyActions) {
      await expectStatus(
        identity,
        campusId,
        action,
        403,
        'is denied ' + action.name,
      );
    }
  }

  for (const identity of sessions.values()) {
    if (officeRoles.has(identity.role)) continue;

    for (const action of forbiddenOfficeActions) {
      await expectStatus(
        identity,
        campusId,
        action,
        403,
        `is denied ${action.name}`,
      );
    }

    if (identity.role === 'PARENT') {
      await expectStatus(
        identity,
        campusId,
        { method: 'GET', path: '/student-transfers/guardian-pending' },
        200,
        'may access the parent-only consent inbox',
      );
      await expectStatus(
        identity,
        campusId,
        { method: 'GET', path: () => `/student-transfers/${cryptoRandomId()}/guardian-view` },
        404,
        'may reach the parent consent detail route without exposing a nonexistent transfer',
      );
      await expectStatus(
        identity,
        campusId,
        { method: 'POST', path: () => `/student-transfers/${cryptoRandomId()}/guardian-acknowledge`, body: {} },
        404,
        'may reach guardian acknowledgement without exposing a nonexistent transfer',
      );
    }
  }

  console.log(`\nStudent-transfer role matrix: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(`  - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
