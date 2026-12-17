# Item #8 — College structure: departments, courses, class officers (P39): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration` — schema landed (`c68cae7`, transcription-drift correction `9da8211`). Awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/academic/academic.college.{controller,service,dto}.ts`, `packages/shared/src/officers.ts`, `scripts/db/012-college-structure.sql`, `apps/web/src/components/faculty/MyDepartment.tsx`, `apps/web/src/app/(faculty)/faculty/department/page.tsx`.
**Tracked by:** parity matrix rows C2/C3 (workplan item #8), parent issue #71.

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `5d1584b` | Shared: `packages/shared/src/officers.ts` (OfficerScope values, scope labels, the standard Philippine class-officer slate in ceremony order, `isOfficerScope`/`isValidOfficerPosition`) + barrel export |
| `3bf3d0d` | API: `academic.college.dto.ts` (7 DTOs), `academic.college.controller.ts` (`GET/POST /academic/departments`, `PATCH /academic/departments/:id`, `POST /academic/departments/link-sections`, `GET/POST /academic/courses`, `PATCH /academic/courses/:id`, `GET/POST /academic/officers`, `DELETE /academic/officers/:id`, `GET /academic/department-students` — same role sets as legacy: COLLEGE_READ/WRITE + OFFICER_WRITE incl. FACULTY), `academic.college.service.ts`, `academic.module.ts` registration |
| `44e8dc6` | Fix: `activeYearId` — the first cut ported the legacy helper querying `AcademicYear.isActive`, a column this repo does not have; replaced with this repo's convention (the year containing today, else the most recent by `startsAt desc` — the same pick `academic.service.ts` makes for the overview year). Verified no other legacy-only column assumptions exist: `AcademicLevelType.COLLEGE`, the Role values used by the gates, `Person.sex/photoAssetId`, `Section.{facultyId,levelType,program}` all present in the i-learn schema |
| `88639ef` | RLS: `Department`/`Course`/`ClassOfficer` join the standard tenant-isolation array in `scripts/db/001-rls.sql`; Web: `/faculty/department` route + `components/faculty/MyDepartment.tsx` |
| `c68cae7` + `9da8211` | Schema: `OfficerScope` enum + `Department` + `Course` + `ClassOfficer` models + `Section.courseId` + `Subject.departmentId` wires + back-relations on Campus/AcademicYear/User/Student. `9da8211` supersedes `c68cae7`'s file: four transcription drifts corrected (the dropped `CandidateStatus.DISQUALIFIED` line fell in the seam between two read chunks, two shortened section-separator comments, missing trailing newline; 2316 of 2321 lines verified byte-identical against the prepared file on the first pass). `prisma validate` clean |

## Design decisions (ported from legacy, not reinvented)

1. **Ownership facts unchanged.** Registrar-grade roles (SUPER_ADMIN/CAMPUS_ADMIN/REGISTRAR/DEAN) run the structure and record any slate; a FACULTY records only a class they advise or teach any load in this term (`assertSectionAuthority`); every picked student must be ENROLLED in the unit's sections (`assertEnrolledIn`); a department head must be staff (`assertStaff`); duplicate codes map to honest 409s (`mapWriteError` on P2002).
2. **The degrade contract did not survive the port — deliberately.** Legacy shipped its three tables via an owner-run SQL script (`012-college-structure.sql`) that could lag a code deploy, so the legacy service probed `information_schema` (5-min TTL) and answered `{ready:false}` / 503 until the owner ran it. This repo keeps schema and tables in lockstep (`prisma db push` + `001-rls.sql`), so the probe, the 503-on-write path and the `ready:false` reads are gone; `ready: true` stays in every read payload so the faculty page's wire contract is unchanged.
3. **No feature flag on these routes**, exactly like legacy: college structure is core academic setup, not a purchasable module.
4. **Audit after commit** via `AuditService.write` (`college.department.created/updated`, `college.course.created/updated`, `college.sections.linked`, `college.officers.saved`, `college.officer.removed`) — the same ordering the tasks/materials modules document. Legacy wrote best-effort rows inline; the port follows this repo's surfaced-failure pattern instead.
5. **Officer slates replace wholesale** per unit per year, and the create's scope columns are conditioned EXACTLY like the delete filter — a DEPARTMENT slate carrying a stale sectionId must not store rows the next save's replace-filter can never match (the legacy comment is preserved in the port).
6. **RLS is the tenant wall**: all three tables carry campusId and take the standard `app.tenant_id` pattern (`88639ef`); the service-level ownership facts sit behind it, never instead of it.
7. **Wire columns are additive and nullable**: `Section.courseId` (the course a college set belongs to; `program` stays as the denormalized display label) and `Subject.departmentId` (college subjects only). Basic Ed rows keep NULL — no backfill required. `linkSectionsToCourses` is the one-click idempotent wiring for legacy rows (program label → course code).
8. **The page has no nav entry — faithful to legacy.** The legacy `/faculty/department` page is reachable by URL only (no portals.ts line, no command-palette entry). Ported as-is; a nav entry is a one-line follow-up if the owner wants the surface discoverable.

## Verification performed

- `prisma validate` on the prepared schema file — valid (synthetic `DATABASE_URL`; sandbox has no Postgres).
- `tsc --noEmit` on apps/api against the generated client (Department/Course/ClassOfficer delegates verified present): the college module compiles with **zero errors**; the only remaining repo errors are pre-existing spec files untouched by this item.
- Structural review of the authz path on every route: `requireTenantCampusId()` + `JwtAuthGuard`/`RolesGuard` + role sets + service-level gates; no route bypasses tenant scoping and no gate can be widened from the client.
- Scope check that kept the item honest: legacy's `ClassOfficers.tsx` exists but is mounted nowhere — out of C2's parity scope, documented here, not ported.

## Not verified here (honest limits)

- No runtime/API behavior test in the sandbox (no PostgreSQL/Neon access): live 403s for foreign-department writes, the officer replace-filter, the enrolled-in roster gate and the department-students master list must be exercised by the repo's verify matrices once the schema reaches a non-production database. Per the integration ground rules no test code was added in this pass.
- ~~The schema commit had not landed when this record was written~~ — resolved: `c68cae7` + `9da8211` carry the prepared file; the parity matrix C2/C3 rows cite the complete SHA set as of the same-day matrix update commit.

## Rollback

All changes are additive (one new shared file + barrel line, three new API files, one module-registration edit, three table names in the RLS array, two nullable wire columns + three new models + back-relations in the schema, two new web files). Reverting the item's commits restores the pre-item tree; no data migration is destructive and nothing touched production.
