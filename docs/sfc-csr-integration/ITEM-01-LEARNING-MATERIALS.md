# Item #1 — Learning Materials (S22): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/tasks/materials.*`, `apps/web/src/components/{faculty/Materials,student/ClassMaterials}.tsx`.
**Tracked by:** issue #72 (Parity D2), parent issue #71.

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `c09eeb7` | API layer: `MaterialsService`, `MaterialsController` (`/tasks/loads/:loadId/materials` GET+POST, `/tasks/materials/:id` PATCH, `/tasks/materials/:id/{archive,unarchive}` POST), `MaterialsStudentController` (`/student/materials` GET); `tasks.module.ts` registration; `001-rls.sql` adds `LearningMaterial` to the standard tenant-isolation array |
| `559c23a` | Faculty `Tasks.tsx` mount (message says "WIP pending completion" — a bad message on a content-complete commit; kept as-is because history rewriting is forbidden; the tree is final) |
| `6176cc1` | `schema.prisma`: `LearningMaterial` model + back-relations on `Campus`, `SectionSubject`, `User`; indexes `(sectionSubjectId, archivedAt)` and `(campusId, sectionSubjectId)` |
| `105ce2e` | Web: `faculty/Materials.tsx` (course-page card), `student/ClassMaterials.tsx` (learner course pages), `student/Tasks.tsx` mount |

## Design decisions (ported from legacy, not reinvented)

1. **Ownership is the tasks fact**: `resolveLoad`-equivalent in `MaterialsService` — a teacher authors only on their own loads; oversight (`SUPER_ADMIN`, `CAMPUS_ADMIN`) reads. No `@Roles()` on the routes; the flag + gate do the work.
2. **Feature flag**: every route calls `assertFeatureEnabled(campusId, 'tasks')` before any tenant work — the same switch that governs the tasks module; production flags untouched.
3. **Visibility is the server's truth**: archived rows vanish from the learner projection; `availableFrom` is a schedule, not a suggestion — the learner payload simply omits not-yet-visible materials; the faculty projection carries `visible` computed server-side.
4. **`linkUrl` external-only** (http/https): media-module URLs are short-lived signed links and would rot in a stored row. File attachments are a documented follow-up slice with a real `mediaAssetId` FK.
5. **Both-empty refused**: a material must have a note or a link (create) and can never be edited into having neither (update merge rule).
6. **Separate `MaterialsService`** rather than editing the 3,000-line `TasksService`: `tasks.service.ts` is byte-untouched in this branch; the two mirrored gates are documented as deliberate duplication with consolidation named as the follow-up.
7. **Audit after commit**: `task.material.created|updated|archived|unarchived` rows via `AuditService.write()`, the same ordering TasksModule documents.
8. **RLS**: `LearningMaterial` carries `campusId` and takes the standard tenant-isolation policy; every read/write runs inside `withTenant`.

## Verification performed

- `prisma validate` — schema valid (with synthetic `DATABASE_URL`; sandbox has no Postgres).
- `npm run typecheck -w apps/api` and `-w apps/web` — both clean with the generated client.
- Every pushed file byte-diffed against the raw.githubusercontent copy of the branch — **9/9 code files IDENTICAL** (the parity matrix doc differed by one trailing newline from the API-side push; corrected in the same commit as this file).
- Structural review of the authz path on both controllers: `requireTenantCampusId()` + `JwtAuthGuard`/`RolesGuard` + service-level gates, no route bypasses tenant scoping.

## Not verified here (honest limits)

- No runtime/API behavior test in the sandbox (no PostgreSQL/Neon access): the RLS policy application, live 403s for foreign-campus loads, and the learner visibility cut must be exercised by the repo's own verify matrices once the schema reaches a non-production database. The legacy module's `materials.spec.ts` is the reference for the behavior contract; per the integration ground rules no test code was added in this pass — porting that spec is the natural follow-up before merge.

## Rollback

All changes are additive. Reverting the five commits restores the pre-integration tree byte-for-byte; no data migration is destructive and nothing touched production.
