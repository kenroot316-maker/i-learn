#!/usr/bin/env node
/**
 * Seed-backed authorization, tenant and academic-level matrix.
 *
 * Runs only against the disposable PostgreSQL service in GitHub CI, after
 * schema push, synthetic seed, non-owner RLS role setup and API startup.
 */
const API = process.env.API_BASE ?? 'http://127.0.0.1:4000/v1';
const PASSWORD = 'ChangeMe_123';
const failures = [];
let passed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function explain(result) {
  const value = result.body?.message;
  return Array.isArray(value) ? value.join('; ') : value ?? result.raw ?? '';
}

async function call(token, path, { tenantId, method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['x-tenant-id'] = tenantId;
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

async function login(username, expectedRole) {
  const result = await call(null, '/auth/login', {
    method: 'POST',
    body: { email: `${username}@aass.local`, password: PASSWORD },
  });
  if (result.status !== 200 || !result.body?.accessToken) {
    throw new Error(`Unable to authenticate seeded ${username}: ${result.status} ${explain(result)}`);
  }
  if (result.body.user?.role !== expectedRole) {
    throw new Error(`Seeded identity ${username} has role ${result.body.user?.role}, expected ${expectedRole}.`);
  }
  return { token: result.body.accessToken, user: result.body.user };
}

function query(values) {
  return new URLSearchParams(values).toString();
}

async function main() {
  console.log('\nI-LEARN 11-role authorization, campus isolation and academic-level matrix');

  const identitySpecs = [
    ['SUPER_ADMIN', 'superadmin'],
    ['CAMPUS_ADMIN', 'campusadmin'],
    ['REGISTRAR', 'registrar'],
    ['PRINCIPAL', 'principal'],
    ['DEAN', 'dean'],
    ['FACULTY', 'faculty'],
    ['STUDENT', 'maria'],
    ['PARENT', 'parent'],
    ['ACCOUNTING', 'accounting'],
    ['FFC', 'ffc'],
    ['HR_OFFICER', 'hr'],
  ];
  const identities = {};
  for (const [role, username] of identitySpecs) {
    identities[role] = await login(username, role);
    check(`${role} authenticates as its own isolated QA role`, identities[role].user.role === role);
  }

  const mainCampusId = identities.CAMPUS_ADMIN.user.campusId;
  const [northAdmin] = await Promise.all([login('northadmin', 'CAMPUS_ADMIN')]);
  const northCampusId = northAdmin.user.campusId;
  if (!mainCampusId || !northCampusId || mainCampusId === northCampusId) {
    throw new Error('Seed must provide two distinct campus-bound administrator identities.');
  }

  // Every signed-in role resolves only the campus already bound to its verified
  // tenant context. Network-scoped roles explicitly select Main Campus; campus
  // roles cannot use this endpoint to switch to North Campus.
  for (const [role] of identitySpecs) {
    const networkScoped = role === 'SUPER_ADMIN' || role === 'HR_OFFICER';
    const expectedCampusId = identities[role].user.campusId ?? mainCampusId;
    const currentCampus = await call(identities[role].token, '/tenancy/my-campus', {
      tenantId: networkScoped ? mainCampusId : undefined,
    });
    check(
      `${role} resolves only its authenticated current campus`,
      currentCampus.status === 200 && currentCampus.body?.id === expectedCampusId,
      `expected campus ${expectedCampusId}, received HTTP ${currentCampus.status}: ${explain(currentCampus)}`,
    );
  }
  const switchedOwnCampus = await call(identities.REGISTRAR.token, '/tenancy/my-campus', {
    tenantId: northCampusId,
  });
  check(
    'REGISTRAR cannot switch my-campus to North Campus',
    switchedOwnCampus.status === 403,
    `expected HTTP 403, received ${switchedOwnCampus.status}: ${explain(switchedOwnCampus)}`,
  );

  const roleMatrix = [
    { name: 'Finance office overview', path: '/finance/overview', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'ACCOUNTING'] },
    { name: 'Faith Formation overview', path: '/faith/overview', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'FFC'] },
    { name: 'Network overview', path: '/network/summary', allowed: ['SUPER_ADMIN', 'HR_OFFICER'], network: true },
    { name: 'Academic year directory', path: '/academic/years', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY'] },
    { name: 'Admissions intake windows', path: '/admissions/windows', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN'] },
    { name: 'Enrollment register', path: '/enrollment', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN'] },
    { name: 'Student directory', path: '/students', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY', 'ACCOUNTING'] },
    { name: 'Governance audit', path: '/audit', allowed: ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'HR_OFFICER', 'PRINCIPAL'] },
    { name: 'Student private portal', path: '/portal/me', allowed: ['STUDENT'] },
    { name: 'Parent linked-children portal', path: '/portal/children', allowed: ['PARENT'] },
    { name: 'Parent excuse-letter history', path: '/excuses/mine', allowed: ['PARENT'] },
  ];

  for (const policy of roleMatrix) {
    for (const [role] of identitySpecs) {
      const expected = policy.allowed.includes(role) ? 200 : 403;
      const tenantId = policy.network
        ? undefined
        : (role === 'SUPER_ADMIN' || role === 'HR_OFFICER' ? mainCampusId : undefined);
      const response = await call(identities[role].token, policy.path, { tenantId });
      check(
        `${role} ${policy.allowed.includes(role) ? 'can access' : 'is denied'} ${policy.name}`,
        response.status === expected,
        `expected HTTP ${expected}, received ${response.status}: ${explain(response)}`,
      );
    }
  }

  // A campus-bound identity is pinned to the campus on its current database
  // account. The header cannot turn one valid campus JWT into another campus.
  const tenantProbe = [
    ['CAMPUS_ADMIN', '/finance/overview'],
    ['REGISTRAR', '/academic/years'],
    ['PRINCIPAL', '/academic/years'],
    ['DEAN', '/academic/years'],
    ['FACULTY', '/academic/years'],
    ['STUDENT', '/portal/me'],
    ['PARENT', '/portal/children'],
    ['ACCOUNTING', '/finance/overview'],
    ['FFC', '/faith/overview'],
  ];
  for (const [role, path] of tenantProbe) {
    const result = await call(identities[role].token, path, { tenantId: northCampusId });
    check(
      `${role} cannot switch its x-tenant-id to North Campus`,
      result.status === 403,
      `expected HTTP 403, received ${result.status}: ${explain(result)}`,
    );
  }

  const networkSelectedNorth = await call(
    identities.SUPER_ADMIN.token,
    '/academic/years',
    { tenantId: northCampusId },
  );
  check(
    'SUPER_ADMIN may deliberately select a campus through the network-scoped tenant context',
    networkSelectedNorth.status === 200,
    `expected HTTP 200, received ${networkSelectedNorth.status}: ${explain(networkSelectedNorth)}`,
  );

  // Same resource ids must not cross campus RLS, while a network administrator
  // can explicitly select North Campus and see only that campus's synthetic rows.
  const mainEnrollments = await call(identities.REGISTRAR.token, '/enrollment');
  const northEnrollments = await call(northAdmin.token, '/enrollment');
  const superNorthEnrollments = await call(identities.SUPER_ADMIN.token, '/enrollment', { tenantId: northCampusId });
  check(
    'Main Campus registrar sees Main Campus enrollment sections only',
    mainEnrollments.status === 200 &&
      mainEnrollments.body.some((row) => row.section?.name === 'Amethyst') &&
      !mainEnrollments.body.some((row) => row.section?.name === 'Kalachuchi'),
    explain(mainEnrollments),
  );
  check(
    'North Campus administrator sees North Campus enrollment sections only',
    northEnrollments.status === 200 &&
      northEnrollments.body.some((row) => row.section?.name === 'Kalachuchi') &&
      !northEnrollments.body.some((row) => ['Amethyst', 'STEM-1', 'BSIT-1A'].includes(row.section?.name)),
    explain(northEnrollments),
  );
  check(
    'network administrator selecting North Campus sees North Campus rows only',
    superNorthEnrollments.status === 200 &&
      superNorthEnrollments.body.some((row) => row.section?.name === 'Kalachuchi') &&
      !superNorthEnrollments.body.some((row) => ['Amethyst', 'STEM-1', 'BSIT-1A'].includes(row.section?.name)),
    explain(superNorthEnrollments),
  );

  const levels = [
    {
      levelType: 'JHS',
      gradeLevel: 'G7',
      section: 'Amethyst',
      subject: 'MAT-G7',
      student: 'Maria',
    },
    {
      levelType: 'SHS',
      gradeLevel: 'G11',
      section: 'STEM-1',
      subject: 'PRECAL-11',
      student: 'Juan',
    },
    {
      levelType: 'COLLEGE',
      gradeLevel: '1st Year',
      section: 'BSIT-1A',
      subject: 'IT-101',
      student: 'Angel',
    },
  ];

  for (const fixture of levels) {
    const [subjects, sections, enrollments, directory] = await Promise.all([
      call(identities.REGISTRAR.token, `/academic/subjects?${query({ levelType: fixture.levelType })}`),
      call(identities.REGISTRAR.token, `/academic/sections?${query({ levelType: fixture.levelType })}`),
      call(identities.REGISTRAR.token, `/enrollment?${query({ levelType: fixture.levelType })}`),
      call(identities.REGISTRAR.token, `/enrollment/students?${query({ levelType: fixture.levelType, gradeLevel: fixture.gradeLevel })}`),
    ]);

    check(`${fixture.levelType} subject filter is served successfully and contains its seed subject`,
      subjects.status === 200 && subjects.body.some((row) =>
        row.code === fixture.subject && row.levelType === fixture.levelType),
      explain(subjects));
    check(`${fixture.levelType} subject filter excludes every other level`,
      subjects.status === 200 && subjects.body.every((row) => row.levelType === fixture.levelType),
      explain(subjects));

    check(`${fixture.levelType} section filter returns its expected section and level`,
      sections.status === 200 && sections.body.some((row) =>
        row.name === fixture.section && row.levelType === fixture.levelType &&
        row.gradeLevel === fixture.gradeLevel),
      explain(sections));
    check(`${fixture.levelType} section filter excludes every other level`,
      sections.status === 200 && sections.body.every((row) => row.levelType === fixture.levelType),
      explain(sections));

    check(`${fixture.levelType} enrollment filter returns the expected section`,
      enrollments.status === 200 && enrollments.body.some((row) =>
        row.section?.name === fixture.section && row.section?.levelType === fixture.levelType),
      explain(enrollments));
    check(`${fixture.levelType} enrollment filter excludes every other level`,
      enrollments.status === 200 && enrollments.body.every((row) => row.section?.levelType === fixture.levelType),
      explain(enrollments));

    check(`${fixture.levelType} grade/level directory resolves its intended student`,
      directory.status === 200 && directory.body.some((row) =>
        row.firstName === fixture.student && row.levelType === fixture.levelType &&
        row.gradeLevel === fixture.gradeLevel),
      explain(directory));
    check(`${fixture.levelType} grade/level directory excludes cross-level rows`,
      directory.status === 200 && directory.body.every((row) =>
        row.levelType === fixture.levelType && row.gradeLevel === fixture.gradeLevel),
      explain(directory));
  }

  const campusLevels = await call(identities.REGISTRAR.token, '/tenancy/campuses');
  // A campus-scoped registrar cannot list network configuration; use the
  // authenticated campus user's own year/section resources for level scoping.
  check('registrar cannot use network campus configuration as an admin', campusLevels.status === 403);

  console.log(`\n11-role/tenant/academic-level result: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) {
    for (const failure of failures) console.error(` - ${failure.name}: ${failure.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
