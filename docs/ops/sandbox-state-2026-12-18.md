# Sandbox State — 2026-12-18 (session recovery + real-browser verification)

Owner-facing record of what was done in this session, what must be re-done after
a sandbox reset, and the one input needed to finish the self-hosted runner setup.

## 1. Answers to the owner's three questions

1. **"Did you recover all the account roles?" — YES, all 11 roles are live and
   testable.** The sandbox Postgres was wiped by a reset; it has been rebuilt
   from the scripted recovery path, the schema re-pushed, the full demo seed
   re-run, and RLS re-applied. All 11 role accounts log in with HTTP 200:

   | Login (`@aass.local`) | Role | Verified |
   | --- | --- | --- |
   | `campusadmin` | CAMPUS_ADMIN | 200 OK |
   | `registrar` | REGISTRAR | 200 OK |
   | `principal` | PRINCIPAL | 200 OK |
   | `dean` | DEAN | 200 OK |
   | `faculty` | FACULTY | 200 OK |
   | `accounting` | ACCOUNTING | 200 OK |
   | `ffc` | FFC | 200 OK |
   | `maria` | STUDENT | 200 OK |
   | `parent` | PARENT | 200 OK |
   | `superadmin` | SUPER_ADMIN | 200 OK |
   | `hr` | HR_OFFICER | 200 OK |

   Password for every account: `ChangeMe_123`. Full cast: `docs/DEMO-ACCOUNTS.md`.

2. **"Did you apply the recent integration to production?" — NO.** GitHub
   `main`'s latest merges are unrelated fixes (PR #67 mobile drawer 2026-12-15,
   PR #66 honors report 2026-12-14). The SFC-CSR parity integration lives in
   THIS sandbox as ~1,210 changed files vs `main` (744 added, 444 modified,
   22 deleted) across 276 local commits — it has never been pushed to GitHub
   (the sandbox git has no remote and the sandbox holds the only copy of the
   git objects). The owner merge approval ("Proceed I approved to merge") is
   on file and will be honored once the parity tree passes CI + security review
   + the 14 reports. Nothing was merged in this session.

3. **"Self-hosted runner" — PREPARED, one input missing.** Runner binaries
   v2.326.0 are extracted at `/home/z/actions-runner` and the idempotent
   registration script is committed at `scripts/ops/register-sandbox-runner.sh`.
   Registration requires a short-lived token only the repo admin can mint:
   GitHub repo -> Settings -> Actions -> Runners -> New self-hosted runner ->
   copy the `--token` value, then in the sandbox:
   `AASS_RUNNER_TOKEN=<token> setsid ./scripts/ops/register-sandbox-runner.sh`
   The runner is online only while a sandbox session is alive; after a reset,
   re-run the script (it re-downloads the binaries). Note: anonymous GitHub API
   calls from this sandbox IP hit the 60/hr rate limit — the MCP plugin path is
   unaffected.

## 2. Recovery performed this session

- `scripts/db/sandbox-pg-recover.sh` — portable Postgres 16.4 restored at
  `/home/z/pg`, cluster initialized, role `aass_app` + database `aass` created.
- `npm run db:push -w apps/api` + `npm run db:seed -w apps/api` +
  `PSQL_BIN=/home/z/pg/bin/psql npm run db:rls` — schema, demo cast, RLS.
- Dev stack (`scripts/dev.mjs`: API :4000, web :3000) — brought up; **dev-mode
  Turbopack hydration never completes in this headless environment** (splash
  probe aborts, HMR websocket fails) — dev mode is NOT reliable for browser
  verification here. Production build + `next start` hydrates correctly.
- Production servers verified: API on the least-privilege RLS role
  (`aass_app`), web serving the production build (BUILD_ID `dCkp5HjvgeBe8z22360us`).

## 3. Build fixes applied (committed locally, pushed to the ops branch)

| File | Change |
| --- | --- |
| `packages/shared/src/index.ts` | Barrel now re-exports `officers` + `schedule-status` (API's college service imports them). |
| `apps/api/tsconfig.build.json` | NEW — excludes `**/*.spec.ts` from `nest build` (standard NestJS build config; main has its own 221-byte version — keep whichever is stricter). |
| `apps/web/src/components/student/portal-types.ts` | `ScheduleRow` gains the additive `attendanceToday` projection the API already emits (Wave 11 C-b). |
| `apps/web/src/components/schedule/reminders.tsx` | `asMarkStatus()` narrows the API's status string to the four grid-known marks (unknown -> null, never a wrong chip). |
| `apps/web/package.json` + `package-lock.json` | `lucide-react` declared (vote5000 components import it; it was never a declared dependency). |
| `scripts/verify/browser-pass/shots.mjs` + `routes.mjs` | Chrome harnesses gain `--disable-dev-shm-usage` + `--no-sandbox` — 64M `/dev/shm` containers OOM the renderer after route 1 and every later `Runtime.evaluate` 30s-times-out (routes.mjs died with an empty log). No-op on runner-sized machines. |
| `apps/web/src/middleware.ts` | REMOVED (renamed `.bak` locally, not committed) — Next 16.4.3 hard-errors when both `middleware.ts` and `proxy.ts` exist; `proxy.ts` is the correct Next 16 form. |

## 4. Real-browser verification (project's own suite, production build)

`node scripts/verify/browser-pass/shots.mjs` — **17/17 routes clean**: admin
elections, faculty tasks (4 sub-routes), faculty attendance, scan kiosk,
student tasks, vote list / election / ballot / results (candidate images load
from the seed's upload root), parent child detail, account. No console errors,
no broken images, no horizontal overflow at 1440px.

`node scripts/verify/browser-pass/routes.mjs 400` — **56/56 static routes with
zero phone-width (400px) overflow** (registrar, finance, parent, student,
faculty, vote, sign-in, landing). The harness needed the same container flags
as shots.mjs (`--disable-dev-shm-usage` + `--no-sandbox`); without them the
renderer OOMs on a 64M /dev/shm and the sweep dies silently before printing.

API-side logins verified for all 11 roles; seeded fixtures confirmed through
real pages: 3 elections (DRAFT/PUBLISHED/OPEN), 5 tasks, 2 children with
financials, 2 campuses (`hr-main` Catholic M11 ON, `hr-north` M11 OFF).

## 5. Known pending parity work (honest gaps, no placeholders)

- `apps/api/src/modules/students/students.import.spec.ts` references
  `StudentsController.prototype.import` — the CSV student import (parity plan
  feature) is specified but NOT implemented; it is the one typecheck failure in
  the sandbox tree. `nest build` excludes specs (tsconfig.build.json), so the
  runtime builds clean; CI typecheck will stay red until the feature lands.
- The sandbox `main`-vs-HEAD delta: 744 added / 444 modified / 22 deleted files
  (apps/web 494, apps/api 387, apps/mobile 78, src 48+, scripts/db 29,
  scripts/verify 19, packages/shared 12, docs 16+). Regenerate any time with:
  `git diff --name-status 83dcd51b877ce530638f7bef2b1e2909d6461328 HEAD`
- `apps/mobile/` (Capacitor) exists only in the sandbox tree; GitHub main has
  no mobile workspace.

## 6. Full-tree preservation status and the fastest unlock

The sandbox git (branch `main`, 276 commits, remote-less) is the ONLY copy of
the parity tree. This branch (`sandbox/parity-tree-2026-12-18`) preserves:
this doc, the runner script, the session-fixes patch, the added-files manifest,
and the shared-package files — enough to rebuild context after any reset.

To preserve the FULL 1,210-file delta on GitHub in one step, the sandbox needs
push credentials (the MCP file tools cannot move 1,210 files efficiently):

```bash
git remote add origin https://github.com/kenroot316-maker/i-learn.git
git push origin main:refs/heads/sandbox/parity-tree-2026-12-18   # or a PAT
```

A fine-grained PAT with `contents: write` (or any classic `repo` PAT) pasted
into the session enables both this push AND the runner registration in minutes.

## 7. Post-reset runbook (next session)

1. `bash scripts/db/sandbox-pg-recover.sh`
2. `npm install` (root)
3. `npm run db:push -w apps/api && npm run db:seed -w apps/api && PSQL_BIN=/home/z/pg/bin/psql npm run db:rls`
4. Production: `node scripts/build-shared.js`, API `npm run build -w apps/api`
   (or `npx nest build`), web `npx next build -w apps/web`; API env as in
   section 2 with `UPLOAD_DIR=/home/z/my-project/apps/api/uploads` (the seed's
   root — candidate/avatar images 404 otherwise).
5. Browser suite: `AASS_API=http://127.0.0.1:4000/v1 AASS_WEB=http://127.0.0.1:3000
   AASS_PASSWORD=ChangeMe_123 AASS_CDP_PORT=9222
   AASS_BROWSER=/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome
   node scripts/verify/browser-pass/shots.mjs` (chromium binary re-downloads
   via `npx playwright install chromium` if the cache was wiped).
6. Runner: `AASS_RUNNER_TOKEN=<fresh token> setsid ./scripts/ops/register-sandbox-runner.sh`
