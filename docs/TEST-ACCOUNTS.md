# Test Accounts — the 11-role x 3-campus login matrix

One usable login per role per campus, so every portal surface can be tested
without touching real people's data. Produced by
`apps/api/prisma/seed-test-accounts.ts` and verified by
`scripts/db/verify-test-accounts.mjs`.

## Password

**Every account in this document uses the password `ChangeMe_123`.**

## Run it

```bash
# from the repo root (or apps/api — the script is workspace-aware)
npm run db:seed:accounts

# then verify the matrix landed
node scripts/db/verify-test-accounts.mjs
```

The seed is idempotent — every write is an upsert or create-only-if-missing,
so re-running it never duplicates rows and never touches the demo campuses
(`hr-main`, `hr-north`) that `npm run db:seed` creates.

## The matrix at a glance

| Role          | JHS campus                       | SHS campus                       | College campus                       |
| ------------- | -------------------------------- | -------------------------------- | ------------------------------------ |
| CAMPUS_ADMIN  | `campus_admin.jhs@aass.local`           | `campus_admin.shs@aass.local`           | `campus_admin.college@aass.local`           |
| REGISTRAR     | `registrar.jhs@aass.local`       | `registrar.shs@aass.local`       | `registrar.college@aass.local`       |
| PRINCIPAL     | `principal.jhs@aass.local`       | `principal.shs@aass.local`       | `principal.college@aass.local`       |
| DEAN          | `dean.jhs@aass.local`            | `dean.shs@aass.local`            | `dean.college@aass.local`            |
| FACULTY       | `faculty.jhs@aass.local`         | `faculty.shs@aass.local`         | `faculty.college@aass.local`         |
| STUDENT       | `student.jhs@aass.local`         | `student.shs@aass.local`         | `student.college@aass.local`         |
| PARENT        | `parent.jhs@aass.local`          | `parent.shs@aass.local`          | `parent.college@aass.local`          |
| ACCOUNTING    | `accounting.jhs@aass.local`      | `accounting.shs@aass.local`      | `accounting.college@aass.local`      |
| FFC           | `ffc.jhs@aass.local`             | `ffc.shs@aass.local`             | `ffc.college@aass.local`             |

Network-wide roles (usable on every campus, no campus pin):

| Role        | Email                     |
| ----------- | ------------------------- |
| SUPER_ADMIN | `superadmin@aass.local`   |
| HR_OFFICER  | `hr@aass.local`           |

That is **9 x 3 + 2 = 29 logins** covering all **11 roles** of the schema's
`Role` enum across the three dedicated campuses:

- **SFC JHS Campus** (`sfc-jhs`) — admission code `SFCJHS`
- **SFC SHS Campus** (`sfc-shs`) — admission code `SFCSHS`
- **SFC College Campus** (`sfc-college`) — admission code `SFCCOLLEGE`

## What each campus is seeded with

Each matrix campus carries the minimum real scaffold so a login lands
somewhere live — never an empty shell:

- Academic year `2026-2027` with the level's own term (`Q1` quarter for
  JHS/SHS, `S1` semester for College).
- One section: **St. Anne** (G7) on JHS, **STEM-A** (G11) on SHS,
  **BSIT 1-A** (1st Year) on College — advised by that campus's faculty.
- Two subjects with faculty loads and real timetables (Science 7 +
  Mathematics 7; General Biology 1 + EAPP; Data Structures + Accounting).
- One enrolled student whose portal login is linked to a guardian (the
  parent portal sees the child through the same GuardianStudent link the
  production flow writes).
- **Course-page materials (S22) in every honest state** — visible now,
  scheduled a week out, and archived — authored by that campus's own
  faculty. Sign in as any `student.*` account, open Tasks, and each campus
  shows its course pages with content immediately.

## Suggested test walks

- **Faculty authoring**: sign in as `faculty.jhs@aass.local`, open the
  faculty tasks page, pick a class, post a material, archive it, restore it.
- **Learner reading**: sign in as `student.jhs@aass.local`, open Tasks —
  the posted material appears; the scheduled one only shows after its date.
- **Parent visibility**: `parent.jhs@aass.local` sees the same child's
  course pages through the guardian link.
- **Cross-campus isolation**: any matrix account only ever sees its own
  campus — the three campuses are separate tenants (RLS-scoped), which is
  exactly what makes them useful for testing tenant isolation.
- **Network view**: `superadmin@aass.local` and `hr@aass.local` operate
  above campus scope (network dashboards, HR surfaces).
- **Admissions**: the campus admission codes above work on `/apply`; the
  registrar desks (`registrar.*@`) rotate codes in one click.

## Safety rails

- The seed refuses to run when `NODE_ENV=production` — enforced in
  `scripts/db/seed-accounts-safe.mjs` **and** inside the seed itself, so
  demo accounts can never reach a production database by accident.
- All emails live under the reserved `.local` domain (`aass.local`) and can
  never collide with a real address.
- The matrix campuses are created alongside — never merged into — the
  existing demo campuses, so the main seed's verification scripts
  (`verify-3e-seed.mjs`, `scripts/verify/*`) keep their expected counts.
