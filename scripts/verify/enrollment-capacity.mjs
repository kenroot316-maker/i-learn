#!/usr/bin/env node
/**
 * Enrollment capacity/concurrency API matrix. All fixture rows are synthetic
 * and written only to the disposable CI PostgreSQL database; cleanup runs in
 * finally. API requests execute with the normal aass_app role and tenant RLS.
 */
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const { Pool } = pg;
const API = (process.env.API_BASE ?? 'http://127.0.0.1:4000/v1').replace(/\/+$/, '');
const PASSWORD = 'ChangeMe_123';
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
  throw new Error('DATABASE_URL must point to the disposable PostgreSQL test database.');
}
const pool = new Pool({
  host: url.hostname,
  port: Number(url.port || 5432),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: decodeURIComponent(url.pathname.replace(/^\//, '')),
  max: 8,
});

let passed = 0;
const failures = [];
const sectionIds = [];
const studentIds = [];
const personIds = [];

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function detail(response) {
  const message = response.body?.message;
  return Array.isArray(message) ? message.join('; ') : message ?? response.raw ?? '';
}

async function request(token, campusId, path, { method = 'GET', body } = {}) {
  const headers = { 'x-tenant-id': campusId };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  let payload = null;
  try { payload = raw ? JSON.parse(raw) : null; } catch { payload = raw; }
  return { status: response.status, body: payload, raw };
}

async function makeSection(campusId, yearId, levelType, capacity) {
  const id = `capacity-section-${randomUUID()}`;
  await pool.query(
    `INSERT INTO public."Section"
      ("id", "campusId", "academicYearId", "name", "gradeLevel", "levelType", "capacity")
     VALUES ($1, $2, $3, $4, 'TEST', $5::"AcademicLevelType", $6)`,
    [id, campusId, yearId, `CAP-${randomUUID().slice(0, 10)}`, levelType, capacity],
  );
  sectionIds.push(id);
  return id;
}

async function makeStudents(campusId, count, label) {
  const ids = [];
  for (let i = 0; i < count; i += 1) {
    const personId = `capacity-person-${randomUUID()}`;
    const studentId = `capacity-student-${randomUUID()}`;
    await pool.query(
      'INSERT INTO public."Person" ("id", "firstName", "lastName") VALUES ($1, $2, $3)',
      [personId, `Capacity${label}`, `Fixture${i + 1}`],
    );
    await pool.query(
      'INSERT INTO public."Student" ("id", "personId", "campusId", "status") VALUES ($1, $2, $3, $4)',
      [studentId, personId, campusId, 'ACTIVE'],
    );
    personIds.push(personId);
    studentIds.push(studentId);
    ids.push(studentId);
  }
  return ids;
}

async function makeEnrollment(campusId, yearId, sectionId, studentId, status) {
  const id = `capacity-enrollment-${randomUUID()}`;
  await pool.query(
    `INSERT INTO public."Enrollment"
      ("id", "campusId", "studentId", "sectionId", "academicYearId", "status")
     VALUES ($1, $2, $3, $4, $5, $6::"EnrollmentStatus")`,
    [id, campusId, studentId, sectionId, yearId, status],
  );
  return id;
}

async function countEnrolled(sectionId) {
  const result = await pool.query(
    'SELECT count(*)::int AS count FROM public."Enrollment" WHERE "sectionId" = $1 AND "status" = $2::"EnrollmentStatus"',
    [sectionId, 'ENROLLED'],
  );
  return Number(result.rows[0].count);
}

async function waitForLockWaiters(minimum, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await pool.query(`
      SELECT count(*)::int AS count
      FROM pg_catalog.pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND state = 'active'
        AND wait_event_type = 'Lock'
    `);
    if (Number(result.rows[0].count) >= minimum) return true;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  return false;
}

async function main() {
  const role = await pool.query(`
    SELECT role.rolsuper AS is_superuser
    FROM pg_catalog.pg_roles AS role
    WHERE role.rolname = current_user
  `);
  if (!role.rows[0]?.is_superuser) {
    throw new Error('Fixture connection must be the disposable CI database superuser; the API still uses aass_app.');
  }

  const users = await pool.query(
    'SELECT "campusId", "role" FROM public."User" WHERE lower("email") = $1',
    ['registrar@aass.local'],
  );
  const registrar = users.rows[0];
  if (!registrar?.campusId || registrar.role !== 'REGISTRAR') {
    throw new Error('Seeded registrar@aass.local must be a campus-bound REGISTRAR.');
  }
  const login = await request(null, registrar.campusId, '/auth/login', {
    method: 'POST',
    body: { email: 'registrar@aass.local', password: PASSWORD },
  });
  if (login.status !== 200 || !login.body?.accessToken) {
    throw new Error(`Registrar fixture login failed: ${login.status} ${detail(login)}`);
  }
  const token = login.body.accessToken;

  const year = await pool.query(
    'SELECT "id" FROM public."AcademicYear" WHERE "campusId" = $1 ORDER BY "startsAt" DESC LIMIT 1',
    [registrar.campusId],
  );
  if (!year.rows[0]) throw new Error('Seeded registrar campus has no AcademicYear.');
  const yearId = year.rows[0].id;
  const sectionLevel = await pool.query(
    'SELECT "levelType"::text AS value FROM public."Section" WHERE "campusId" = $1 LIMIT 1',
    [registrar.campusId],
  );
  const levelType = sectionLevel.rows[0]?.value ?? 'JHS';

  // Capacity reduction and status reactivation must both fail closed.
  {
    const sectionId = await makeSection(registrar.campusId, yearId, levelType, 2);
    const [one, two, dropped] = await makeStudents(registrar.campusId, 3, 'Shrink');
    await makeEnrollment(registrar.campusId, yearId, sectionId, one, 'ENROLLED');
    await makeEnrollment(registrar.campusId, yearId, sectionId, two, 'ENROLLED');
    const droppedId = await makeEnrollment(registrar.campusId, yearId, sectionId, dropped, 'DROPPED');

    const shrink = await request(token, registrar.campusId, `/academic/sections/${sectionId}`, {
      method: 'PATCH', body: { capacity: 1 },
    });
    check('section capacity cannot be reduced below active enrollment count',
      shrink.status === 409, `expected 409, got ${shrink.status}: ${detail(shrink)}`);
    const storedCapacity = await pool.query(
      'SELECT "capacity" FROM public."Section" WHERE "id" = $1', [sectionId],
    );
    check('rejected capacity reduction leaves section unchanged',
      Number(storedCapacity.rows[0]?.capacity) === 2,
      `stored capacity is ${storedCapacity.rows[0]?.capacity}`);

    const reactivate = await request(token, registrar.campusId, `/enrollment/${droppedId}`, {
      method: 'PATCH', body: { status: 'ENROLLED' },
    });
    check('reactivating DROPPED enrollment rechecks available capacity',
      reactivate.status === 409, `expected 409, got ${reactivate.status}: ${detail(reactivate)}`);
    const state = await pool.query(
      'SELECT "status"::text AS value FROM public."Enrollment" WHERE "id" = $1', [droppedId],
    );
    check('failed reactivation leaves its status unchanged',
      state.rows[0]?.value === 'DROPPED', `stored status is ${state.rows[0]?.value}`);
  }

  // A held Section row lock forces both independent API transactions to queue.
  // After release, the shared helper must let only one consume the last seat.
  {
    const sectionId = await makeSection(registrar.campusId, yearId, levelType, 1);
    const [one, two] = await makeStudents(registrar.campusId, 2, 'Race');
    const lockClient = await pool.connect();
    let committed = false;
    try {
      await lockClient.query('BEGIN');
      await lockClient.query(
        'SELECT "id" FROM public."Section" WHERE "id" = $1 FOR UPDATE', [sectionId],
      );
      const pending = [
        request(token, registrar.campusId, '/enrollment', {
          method: 'POST', body: { studentId: one, sectionId },
        }),
        request(token, registrar.campusId, '/enrollment', {
          method: 'POST', body: { studentId: two, sectionId },
        }),
      ];
      const blocked = await waitForLockWaiters(2);
      check('two concurrent creates queue behind the same section lock', blocked,
        'both API transactions did not enter a database lock wait before release');
      await lockClient.query('COMMIT');
      committed = true;
      const responses = await Promise.allSettled(pending);
      const fulfilled = responses.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      const winners = fulfilled.filter((r) => r.status === 200 || r.status === 201).length;
      const conflicts = fulfilled.filter((r) => r.status === 409).length;
      const enrolled = await countEnrolled(sectionId);
      check('only one concurrent API create can consume the final seat',
        winners === 1 && conflicts === 1 && enrolled === 1,
        `statuses ${fulfilled.map((r) => r.status).join(',')}; count ${enrolled}`);
    } finally {
      if (!committed) await lockClient.query('ROLLBACK').catch(() => undefined);
      lockClient.release();
    }
  }

  // Reassignment uses the same section locks and rejects a destination that
  // is already full without changing the source roster.
  {
    const source = await makeSection(registrar.campusId, yearId, levelType, 1);
    const destination = await makeSection(registrar.campusId, yearId, levelType, 1);
    const [moving, occupying] = await makeStudents(registrar.campusId, 2, 'MoveFull');
    const movingEnrollment = await makeEnrollment(registrar.campusId, yearId, source, moving, 'ENROLLED');
    await makeEnrollment(registrar.campusId, yearId, destination, occupying, 'ENROLLED');

    const response = await request(token, registrar.campusId, `/enrollment/${movingEnrollment}`, {
      method: 'PATCH', body: { sectionId: destination },
    });
    const stored = await pool.query(
      'SELECT "sectionId", "status"::text AS status FROM public."Enrollment" WHERE "id" = $1',
      [movingEnrollment],
    );
    check('reassignment into a full destination section is rejected',
      response.status === 409,
      `expected 409, got ${response.status}: ${detail(response)}`);
    check('rejected reassignment preserves the original source enrollment',
      stored.rows[0]?.sectionId === source && stored.rows[0]?.status === 'ENROLLED' &&
        await countEnrolled(destination) === 1,
      `source=${stored.rows[0]?.sectionId}, status=${stored.rows[0]?.status}, destination count=${await countEnrolled(destination)}`);
  }

  // Two different source sections race to reassign their students into one
  // empty final seat. Both requests must queue on the common destination lock;
  // after one commits, the second must see the occupied seat and return 409.
  {
    const sourceOne = await makeSection(registrar.campusId, yearId, levelType, 1);
    const sourceTwo = await makeSection(registrar.campusId, yearId, levelType, 1);
    const destination = await makeSection(registrar.campusId, yearId, levelType, 1);
    const [one, two] = await makeStudents(registrar.campusId, 2, 'MoveRace');
    const enrollmentOne = await makeEnrollment(registrar.campusId, yearId, sourceOne, one, 'ENROLLED');
    const enrollmentTwo = await makeEnrollment(registrar.campusId, yearId, sourceTwo, two, 'ENROLLED');
    const lockClient = await pool.connect();
    let committed = false;
    try {
      await lockClient.query('BEGIN');
      await lockClient.query(
        'SELECT "id" FROM public."Section" WHERE "id" = $1 FOR UPDATE', [destination],
      );
      const pending = [
        request(token, registrar.campusId, `/enrollment/${enrollmentOne}`, {
          method: 'PATCH', body: { sectionId: destination },
        }),
        request(token, registrar.campusId, `/enrollment/${enrollmentTwo}`, {
          method: 'PATCH', body: { sectionId: destination },
        }),
      ];
      const blocked = await waitForLockWaiters(2);
      check('concurrent reassignments queue behind the common destination-section lock',
        blocked, 'both reassignment requests did not reach the shared database lock');
      await lockClient.query('COMMIT');
      committed = true;
      const settled = await Promise.allSettled(pending);
      const responses = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      const winners = responses.filter((r) => r.status === 200 || r.status === 201).length;
      const conflicts = responses.filter((r) => r.status === 409).length;
      const destinationCount = await countEnrolled(destination);
      const sourceCount = (await countEnrolled(sourceOne)) + (await countEnrolled(sourceTwo));
      check('only one concurrent reassignment can consume the final destination seat',
        winners === 1 && conflicts === 1 && destinationCount === 1 && sourceCount === 1,
        `statuses=${responses.map((r) => r.status).join(',')}, destination=${destinationCount}, sources=${sourceCount}`);
    } finally {
      if (!committed) await lockClient.query('ROLLBACK').catch(() => undefined);
      lockClient.release();
    }
  }

  // The normal batch path respects capacity; its explicit office override is
  // retained and remains a visibly separate, deliberate action.
  {
    const sectionId = await makeSection(registrar.campusId, yearId, levelType, 1);
    const students = await makeStudents(registrar.campusId, 2, 'Batch');
    const response = await request(token, registrar.campusId, '/enrollment/batch', {
      method: 'POST', body: { studentIds: students, sectionId },
    });
    const count = await countEnrolled(sectionId);
    check('normal batch enrollment stops at section capacity',
      [200, 201].includes(response.status) &&
        response.body?.created?.length === 1 &&
        response.body?.skipped?.length === 1 &&
        count === 1,
      `status ${response.status}, created ${response.body?.created?.length}, skipped ${response.body?.skipped?.length}, count ${count}`);

    const overrideSection = await makeSection(registrar.campusId, yearId, levelType, 1);
    const overrideStudents = await makeStudents(registrar.campusId, 2, 'Override');
    const override = await request(token, registrar.campusId, '/enrollment/batch', {
      method: 'POST',
      body: { studentIds: overrideStudents, sectionId: overrideSection, overrideCapacity: true },
    });
    const overrideCount = await countEnrolled(overrideSection);
    check('explicit office batch capacity override remains available',
      [200, 201].includes(override.status) &&
        override.body?.created?.length === 2 &&
        overrideCount === 2,
      `status ${override.status}, created ${override.body?.created?.length}, count ${overrideCount}`);
  }
}

try {
  await main();
} catch (error) {
  failures.push({
    name: 'fatal enrollment-capacity matrix error',
    detail: error instanceof Error ? error.message : String(error),
  });
  console.error(error);
} finally {
  try {
    if (studentIds.length) {
      await pool.query('DELETE FROM public."Enrollment" WHERE "studentId" = ANY($1::text[])', [studentIds]);
      await pool.query('DELETE FROM public."Student" WHERE "id" = ANY($1::text[])', [studentIds]);
    }
    if (personIds.length) {
      await pool.query('DELETE FROM public."Person" WHERE "id" = ANY($1::text[])', [personIds]);
    }
    if (sectionIds.length) {
      await pool.query('DELETE FROM public."Section" WHERE "id" = ANY($1::text[])', [sectionIds]);
    }
  } catch (error) {
    failures.push({
      name: 'cleanup of synthetic capacity fixtures',
      detail: error instanceof Error ? error.message : String(error),
    });
    console.error('Synthetic fixture cleanup failed:', error);
  }
  await pool.end();
}

console.log(`\nEnrollment capacity: ${passed} passed, ${failures.length} failed.`);
if (failures.length) {
  for (const failure of failures) console.error(`  - ${failure.name}: ${failure.detail}`);
  process.exitCode = 1;
}
