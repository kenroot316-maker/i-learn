# Item #11 — Notification Templates / Outreach (Track A, H2): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/api/src/modules/notifications/` (controller Track-A routes, service outreach half, `outreach.util.ts`, `providers/*`), `apps/web/src/app/(registrar)/registrar/outreach/page.tsx`, `apps/web/src/components/notifications/shared.ts` (Track-A half).
**Decision point honored:** the workplan marked item #11 "needs the provider decision with the owner before building". This slice ships the **H2 half** (templates + authored batches + consent + the honest providers view) which runs END-TO-END on the console fallback — legacy's own design — and leaves the H3/H4 delivery decisions (web push, Semaphore-vs-own-gateway SMS, Brevo-vs-SMTP email) exactly where the workplan put them: with the owner. A live provider activates by env key only; no code change.

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `18aca00` | Schema: `NotificationTemplate` (one body per campusId_key_channel, `{{placeholder}}` bodies, category, active), `OutboundBatch` (category, templateKey + rendered subject/body SNAPSHOTS, channels + audience snapshots, denormalized counters, String status), `OutboundMessage` (one recipient row per student × channel × reachable guardian; batchId a PLAIN string, no FK), Guardian DPA consent pair (`smsConsent`/`emailConsent` default TRUE + `consentUpdatedAt/By`), Campus back-relations. `prisma validate` + generate clean |
| `8b2fac0` | RLS: the outreach trio joins the standard tenant-isolation array; OutboundMessage's only tenant boundary is RLS (same convention as the plain-string governance tables) |
| `043786d` | `outreach.rules.ts` as pure functions + 40 spec pins: `assertCanSend` (EMERGENCY is CAMPUS_ADMIN+, REGISTRAR runs OPERATIONAL/ANNOUNCEMENT, ACCOUNTING runs OPERATIONAL only, AUTOMATED refused for authored sends), `render` (missing var renders EMPTY, never the raw token), `normalizePhPhone` (one canonical +63 shape; a foreign `+…` refused, never rewritten), `maskRecipient`, `planMessages` (consent-first queue planning), `batchStatus`, `inAppTitle`, `smsSegments`, chunk/caps |
| `d652bfe` | Provider adapters: `SemaphoreSmsProvider` + `ConsoleSmsProvider`, `BrevoEmailProvider` + `ConsoleEmailProvider` — fetch-based, zero dependencies, adapters REPORT failures (never throw). PORT SCOPE named in each header: the own-gateway adapter lands WITH its poll/ack device loop (H4); the SMTP adapter lands when the owner picks it (nodemailer) |
| `42f81bd` | Wire DTOs (AudienceDto with the 300 cap, CreateBatchDto — explicit body beats templateKey, empty channels = in-app only, ListBatchesQueryDto, CreateTemplateDto UPPER_SNAKE key, UpdateTemplateDto subject/body/active, UpdateConsentDto) + module registration of `OutreachController`/`OutreachService` beside the untouched inbox |
| `89ca05e` | `OutreachController` (templates GET/POST/PATCH, batches GET/POST + `/:id/flush`, PATCH consent/:guardianId, GET audience-preview + providers — coarse rings at the edge, the assertCanSend matrix inside) + `OutreachService` (audience resolution with the 300-student 422 + guardian dedup; createBatch's four-phase pipeline: queue in one tenant tx → in-app copies via `NotificationsService.emit` → chunked allSettled sends → outcome settlement with re-derived counters; template CRUD with the 409 + P2002 race backstop; consent flips honoring Guardian or Person ids; the honest providers view). Recipients MASKED in every log projection; every mutation audits after commit |
| `078d689` | Web: `/registrar/outreach` console — COMPOSE (category → template → channels → audience scope → consent-filtered reach preview → body with placeholder chips + live segment counter → confirm → send result), LOG (filter + pagination, detail drawer with the masked ledger + flush-resend), TEMPLATES (grouped per key, per-channel rows, segment counts, active toggle, edit + create). Honest-provider banner states console mode plainly |
| `6b2161c` | Registrar nav gains the Outreach entry (client-side roles courtesy matching the API sender ring) |

## Design decisions (ported from legacy, not reinvented)

1. **The inbox is the system of record.** Every authored send also lands in the guardians' Notification rows via the existing `emit()` fan-out — a provider outage never loses the message. The EMERGENCY campus-wide fan-out is a superset of the guardian logins, deduped by construction.
2. **Consent-first planning** (DPA RA 10173): `planMessages` queues a row only when the channel consent flag is set AND the contact is usable (SMS normalized to +63; an unparseable number is skipped, never guessed). Both flags default TRUE — a guardian is opted in until an opt-out is recorded.
3. **Honest provider attribution.** Console fallback marks rows SENT with provider `"console"` and the compose banner says plainly: messages logged, not delivered. Nobody can mistake console traffic for delivered texts. `GET /notifications/providers` reports the live adapter per channel.
4. **The sender matrix is data, tested as pure functions.** REGISTRAR cannot send EMERGENCY; the finance desk runs OPERATIONAL only; AUTOMATED belongs to system triggers. 40 spec pins precede any adapter.
5. **Recipients are masked** (phones keep last 4, emails first letter + domain) — the delivery log is accountability data, not a contact list to scrape.
6. **Template bodies are snapshotted on the batch** — later template edits never rewrite history; the Log answers "what was actually sent" forever.
7. **Separate OutreachService** rather than growing the inbox service — the inbox half stays byte-untouched (the MaterialsService/TasksService split precedent, item #1).
8. **PORT ADAPTATIONS, named:** (a) the own-gateway queue-mode adapter is deliberately absent — activating queue-mode without its poll/ack device loop would wedge SMS rows QUEUED forever; it lands with the H4 decision. (b) The SMTP adapter is absent — nodemailer dependency + socket budget ride the same decision. (c) The providers view omits legacy's gateway heartbeat block — a heartbeat nobody can refresh would be decoration. (d) Legacy's guardian self-service consent endpoint (`/portal/me/consent`) is not in this slice — the staff-side flip ships; self-service rides the account-settings item (#12).

## Verification performed

- `prisma validate` + `prisma generate` clean (synthetic DATABASE_URL; sandbox has no Postgres).
- `npm run typecheck` clean for **apps/api** and **apps/web** with the generated client.
- Full API suite **38 suites / 604 tests green** including the 40 new outreach spec pins.
- `next build` completes with `/registrar/outreach` in the route manifest.
- Structural review of the authz path: `requireTenantCampusId()` + `JwtAuthGuard`/`RolesGuard` + service-level gates + post-commit audit; no route bypasses tenant scoping; the inbox controller's parameterized route cannot shadow the new literal routes (documented in the controller header).

## Not verified here (honest limits)

- No runtime delivery test (sandbox has no Postgres and no live provider keys): the RLS application, live 403s, and real Semaphore/Brevo sends must be exercised once the schema reaches a non-production database with credentials set. The wire behavior on console mode is exactly what the tests pin.
- H3 (web push, VAPID/FCM) and H4 (live SMS/Semaphore-vs-own-gateway, SMTP email) remain the owner's provider decision — the interfaces they will implement are exported and unchanged by that decision.

## Rollback

All changes are additive. Reverting the eight commits restores the pre-item-#11 tree; `Guardian` gains nullable/defaulted columns only, so no destructive migration is involved and nothing touched production.
