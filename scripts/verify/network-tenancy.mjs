#!/usr/bin/env node
/**
 * Network console and multi-organization tenancy integration matrix.
 *
 * Runs against disposable PostgreSQL in GitHub Actions. It creates one
 * synthetic organization and campus to prove organization-scoped network
 * summaries and campus-management role boundaries. No production tenants,
 * settings or data are used.
 */
const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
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
  check(name, ok, `expected ${expected.join('/')} but received ${response.status}: ${message(response)}`);
  if (!ok) throw new Error(`${name} failed; stopping dependent network/tenancy checks.`);
  return response.body;
}

async function login(username) {
  const response = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (response.status !== 200 || !response.body?.accessToken) {
    throw new Error(`Unable to authenticate seeded ${username}: ${response.status} ${message(response)}`);
  }
  return { token: response.body.accessToken, user: response.body.user };
}

function sum(rows, key) {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

async function main() {
  console.log('\nI-LEARN network summary and multi-organization tenancy matrix');

  const [superadmin, hr, campusAdmin, northAdmin, maria] = await Promise.all([
    login('superadmin'),
    login('hr'),
    login('campusadmin'),
    login('northadmin'),
    login('maria'),
  ]);

  /* ------------------------------ network view ------------------------------ */

  const superSummary = expectStatus('SUPER_ADMIN can open the network-wide summary',
    await call(superadmin.token, '/network/summary'), [200]);
  const hrSummary = expectStatus('HR_OFFICER can open the organization network summary',
    await call(hr.token, '/network/summary'), [200]);

  const expectedSlugs = ['hr-main', 'hr-north'];
  const actualSlugs = (superSummary.campuses ?? []).map((row) => row.slug).sort();
  check('network summary contains both seeded campuses in the caller organization',
    expectedSlugs.every((slug) => actualSlugs.includes(slug)) &&
    actualSlugs.length === expectedSlugs.length,
    JSON.stringify(actualSlugs));
  check('HR and SUPER_ADMIN receive the same organization-scoped campus set',
    (hrSummary.campuses ?? []).map((row) => row.slug).sort().join(',') ===
    actualSlugs.join(','));

  const rows = superSummary.campuses ?? [];
  const totals = superSummary.totals ?? {};
  check('network totals recompute enrolled learners from campus totals',
    totals.enrolled === sum(rows, 'enrolled'));
  check('network totals recompute seat capacity from campus totals',
    totals.capacity === sum(rows, 'capacity'));
  check('network totals recompute assessed amount from campus totals',
    Number(totals.assessedTotal) === Number(sum(rows, 'assessedTotal').toFixed(2)));
  check('network totals recompute confirmed collections from campus totals',
    Number(totals.collectedTotal) === Number(sum(rows, 'collectedTotal').toFixed(2)));
  check('network totals add attendance marks and at-risk learner counts',
    totals.attendanceMarks === sum(rows, 'attendanceMarks') &&
    totals.atRiskCount === sum(rows, 'atRiskCount'));
  check('network dashboard exposes only aggregate campus metrics, not learner identities',
    rows.every((row) =>
      !Object.prototype.hasOwnProperty.call(row, 'students') &&
      !Object.prototype.hasOwnProperty.call(row, 'learners') &&
      !Object.prototype.hasOwnProperty.call(row, 'studentIds')));

  check('CAMPUS_ADMIN cannot read the network-wide dashboard',
    (await call(campusAdmin.token, '/network/summary')).status === 403);
  check('North Campus administrator cannot read the network-wide dashboard',
    (await call(northAdmin.token, '/network/summary')).status === 403);
  check('student account cannot read the network-wide dashboard',
    (await call(maria.token, '/network/summary')).status === 403);

  /* ---------------------------- organization CRUD --------------------------- */

  const unique = Date.now().toString(36);
  const organizationName = `CI Network Isolation ${unique}`;
  const organizationSlug = `ci-network-${unique}`;
  const organization = expectStatus('SUPER_ADMIN can create a separate organization',
    await call(superadmin.token, '/tenancy/organizations', {
      method: 'POST',
      body: { name: organizationName, slug: organizationSlug },
    }), [201]);
  check('new organization receives its own stable id and requested slug',
    typeof organization.id === 'string' &&
    organization.slug === organizationSlug &&
    organization.name === organizationName);

  const invalidOrganizationEmail = `ci-invalid-org-${unique}@aass.local`;
  check('SUPER_ADMIN cannot create a network account with a nonexistent organization',
    (await call(superadmin.token, '/users', {
      method: 'POST',
      body: {
        email: invalidOrganizationEmail,
        name: 'CI Invalid Organization HR',
        role: 'HR_OFFICER',
        organizationId: `missing-org-${unique}`,
        password: 'InvalidOrg-Password-2026!',
      },
    })).status === 404);
  const invalidOrgLookup = expectStatus('SUPER_ADMIN can verify invalid-organization account was not created',
    await call(superadmin.token, `/users?q=${encodeURIComponent(invalidOrganizationEmail)}`), [200]);
  check('invalid-organization account creation leaves no user record',
    !invalidOrgLookup.some((row) => row.email === invalidOrganizationEmail));

  const organizations = expectStatus('SUPER_ADMIN can list organizations',
    await call(superadmin.token, '/tenancy/organizations'), [200]);
  check('organization directory includes the new synthetic organization',
    organizations.some((row) => row.id === organization.id));

  check('HR_OFFICER cannot create an organization',
    (await call(hr.token, '/tenancy/organizations', {
      method: 'POST',
      body: { name: 'CI Forbidden Org', slug: `ci-forbidden-${unique}` },
    })).status === 403);
  check('CAMPUS_ADMIN cannot list network organizations',
    (await call(campusAdmin.token, '/tenancy/organizations')).status === 403);

  /* -------------------------------- campus CRUD ----------------------------- */

  const campusSlug = `ci-campus-${unique}`;
  const campus = expectStatus('SUPER_ADMIN can create a campus inside the new organization',
    await call(superadmin.token, '/tenancy/campuses', {
      method: 'POST',
      body: {
        organizationId: organization.id,
        name: 'CI Secondary Campus',
        slug: campusSlug,
        levelTypes: ['JHS', 'SHS'],
        faithFormationEnabled: false,
      },
    }), [201]);

  check('created campus is linked to the requested organization with its level types and feature gate',
    typeof campus.id === 'string' &&
    campus.organizationId === organization.id &&
    campus.slug === campusSlug &&
    campus.levelTypes.includes('JHS') &&
    campus.levelTypes.includes('SHS') &&
    campus.faithFormationEnabled === false);

  const seededHrRows = expectStatus('SUPER_ADMIN can resolve the seeded HR account for organization reassignment',
    await call(superadmin.token, '/users?q=hr@aass.local'), [200]);
  const seededHr = seededHrRows.find((row) => row.email === 'hr@aass.local');
  const originalHrOrganizationId = seededHr?.organizationId;
  check('seeded HR account has an explicit organization assignment',
    typeof originalHrOrganizationId === 'string' && originalHrOrganizationId.length > 0);
  if (seededHr?.id && originalHrOrganizationId) {
    const movedHr = expectStatus('SUPER_ADMIN can reassign an existing HR account to another organization',
      await call(superadmin.token, `/users/${encodeURIComponent(seededHr.id)}`, {
        method: 'PATCH',
        body: { organizationId: organization.id },
      }), [200]);
    check('network account update returns the new organization assignment',
      movedHr.organizationId === organization.id);
    const movedHrSummary = expectStatus('existing HR account summary follows its newly assigned organization',
      await call(hr.token, '/network/summary'), [200]);
    check('existing HR account immediately sees only the newly assigned organization',
      (movedHrSummary.campuses ?? []).map((row) => row.slug).join(',') === campusSlug);
    const restoredHr = expectStatus('SUPER_ADMIN can restore the HR account to its original organization',
      await call(superadmin.token, `/users/${encodeURIComponent(seededHr.id)}`, {
        method: 'PATCH',
        body: { organizationId: originalHrOrganizationId },
      }), [200]);
    check('restored HR account retains its original organization assignment',
      restoredHr.organizationId === originalHrOrganizationId);
  }

  const isolatedHrEmail = `ci-hr-${unique}@aass.local`;
  expectStatus('SUPER_ADMIN can create an HR account assigned to a selected organization',
    await call(superadmin.token, '/users', {
      method: 'POST',
      body: {
        email: isolatedHrEmail,
        name: 'CI Isolated Organization HR',
        role: 'HR_OFFICER',
        organizationId: organization.id,
        password: 'IsolatedHr-Password-2026!',
      },
    }), [201]);
  const isolatedHrLogin = expectStatus('New HR account can authenticate',
    await call(null, '/auth/login', {
      method: 'POST',
      body: { email: isolatedHrEmail, password: 'IsolatedHr-Password-2026!' },
    }), [200]);
  const isolatedHrToken = isolatedHrLogin.accessToken;
  const isolatedHrRows = expectStatus('SUPER_ADMIN can inspect the newly created network account',
    await call(superadmin.token, `/users?q=${encodeURIComponent(isolatedHrEmail)}`), [200]);
  const isolatedHrId = isolatedHrRows.find((row) => row.email === isolatedHrEmail)?.id;
  check('created HR account response records the selected organization',
    isolatedHrRows.find((row) => row.email === isolatedHrEmail)?.organizationId === organization.id);
  check('SUPER_ADMIN cannot reassign a network account to a nonexistent organization',
    typeof isolatedHrId === 'string' && (await call(superadmin.token, `/users/${encodeURIComponent(isolatedHrId)}`, {
      method: 'PATCH',
      body: { organizationId: `missing-org-update-${unique}` },
    })).status === 404);
  const afterInvalidReassignment = expectStatus('network account remains readable after invalid reassignment',
    await call(superadmin.token, `/users?q=${encodeURIComponent(isolatedHrEmail)}`), [200]);
  check('invalid organization reassignment does not change the account organization',
    afterInvalidReassignment.find((row) => row.email === isolatedHrEmail)?.organizationId === organization.id);
  const isolatedHrSummary = expectStatus('New HR account can open its assigned organization summary',
    await call(isolatedHrToken, '/network/summary'), [200]);
  check('new HR account sees only the campus in its explicitly assigned organization',
    (isolatedHrSummary.campuses ?? []).map((row) => row.slug).join(',') === campusSlug);
  const isolatedHrUsers = expectStatus('New HR account can open its assigned organization user directory',
    await call(isolatedHrToken, '/users'), [200]);
  check('new HR account does not inherit the creator Super Admin organization',
    !isolatedHrUsers.some((row) => row.email === 'hr@aass.local'));

  const demotedNetworkAccount = expectStatus('SUPER_ADMIN can convert the test network account to a campus role',
    await call(superadmin.token, `/users/${encodeURIComponent(isolatedHrId ?? '')}`, {
      method: 'PATCH',
      body: { role: 'FACULTY', campusId: campus.id },
    }), [200]);
  check('demoting a network account clears its old organization assignment',
    demotedNetworkAccount.organizationId === null &&
    demotedNetworkAccount.campusId === campus.id);
  const hrUsersAfterDemotion = expectStatus('HR user directory remains available after a network account is demoted',
    await call(hr.token, '/users'), [200]);
  check('HR loses visibility of the demoted account when its new campus is in another organization',
    !hrUsersAfterDemotion.some((row) => row.email === isolatedHrEmail));

  const foreignUserEmail = `ci-foreign-${unique}@aass.local`;
  expectStatus('SUPER_ADMIN can create a test staff account in the separate organization',
    await call(superadmin.token, '/users', {
      method: 'POST',
      body: {
        email: foreignUserEmail,
        name: 'CI Foreign Organization Faculty',
        role: 'FACULTY',
        campusId: campus.id,
      },
    }), [201]);

  const hrUsers = expectStatus('HR_OFFICER can list users in its organization',
    await call(hr.token, '/users'), [200]);
  check('HR user directory excludes staff assigned to another organization',
    !hrUsers.some((row) => row.email === foreignUserEmail));

  check('HR cannot filter the user directory by a foreign organization campus',
    (await call(hr.token, `/users?campusId=${encodeURIComponent(campus.id)}`)).status === 403);

  const foreignUserRows = expectStatus('SUPER_ADMIN can resolve the foreign test account',
    await call(superadmin.token, `/users?q=ci-foreign-${unique}`), [200]);
  const foreignUserId = foreignUserRows.find((row) => row.email === foreignUserEmail)?.id;
  check('HR cannot reset a password for a user in another organization',
    typeof foreignUserId === 'string' && (await call(hr.token, `/users/${encodeURIComponent(foreignUserId)}/password`, {
      method: 'PATCH',
      body: { newPassword: 'AnotherSecurePass123!' },
    })).status === 403);

  const hrSearch = expectStatus('HR user directory search remains available',
    await call(hr.token, '/users?q=hr'), [200]);
  check('HR search does not widen results beyond the caller organization',
    !hrSearch.some((row) => row.email === foreignUserEmail));

  const campusList = expectStatus('SUPER_ADMIN can list campus configuration records',
    await call(superadmin.token, '/tenancy/campuses'), [200]);
  check('campus directory includes the new campus and both seeded campuses',
    [campusSlug, 'hr-main', 'hr-north'].every((slug) =>
      campusList.some((row) => row.slug === slug)));

  const hrCampusList = expectStatus('HR_OFFICER can list campuses in its organization',
    await call(hr.token, '/tenancy/campuses'), [200]);
  check('HR campus directory excludes campuses in a different organization',
    !hrCampusList.some((row) => row.slug === campusSlug));

  check('HR_OFFICER cannot inspect detail counts for a campus in another organization',
    (await call(hr.token,
      `/tenancy/campuses/${encodeURIComponent(campus.id)}`)).status === 403);

  const detail = expectStatus('SUPER_ADMIN can open the new campus detail and live counts',
    await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(campus.id)}`), [200]);
  check('new campus detail returns zero live counts rather than borrowing another tenant’s counts',
    detail.counts?.students === 0 &&
    detail.counts?.academicYears === 0 &&
    detail.counts?.sections === 0 &&
    detail.counts?.users === 0);

  const mainDetail = expectStatus('Main Campus administrator can open its own campus detail',
    await call(campusAdmin.token, `/tenancy/campuses/${encodeURIComponent(campusAdmin.user.campusId)}`), [200]);
  check('own-campus detail counts are present',
    Number.isInteger(mainDetail.counts?.students) &&
    Number.isInteger(mainDetail.counts?.academicYears) &&
    Number.isInteger(mainDetail.counts?.sections));

  check('Main Campus administrator cannot view North Campus counts',
    (await call(campusAdmin.token,
      `/tenancy/campuses/${encodeURIComponent(northAdmin.user.campusId)}`)).status === 403);
  check('Main Campus administrator cannot view another organization campus counts',
    (await call(campusAdmin.token,
      `/tenancy/campuses/${encodeURIComponent(campus.id)}`)).status === 403);

  check('HR_OFFICER may inspect a campus detail as a network-level role',
    (await call(hr.token,
      `/tenancy/campuses/${encodeURIComponent(northAdmin.user.campusId)}`)).status === 200);

  check('CAMPUS_ADMIN cannot create a campus',
    (await call(campusAdmin.token, '/tenancy/campuses', {
      method: 'POST',
      body: {
        organizationId: organization.id,
        name: 'Forbidden Campus',
        slug: `ci-forbidden-campus-${unique}`,
      },
    })).status === 403);

  check('HR_OFFICER cannot create a campus',
    (await call(hr.token, '/tenancy/campuses', {
      method: 'POST',
      body: {
        organizationId: organization.id,
        name: 'Forbidden HR Campus',
        slug: `ci-forbidden-hr-${unique}`,
      },
    })).status === 403);

  /* --------------------------- feature configuration ------------------------ */

  const updated = expectStatus('SUPER_ADMIN can update campus feature configuration',
    await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(campus.id)}`, {
      method: 'PATCH',
      body: {
        name: 'CI Secondary Campus — Updated',
        faithFormationEnabled: true,
        levelTypes: ['JHS'],
        featureFlags: { elections: { enabled: true, tier: 'STANDARD' } },
      },
    }), [200]);

  check('campus update persists the name, level types, Faith gate and feature flags',
    updated.name === 'CI Secondary Campus — Updated' &&
    updated.faithFormationEnabled === true &&
    updated.levelTypes.length === 1 &&
    updated.levelTypes[0] === 'JHS' &&
    updated.featureFlags?.elections?.enabled === true);

  const updatedDetail = expectStatus('updated campus configuration is visible in campus detail',
    await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(campus.id)}`), [200]);
  check('detail reflects the updated campus configuration',
    updatedDetail.name === updated.name &&
    updatedDetail.faithFormationEnabled === true &&
    updatedDetail.levelTypes.length === 1);

  check('CAMPUS_ADMIN cannot change another campus feature configuration',
    (await call(campusAdmin.token, `/tenancy/campuses/${encodeURIComponent(campus.id)}`, {
      method: 'PATCH',
      body: { faithFormationEnabled: true },
    })).status === 403);

  check('HR_OFFICER cannot change campus feature configuration',
    (await call(hr.token, `/tenancy/campuses/${encodeURIComponent(campus.id)}`, {
      method: 'PATCH',
      body: { name: 'Unauthorized HR Change' },
    })).status === 403);

  /* ----------------------- organization-bound summary ----------------------- */

  const afterForeignOrg = expectStatus('network summary remains available after creating another organization',
    await call(superadmin.token, '/network/summary'), [200]);
  const afterSlugs = (afterForeignOrg.campuses ?? []).map((row) => row.slug).sort();
  check('Super Admin network summary excludes the separately created organization campus',
    afterSlugs.join(',') === expectedSlugs.join(',') &&
    !afterSlugs.includes(campusSlug),
    JSON.stringify(afterSlugs));

  const afterForeignHr = expectStatus('HR organization summary remains available after the foreign organization is created',
    await call(hr.token, '/network/summary'), [200]);
  check('HR summary is not widened by another organization campus',
    (afterForeignHr.campuses ?? []).map((row) => row.slug).sort().join(',') === expectedSlugs.join(','));

  check('SUPER_ADMIN cannot request audit rows for a campus in another organization',
    (await call(superadmin.token, `/audit?campusId=${encodeURIComponent(campus.id)}`)).status === 403);
  check('HR_OFFICER cannot export audit rows for a campus in another organization',
    (await call(hr.token, `/audit/export?campusId=${encodeURIComponent(campus.id)}`)).status === 403);

  console.log(`\nNetwork/tenancy integration result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
