#!/usr/bin/env node
/**
 * Account administration, profile privacy and session-generation matrix.
 *
 * Runs only against GitHub Actions' disposable PostgreSQL database with seeded
 * synthetic accounts. It creates one throwaway user and changes only seed data
 * in the ephemeral fixture; the workflow reseeds after this matrix.
 */
import { execFileSync } from 'node:child_process';

const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
// Owner-level SQL read (same env block the other verify matrices use; CI sets
// PSQL/DB_USER explicitly — see .github/workflows/ci.yml).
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

async function call(token, path, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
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
  if (!ok) throw new Error(`${name} failed; stopping dependent account/profile checks.`);
  return response.body;
}

async function login(username, password = PASSWORD) {
  const result = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password },
  });
  if (result.status !== 200 || !result.body?.accessToken) {
    throw new Error(`Unable to sign in seeded ${username}: ${result.status} ${message(result)}`);
  }
  return { token: result.body.accessToken, user: result.body.user };
}

async function currentUser(token) {
  return expectStatus('authenticated account resolves its current identity',
    await call(token, '/auth/me'), [200]);
}

/**
 * Owner-level SQL read, the materials.mjs helper verbatim. "AuditLog" is FORCE
 * ROW LEVEL SECURITY'd even against the owner, so the read carries the admin's
 * tenant id to see the rows written under that campus. `-q` keeps the SET
 * command tag out of the captured value; the last line is taken defensively.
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

async function main() {
  console.log('\nI-LEARN account administration, profile privacy and session matrix');

  const [superadmin, campusAdmin, northAdmin, registrar, faculty, maria, juan, pedro] =
    await Promise.all([
      login('superadmin'),
      login('campusadmin'),
      login('northadmin'),
      login('registrar'),
      login('faculty'),
      login('maria'),
      login('juan'),
      login('pedro'),
    ]);

  const [networkIdentity, mainIdentity, northIdentity, mariaIdentity, juanIdentity, pedroIdentity] =
    await Promise.all([
      currentUser(superadmin.token),
      currentUser(campusAdmin.token),
      currentUser(northAdmin.token),
      currentUser(maria.token),
      currentUser(juan.token),
      currentUser(pedro.token),
    ]);

  check('seeded test administrators resolve to separate campuses',
    Boolean(mainIdentity.campusId && northIdentity.campusId &&
      mainIdentity.campusId !== northIdentity.campusId));
  check('network super administrator is not pinned to a campus',
    networkIdentity.role === 'SUPER_ADMIN' && networkIdentity.campusId === null);

  /* -------------------------- directory tenant scope ------------------------ */

  const networkDirectory = expectStatus('SUPER_ADMIN can read the network user directory',
    await call(superadmin.token, '/users'), [200]);
  check('network directory contains both campus administrators',
    networkDirectory.some((row) => row.id === mainIdentity.sub) &&
    networkDirectory.some((row) => row.id === northIdentity.sub));

  const mainDirectory = expectStatus('Main Campus administrator can read a user directory',
    await call(campusAdmin.token, '/users'), [200]);
  check('campus administrator sees only users attached to its own campus',
    mainDirectory.length > 0 &&
    mainDirectory.every((row) => row.campusId === mainIdentity.campusId) &&
    !mainDirectory.some((row) => row.id === northIdentity.sub));

  const forgedFilter = expectStatus('campus directory remains scoped when a foreign campusId filter is supplied',
    await call(campusAdmin.token, `/users?campusId=${encodeURIComponent(northIdentity.campusId)}`), [200]);
  check('foreign campus filter cannot widen a campus administrator directory',
    forgedFilter.length > 0 &&
    forgedFilter.every((row) => row.campusId === mainIdentity.campusId));

  const northDirectory = expectStatus('North Campus administrator can read its own directory',
    await call(northAdmin.token, '/users'), [200]);
  check('North Campus directory excludes Main Campus accounts',
    northDirectory.length > 0 &&
    northDirectory.every((row) => row.campusId === northIdentity.campusId) &&
    !northDirectory.some((row) => row.id === mainIdentity.sub));

  check('ordinary faculty cannot list user accounts',
    (await call(faculty.token, '/users')).status === 403);

  /* ------------------------------ role controls ------------------------------ */

  const campusCannotCreateNetworkRole = await call(campusAdmin.token, '/users', {
    method: 'POST',
    body: {
      email: `ci-forbidden-network-${Date.now()}@example.test`,
      name: 'CI Forbidden Network User',
      role: 'SUPER_ADMIN',
    },
  });
  check('campus administrator cannot create a network-level account',
    campusCannotCreateNetworkRole.status === 403);

  const campusCannotResetNetwork = await call(campusAdmin.token,
    `/users/${encodeURIComponent(networkIdentity.sub)}/password`, {
      method: 'PATCH',
      body: {},
    });
  check('campus administrator cannot reset a network administrator password',
    campusCannotResetNetwork.status === 403);

  const campusCannotResetOwn = await call(campusAdmin.token,
    `/users/${encodeURIComponent(mainIdentity.sub)}/password`, {
      method: 'PATCH',
      body: {},
    });
  check('administrator cannot use the admin reset route on its own account',
    campusCannotResetOwn.status === 403);

  const campusCannotDeactivateSelf = await call(campusAdmin.token,
    `/users/${encodeURIComponent(mainIdentity.sub)}`, {
      method: 'PATCH',
      body: { active: false },
    });
  check('administrator cannot deactivate its own account',
    campusCannotDeactivateSelf.status === 403);

  const campusCannotChangeOwnRole = await call(campusAdmin.token,
    `/users/${encodeURIComponent(mainIdentity.sub)}`, {
      method: 'PATCH',
      body: { role: 'REGISTRAR' },
    });
  check('administrator cannot change its own role',
    campusCannotChangeOwnRole.status === 403);

  const campusCannotEditForeignUser = await call(campusAdmin.token,
    `/users/${encodeURIComponent(northIdentity.sub)}`, {
      method: 'PATCH',
      body: { name: 'Cross-campus modification must fail' },
    });
  check('campus administrator cannot edit a user from another campus',
    campusCannotEditForeignUser.status === 403);

  const campusCannotResetForeignUser = await call(campusAdmin.token,
    `/users/${encodeURIComponent(northIdentity.sub)}/password`, {
      method: 'PATCH',
      body: {},
    });
  check('campus administrator cannot reset a foreign-campus account',
    campusCannotResetForeignUser.status === 403);

  /* ----------------------- one-time account provisioning --------------------- */

  const unique = Date.now().toString(36);
  const email = `ci.account.${unique}@example.test`;
  const created = expectStatus('campus administrator can provision a campus-scoped faculty account',
    await call(campusAdmin.token, '/users', {
      method: 'POST',
      body: {
        email: `  ${email.toUpperCase()}  `,
        name: 'CI Session Matrix Account',
        role: 'FACULTY',
        // A forged campus is ignored: the caller's own campus is authoritative.
        campusId: northIdentity.campusId,
      },
    }), [201]);

  check('created user is normalized, campus-bound and receives a one-time generated password',
    created.email === email &&
    created.role === 'FACULTY' &&
    created.campusId === mainIdentity.campusId &&
    typeof created.generatedPassword === 'string' &&
    created.generatedPassword.length >= 12);

  const createdId = created.id;
  const initialPassword = created.generatedPassword;
  if (!createdId || !initialPassword) {
    throw new Error('The new CI account was not returned with its one-time generated credential.');
  }

  const listedCreated = expectStatus('newly provisioned account appears in its campus directory',
    await call(campusAdmin.token, `/users?q=${encodeURIComponent(email)}`), [200]);
  const listedRow = listedCreated.find((row) => row.id === createdId);
  check('directory output never exposes the generated password or password hash',
    Boolean(listedRow) &&
    !Object.prototype.hasOwnProperty.call(listedRow, 'generatedPassword') &&
    !Object.prototype.hasOwnProperty.call(listedRow, 'passwordHash'));

  const initialSession = await loginWithEmail(email, initialPassword);
  const initialProfile = currentUser(initialSession.token);
  const initialUser = await initialProfile;
  check('newly provisioned user can sign in using the one-time credential',
    initialUser.sub === createdId && initialUser.role === 'FACULTY' &&
    initialUser.campusId === mainIdentity.campusId);

  const reset = expectStatus('campus administrator can issue a new one-time password',
    await call(campusAdmin.token, `/users/${encodeURIComponent(createdId)}/password`, {
      method: 'PATCH',
      body: {},
    }), [200]);
  check('password reset returns a generated credential only once',
    typeof reset.generatedPassword === 'string' &&
    reset.generatedPassword.length >= 12);

  const resetPassword = reset.generatedPassword;
  if (!resetPassword) throw new Error('Password reset did not return its one-time credential.');

  check('password reset invalidates the account’s old JWT',
    (await call(initialSession.token, '/auth/me')).status === 401);

  const oldPasswordLogin = await call(null, '/auth/login', {
    method: 'POST',
    body: { email, password: initialPassword },
  });
  check('password reset prevents the old password from authenticating',
    oldPasswordLogin.status === 401);

  const resetSession = await loginWithEmail(email, resetPassword);
  const resetIdentity = await currentUser(resetSession.token);
  check('newly generated password authenticates the reset account',
    resetIdentity.sub === createdId && resetIdentity.role === 'FACULTY');

  /* ----------------------- permanent deactivation epoch ---------------------- */

  expectStatus('campus administrator can deactivate its provisioned test account',
    await call(campusAdmin.token, `/users/${encodeURIComponent(createdId)}`, {
      method: 'PATCH',
      body: { active: false },
    }), [200]);

  check('deactivation immediately rejects the account’s existing JWT',
    (await call(resetSession.token, '/auth/me')).status === 401);

  expectStatus('campus administrator can reactivate its provisioned test account',
    await call(campusAdmin.token, `/users/${encodeURIComponent(createdId)}`, {
      method: 'PATCH',
      body: { active: true },
    }), [200]);

  check('reactivation does not resurrect the JWT issued before deactivation',
    (await call(resetSession.token, '/auth/me')).status === 401);

  const reactivatedSession = await loginWithEmail(email, resetPassword);
  const reactivatedIdentity = await currentUser(reactivatedSession.token);
  check('reactivated account can obtain a fresh token at its new session generation',
    reactivatedIdentity.sub === createdId && reactivatedIdentity.role === 'FACULTY');

  /* ----------------------------- role revocation ----------------------------- */

  expectStatus('campus administrator can change the test account role',
    await call(campusAdmin.token, `/users/${encodeURIComponent(createdId)}`, {
      method: 'PATCH',
      body: { role: 'ACCOUNTING' },
    }), [200]);

  check('role change invalidates the token issued under the previous role',
    (await call(reactivatedSession.token, '/auth/me')).status === 401);

  const changedRoleSession = await loginWithEmail(email, resetPassword);
  const changedRoleIdentity = await currentUser(changedRoleSession.token);
  check('fresh sign-in receives the updated ACCOUNTING role',
    changedRoleIdentity.sub === createdId && changedRoleIdentity.role === 'ACCOUNTING');

  /* --------------------------- profile self-service ------------------------- */

  const mariaProfile = expectStatus('Maria can read her own profile',
    await call(maria.token, '/profiles/me'), [200]);
  const juanProfile = expectStatus('Juan can read his own profile',
    await call(juan.token, '/profiles/me'), [200]);
  const pedroProfile = expectStatus('North Campus student can read his own profile',
    await call(pedro.token, '/profiles/me'), [200]);

  check('student profile links resolve person records on their own campus',
    Boolean(mariaProfile.personId && juanProfile.personId && pedroProfile.personId));

  const selfEdit = expectStatus('student can update their own contact details',
    await call(maria.token, '/profiles/me', {
      method: 'PATCH',
      body: {
        email: `maria-ci-${unique}@example.test`,
        phone: '09170000001',
        address: 'CI profile privacy test address',
      },
    }), [200]);

  check('self-service edit changes contact fields without changing official identity',
    selfEdit.contact?.email === `maria-ci-${unique}@example.test` &&
    selfEdit.contact?.phone === '09170000001' &&
    selfEdit.contact?.address === 'CI profile privacy test address' &&
    selfEdit.official?.firstName === mariaProfile.official?.firstName &&
    selfEdit.official?.lastName === mariaProfile.official?.lastName);

  const selfOfficialAttempt = expectStatus('self-service endpoint safely ignores registrar-only fields',
    await call(maria.token, '/profiles/me', {
      method: 'PATCH',
      body: {
        firstName: 'CI UNAUTHORIZED FIRST NAME',
        lastName: 'CI UNAUTHORIZED LAST NAME',
        sex: mariaProfile.official?.sex === 'MALE' ? 'FEMALE' : 'MALE',
        lrn: 'CI-UNAUTHORIZED-LRN',
      },
    }), [200]);

  check('student cannot change official name, sex or LRN through self-service',
    selfOfficialAttempt.official?.firstName === mariaProfile.official?.firstName &&
    selfOfficialAttempt.official?.lastName === mariaProfile.official?.lastName &&
    selfOfficialAttempt.official?.sex === mariaProfile.official?.sex &&
    selfOfficialAttempt.official?.lrn === mariaProfile.official?.lrn);

  const mariaLoginAgain = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: 'maria@aass.local', password: PASSWORD },
  });
  check('contact-email edit does not change Maria’s login credential',
    mariaLoginAgain.status === 200 && Boolean(mariaLoginAgain.body?.accessToken));

  /* ------------------------- registrar official identity -------------------- */

  const mariaOfficial = expectStatus('registrar can inspect a campus student official profile',
    await call(registrar.token, `/profiles/${encodeURIComponent(mariaProfile.personId)}`), [200]);
  const juanOfficial = expectStatus('registrar can inspect a second student official profile',
    await call(registrar.token, `/profiles/${encodeURIComponent(juanProfile.personId)}`), [200]);

  check('registrar profile view identifies the official identity and learner record',
    mariaOfficial.official?.firstName === 'Maria' &&
    mariaOfficial.official?.lastName === 'Santos' &&
    Boolean(mariaOfficial.official?.lrn));

  const officialEdit = expectStatus('registrar can correct a student official middle name',
    await call(registrar.token, `/profiles/${encodeURIComponent(mariaProfile.personId)}`, {
      method: 'PATCH',
      body: { middleName: 'CI Verified' },
    }), [200]);
  check('registrar official edit persists the corrected identity field',
    officialEdit.official?.middleName === 'CI Verified');

  const duplicateLrn = await call(registrar.token,
    `/profiles/${encodeURIComponent(mariaProfile.personId)}`, {
      method: 'PATCH',
      body: { lrn: juanOfficial.official?.lrn },
    });
  check('registrar cannot assign an LRN already used by another learner',
    duplicateLrn.status === 409);

  check('faculty cannot patch the registrar-managed official identity block',
    (await call(faculty.token, `/profiles/${encodeURIComponent(mariaProfile.personId)}`, {
      method: 'PATCH',
      body: { firstName: 'Unauthorized Faculty Edit' },
    })).status === 403);

  check('student cannot patch another official profile',
    (await call(maria.token, `/profiles/${encodeURIComponent(juanProfile.personId)}`, {
      method: 'PATCH',
      body: { firstName: 'Unauthorized Student Edit' },
    })).status === 403);

  expectStatus('faculty can read a learner profile within the same campus',
    await call(faculty.token, `/profiles/${encodeURIComponent(mariaProfile.personId)}`), [200]);

  check('Main Campus administrator cannot read a North Campus student profile',
    (await call(campusAdmin.token, `/profiles/${encodeURIComponent(pedroProfile.personId)}`)).status === 404);

  /* ------------ self-service password change (re-audit #78 item 4) ----------- */

  // Deliberately the LAST thing this matrix does: rotating the campusadmin
  // password changes the authVersion fingerprint, so every token issued above
  // (used by the earlier sections) would 401 from here on.
  const selfPasswordToken = campusAdmin.token;

  const wrongCurrent = await call(selfPasswordToken, '/auth/password', {
    method: 'PATCH',
    body: { currentPassword: 'WrongCurrent_9', newPassword: 'ReAudit_2026_Pw!' },
  });
  check('self-service password change rejects a wrong current password',
    wrongCurrent.status === 401, `status=${wrongCurrent.status}`);

  const rotated = await call(selfPasswordToken, '/auth/password', {
    method: 'PATCH',
    body: { currentPassword: PASSWORD, newPassword: 'ReAudit_2026_Pw!' },
  });
  check('self-service password change accepts the correct current password',
    rotated.status === 200 || rotated.status === 201, `status=${rotated.status}`);

  const passwordAuditRows = sql(mainIdentity.campusId,
    `SELECT count(*)::int FROM "AuditLog" WHERE action = 'user.password_changed' ` +
    `AND "entityId" = '${mainIdentity.sub}' AND meta->>'method' = 'self-service';`);
  check('self-service password change wrote its self-service audit row',
    Number(passwordAuditRows) >= 1, `audit rows=${passwordAuditRows}`);

  check('self-service password change invalidates the token issued before the rotation',
    (await call(selfPasswordToken, '/auth/me')).status === 401);

  // PATCH /auth/password returns { success: true } and never a token, so the
  // only way back in is a fresh sign-in with the new credential.
  const rotatedSession = await loginWithEmail('campusadmin@aass.local', 'ReAudit_2026_Pw!');

  // Finish with a SECOND rotation: re-auth with the rotated credential proves
  // the endpoint still requires the current password, and every rotation keeps
  // invalidating prior tokens. (Restoring the seeded ChangeMe_123 via the API
  // is deliberately impossible — explicitPasswordError rejects the known
  // default — and the workflow reseeds after this matrix anyway.)
  const rotatedAgain = await call(rotatedSession.token, '/auth/password', {
    method: 'PATCH',
    body: { currentPassword: 'ReAudit_2026_Pw!', newPassword: 'ReAudit_2026_Pw2!' },
  });
  check('re-auth with the rotated credential allows a second rotation',
    rotatedAgain.status === 200 || rotatedAgain.status === 201, `status=${rotatedAgain.status}: ${message(rotatedAgain)}`);

  check('the second rotation invalidates the token that performed it',
    (await call(rotatedSession.token, '/auth/me')).status === 401, 'expected 401');

  const restoredIdentity = await currentUser(
    (await loginWithEmail('campusadmin@aass.local', 'ReAudit_2026_Pw2!')).token);
  check('fresh sign-in with the second credential resolves the same administrator',
    restoredIdentity.sub === mainIdentity.sub && restoredIdentity.role === mainIdentity.role);

  console.log(`\nAccount/profile security integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

async function loginWithEmail(email, password) {
  const response = await call(null, '/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (response.status !== 200 || !response.body?.accessToken) {
    throw new Error(`Unable to sign in CI-provisioned account: ${response.status} ${message(response)}`);
  }
  return { token: response.body.accessToken };
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
