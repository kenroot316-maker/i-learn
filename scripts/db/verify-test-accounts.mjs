// Test-account matrix verification — read-only probes against the local DB.
// Companion to prisma/seed-test-accounts.ts: asserts the full 11-role x
// 3-campus matrix exists and every matrix campus has scaffold + materials.
// Runtime-agnostic like verify-3e-seed.mjs: `node scripts/db/verify-test-accounts.mjs`
// (via the root devDependency `pg`) and `bun scripts/db/verify-test-accounts.mjs`
// (Bun.SQL) both work. Every probe is an unparameterised literal — read-only,
// so no interpolation is ever needed. Override the target with SEED_VERIFY_URL.

const URL = process.env.SEED_VERIFY_URL ?? 'postgresql://aass_owner@127.0.0.1:5432/aass';

let sql;
if (globalThis.Bun) {
  const { SQL } = await import('bun');
  sql = new SQL(URL);
} else {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: URL, application_name: 'verify-test-accounts' });
  await client.connect();
  // Tag-function shape so the Bun-native `sql\`...\`` call sites run as-is.
  sql = (strings, ...values) => {
    if (values.length > 0) {
      throw new Error('verify-test-accounts probes must stay unparameterised literals');
    }
    return client.query(strings.join('')).then((res) => res.rows);
  };
  sql.end = () => client.end();
}

const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

// The three dedicated level campuses.
const matrixCampuses = await sql`
  select id, slug, name, "admissionCode", "levelTypes"
  from "Campus" where slug in ('sfc-jhs', 'sfc-shs', 'sfc-college') order by slug`;
check('matrix campuses exist (sfc-jhs, sfc-shs, sfc-college)', matrixCampuses.length === 3);

const levelBySlug = { 'sfc-jhs': 'JHS', 'sfc-shs': 'SHS', 'sfc-college': 'COLLEGE' };
for (const c of matrixCampuses) {
  const wanted = levelBySlug[c.slug];
  const ok = Array.isArray(c.levelTypes) && c.levelTypes.length === 1 && c.levelTypes[0] === wanted;
  check(`campus ${c.slug} is ${wanted}-only`, ok, `levels=${JSON.stringify(c.levelTypes)}`);
}

// Nine campus-scoped roles per matrix campus — exactly one login each.
const CAMPUS_ROLES = [
  'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY',
  'STUDENT', 'PARENT', 'ACCOUNTING', 'FFC',
];
const counts = await sql`
  select c.slug as slug, u.role as role, count(*)::int as n
  from "User" u join "Campus" c on c.id = u."campusId"
  where c.slug in ('sfc-jhs', 'sfc-shs', 'sfc-college')
  group by c.slug, u.role`;
const countOf = (slug, role) => counts.find((r) => r.slug === slug && r.role === role)?.n ?? 0;
for (const slug of Object.keys(levelBySlug)) {
  for (const role of CAMPUS_ROLES) {
    check(`${slug}: ${role} has exactly 1 login`, countOf(slug, role) === 1, `found ${countOf(slug, role)}`);
  }
}

// Emails resolve with the {role}.{campus}@aass.local convention.
const sampleAccounts = await sql`
  select email, role, c.slug as campus from "User" u
  join "Campus" c on c.id = u."campusId"
  where u.email in (
    'admin.jhs@aass.local', 'registrar.shs@aass.local', 'faculty.college@aass.local',
    'student.jhs@aass.local', 'parent.shs@aass.local', 'accounting.college@aass.local'
  )`;
check('matrix emails resolve (sample of 6)', sampleAccounts.length === 6);

// Network-scoped roles exist and carry no campus pin.
const network = await sql`
  select email, role, "campusId" from "User"
  where email in ('superadmin@aass.local', 'hr@aass.local')`;
check('network roles exist (superadmin, hr)', network.length === 2);
check(
  'network roles are campus-free',
  network.every((u) => u.campusId === null),
);

// Scaffold: one enrollment + at least 2 loads + >= 4 materials per campus.
const enrollments = await sql`
  select c.slug, count(*)::int as n from "Enrollment" e
  join "Campus" c on c.id = e."campusId"
  where c.slug in ('sfc-jhs', 'sfc-shs', 'sfc-college') group by c.slug`;
for (const slug of Object.keys(levelBySlug)) {
  const n = enrollments.find((r) => r.slug === slug)?.n ?? 0;
  check(`${slug}: 1 enrolled student`, n === 1, `found ${n}`);
}

const loads = await sql`
  select c.slug, count(distinct ss.id)::int as n
  from "SectionSubject" ss join "Campus" c on c.id = ss."campusId"
  where c.slug in ('sfc-jhs', 'sfc-shs', 'sfc-college') group by c.slug`;
for (const slug of Object.keys(levelBySlug)) {
  const n = loads.find((r) => r.slug === slug)?.n ?? 0;
  check(`${slug}: >= 2 faculty loads`, n >= 2, `found ${n}`);
}

const materials = await sql`
  select c.slug, count(*)::int as n,
    sum(case when lm."archivedAt" is null and (lm."availableFrom" is null or lm."availableFrom" <= now()) then 1 else 0 end)::int as visible,
    sum(case when lm."archivedAt" is not null then 1 else 0 end)::int as archived
  from "LearningMaterial" lm join "Campus" c on c.id = lm."campusId"
  where c.slug in ('sfc-jhs', 'sfc-shs', 'sfc-college') group by c.slug`;
for (const slug of Object.keys(levelBySlug)) {
  const row = materials.find((r) => r.slug === slug);
  const ok = row && row.n >= 4 && row.visible >= 2 && row.archived >= 1;
  check(
    `${slug}: materials cover visible + archived states (S22)`,
    Boolean(ok),
    row ? `total=${row.n} visible=${row.visible} archived=${row.archived}` : 'none',
  );
}

// Guardian link: the parent account must reach the student through
// Guardian -> GuardianStudent -> Student on each matrix campus.
const guardians = await sql`
  select c.slug, count(*)::int as n
  from "GuardianStudent" gs
  join "Guardian" g on g.id = gs."guardianId"
  join "Campus" c on c.id = g."campusId"
  where c.slug in ('sfc-jhs', 'sfc-shs', 'sfc-college') group by c.slug`;
for (const slug of Object.keys(levelBySlug)) {
  const n = guardians.find((r) => r.slug === slug)?.n ?? 0;
  check(`${slug}: parent linked to student`, n === 1, `found ${n}`);
}

console.log('');
if (failures.length === 0) {
  console.log('Test-account matrix verification: ALL PASS (29 logins, 3 campuses, S22 materials on each).');
} else {
  console.log(`Test-account matrix verification: ${failures.length} FAILED`);
  process.exit(1);
}
sql.end();
