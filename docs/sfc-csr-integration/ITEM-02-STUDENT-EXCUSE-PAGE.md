# Item #2 — Student excuse-letter page (R1): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/web/src/app/(student)/student/excuse/page.tsx` (Wave 3), `apps/api/src/modules/excuses/excuses.{controller,service}.ts` (student roles + clamps).
**Tracked by:** issue #73 (Parity R1 quick win).

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `ff9071a` | API: `@Roles` gains `Role.STUDENT` on `POST /excuses` and `GET /excuses`; `submit()` STUDENT clamp (dto's `studentId` replaced by the caller's own record — server is source of truth, 404 when unlinked); `list()` STUDENT clamp (pinned to `Student.userId`, never widened by a query param, empty result when unlinked) |
| `a39b7ca` | Web: `/student/excuse` page (list + submit modal, three honest statuses, decision notes, Backfilled badge, Manila-date form, friendly 4xx mapping); `lib/portals.ts` nav entry after Attendance |

## Honest scope correction

The workplan classified this item as "page only — API exists". That was half true:
the endpoints existed, but **the STUDENT grant and its server-side clamps did
not** — i-learn's controller allowed only PARENT/staff, so a student caller
would have been 403'd on both list and submit. The API half (`ff9071a`) is
therefore part of this item, not an extra.

## Design decisions (ported from legacy, not reinvented)

1. **A STUDENT always files for themselves.** The dto's `studentId` is the
   caller's own record or nothing — the student UI sends it, but the server is
   the source of truth and ignores it for a STUDENT caller. A guessed or
   replayed id can never create a cross-student write.
2. **List is clamped, not filtered client-side.** A STUDENT sees only their own
   letters, pinned to `Student.userId`; a query param can never widen the read;
   an account with no linked student record yields an empty result, never a
   campus-wide read.
3. **Role list only says who may knock.** `decide`, `summary`, and `mine`
   stay staff/parent exactly as before; only POST and GET gained STUDENT.
   Tenant isolation is unchanged (`withTenant` + RLS; audit rows after commit).
4. **The three honest statuses.** PENDING explains an absence still under
   review; APPROVED says the covered day counts as excused; REJECTED points to
   the school's note. Decision note, deciding staff member, and the
   retroactive (Backfilled) badge are always visible.
5. **Friendly 4xx mapping.** The duplicate-date 409, future-date 400, and
   unlinked-record 404 become sentences a student can act on — raw Nest
   validation prose is never surfaced.
6. **Manila-timezone filing.** The date input is anchored to the school's
   timezone, future dates are blocked client-side, and a past-day filing says
   up front that the adviser will verify it (the backfill case).
7. **Payload shape is identical for parent and student filings.** One wire
   format; the server does the pinning. No student-specific endpoint.
8. **Deliberate adaptation — no offline outbox lane.** The legacy page queued
   submissions in a write-outbox when the network died; i-learn has no outbox
   infrastructure, so every failure here is an honest visible error. Queueing
   returns if/when i-learn ships one.

## Verification performed

- `npm run typecheck -w apps/api` and `-w apps/web` — both clean.
- Excuses test suite: 2 suites, **24/24 passing** (parent/staff behavior
  unchanged by the new role branch).
- Every pushed file byte-diffed against the branch copy on GitHub —
  controller, service, and `portals.ts` show zero diff; the new page is
  byte-identical to the locally typechecked file.
- Structural review of the authz path: `requireTenantCampusId()` +
  `JwtAuthGuard`/`RolesGuard` + service-level clamps; no route bypasses tenant
  scoping and no clamp can be widened from the client.

## Not verified here (honest limits)

- No runtime/API behavior test in the sandbox (no PostgreSQL/Neon access):
  live 403s for a foreign studentId, the unlinked-account 404/empty result,
  and the EXCUSED attendance flip on approval must be exercised by the repo's
  verify matrices against a non-production database. The legacy module's spec
  files are the reference contract; per the integration ground rules no new
  test code was added in this pass.

## Rollback

Two commits, both small and additive in behavior (one role grant + two clamp
branches + one new page + one nav line). Reverting `a39b7ca` then `ff9071a`
restores the pre-item tree; nothing touched production or any migration.
