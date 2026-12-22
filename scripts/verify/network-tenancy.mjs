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
  // Fence semantics, not enumeration: the organization may legitimately carry
  // more campuses (the 11x3 test-account matrix adds sfc-* to the same org),
  // so this asserts the caller's own-org pair is present; the foreign-org
  // exclusion is the load-bearing fence proof and is asserted separately below.
  check('network summary contains both seeded campuses in the caller organization',
    expectedSlugs.every((slug) => actualSlugs.includes(slug)),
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

  const campusList = expectStatus('SUPER_ADMIN can list campus configuration records',
    await call(superadmin.token, '/tenancy/campuses'), [200]);
  check('campus directory includes the new campus and both seeded campuses',
    [campusSlug, 'hr-main', 'hr-north'].every((slug) =>
      campusList.some((row) => row.slug === slug)));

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

  /* --------------- organization rename + flags copy (item #10) -------------- */

  const renamedOrg = expectStatus('SUPER_ADMIN can rename an organization (PATCH organizations/:id)',
    await call(superadmin.token, `/tenancy/organizations/${encodeURIComponent(organization.id)}`, {
      method: 'PATCH',
      body: { name: `CI Network Isolation — Renamed ${unique}` },
    }), [200]);
  check('organization rename persists and keeps the slug untouched',
    renamedOrg.name === `CI Network Isolation — Renamed ${unique}` &&
    renamedOrg.slug === organizationSlug);

  check('CAMPUS_ADMIN cannot rename an organization',
    (await call(campusAdmin.token, `/tenancy/organizations/${encodeURIComponent(organization.id)}`, {
      method: 'PATCH',
      body: { name: 'Forbidden Org Rename' },
    })).status === 403);
  check('renaming a missing organization answers 404',
    (await call(superadmin.token, '/tenancy/organizations/ci-no-such-org', {
      method: 'PATCH',
      body: { name: 'Nothing' },
    })).status === 404);

  // A second campus in the SAME synthetic organization — the same-org pair
  // the N5 copy needs, so the seeded campuses' flags are never mutated.
  const copyTarget = expectStatus('SUPER_ADMIN can create the same-org copy target',
    await call(superadmin.token, '/tenancy/campuses', {
      method: 'POST',
      body: {
        organizationId: organization.id,
        name: 'CI Copy Target Campus',
        slug: `ci-copy-target-${unique}`,
        levelTypes: ['JHS'],
        faithFormationEnabled: false,
      },
    }), [201]);

  const copied = expectStatus('SUPER_ADMIN can copy feature flags between same-organization campuses',
    await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(copyTarget.id)}/flags/copy`, {
      method: 'POST',
      body: { fromCampusId: campus.id },
    }), [201]);
  // The copy SOURCE is the campus as the PATCH left it (`updated.featureFlags`
  // — the create response's flags are null and stale). Both sides have been
  // through the same jsonb round-trip, so key order matches byte for byte.
  check('flags copy REPLACES the target flags verbatim with the source set (never merge)',
    JSON.stringify(copied.featureFlags) === JSON.stringify(updated.featureFlags ?? null) &&
    copied.featureFlags?.elections?.enabled === true,
    `target=${JSON.stringify(copied.featureFlags)} source=${JSON.stringify(updated.featureFlags)}`);

  // hr-main belongs to the seeded organization, the copy target does not —
  // the copy must be refused so configuration cannot leak between orgs.
  const hrMainCampus = campusList.find((row) => row.slug === 'hr-main');
  check('cross-organization flag copies are refused (400, configuration must not leak)',
    (await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(copyTarget.id)}/flags/copy`, {
      method: 'POST',
      body: { fromCampusId: hrMainCampus.id },
    })).status === 400);

  check('copying from a missing source campus answers 404',
    (await call(superadmin.token, `/tenancy/campuses/${encodeURIComponent(copyTarget.id)}/flags/copy`, {
      method: 'POST',
      body: { fromCampusId: 'ci-no-such-campus' },
    })).status === 404);

  check('CAMPUS_ADMIN cannot copy feature flags',
    (await call(campusAdmin.token, `/tenancy/campuses/${encodeURIComponent(copyTarget.id)}/flags/copy`, {
      method: 'POST',
      body: { fromCampusId: campus.id },
    })).status === 403);

  const renameAudit = expectStatus('the audit trail carries the organization rename',
    await call(superadmin.token,
      `/audit?action=${encodeURIComponent('organization.renamed')}&limit=50`), [200]);
  check('organization.renamed audit row references the renamed org with the before/after pair',
    (renameAudit.items ?? renameAudit ?? []).some((row) =>
      row.action === 'organization.renamed' &&
      row.entityId === organization.id &&
      row.meta?.before?.name === organizationName &&
      row.meta?.after?.name === renamedOrg.name));

  const copyAudit = expectStatus('the audit trail carries the flags copy',
    await call(superadmin.token,
      `/audit?action=${encodeURIComponent('campus.flags.copied')}&limit=50`), [200]);
  check('campus.flags.copied audit row carries both campus ids',
    (copyAudit.items ?? copyAudit ?? []).some((row) =>
      row.action === 'campus.flags.copied' &&
      row.entityId === copyTarget.id &&
      row.meta?.fromCampusId === campus.id &&
      row.meta?.toCampusId === copyTarget.id));

  /* ----------------------- organization-bound summary ----------------------- */

  const afterForeignOrg = expectStatus('network summary remains available after creating another organization',
    await call(superadmin.token, '/network/summary'), [200]);
  const afterSlugs = (afterForeignOrg.campuses ?? []).map((row) => row.slug).sort();
  // Same fence semantics as above: own-org campuses present, and — the actual
  // point — the separately created organization's campus never appears.
  check('Super Admin network summary excludes the separately created organization campus',
    expectedSlugs.every((slug) => afterSlugs.includes(slug)) &&
    !afterSlugs.includes(campusSlug),
    JSON.stringify(afterSlugs));

  const afterForeignHr = expectStatus('HR organization summary remains available after the foreign organization is created',
    await call(hr.token, '/network/summary'), [200]);
  const hrAfterSlugs = (afterForeignHr.campuses ?? []).map((row) => row.slug).sort();
  check('HR summary is not widened by another organization campus',
    expectedSlugs.every((slug) => hrAfterSlugs.includes(slug)) &&
    !hrAfterSlugs.includes(campusSlug),
    JSON.stringify(hrAfterSlugs));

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
