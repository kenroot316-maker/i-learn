# SFC-CSR → I-LEARN Source Recovery Report

**Task:** Master handoff §2 — recover the original SFC-CSR/AASS legacy source before any parity work.
**Date:** 2026-12-16 (Asia/Shanghai)

## Searched locations (honest record)

| Location | Expected artifact | Result |
|---|---|---|
| Sandbox filesystem (recursive archive scan: `**.zip`, `**.tar.gz`, `**/AASS_*`, `**/SFC*`) | `AASS_Web_Source_2026-11-09.zip`, `AASS_Hub_V3.1_Source.zip` | Archives **not found** under any searched path (locations searched included `/home/z`, `/home/z/my-project`, `/tmp`, `/mnt`, `/opt`, `/srv`) |
| Prior agent workspaces (`agent-ctx/`) | verify-15 maps | Found: `agent-ctx/verify-15-web-map.md`, `agent-ctx/verify-15-api-map.md`, `agent-ctx/verify-15-findings-2f.md` |
| Sandbox working tree `/home/z/my-project/apps/` | — | **FOUND: the complete legacy monorepo, live and buildable** |

## Recovery outcome: SOLVED — full source present, no archive needed

The legacy SFC-CSR/AASS monorepo is present in the sandbox at `/home/z/my-project/apps/` and is complete:

| Component | Evidence |
|---|---|
| `apps/web` — Next.js App Router | **94 `page.tsx` routes** across 13 route groups: `(account)`, `(admin)`, `(apply)`, `(enroll)`, `(faculty)`, `(faith)`, `(finance)`, `(parent)`, `(registrar)`, `(scan)`, `(student)`, `(vote)`, plus `access`, `dashboard`, `landing`, `notifications`, `offline`, `sign-in`, `vote-5000`, `api/gate`, `api/vote5000` |
| `apps/api` — NestJS | **31 modules**, **351 controller endpoints** (`@Get/@Post/@Put/@Patch/@Delete` grep across `apps/api/src/modules/*/`), **67 Prisma models** |
| `apps/api/prisma/schema.prisma` | 67 models incl. `LearningMaterial`, `PaymentPlan`, `Discount`, `AssessmentDiscount`, `AssessmentInstallment`, `EnrollmentPeriod`, `EnrollmentEvent`, `NotificationTemplate`, `OutboundBatch`, `OutboundMessage`, `PushSubscription`, `SmsGatewayState`, `DeviceReport`, `CrashReport`, `IdCard` |
| `apps/api/prisma/seed.ts`, `demo-cast.ts` | Demo seeding (11 roles × 3 campuses, `@aass.local` accounts) |
| `apps/mobile` | Capacitor mobile companion |
| `packages/shared` | `@aass/shared` feature-flag catalog, roles, phases |
| Docs | `docs/03-feature-catalog-and-modules.md` (M1–M14), `docs/PERMISSION-MATRIX.md` (11 roles), `docs/DEMO-ACCOUNTS.md` |

Because the working source tree is present and authoritative, the missing zip archives are **moot**. Nothing in the parity matrix depends on them.

## Second repository

`kenroot316-maker/sfc-connect-android` (public) — Android companion app, 30+ commits, latest `0e83575 feat(android): merge SFC Connect mobile companion`. It contains its own Gradle project, CI profiles, role dashboards wired to QA school APIs, and encrypted offline mode. It is the designated owner of mobile-only capabilities (device registration, OTA, offline attendance queue) — see the parity matrix, "Mobile & device infrastructure".
