// Task 3-e seed verification — read-only probes against the local DB.
// Runtime-agnostic on purpose: `node scripts/db/verify-3e-seed.mjs` (via the
// root devDependency `pg`) and `bun scripts/db/verify-3e-seed.mjs` (Bun.SQL)
// both work. Every probe below is an unparameterised literal — the read-only
// shape means no interpolation is ever needed, so one tag function can serve
// both runtimes. Override the target with SEED_VERIFY_URL if the local port
// is forwarded elsewhere.

const URL = process.env.SEED_VERIFY_URL ?? 'postgresql://aass_owner@127.0.0.1:5432/aass';

let sql;
if (globalThis.Bun) {
  const { SQL } = await import('bun');
  sql = new SQL(URL);
} else {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: URL, application_name: 'verify-3e-seed' });
  await client.connect();
  // Tag-function shape so the Bun-native `sql\`...\`` call sites run as-is.
  sql = (strings, ...values) => {
    if (values.length > 0) {
      throw new Error('verify-3e-seed probes must stay unparameterised literals');
    }
    return client.query(strings.join('')).then((res) => res.rows);
  };
  sql.end = () => client.end();
}

const campus = await sql`select id, slug from "Campus" order by slug`;
console.log('campuses:', campus.map((c) => `${c.slug}=${c.id}`).join(' '));

const letters = await sql`select status, count(*)::int as n from "ExcuseLetter" group by status order by status`;
console.log('ExcuseLetter by status:', letters.map((r) => `${r.status}=${r.n}`).join(' '));
const letterRows = await sql`select el.status, p."firstName", p."lastName", el.date, el."decisionNote" is not null as has_note, u.name as submitter
  from "ExcuseLetter" el join "Student" s on s.id = el."studentId" join "Person" p on p.id = s."personId" join "User" u on u.id = el."submittedById"`;
for (const r of letterRows) console.log('  letter:', r.status, r.firstName, r.lastName, 'date', r.date?.toISOString?.().slice(0, 10), 'submitter', r.submitter, 'note?', r.has_note);

const payments = await sql`select status, count(*)::int as n, sum(amount)::float as total from "Payment" group by status order by status`;
console.log('Payment by status:', payments.map((r) => `${r.status}=${r.n}(₱${r.total})`).join(' '));
const refunded = await sql`select p."orNumber", p.amount::float as amount, p.note, c.slug from "Payment" p join "Campus" c on c.id = p."campusId" where p.status = 'REFUNDED'`;
for (const r of refunded) console.log('  REFUNDED:', r.slug, r.orNumber, r.amount, '-', r.note);
const northPayments = await sql`select p."orNumber", p.status, p.amount::float as amount from "Payment" p join "Campus" c on c.id = p."campusId" where c.slug = 'hr-north' order by p."orNumber"`;
console.log('  hr-north payments:', northPayments.map((r) => `${r.orNumber}:${r.status}:₱${r.amount}`).join(' '));

const students = await sql`select c.slug, count(*)::int as n from "Student" s join "Campus" c on c.id = s."campusId" group by c.slug`;
console.log('Students per campus:', students.map((r) => `${r.slug}=${r.n}`).join(' '));

// At-risk probes
const failing = await sql`select p."firstName", p."lastName", g.transmuted from "Grade" g join "Enrollment" e on e.id = g."enrollmentId" join "Student" s on s.id = e."studentId" join "Person" p on p.id = s."personId" where g.component = 'FINAL' and g.transmuted < 75`;
for (const r of failing) console.log('  failing FINAL:', r.firstName, r.lastName, r.transmuted);

const bea = await sql`select p."firstName", count(*)::int as marks, sum(case when ar.status in ('PRESENT','LATE') then 1 else 0 end)::int as presentish
  from "AttendanceRecord" ar join "Enrollment" e on e.id = ar."enrollmentId" join "Student" s on s.id = e."studentId" join "Person" p on p.id = s."personId"
  where ar.date >= now() - interval '30 days' group by p."firstName", p."lastName"`;
for (const r of bea) console.log('  30d attendance:', r.firstName, 'marks', r.marks, 'presentish', r.presentish);

const excused = await sql`select count(*)::int as n from "AttendanceRecord" where status = 'EXCUSED'`;
console.log('EXCUSED attendance rows:', excused[0].n);

const guardians = await sql`select gp."firstName" as guardian, sp."firstName" as child, gs.relationship from "GuardianStudent" gs
  join "Guardian" g on g.id = gs."guardianId" join "Person" gp on gp.id = g."personId"
  join "Student" s on s.id = gs."studentId" join "Person" sp on sp.id = s."personId"`;
for (const r of guardians) console.log('  guardian link:', r.guardian, '->', r.child, `(${r.relationship})`);

await sql.end();
