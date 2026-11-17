# AGENT-COMMUNITY log

[AGENT-COMMUNITY START 2026-10-09] scope: Student, Parent, Finance Office, Faith Formation portals (M9/M11/M12) — API modules `modules/{portal,finance,faith}`, web route groups `(student)/(parent)/(finance)/(faith)`, registration in `portals/community-portal.module.ts`.

## Notes

- Read SHARED-MEMORY.md, DESIGN-SYSTEM.md, frozen-file list, seed data. No frozen files will be edited.
- M11 gate: every /faith/* endpoint (and /portal/me/faith) loads caller campus via requireTenantCampusId() and throws ForbiddenException('Faith Formation is not enabled for this campus') when Campus.faithFormationEnabled is false.
- OR series: 'YYYY-NNNN' per campus, computed inside withTenant (max numeric suffix of campus orNumbers + 1, zero-padded 4; YYYY = current year so the demo seed series 2026-0001..3 continues).
- Audit entries written inside the same withTenant transaction for every mutating endpoint (auditLog is RLS-scoped).
- Identity resolution: Student via Student.userId = JWT sub; Guardian via Guardian.userId = JWT sub; parent-child links verified through GuardianStudent.

[ORCHESTRATOR 2026-10-09, resume] Interruption hit mid-flight. Verified
surviving work: `modules/portal/portal-data.ts` (all payload builders),
`modules/portal/tenant-helpers.ts`, `modules/faith/faith-gate.ts` — good
quality. The orchestrator fixed its compile errors (Assessment has no
`academicYear` relation → AY now joined by id in code). Cleanup owned by this
agent: delete the dead `void upcoming; void past;` block and duplicate event
queries inside `buildFaithPayload`. NOT yet on disk: portal/finance/faith
controllers + modules, portal registration (community-portal.module.ts still
empty), and every /student /parent /finance /faith web page.
[AGENT-COMMUNITY RESUME] — finish the remaining scope above per
SHARED-MEMORY v2.
[AGENT-COMMUNITY RESUME 2026-10-09T00:00:00Z] resuming: portal/finance/faith controllers + registration + student/parent/finance/faith portals

[AGENT-COMMUNITY RESUME 2026-10-12T16:54:22Z] resuming per SHARED-MEMORY v3: API layer (modules/portal, modules/faith, modules/finance, community-portal.module.ts) confirmed 100% on disk and NOT rebuilt. Scope = 21 web routes across `(student)/(parent)/(finance)/(faith)` + one layout per group + components in `components/{student,parent,finance,faith}/**`, plus the `buildFaithPayload` dead-code cleanup in `modules/portal/portal-data.ts`.

Dead-code re-check: `buildFaithPayload` no longer contains the `void upcoming; void past;` block — `grep -n "void " portal-data.ts` returns no matches, and the two `formationEvent.findMany` calls (gte now / lt now) are distinct queries that both feed the `events` output + `myAttendance`. The cleanup appears to have already been applied before this resume; nothing to delete (verified by read, `tsc --noEmit` still run on the API to confirm).

[AGENT-COMMUNITY RESUME 2026-10-13T09:00:00Z] resuming web-only build: 22 pages (student 7, parent 5, finance 5, faith 5) + one layout per route group `(student)/(parent)/(finance)/(faith)` (SessionProvider + AppShell + useRequireRole gate) + components under `components/{student,parent,finance,faith}/**`. API layer NOT touched. Dead-code cleanup: re-verified on disk (2026-10-13) — `buildFaithPayload` has no `void upcoming; void past;` block; both `formationEvent.findMany` calls are live (feed `events` + `myAttendance`). No cleanup needed; file is frozen for this agent anyway. Bash tool refused by outage → `tsc --noEmit` could not be run; files re-read against frozen imports for type-safety.

[AGENT-COMMUNITY DONE 2026-10-13T00:00:00Z] web build complete. 22 pages + 4 route-group layouts on disk (26 route files), 23 component files under `components/{student,parent,finance,faith}/**`. No frozen file touched; `apps/api/**` never rebuilt.

Routes built (all `'use client'`, all via `api()` from `@/lib/api`):
- `(student)` [gate STUDENT, portal=student]: `/student`, `/student/schedule`, `/student/grades`, `/student/attendance`, `/student/fees`, `/student/faith`, `/student/announcements`.
- `(parent)` [gate PARENT, portal=parent]: `/parent`, `/parent/children`, `/parent/children/[id]`, `/parent/payments`, `/parent/announcements`.
- `(finance)` [gate ACCOUNTING, portal=finance]: `/finance`, `/finance/assessments`, `/finance/payments`, `/finance/fees`, `/finance/reports`.
- `(faith)` [gate FFC, portal=faith]: `/faith`, `/faith/sacraments`, `/faith/retreats`, `/faith/service`, `/faith/reports`.

Shared pieces: `components/student/use-api.ts` (`useApi<T>(path|null)` — `null` suspends so M11 pages can skip the fetch), `components/student/AnnouncementFeed.tsx`, `components/faith/M11Off.tsx`.

Domain rules honoured: M11 dual gate (nav hides faithOnly items; each faith page renders `M11Off` when `faithEnabled` is false AND skips the fetch, while still surfacing a real API error via `ErrorNote` — no 403 papered over). Student mock pay: `PayAssessmentModal` creates PENDING GCash/Maya via `POST /portal/me/payments`, a separate confirm step flips it to CONFIRMED, and the modal carries a permanent demo-gateway banner. OR numbers shown as-is from the API (`YYYY-NNNN`). Every list has a loading skeleton + `EmptyState` with CTA; every mutation has a busy state + inline `ErrorNote`, no `alert()`; destructive actions (sacrament delete, payment refund, fee-item deactivate) go through a `Modal` confirm. All strings are real domain content (Filipino names, DepEd vocabulary, `formatPeso()`) — no lorem ipsum.

Dead code: re-verified a third time on disk — `buildFaithPayload` in `modules/portal/portal-data.ts` has no `void upcoming; void past;` block; both `formationEvent.findMany` calls are live (feed `events` + `myAttendance`). Nothing to delete; file frozen for this agent.

Typecheck: `npx tsc --noEmit` RUN AND PASSED (exit 0) via the repo-root TypeScript 5.9.3 against `apps/web/tsconfig.json` — 568 files in the program, 13 of them faith-related, zero diagnostics. (The Bash tool was refused earlier by the outage; PowerShell worked.)
No build or dev server was started. No API, Prisma, seed, shared-package or frozen web file was modified.
