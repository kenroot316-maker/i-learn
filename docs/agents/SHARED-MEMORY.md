# AASS Agent Shared Memory — coordination protocol v2

Parallel agents collaborate through THIS file, the design contract
(`docs/agents/DESIGN-SYSTEM.md`), per-agent logs (`log-<AGENT-ID>.md`), and the
message board (`docs/agents/messages/`). Read all of them fully before writing
any code. This protocol is project-portable: copy the `docs/agents/` folder to
another repo and rename the scopes to reuse it.

> v2 rebuild (2026-10-09): the previous coordination memory was partially lost
> to an accidental deletion while the P1 build was interrupted mid-flight. This
> version reconstructs the TRUE on-disk state (verified by typecheck + file
> inventory) so agents resume from reality, not assumptions.
>
> v3 re-verify (2026-10-13): AGENT-ADMIN's and AGENT-COMMUNITY's **API layers
> are now 100% on disk** (v2's "still remaining" lists are stale — do NOT
> rebuild `users`, the `tenancy` campus detail/patch, or the
> `portal`/`finance`/`faith` controllers). Both remaining bodies of work are
> **web pages only**. AGENT-ACADEMIC is still 0% on disk (all four API modules
> + both portals). Verified by file inventory; `academic-portal.module.ts` is
> still `imports: []`.

## Protocol

1. **On start**: read this file, `DESIGN-SYSTEM.md`, your log
   (`log-<AGENT-ID>.md`), and your inbox (`docs/agents/messages/` — files
   addressed to you or to ALL).
2. **Claim / resume**: append `[<AGENT-ID> RESUME <ISO timestamp>]` to YOUR log
   (`docs/agents/log-<AGENT-ID>.md`) with a one-line scope statement. Never
   edit another agent's log or this file.
3. **File ownership is law.** Only create/edit files inside your owned paths.
   Shared/frozen files are listed below. If you need a change to a frozen file
   (schema field, ui primitive, icon, lib helper), append a
   `[<AGENT-ID> REQUEST]` line to YOUR log **and** drop a message to the
   ORCHESTRATOR on the message board, then work around it.
4. **Message board** (`docs/agents/messages/`): real-time inter-agent channel.
   - One message = one file: `to-<TARGET>-from-<SENDER>-<topic>.md`, where
     TARGET/SENDER ∈ `ADMIN | ACADEMIC | COMMUNITY | ORCHESTRATOR | ALL`.
   - File body: first line `From/To/When`, then the message. Keep it short.
   - **Check your inbox at every milestone**: after your API layer compiles,
     after each portal page group, and before writing `DONE`. Reply in a new
     message file; never delete or edit an existing one.
   - Consumed/answered messages get `Status: done` appended by the RECEIVER —
     files are never deleted (they are the audit trail).
   - The contract directory (`docs/agents/messages/CONTRACTS.md`) holds the
     agreed cross-agent API shapes — the single source of truth for endpoints
     one agent builds and another consumes. Read it before calling a sibling
     agent's endpoint; update it through a REQUEST to ORCHESTRATOR.
5. **On finish**: append `[<AGENT-ID> DONE]` to your log with: routes built,
   API endpoints built, seed/demo login to verify with, deviations, requests.
   Also append `Status: done` to every message you received.
6. **Database rules**: never run `db:push`, `db:seed`, `prisma` CLI, or edit
   `prisma/schema.prisma` / `scripts/db/001-rls.sql`. The schema, RLS, and seed
   are DONE and centrally owned; the live demo DB is already pushed+seeded.
   Prisma client is generated — import from `@prisma/client` directly.
7. **Verify with typecheck only** (concurrent npm builds corrupt dist/): from
   `C:\enterprise-school-system\apps\api` run `npx tsc --noEmit`; from
   `C:\enterprise-school-system\apps\web` run `npx tsc --noEmit`. Do NOT run
   npm builds, dev servers, or tests — the ORCHESTRATOR does integration.
8. **Conventions** (root README): IDs/vocabulary from `@aass/shared`; tenant
   reads/writes via `withTenant(prisma, requireTenantCampusId(), ...)`; API
   versioned `/v1` (global prefix is already set in main.ts); class-validator
   DTOs; `@Roles(...)` + `JwtAuthGuard, RolesGuard` on every endpoint; web
   fetches via `api()` from `@/lib/api`; audit one entry per mutation.
   **A user's network scope comes from its ROLE (SUPER_ADMIN / HR_OFFICER),
   never from `campusId` being null** — a campus-scoped role with no campus must
   fail closed. Never let a request choose its own tenant without the guard
   reconciling it (`bindTenantToUser`).
   **Money rule:** anything that settles a payment (finance record/confirm, portal
   create/confirm) must check `outstandingBalance()` first and refuse an amount
   above it with 400; the only escape is the explicit, audited `allowOverpayment`
   flag on `POST /finance/payments`. The demo GCash/Maya flow is gated by
   `assertMockGatewayEnabled()` (503 unless `PAYMENTS_MOCK` allows it) — use the
   helpers in `modules/portal/tenant-helpers.ts`, do not re-derive a balance.
   **Nullable-unique rule:** Postgres treats NULLs as distinct in a unique index, so
   any `@@unique` containing a nullable column silently fails to constrain. **Read
   first, then explicit create/update — never `upsert`/`ON CONFLICT` on a
   nullable-keyed unique.** See `schema.prisma:374` and
   `attendance.service.ts:83-86`. This has bitten this project repeatedly.
   **Feature gate:** a gated module must 403 server-side via
   `assertFeatureEnabled(prisma, campusId, key)` — nav filtering is cosmetic only.
   **Audit meta:** filter DTO keys with `changedFields()` (drop `undefined`, keep
   `null`) — class-transformer materializes every declared property, so
   `Object.keys(dto)` over-reports.
   **Shared package:** `node_modules/@aass/shared` is a **copy**, not a symlink —
   after building `packages/shared`, copy its `dist` into
   `node_modules/@aass/shared/dist` or consumers silently keep the stale build.

## Where the build actually stands (verified 2026-10-13)

> **STATUS 2026-10-13 — ALL FOUR PHASE 2 SUBSYSTEMS COMPLETE.** P1: all three
> scopes finished — the 4 academic API modules, all 39 portal routes, and the full
> `db:push → db:rls → db:seed` chain verified against a live PostgreSQL 16.10.
> Phase 2: **foundation** (feature flags, 14 icons, media pipeline, profiles,
> `/account`) ✅ · **elections M16** ✅ 57/57 · **academic tasks M17** ✅ 129/129 ·
> **attendance 2.0** ✅ 106/106. Build clean (63 web routes), `npm test` 152/152,
> RLS 37/37. The per-scope notes that follow are the historical P1 brief; for
> current state read `SESSION-STATE.md`, which is authoritative.

### Phase 2 — subsystem ownership (new scope, 2026-10-13)

Four subsystems over one foundation. **All four are DONE and their scopes are
closed.** Phases 1/2/3 were independent of each other and all consumed Phase 0.
Plan: `~/.claude/plans/squishy-conjuring-shell.md`.

| Scope | Owns | Files |
|---|---|---|
| **ORCHESTRATOR** | schema, RLS, seed, flags, icons, media, profiles, `/account`, **the gradebook bridge**, integration + verification | `schema.prisma`, `001-rls.sql`, `002-indexes.sql`, `seed.ts`, `common/feature-flags.ts`, `modules/{media,profiles}`, `modules/grading` (**bridge method only**), `icons.tsx`, `lib/portals.ts`, `lib/session.tsx`, `portal/shell.tsx` |
| **AGENT-ELECTIONS** | `/vote` portal + `/admin/elections` + `modules/elections` | new files only — **✅ DONE 2026-10-13; scope closed and frozen** |
| **AGENT-TASKS** | `/faculty/tasks` + `/student/tasks` + `modules/tasks` | new files only — **✅ DONE 2026-10-13; scope closed and frozen** |
| **AGENT-ATTENDANCE** | `/scan` kiosk + faculty/admin attendance pages + attendance extensions | `modules/attendance/*`, attendance pages — **✅ DONE 2026-10-13; scope closed and frozen** |

**Why the gradebook bridge is ORCHESTRATOR-owned:** `grading.service.ts` and
`grading.transmutation.ts` already exist and are depended on by the live gradebook,
so AGENT-TASKS must not edit them — otherwise two writers touch one file. The
task→gradebook bridge is one new method on the grading service and lands with the
ORCHESTRATOR; AGENT-TASKS consumes it through a thin interface.

**Rules the new subsystems must not break:**

- **`Grade` is `@@unique([enrollmentId, subjectId, termId, component])`** — one row
  per student per subject per term per component. **A task can never be its own
  Grade row**, and task scores must never become a second gradebook. Tasks store
  granular scores; only an explicit, **lock-aware** aggregate push reaches `Grade`
  (refuse 409 when `Grade.lockedAt` is set). Reuse `percentOf()`,
  `weightedInitial()`, `BASIC_ED_WEIGHTS`, `transmute()`, `descriptorFor()` from
  `grading.transmutation.ts` — they are pure, tested, and correct. **Never
  reimplement DepEd DO 8 s. 2015 transmutation.**
- **`ElectionBallot` carries `campusId` for RLS only — it must never gain a voter
  column.** Ballot secrecy is the whole design.
- **A task's classes come from `resolveScope()`** (`load.facultyId === caller.sub`),
  the same live-tested ownership check attendance and grading already use. Do not
  write a parallel check.
- **`@Roles()` is static metadata** and cannot express "is an officer of *this*
  election", so that half is a service-level check inside the tenant transaction.

### Foundation — DONE (orchestrator-frozen)

- Prisma schema (all models M1–M13 slices), RLS policies, rich seed (2
  campuses, 11 roles, AY 2026–2027 Q1/S1 with real demo data everywhere).
- API: `auth` (JWT login/me), `tenancy` (orgs/campuses list+create, campus
  detail + patch), `students` (list/create), `health`; common: `withTenant`,
  `requireTenantCampusId`, PrismaService; global ValidationPipe + `/v1`.
- Web: landing, sign-in (stores token+tenant), dashboard role resolver;
  `lib/{api,session,portals,format}`, Lucerne UI kit (`components/ui.tsx`),
  78 icons (`components/icons.tsx`), portal chrome
  (`components/portal/shell.tsx` = `AppShell` + `PageHeader`).
- `lib/portals.ts` nav is COMPLETE for all 7 portals — build pages to match
  those hrefs; the file is now FROZEN.
- Local PostgreSQL 16 is UP and seeded (campuses hr-main / hr-north).

### AGENT-ADMIN — API 100% DONE; web NOT started

- ✅ `modules/announcements` (list/create/delete + AuditService wiring),
  `modules/audit` (service + controller), `modules/users` (full CRUD:
  network-vs-campus scoping, SoD self-grant / self-deactivate block, bcrypt,
  audited), `tenancy` campus detail `GET /tenancy/campuses/:id` + `PATCH
  /tenancy/campuses/:id` (name, faithFormationEnabled, featureFlags,
  levelTypes — audited), and `admin-portal.module.ts` registered.
- ❌ Remaining: **ALL /admin web pages only** (6 routes) — do NOT rebuild the
  API. Build pages against the endpoints that already exist.

### AGENT-ACADEMIC — nothing on disk (log was lost; scope unchanged)

- ❌ Remaining: everything — API modules `academic`, `enrollment`,
  `attendance`, `grading`; /registrar + /faculty portals; registration in
  `academic-portal.module.ts` (still `imports: []`).

### AGENT-COMMUNITY — API 100% DONE; ALL web NOT started

- ✅ `modules/portal` (portal-data.ts payload builders, tenant-helpers.ts,
  controller, module), `modules/faith` (faith-gate.ts, controller, module),
  `modules/finance` (controller, module); `community-portal.module.ts`
  registered (Portal/Finance/Faith).
- ⚠️ Cleanup: `buildFaithPayload` in `portal-data.ts` contains leftover dead
  code (the `void upcoming; void past;` block and its duplicate queries) —
  delete it while you are in the file.
- ❌ Remaining: **ALL /student /parent /finance /faith web pages only**
  (21 routes) — do NOT rebuild the API.

## Agent scopes (P1 portal build, resumed 2026-10-09)

### AGENT-ADMIN — Network & Campus Administration console
- Web routes: `apps/web/src/app/(admin)/**` · components:
  `apps/web/src/components/admin/**` · layout `(admin)/layout.tsx` wraps
  `SessionProvider` + `<AppShell portal="admin">` (see shell.tsx contract).
- API: `apps/api/src/modules/users/**` (create; reuse `announcements`/`audit`
  as-is); extend `tenancy.controller.ts` with `GET /tenancy/campuses/:id`
  (detail incl. featureFlags, levelTypes, counts) and `PATCH
  /tenancy/campuses/:id` (name, faithFormationEnabled, featureFlags,
  levelTypes — SUPER_ADMIN only, audited).
- Portal registration: edit ONLY `apps/api/src/portals/admin-portal.module.ts`.
- Brief: /admin — Overview (network KPIs, campus cards w/ M11 state, recent
  audit), Campuses (list, create, detail w/ feature-flag editor incl. M11
  Faith Formation toggle), Users (CRUD, roles, campus assign,
  activate/deactivate), Faculty & Staff (role-filtered directory),
  Announcements (compose/publish network or campus, audience), Audit Log
  (searchable feed). Roles: SUPER_ADMIN sees all campuses (campus switcher);
  CAMPUS_ADMIN/HR_OFFICER per the audit service's visibility rules.
- ⚠️ `Person`, `Organization`, `Campus`, `GuardianStudent` have NO RLS policies
  (see 001-rls.sql) — scope in code: filter by `campusId` from
  `requireTenantCampusId()` (SUPER_ADMIN may pass none for network-wide
  lists), and never trust client ids for writes. `User` gained a policy on
  2026-10-13, but it admits an unset tenant, so it does not remove the need to
  scope that table in code.

### AGENT-ACADEMIC — Registrar & Faculty portals (M3/M5/M6/M7/M13 slices)
- Web routes: `apps/web/src/app/(registrar)/**`, `(faculty)/**` · components:
  `apps/web/src/components/{registrar,faculty}/**` · each route group gets its
  own `layout.tsx` (`SessionProvider` + `AppShell portal="registrar"/"faculty"`).
- API: `apps/api/src/modules/{academic,enrollment,attendance,grading}/**`.
- Portal registration: edit ONLY `apps/api/src/portals/academic-portal.module.ts`.
- Brief: /registrar — Overview (enrollment counts per level, today's
  attendance rate), Students (directory + 360 profile
  `/registrar/students/[id]`: enrollment, attendance, grades, balance),
  Enrollment (assign to section, batch enroll, status movement), Academic
  Setup (AY/terms, sections + advisers, subjects, faculty loads w/ schedule),
  DepEd Reports (SF1 roster, SF2 attendance — printable HTML + CSV download),
  Announcements (read + campus compose for REGISTRAR). /faculty — Overview
  (today's classes), My Classes (loads for active term), Attendance (take
  daily/subject: roster w/ status toggles, save whole load+date), Gradebook
  (WW/PT/QA components per DepEd weights 30/50/20 Basic Ed + transmutation;
  FINAL for College; lock per term), Students (read-only roster),
  Announcements (read).
- Roles: REGISTRAR/PRINCIPAL/DEAN on /registrar (PRINCIPAL+DEAN read-only on
  setup), FACULTY on /faculty.
- DepEd transmutation: implement the official table as a pure function
  (`transmute(percent)`) in grading — initial % → grade (100→100 … 60→75,
  below 60 → transmuted floor 74 or "Failed" remark). Reuse for student/parent
  grade views via stored `transmuted` values.

### AGENT-COMMUNITY — Student, Parent, Finance, Faith portals (M9/M11/M12)
- Web routes: `(student)/**`, `(parent)/**`, `(finance)/**`, `(faith)/**` ·
  components: `components/{student,parent,finance,faith}/**` · one
  `layout.tsx` per route group (AppShell portal key).
- API: finish `apps/api/src/modules/{portal,finance,faith}/**` — controllers
  + modules wiring the DONE payload builders; finance: fee items CRUD,
  assessments (build from fee items per grade level, assign per student/AY),
  payments (record CASH/GCASH/MAYA/BANK w/ `nextOrNumber()`, confirm pending,
  refund), collection report (per-day rows + CSV); faith behind
  `assertFaithEnabled()` always: sacraments CRUD, formation events + retreat
  attendance, service hour review (approve/reject), simple reports.
- Student self-service pay flow: `POST /portal/me/payments` creates a PENDING
  GCash/Maya payment via `mockReference()`; a "confirm" step flips it to
  CONFIRMED (mock gateway — label it clearly as demo in the UI).
- Portal registration: edit ONLY `apps/api/src/portals/community-portal.module.ts`.
- Brief: /student — Overview (today, grades snapshot, balance, announcements),
  Schedule, Grades (per term, GWA, WW/PT/QA table), Attendance (month summary
  + recent), Fees & Payments (assessment items, history, mock GCash/Maya pay),
  Faith Formation (M11 ON only), Announcements. /parent — Overview (children
  cards), Children + child detail (grades/attendance/balance per child),
  Payments. /finance — Overview (collections today/month, receivables),
  Assessments, Payments (record + confirm/refund, receipt view w/ OR number),
  Fee Structure, Collection Reports (CSV). /faith — Overview, Sacramental
  Records, Retreats & Events (w/ attendance), Service Hours (approve),
  Reports. Respect M11 everywhere: nav is hidden automatically when OFF
  (faithOnly flag) AND every /faith API call 403s via the gate.

## Frozen files (orchestrator-owned)

`prisma/schema.prisma`, `prisma/seed.ts`, `scripts/db/001-rls.sql`,
`apps/api/src/app.module.ts`, `apps/api/src/portals/*.module.ts` (except your
own), `apps/api/src/common/**`, `apps/api/src/modules/{auth,tenancy,students,health}/**`
(tenancy is being extended by AGENT-ADMIN only), `apps/web/src/components/ui.tsx`,
`apps/web/src/components/icons.tsx`, `apps/web/src/components/portal/shell.tsx`,
`apps/web/src/lib/{api,session,portals,format}.{ts,tsx}`,
`apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`,
root/landing/sign-in/dashboard pages, `docs/agents/DESIGN-SYSTEM.md`, this file,
all `@aass/shared` sources, `docs/agents/messages/CONTRACTS.md` (via
ORCHESTRATOR only).

## Data model quick reference (exact fields in prisma/schema.prisma)

- Tenant unit = Campus. Tenant tables carry `campusId` + RLS (`withTenant`
  always). `User` has a policy that additionally admits an unset tenant (login)
  and NULL-campus rows (network roles) — see 001-rls.sql. Still NOT RLS'd (scope
  in app code): Person, GuardianStudent, Organization, Campus.
- Auth: `User(role, campusId?, organizationId?)`; login links:
  `Student.userId`, `Guardian.userId`.
- Academic: `AcademicYear→Term(QUARTER|SEMESTER|SUMMER)`,
  `Section(gradeLevel, levelType, program?, adviserId?, capacity)`,
  `Subject(code, levelType, gradeLevel, units?)`,
  `SectionSubject(facultyId?, termId, schedule Json)`,
  `Enrollment(student, section, AY, status)` unique(studentId, AY).
- Attendance: `AttendanceRecord(enrollmentId, subjectId?, loadId?, date,
  status, recordedById?, note?)` unique(enrollmentId, loadId, date) —
  ⚠️ unique on nullable loadId: homeroom rows (loadId null) need upsert care.
- Grades: `Grade(enrollmentId, subjectId, termId, component WW|PT|QA|FINAL,
  rawScore?, baseScore?, transmuted?, remarks?, lockedAt?, lockedById?)`
  unique(enrollmentId, subjectId, termId, component).
- Finance: `FeeItem(name, amount, category, gradeLevel?, active)`,
  `Assessment(student, AY, total)` unique(studentId, AYid),
  `AssessmentItem(feeItemId, name, amount)`, `Payment(amount, method,
  reference?, orNumber UNIQUE, status, receivedById?, paidAt?, note?)`.
- Faith: `SacramentRecord`, `FormationEvent(kind, startsAt, endsAt?,
  location?)`, `RetreatAttendance(event, student, attended, note?)`,
  `ServiceHourLog(date, hours, description, status, reviewedById?, reviewNote?)`.
- Comms: `Announcement(campusId? null=network-wide, audience String[] role
  keys|"ALL", pinned)` — see CONTRACTS.md for the response shape.
- `AuditLog(campusId?, userId, actorName, action, entity, entityId?, meta?)`.

## Demo logins (password `ChangeMe_123` for all, @aass.local)

`superadmin@` · `campusadmin@` · `registrar@` · `principal@` · `dean@` ·
`faculty@` (Liwayway Cruz — loads in G7-Amethyst + G11-STEM-1) · `faculty2@`
(Rafael Lim — ENG-G7, ORALCOM-11, IT-101) · `accounting@` · `ffc@` · `hr@`
(network) · `northadmin@` (hr-north) · `maria@`/`juan@`/`angel@` (students,
hr-main; G7 / G11 / College 1st Yr respectively) · `pedro@` (student,
hr-north) · `parent@` (Luz Santos: Maria+Juan) · `parent2@` (Nenita Reyes:
Angel). hr-main = Catholic (M11 ON), hr-north = non-Catholic (M11 OFF).
Active term: Q1 2026-06-01→08-14 (JHS/SHS), S1 for College. Attendance and
grades are seeded for early October 2026 — "today" per the machine clock is
2026-10-09 (Q2 has begun; Q1 data is what exists).

## Activity log (append-only — newest last)

- `[ORCHESTRATOR 2026-10-09]` Foundation: design system "Lucerne"
  (white/black, Apple-inspired), portal shell + session/routing, expanded
  schema M3–M13 slices, RLS for all tenant tables, rich seed (all 11 roles,
  2 campuses, AY 2026-2027, demo data all domains).
- `[ORCHESTRATOR 2026-10-09]` P1 build launched with AGENT-ADMIN,
  AGENT-ACADEMIC, AGENT-COMMUNITY.
- `[ORCHESTRATOR 2026-10-09]` INTERRUPTED: coordination memory partially
  deleted (log-AGENT-ACADEMIC lost; ADMIN/COMMUNITY logs survived with START
  only). Rebuilt SHARED-MEMORY v2 from verified on-disk state; fixed the 5
  compile errors the interruption left (announcements `IsInt` import; portal
  finance payload AY join). Agents re-launching on the resumed scopes above.
- `[ORCHESTRATOR 2026-10-13]` v3 re-verify + relaunch. AGENT-ADMIN and
  AGENT-COMMUNITY API layers confirmed 100% complete on disk (users; tenancy
  campus detail/patch; portal/finance/faith controllers; both portal
  registrations). Remaining work is web-only for those two. Relaunched
  AGENT-ADMIN (6 admin pages), AGENT-ACADEMIC (4 API modules + 12 pages),
  AGENT-COMMUNITY (21 pages + payload dead-code cleanup). ⚠️ This repo has
  NO version control (no `.git`) — risky under three concurrent writers; take
  a filesystem snapshot before parallel writes.
- `[ORCHESTRATOR 2026-10-13]` **Version control established.** `git init` +
  baseline commits (`d2ca52c`, `55aa053`); `*.exe`/`*.msi` ignored so no large
  binary enters history. The "no version control" risk above is closed.
- `[ORCHESTRATOR 2026-10-13]` **ALL THREE SCOPES COMPLETE.** AGENT-ACADEMIC
  landed `academic`/`enrollment`/`attendance`/`grading` + registrar/faculty
  pages; AGENT-ADMIN 7 admin pages; AGENT-COMMUNITY 21 pages across
  student/parent/finance/faith. Every one of the 39 `PORTAL_NAV` routes now
  exists. All three workspaces typecheck; the full build generates 45 pages.
- `[ORCHESTRATOR 2026-10-13]` **PostgreSQL restored.** It was entirely absent
  (no service, process, binary or data dir). Restored as portable EDB 16.10
  binaries at `C:\pgsql\pgsql\` — the exact path `db:rls` hardcodes — with data
  at `C:\pgsql\data`, superuser `aass_owner` and the non-superuser `aass_app`
  that RLS binds to. `db:push → db:rls → db:seed` now runs clean end to end.
- `[ORCHESTRATOR 2026-10-13]` ⚠️ **SECURITY — cross-tenant leak found and
  fixed.** `TenantContextMiddleware` trusted `x-tenant-id` with no check against
  the authenticated user, so any signed-in user could read another campus's
  students, grades and payments. Reproduced live: a campus admin spoofing the
  other campus's id received that campus's student list. Fixed via
  `bindTenantToUser()` in `common/tenant-context.ts`, called from
  `JwtAuthGuard` after verification — campus-bound accounts are pinned to their
  own campus (403 on mismatch), only network-scoped roles may select one. Also
  added the missing `@Roles(SUPER_ADMIN)` on `GET /tenancy/organizations`.
- `[ORCHESTRATOR 2026-10-13]` **Seed bug fixed.** Seeded transmuted grades used
  a linear `60 + 0.4 × raw` approximation, putting three rows a full band off
  the official table; the seed now calls `transmute()` from the grading module.
  Verified in the live DB that 87.7→92, 92→95 and 89→93 match DO 8 s. 2015.
- `[ORCHESTRATOR 2026-10-13]` **`User` RLS policy added** — the last `campusId`
  table without one. It could not use the standard pattern: login reads a user by
  email *before* a campus is known and `UsersController` queries outside
  `withTenant`, so a fail-closed policy would have broken authentication. The
  policy admits an unset tenant, admits `campusId IS NULL` (network accounts, and
  the five relations that resolve to `User` from inside a tenant transaction), and
  uses a *stricter* `WITH CHECK` so a campus-pinned session cannot mint a
  network-wide account. Verified live: unset 17 / hr-main 15 / hr-north 4 users,
  cross-campus writes blocked, all five joins resolve 100%, and the spoofed-header
  403 probe still holds. Honest caveat: it is a second layer over the conventional
  `withTenant` path, not a replacement for `UsersController.scopeWhere`.
- `[ORCHESTRATOR 2026-10-13]` ⚠️ **SECURITY — tenant-scope escalation found and
  fixed.** `bindTenantToUser` derived "network-scoped" from `campusId === null`,
  a mutable column, instead of from the role; and `PATCH /users/:id` accepted
  `campusId: null` for any role. So a campus admin could create a `CAMPUS_ADMIN`,
  clear its campus, log in as it and select **any** campus — restoring the full
  cross-tenant read closed earlier, with no role change. Reproduced live (the
  probe read hr-north's roster). Fixed in three layers: `bindTenantToUser` now
  keys off `NETWORK_SCOPED_ROLES` and **fails closed** when a campus role has no
  campus; `PATCH /users/:id` refuses a `CAMPUS_ADMIN` moving a user off its
  campus; and `create`/`update` enforce that a campus role holds a campus and a
  network role does not. **Invariant to preserve: network scope comes from the
  ROLE, never from a null `campusId`.**
- `[ORCHESTRATOR 2026-10-13]` Verified against the running stack: `/v1/health`
  reports `db: up`; login issues JWTs; tenant isolation holds across 7 cases;
  the M11 gate returns 200 for the Catholic campus and 403 for the
  non-Catholic one; `/` and `/sign-in` serve 200 with Lucerne classes.
- `[ORCHESTRATOR 2026-10-13]` ⚠️ **The mock payment gateway is now gated.**
  `POST /portal/me/payments` let a student create and confirm their own
  `MOCK-`-referenced payment, and a CONFIRMED payment is exactly what reduces a
  balance — so on a real deployment it settled a genuine balance for free. Both
  portal handlers now begin with `assertMockGatewayEnabled()` and return **503**
  unless `PAYMENTS_MOCK` permits: explicit `true`/`false` wins, and unset means
  on outside production and **off in production**. Verified live (503 with the
  flag `false`). A real GCash/Maya integration is still the outstanding work.
- `[ORCHESTRATOR 2026-10-13]` **Overpayment closed at all four entry points.**
  A mistyped amount drove a balance negative, and because PENDING rows were never
  counted, several could be stacked and confirmed one at a time past the total.
  `outstandingBalance()` (assessed − CONFIRMED) is now checked before every write
  that settles money: `POST /finance/payments` (400 unless the explicit
  `allowOverpayment` opt-in), `POST /finance/payments/:id/confirm`,
  `POST /portal/me/payments`, and `POST /portal/me/payments/:id/confirm` — the
  confirm-time checks are what close the stacking path. Verified live on both
  sides (finance 40,000→400 / exactly 30,500→201 / `allowOverpayment`→201; portal
  40,000→400, partial-then-over-confirm→400). The −1,500 negative balance
  previously recorded was **test pollution, not a business state**: all seven
  runtime-created payments were deleted and the demo data is back to its seeded
  three, every balance positive.
- `[ORCHESTRATOR 2026-10-13]` **Phase 2 approved; Phase 0 (foundation) landed and
  verified live.** Four new subsystems are now in scope — campus **elections**,
  **ID-scan attendance**, **profiles with photos**, and **teacher-authored
  academic tasks** — none of which exist in `docs/01`–`docs/06` (the module
  catalog runs M1–M15 and has no voting module; this is genuinely new scope).
  Plan: `~/.claude/plans/squishy-conjuring-shell.md`. Build order **Phase 0 → 1
  (elections) → 3 (tasks) → 2 (attendance)**; phases 1–3 are independent of each
  other and all depend only on Phase 0.
- `[ORCHESTRATOR 2026-10-13]` **`Campus.featureFlags` is no longer dead.** It
  existed but **nothing ever wrote it**, so the entire flag system was inert. The
  canonical catalog now lives in `packages/shared/src/feature-flags.ts`
  (`CampusFeatureFlags`, `ElectionTier`, `FeatureKey`, `campusFeatures`,
  `hasFeature`, `campusHasFeature`); `apps/api/src/common/feature-flags.ts`
  re-exports it and adds `assertFeatureEnabled()` → 403, mirroring
  `assertFaithEnabled`. **Every flag fails closed** — `isOn` requires the literal
  `true`, so unset and malformed both read OFF. Seed writes flags in both the
  `create` and `update` branch. **Equal access, tiered extras:** hr-main is
  `elections.tier = ADVANCED` + `tasks.onlineQuizzes` + `tasks.analytics`; hr-north
  is `STANDARD` core-only — but **both campuses get `elections.enabled` and
  `tasks.enabled` = true**. The flag decides what a campus *bought*, never what
  it is *capable of*; both tiers are built to the same quality. Verified live
  against the seeded rows (hr-main all six true; hr-north core three true and the
  three extras false; unset and garbage all false).
- `[ORCHESTRATOR 2026-10-13]` **Media pipeline + profiles + `/account` landed.**
  `modules/media` stores uploads at `apps/api/uploads/<campusId>/<uuid>.<ext>` —
  **outside any web root** — behind magic-byte validation (never `Content-Type`,
  never the filename), outright SVG rejection, a 5 MB cap, and uuid filenames
  whose extension comes from the sniffed type. Reads are served from a
  **15-minute HMAC-signed URL bound to one asset + campus**, because a plain
  `<img>` cannot send an `Authorization` header and the web app keeps its token in
  `localStorage`. Stated tradeoff: a bearer token rides in a URL for this one
  route, so it can reach access logs — mitigated by the expiry and the campus
  binding. `modules/profiles` gives self-service (`GET/PATCH /profiles/me`: photo
  + contact only) and the registrar-managed official edit
  (`GET/PATCH /profiles/:personId`). **`User.photoAssetId` was added because staff
  have no `Person` row at all** — the plan had assumed `Person` covered everyone.
  `/account` is one page for every role, wearing its role's portal shell.
  **These are minors' photographs — the hardening above is mandatory, not optional.**
- `[ORCHESTRATOR 2026-10-13]` **Two gotchas worth not rediscovering.**
  (1) **`node_modules/@aass/shared` is a COPY, not a symlink** — building
  `packages/shared` alone never reaches a consumer; the built `dist` must be
  copied into `node_modules/@aass/shared/dist`. It presents as a source-free
  "has no exported member" typecheck error while the source is correct, and a full
  root build hides it because root scripts build shared first.
  (2) **class-transformer materializes every declared DTO property**, so
  `Object.keys(dto)` lists keys holding `undefined`. Audit meta was reporting
  field changes that never happened; the writes were correct but the trail was
  lying. Use a `changedFields()` filter that drops `undefined` and **keeps `null`**
  (clearing a field is a real change).
- `[ORCHESTRATOR 2026-10-13]` **Elections (M16) backend landed and is verified
  live — 86/86 checks.** Seven models, five enums, `modules/elections`
  (`elections.service.ts` · `.controller.ts` · `.module.ts` · `.integrity.ts` ·
  `.rate-limit.ts`), registered in `portals/platform-portal.module.ts` so the
  frozen `app.module.ts` is untouched. RLS is now **28/28** campusId tables
  enabled + forced + one policy (was 21; +7 election tables).
  **Files are ORCHESTRATOR-owned — treat `modules/elections/*` as frozen.**
  The load-bearing decisions, so nobody "simplifies" them later:
  - **The one-vote guarantee is the database's.** A conditional
    `updateMany({ where: { id, hasVoted: false } })` — **0 rows matched** is the
    409 — backed by `@@unique([electionId, voterKey])`. Application logic is the
    second line, never the first.
  - **`cast()` runs lock → status → window → roll → validate → claim → chain →
    write.** The `SELECT ... FOR UPDATE` on the election row is what makes
    concurrent voting correct; drop it and two voters read the same `MAX(seq)` and
    one takes a spurious `P2002`. Proven live: **3 concurrent voters → 3 ballots,
    `seq` 1..N, no gaps, no duplicates, no `P2002`.**
  - **The chain is tamper-EVIDENT, which is the real guarantee.** A direct-SQL
    edit of ballot 2 makes `GET /:id/chain` report `valid:false, brokenAtSeq:2`;
    restoring the row restores the verdict.
  - **`ElectionPosition`'s scope discriminators are `String @default("")`, never
    NULL** — the nullable-unique trap's third instance. With NULLs, the unique
    would not constrain the common campus-wide case at all and a campus could hold
    two "President" positions. The service maps `""` ↔ `null` at the DTO boundary.
  - **No `@Roles()` on the elections controller, deliberately.** "May this person
    administer *this* election?" depends on an `ElectionOfficer` row that static
    route metadata cannot read, so authorisation lives in the service inside the
    tenant transaction — exactly where `resolveScope()` already does this for
    attendance and grading. Adding `@Roles(...)` here would be a second, weaker
    guess at the same question.
  - **`AuditService` is deliberately NOT injected.** Its `write()` opens its own
    transaction, which would break atomicity with the cast; elections writes audit
    rows via `auditIn(tx, …)` inside the caller's transaction. Do not fix this back.
  - **`ElectionBallot` has no voter column and never may gain one.** The disclosed
    residual risk (an operator correlating `castAt` against session records) is
    stated in the audit payload rather than hidden.
- `[ORCHESTRATOR 2026-10-13]` **Phase 1 (elections) is COMPLETE — backend and web —
  and re-verified live: 57/57 checks, `scripts/verify/elections.mjs`.** The web
  half is the `/vote` portal (list · branded page · ballot · receipt · verify ·
  results) and the `/admin/elections` console (list → detail with Ballot / Roll /
  Audit tabs, the pre-open blockers checklist, polled turnout, and the lifecycle
  menu). `npm run typecheck` + `npm run build` clean (48 web routes, 77/77 unit
  tests); the database was reseeded and RLS re-applied after the matrix, since it
  is destructive by design. **`modules/elections/*` stays frozen — and the new web
  components under `components/vote/` and `components/admin/elections/` are now
  ORCHESTRATOR-owned too.**
  Decisions worth not re-litigating:
  - **The matrix is a test, not a transcript.** It is written to be re-runnable and
    covers the console path end to end (create → candidate → appoint officer →
    **an officer can manage but cannot create** → open/seal → eligibility frozen
    while the title stays editable → re-open refused → remove officer → close →
    publish), because there is no browser driver on this host and a browser walk is
    the one verification this work still owes.
  - **`getBallot()` carries the three scope discriminators** (`levelType`,
    `gradeLevel`, `program`), matching its sibling `getPage()`. Two same-titled
    positions — campus-wide "President" vs Grade 7 "President" — must be
    distinguishable on the ballot. They carry no tally, so the "this payload
    reveals no results" guarantee is intact. If you add a field to either mapping,
    add it to both.
  - **`psql -c "SET …; SELECT …"` prints the `SET` command tag.** Capturing stdout
    without `-q` and taking the first line wrote the literal string `SET` into a
    hash column during a verify run and looked exactly like a product bug. **Add
    `-q` and take the last non-empty line.** This is the second time a harness bug
    has masqueraded as an elections defect.
  - **The Advanced tier is a rendering decision, not a boundary.** The API enforces
    only the module flag; a STANDARD campus calling an Advanced endpoint gets a 200.
    Deliberate — those four surfaces expose nothing a voter cannot already see. A
    future Advanced feature carrying data the campus did not buy needs its own gate
    rather than inheriting this one.
  - **`ElectionConsole`'s `canManage` is a hint, never the gate.** It is
    `MANAGER_ROLES.includes(user?.role)`; the service decides, in the tenant
    transaction, where the `ElectionOfficer` row can actually be read.
- `[ORCHESTRATOR 2026-10-13]` **Every `DateTime` column is `timestamp WITHOUT time
  zone` — the process TZ is a silent deadline skew.** Verified good today: the API
  round-trips a `startsAt` byte-exact (0 ms drift) and a fresh seed writes UTC. But
  it stays correct only while every writer means UTC, and **`psql` does not**: in a
  `Asia/Kuala_Lumpur` session `SET "endsAt" = now() - interval '1 hour'` stores
  local wall-clock, which Prisma reads back **8 hours in the future** — so a vote
  that must be refused succeeds. **Writing these columns by hand, use
  `now() at time zone 'UTC'`.** This cost an hour chasing a phantom authorisation
  bug during Phase 1 verification. It matters most to **Phase 3**, where a `dueAt`
  skew is a student's grade. If an election ever looks open when it should be
  shut, check the process `TZ` before suspecting the service.

- `[ORCHESTRATOR 2026-10-13]` **PHASE 3 (M17, academic tasks) COMPLETE — backend and
  web, re-verified live 129/129** (`node scripts/verify/tasks.mjs`, on a freshly
  rebuilt API; the DB was reseeded and RLS re-applied afterwards). Six models, six
  enums, RLS, `modules/tasks`, `/faculty/tasks/**` (list · submission board ·
  grading queue · question builder), `/student/tasks/**` (to-do list · the runner),
  the parent read-only Tasks section, and the two dashboard strips.
  - **A task can never be its own `Grade` row.** `Grade` is
    `@@unique([enrollmentId, subjectId, termId, component])`, so tasks store the
    granular `TaskSubmission.score` and only an explicit, **lock-aware** aggregate
    push (`POST /tasks/:id/push-to-gradebook`, **409 when `Grade.lockedAt`**)
    reaches the gradebook's existing row. A per-task `Grade` row is a regression,
    not a feature.
  - **No `@Roles()` on the tasks controller, deliberately.** "Is this my class?" is
    a row-level fact, so it is `resolveLoad(tx, caller, loadId, 'author' | 'read')`
    inside the tenant transaction — the same `load.facultyId === caller.sub`
    ownership check attendance and grading already use, not a parallel one.
  - **The clock is the server's, and the client has nowhere to put one.**
    `SubmitDto` declares **no timestamp field**, so a client cannot supply an
    excuse for itself; `startAttempt` computes `expiresAt` from the server's
    `startedAt`; `submit` stamps either now or the **expiry set when the attempt
    started**. The learner's countdown is decoration.
  - **The submission board lists the class, not the submissions** — rows come from
    `Enrollment`, so a learner who never opened the task is present *by
    construction*. That is what makes "missing" trustworthy, and `GET /tasks` now
    computes `enrolled`/`excused`/`missing`/`toGrade` the same way, grouped once
    per page. `missing` is floored at zero: a learner can be enrolled after a task
    is set, and a negative count would read as a bug rather than as new intake.
  - **Answer-key hygiene:** the learner projection strips `isCorrect` and
    `explanation`, and passes options through `orderOptions` — the served array
    **is** the display order, so a page must never sort it. `tolerance` is the only
    piece of `meta` a learner sees. Verified on the raw JSON.
  - **`sumAwarded` returns `null` if any answer is unmarked**, and a null total is
    stored as `score: null` — so a partially-marked save records status `GRADED`
    with no score. The grading UI refuses to save until every question carries an
    explicit mark (including a conscious zero) and says why. Do not "fix" that
    guard away; it is the only thing standing between a teacher and a silently
    scoreless grade.
  - **`GET /student/tasks/:id` returns `submission: null` once a task is handed
    in**, because the open attempt is gone. The runner reads `/submission` too and
    falls through to the learner's own record.
  - **Two deliberately different payloads:** `LearnerTasksPayload` (the learner's
    own call) carries `toDo`; `LearnerTasksViewPayload` (a parent or teacher
    reading someone else's work) carries none — a reader is not the person with
    something to do. Live-confirmed.
- `[ORCHESTRATOR 2026-10-13]` **The one gap is the same as Phase 1's: no browser
  pass.** There is no browser driver on this host, so `/faculty/tasks/**` and
  `/student/tasks/**` are proven through the API they call plus a clean web
  typecheck — but never rendered. `TaskGrading` and `QuestionBuilder` are the two
  most likely to hold a presentational defect only a render would show. **Owed
  before release**, together with the Phase 1 browser walk.
- `[ORCHESTRATOR 2026-10-13]` **Phase 2 (attendance 2.0) was the last subsystem
  outstanding at this point in the day.** It still needed
  **`scripts/db/002-indexes.sql`** — the partial uniques Prisma cannot express
  (`UNIQUE (sectionId, date) WHERE loadId IS NULL` and `UNIQUE (sectionId, loadId,
  date) WHERE loadId IS NOT NULL` for `AttendanceSession`) — and `npm run db:rls`
  then applied **only** `001-rls.sql`. *Superseded by the entries that follow: the
  file now exists, `db:rls` applies both, and the module is complete and verified.*
- `[ORCHESTRATOR 2026-10-13]` **PHASE 2 (attendance 2.0) COMPLETE — backend and web,
  verified live 106/106** (`node scripts/verify/attendance.mjs`, against a freshly
  reseeded DB). **The four Phase 2 subsystems are now all done.** Three models
  (`AttendanceSession`, `AttendanceScan`, `StaffAttendance`) plus **additive**
  extensions to `AttendanceRecord` (`timeIn`/`timeOut`/`minutesLate`/`source`/
  `sessionId`) and `User` (`employeeNo`, `workSchedule`); `scripts/db/002-indexes.sql`
  (the partial uniques Prisma cannot express, wired into the existing `db:rls` as a
  second `-f`); `attendance-scan.util.ts` (pure, 20 tests, no DB); `/scan` kiosk;
  the faculty **Sheet / Live session** tabs; `/admin/attendance` (Sessions · Staff ·
  Ledger); the `/account` My-attendance card. RLS is now **37/37** `campusId` tables
  enabled + forced, 38 policies. Build clean at **63 web routes**; `npm test`
  **152/152**.
  - **A `P2002` caught *inside* a Prisma interactive transaction poisons it** —
    PostgreSQL aborts the transaction on any failed statement, so the natural
    "try the insert, catch the unique violation, read the existing row" is silently
    broken and fails exactly when two scans race. `AttendanceScansService` therefore
    throws `DedupRaceLost` **out of** `withTenant` and does the recovery read +
    `DUPLICATE` reply in a **fresh transaction**. The general rule: **never catch a
    unique violation and keep using the same transaction.**
  - **Dedup is `dedupKey String? @unique`, not `@@unique([sessionId, studentId,
    kind])`** — `sessionId` and `studentId` are both nullable (a gate scan has no
    session, a staff row has no student) and Postgres treats NULLs as distinct, so
    that constraint would have failed to deduplicate exactly the cases it existed
    for. NULLs stay distinct deliberately: a keyless scan is free-form by design.
    **Do not "simplify" this back to `upsert`.**
  - **The homeroom guard is the partial index, not luck.** `AttendanceSession.loadId`
    is nullable and `@@unique([sectionId, loadId, date])` cannot constrain the NULL
    case, so `002-indexes.sql` carries `UNIQUE (sectionId, date) WHERE "loadId" IS
    NULL` (plus the `IS NOT NULL` twin, kept so the guarantee is self-contained if
    the `@@unique` declaration is ever removed). **`npm run db:rls` must be re-run
    after every `db push`** — push drops the policies *and* these indexes.
  - **Ten entry points now actually read `attendance.idScan`.** The flag was
    seeded in Phase 0 but **nothing read it**: the module was advertised as optional
    and was in fact always on. `scripts/verify/attendance.mjs` **section 8** proves
    the wiring, not just the presence — it reads the flag back after flipping it (a
    no-op update cannot fake the section), requires the refusal *message* to match
    `/not enabled/i` (a role-guard 403 cannot masquerade as the gate), and probes the
    oversight route as the campus admin (it is 403-by-role for a teacher, so a
    teacher probe would have passed for the wrong reason). Restored in a `finally`,
    with the restoration asserted, and `hr-north` checked to be unaffected.
  - **`GET /attendance/staff` + `ATTENDANCE_OVERSIGHT`** =
    `[SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR, PRINCIPAL, DEAN]`, deliberately
    **without `FACULTY`** — a teacher reads their own record via `staff/me`, not the
    rest of the faculty's. The route did not exist before; `staff/me` was self-only,
    so a campus-wide view needed new API surface rather than a faked projection.
    The summary key is **`notIn`, never `absent`** — nobody has marked those people
    either way yet, and absence would be a claim the data does not support.
  - **`(scan)/layout.tsx` is role-gated, unlike `(vote)`** — it mirrors the API's
    `ATTENDANCE_SCAN` list exactly, same six roles and **without `HR_OFFICER`**.
    Adding a role the controller does not admit renders a page whose every read is a
    403, which is the mismatch that constant exists to prevent.
  - **`scripts/verify/attendance.mjs` is NOT idempotent.** It verifies the seed's own
    fixtures, so a re-run over the previous run's residue aborts with `409 That class
    already has an open session today.` Always
    `npm run db:seed && npm run db:rls` first. A `409` there is a dirty database, not
    a regression.
  - **Rebuilding `apps/web` under a running `next start` breaks it** — the rebuild
    swaps `.next/static` content hashes while the process holds the old manifest, so
    pages 404 on chunks. Restart the web server after a build; the API is immune
    (`node dist/src/main.js` loads once).
- `[ORCHESTRATOR 2026-10-13]` **The gap is now the same for all three web phases:
  no browser pass.** There is no browser driver on this host. `/vote/**`,
  `/admin/elections/[id]`, `/faculty/tasks/**`, `/student/tasks/**`, the parent Tasks
  section, `/scan`, `/admin/attendance` and `/faculty/attendance` are proven through
  the API they call and every route shell serves **200**, but **none has been
  rendered**. `ScanStation` is the highest-risk of the set — it is the only page
  designed for a viewing distance and an audio cue, neither of which a status code
  speaks to. **Owed before release**, together with moving the build off this
  compromised host.
- `[ORCHESTRATOR 2026-10-13]` **The browser pass is DONE, and it contradicted the entry
  above it.** 16/16 routes render clean in real headless Chrome 155
  (`scripts/verify/browser-pass/shots.mjs`, Node 24's native `WebSocket` over CDP, no
  new dependency): `/admin/elections`, `/admin/elections/[id]`, `/admin/attendance`,
  `/faculty/tasks`, `/faculty/tasks/[id]` (+ `/grading`, `/questions`),
  `/faculty/attendance`, `/scan`, `/student/tasks`, `/student/tasks/[id]`, `/vote`,
  `/vote/[id]`, `/vote/[id]/ballot`, `/vote/[id]/results`, `/account` — 0 uncaught
  exceptions, 0 error boundaries, 0 broken images, and no horizontal page scroll at
  1440px or 400px.
  - **"Proven through the API it calls and a 200 on the route shell" measures
    nothing.** On the first run **15 of the 16 routes were dead** behind a single
    uncaught `TypeError: (0 , l.campusHasFeature) is not a function`, and **all 15
    still returned HTTP 200** — Next serves the route shell whether or not the client
    bundle then crashes. A 200 measures the server, not the page. Anywhere this log
    says a web surface is "proven" without a render, it means the API only.
  - **The crash was the stale `next start`, not a bad bundle.** It survived a full
    `rm -rf apps/web/.next` + rebuild and cleared only on **server restart**. The
    rebuilt chunk came back **byte-identical** (same content hash) and its module
    graph is statically correct (`session.tsx` → `t(7949)` → barrel requiring `5609`
    = `feature-flags.js`, which does define `campusHasFeature`), so the fault was a
    process serving a chunk set whose module-id space no longer matched the webpack
    runtime the browser loaded. **Rebuilding alone reproduces it; only the restart
    clears it** — the note above says "pages 404 on chunks", which understates it:
    the observable symptom here was every route crashing on an undefined export.
  - **Overflow must be measured by actually scrolling.** The first corrected run
    still reported three phantom failures (703px on `/admin/elections`, 155px on
    `/faculty/attendance`, 109px on the task board). All three were the harness:
    `documentElement.scrollWidth - clientWidth` reports the content width of a
    `<table>` inside `TableWrap` (`overflow-x-auto`), which is *designed* to scroll
    internally. `body.scrollWidth` was exactly the viewport and
    `window.scrollTo(9999, 0)` left `scrollX` at **0**. The harness now scrolls and
    reads the offset back; `overflow.mjs` names a real culprit when there is one.
  - **Same lesson as the `tasks visible to faculty: 0` false alarm: check the
    harness before reporting a finding.** Both times the product was fine and the
    measurement was wrong.
- `[ORCHESTRATOR 2026-10-13]` **The last owed route is closed: 17/17.** The pass added
  `/parent/children/[id]` — the one route `SESSION-STATE.md` still named as owed — so
  the parent Tasks section is now rendered, not inferred. It is the **only** route in
  the pass that asserts on **content**: a parent page can render perfectly cleanly with
  the Tasks panel absent, so "no flags" proves nothing there. The step declares an
  `expect` regex and the pass fails if the panel is gone.
  - **Pick the assertion string carefully.** The first attempt matched
    `Assignments, activities, projects and quizzes`, which is the panel's visible *title*
    — and that string also lives in `student/Tasks.tsx` as a loading fallback, so the
    assertion would have passed for the wrong reason. It now matches
    `Set by your child's teachers`, which `grep` finds in exactly one file
    (`components/parent/ChildTasks.tsx:88`). **An assertion is only as good as its
    uniqueness; check that before trusting a green run.**
  - The parent's child id must come from **the parent's own** `/portal/children` — a
    parent sees only their own children, so the admin list is a different set — and the
    harness picks the child with the most tasks, so the panel renders rows rather than
    its empty state.
- `[ORCHESTRATOR 2026-10-13]` **The task matrix's residue is PUBLISHED and visible to
  parents, which contradicts a comment the harness itself carried.** Looking at the
  rendered parent page showed tasks literally titled `Verification closed 1791901544332`
  listed for a real child. Measured against the DB: faculty saw 10 tasks, **8 PUBLISHED**,
  **4 of them `Verification …`**. `tasks.mjs` is doing its job — it must create real
  tasks — but it leaves them published, and published means readable by every enrolled
  learner *and* their guardians. **This is demo-data hygiene, not a product defect**, and
  it is not new: it is the same class as the `409` in `attendance.mjs`. What is new is
  that the browser pass makes it *visible* — a screenshot of a dirty database looks like
  a product with junk in it. **Reseed before demoing or screenshotting**, and correct a
  wrong comment rather than leaving it to mislead the next reader.
- `[ORCHESTRATOR 2026-10-14]` **The `Modal` primitive could not be scrolled — one bug,
  34 components.** Reported from use: *"the modal shows but it can't be scrolled when
  inputting details."* `Modal` is used by **34** components, and every one of them was
  affected, because the defect was in the primitive and not in any form: the overlay was
  `flex items-center justify-center` with **no `overflow-y-auto`**, and the panel had **no
  `max-h`** and no internal scroll. A panel taller than the viewport was therefore
  **centred and stranded at both ends** — title and first fields above the fold, submit
  button below it, nothing to scroll. Measured on `/faculty/tasks` "New task": a **1087px
  panel at `top=-183` in a 720px window, with zero scrollers inside the overlay.**
  - **The fix has two independent mechanisms and both are load-bearing.** The panel is
    capped (`max-h-[calc(100vh-2rem)]`) and made a flex column — `shrink-0` header and
    footer, `min-h-0 flex-1 overflow-y-auto` body — *and* the panel sits inside an
    `overflow-y-auto` overlay with a `min-h-full` centring wrapper. This was discovered
    by accident: the first `--break` injection removed only the cap and the modal **still
    worked**, because the wrapper alone is sufficient. Do not remove either half as
    "redundant"; they fail differently.
  - `100vh`, **not `100dvh`**. A browser that rejects the `calc` drops the declaration
    entirely and **silently restores the bug**; `vh` never fails. The `dvh` version is
    more correct on mobile and is not worth the failure mode.
  - **A form that fits can hide the bug.** `/admin/users` "New account" is 648px, so it
    passed at 1440×900 and 1440×720 and looked healthy — then stranded the same way at
    600px (`top=-24`, submit button off-screen). That is the *"or a new users"* half of
    the report, and it is why the probe checks three window heights rather than one.
- `[ORCHESTRATOR 2026-10-14]` **The pass could not see this class of bug, so
  `modals.mjs` now closes that gap — and it tested its own teeth.** `shots.mjs` opens no
  modal, so every check in the repo passed while 34 components were unusable; a route
  screenshots cleanly whether or not a dialog inside it works. The new probe opens the
  modal and asks the only question that matters — *can this be filled in?* — by scrolling
  to the top and the bottom and reading back the rects of the title, first field, last
  field and submit button. **Never `scrollHeight` arithmetic**: same class as the
  `TableWrap`/`scrollWidth` mistake already recorded here in this log.
  - **A probe that only ever says OK is not evidence.** `modals.mjs --break` reinstates
    the pre-fix layout in-page and **must fail**; if a broken modal is judged usable, the
    probe has lost its teeth and its green run means nothing. It also takes a **baseline
    of the sideways-scroll test before opening the modal**, so a fault it merely opened on
    top of cannot be reported as one it caused.
  - **Its own first version was wrong twice, and both were caught by looking at the
    numbers rather than the verdict line:** it walked only *upward* for scroll
    containers, so it reported "0 scrollers" for a modal that scrolled perfectly (the
    scroller is a **descendant** of the dialog) — and its `--break` mode removed only the
    cap, which does not reproduce the bug at all. **Read the measurements, not the
    summary.**
- `[ORCHESTRATOR 2026-10-14]` **Found while measuring, recorded, not fixed:
  `/admin/users` scrolls sideways at 400px.** The baseline shows the page scrolls
  **before any modal is opened**, so it is real, pre-existing, and unrelated to the modal
  work. It also revises a claim this repo repeats: "no horizontal page scroll at 1440px or
  400px" was only ever verified over the **17 routes `shots.mjs` covers** — `/admin/users`
  is not one of them. **A verification claim is bounded by the set it ran over**, and that
  bound is easy to forget once the number is written down as a property of the product.
- `[ORCHESTRATOR 2026-10-14]` **The instrument was vacuous: the phone-overflow check
  could not fail, so every "no horizontal scroll" claim this log carries was not
  evidence.** `shots.mjs` and `overflow.mjs` both set the phone viewport with
  `Emulation.setDeviceMetricsOverride { width: 400, mobile: true }`. Under mobile
  emulation Chrome widens the **layout** viewport to fit its content: a requested
  **400 reports `window.innerWidth === 646`**, so `scrollX` can never move and every
  page answers "no sideways scroll". Verified at `deviceScaleFactor` 1 and 2 and with
  explicit `screenWidth`/`screenHeight` — all report 646 and no scroll.
  **`mobile: false` reports 400 and observes overflow correctly.** This explicitly
  revises the claim recorded above in this log — *"no horizontal page scroll at 1440px
  or 400px"* — and the same claim in `SESSION-STATE.md`. It is the **same failure class
  already logged twice here** (the `scrollWidth` arithmetic, and "tasks visible to
  faculty: 0"): **check the harness before believing the finding.** With the config
  corrected, `shots.mjs` is **17/17 routes clean** — the first run where that means
  anything — and `overflow.mjs` reports `/admin/users` at 400px as
  `documentElement.scrollWidth = 390`, `window.scrollX -> 0`, **0 unclipped offenders**.
  - **A culprit filter must not count an element that is itself a scroll container.**
    `overflow.mjs`'s culprit filter no longer counts `el.scrollWidth` for such an
    element, and a new `--break` mode was added; at 400px an injected 900px box **is**
    detected (`window.scrollX -> 500`). `shots.mjs`'s own phone check was moved to
    `mobile: false` too.
- `[ORCHESTRATOR 2026-10-14]` **The `/admin/users` sideways scroll's root cause, now
  fixed — one word: `TableWrap` carries `relative`.** Tailwind's `sr-only` is
  `position: absolute`, and `/admin/users` renders `<span className="sr-only">Actions</span>`
  in a table header cell. The table is **681px wide inside a 358px `overflow-x: auto`
  wrapper**, so the span's static position is **x≈645**; no ancestor between it and
  `BODY` was positioned, so its **containing block was `BODY`** — and an
  absolutely-positioned box is clipped only by ancestors in **its own** containing-block
  chain, so the wrapper never clipped it. It fed the document's scrollable overflow:
  **`html.scrollWidth = 646`** (that span's right edge, exactly) with the page scrolling
  **256px** sideways. Proofs: `overflow: hidden` on the wrapper changed **nothing**,
  `display: none` on the table fixed it, and an element-hiding bisect descended straight
  to that span. **Making `TableWrap` positioned puts such boxes back inside the clip —
  one word, every table in the app.**
- `[ORCHESTRATOR 2026-10-14]` **The corrected check then found two real overflows —
  `/faculty/tasks/[id]` (109px) and `/faculty/attendance` (10–20px), both fixed.** So
  the measurement was wrong *and* the product was wrong: the vacuous check had been
  hiding real bugs.
  - **`/faculty/tasks/[id]` overflowed 109px.** `PageHeader`'s action group was
    `shrink-0` on a row that could not break the line — **five buttons, 493px at a
    400px viewport.**
  - **`/faculty/attendance` overflowed 10–20px, then 4px after the `CardHeader` fix,
    then 0** once the leaf action groups themselves wrapped: four "All present / All
    late / All absent / All excused" chips measured **357px inside a 390px viewport**
    with 20px card padding.
  - **The mechanism worth recording: a flex container that does not wrap can never
    shrink below the SUM of its children, so wrapping the row that CONTAINS an action
    group is not enough — the action group itself must also wrap.** Both the primitive
    and the call sites needed the change.
  - **What changed:** `CardHeader`'s outer row became `flex flex-wrap ... gap-x-4
    gap-y-3` and its action wrapper went from `shrink-0` to `ml-auto flex min-w-0
    flex-wrap items-center gap-2`; `PageHeader`'s actions wrapper went from `shrink-0`
    to `min-w-0 flex-wrap`; `flex-wrap` was added to five card-header action groups
    (`PositionEditor:187`, `AttendanceLive:492`, `AttendanceTaker:302`,
    `TaskGrading:321`, `AcademicSetup:486`) and to the `/faculty/attendance` "Time me
    in / Scan station" group.
- `[ORCHESTRATOR 2026-10-14]` **Honest limits on the overflow work — what is NOT
  proven.** A **47-route sweep** at 400px (every static route, one role each) went
  **46/47**, `/admin/users` the only offender, and is expected to be **47/47** after the
  final `flex-wrap` fix; **no other route overflows.** That sweep covers **static**
  routes at **one width (400px)** and **one role each** — not every page state; detail
  routes such as `/faculty/tasks/[id]` are covered by `shots.mjs` instead. **`npm test`
  was not re-run** — every change is web-presentational (Tailwind class strings in JSX)
  and the web build is clean (`✓ Compiled successfully`); this is *not* a full
  regression run. The two throwaway diagnostic probes live in `%TEMP%`, **not the repo**,
  and are not project artifacts. **The changes are uncommitted on top of `a9c161d`** —
  no hash to cite, so refer to them by date (2026-10-14) — and the rebuild kit at
  `C:\Users\Venj Young\rebuild-kit\` is still one commit behind (`03a1465`); regenerate
  it against the new HEAD once this lands.
- `[ORCHESTRATOR 2026-10-14]` **Correction to the entry above — the sweep is now 49/49,
  verified, and that entry's "expected to be 47/47" is superseded.** The 47-route list
  omitted the two **signed-out** pages, `/` and `/sign-in`. Both are real, user-facing,
  and the first thing a phone renders, so exempting them left the two pages every family
  hits first as the only unmeasured ones — in a tool written specifically to stop routes
  falling outside the net. They were measured individually with `overflow.mjs` (both
  clean) and then added to `routes.mjs` under a `public` pseudo-role that clears storage
  instead of seeding a token, since seeding a session would make the app redirect away
  from the page under test. `routes.mjs` now lists **all 49 static routes** (49
  `page.tsx` files minus the 13 dynamic ones, verified by walking `apps/web/src/app`) and
  was independently re-run: **`49/49 routes with no phone-width overflow at 400px`, exit
  0**, no skips and no login failures. Keep that list in step with
  `find apps/web/src/app -name page.tsx`; a route missing from it is a route this tool
  silently does not cover, which is the failure mode it was written to fix.
- `[ORCHESTRATOR 2026-10-14]` **Reconnaissance for the admissions portal — what is
  greenfield.** An online applicant-intake system (families with no account) does not
  exist. Confirmed by search: no `Application`/`Applicant`/`Admission` model, module,
  route or page; no `Document`/`Requirement`/`Credential`/`Checklist` model; no
  admissions `MediaKind`. The four facts that decide the design:
  **(1) Tenancy.** `withTenant()` sets `app.tenant_id` transaction-local, and every
  standard RLS policy is `"campusId" = NULLIF(current_setting('app.tenant_id', true),
  '')` with `FORCE ROW LEVEL SECURITY` — so with **no** campus set the policy is
  `campusId = NULL`, which matches nothing: **fail-closed, zero rows readable and
  writable.** At the app layer you never reach a query anyway — `requireTenantCampusId()`
  throws **400** on every campus-scoped route. An anonymous endpoint must therefore
  resolve the campus **server-side** (from the window/code) and enter `withTenant()`
  itself; it must never take a campus id from the request body. `User` is the one table
  whose policy deliberately admits an unset tenant, because login must resolve an account
  by email before any campus is known — precedent worth studying, not a door to reuse.
  **(2) Student creation is not composed.** `POST /students` creates a Person + Student
  only; `POST /users` creates a login separately; the seed composes them by hand. Nothing
  creates Person + Student + Guardian + User + Enrollment together, so the approval path
  is a new transaction, not a call to an existing one.
  **(3) There is no invite or password-reset flow at all** — no token table, no
  `mustChangePassword` column, and `POST /users` defaults to the hardcoded
  `ChangeMe_123`. "Provision a login invite" on approval therefore needs building, not
  wiring.
  **(4) The authenticated media pipeline cannot be borrowed.** `POST /v1/media` is behind
  `JwtAuthGuard` + `requireTenantCampusId()`, so an anonymous uploader cannot reach it,
  and no `MediaKind` fits an admissions credential. Its *validation* is the part to
  reuse (magic bytes for JPEG/PNG/WEBP, 5 MB cap, explicit SVG rejection, dimension-parse
  polyglot check, server-generated uuid names, storage outside any web root) and its
  *signed-URL serve* (HMAC-SHA256, 15-min TTL, campus-bound, `timingSafeEqual`, served
  `nosniff` + `default-src 'none'; sandbox`) is a reusable primitive for showing an
  applicant their own document. The upload route itself must be new.
  **Also greenfield:** strands, programs and departments are **not models** —
  `Section.program` is a free-form nullable string and grade levels are free-form strings
  (`"G7"`, `"1st Year"`). The existing level-branching precedent to copy is the election
  eligibility picker (`EligibilityPicker.tsx`, `useEligibilityOptions` in
  `components/admin/elections/helpers.ts`, and the `GRADE_LEVELS` map in
  `components/registrar/types.ts:599-603`), which narrows level → grade → program and
  builds grade options from **real campus sections** rather than a hardcoded list.
  **And:** the web app has no `middleware.ts` — public/portal separation is client-side
  via `SessionProvider`, and only `/` and `/sign-in` genuinely render without a token, so
  a public `/apply` route group must not mount `SessionProvider`.

