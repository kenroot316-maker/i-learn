# Add-on Features and Whole-School Governance Review

**I-LEARN baseline:** `test/11-role-tenant-qa`, application code baseline `5a0bfa782e54a083d78f3b787af9ea1e631b91e1` plus later documentation-only audit commits.  
**Purpose:** reconcile approved additions that are not all represented in the original 176-row M1–M15 catalog.

## 1. Elections & voting

### Web/API implementation

The Elections module is a substantial implementation, not just a voting screen. Current controller/service paths support:

- Election create/update and election-specific campus feature gating.
- Positions and candidates create/update/delete.
- Election officer appointment/removal.
- Voter roll preview/seal and eligibility freeze after sealing.
- Open, close, publish and cancel lifecycle.
- Eligible voter election list and learner-safe ballot.
- Ballot cast, one-time receipt, receipt verification and live status.
- Results, audit projection and hash-chain verification.
- Candidate reactions.

The service uses tenant-scoped transactions and a row lock for concurrent casts. The ElectionBallot record deliberately has no voter identity column; the receipt is returned once and stored only as a hash. Closing seals the chain head. This is a strong integrity foundation.

### Evidence

`scripts/verify/elections.mjs` includes negative and concurrency cases for cross-campus access, off-roll voters, duplicate voting, unknown candidates/positions, max selections, concurrent casts, receipt verification, sealed-roll immutability, officer scope, invalid lifecycle transitions, tamper detection and public payload privacy.

In Full CI run [#46478137085](https://github.com/kenroot316-maker/i-learn/actions/runs/46478137085), the Elections lifecycle/privacy/ballot-integrity step completed successfully on the application baseline. The overall integration job was later cancelled, so this is step-level evidence, not a fully green full-suite run.

### Android coverage

SFC Connect has voter and election-admin APIs/screens. The admin API covers create/configure, positions, candidates, officers, roll, results, chain, audit, live status and lifecycle actions. The voter API covers eligible elections, ballot, cast and receipt verification. Candidate reactions are not represented in the inspected voter API. No Android ballot end-to-end test was found; the Android crosswalk explicitly says no QA ballot was cast.

**Assessment:** Web election lifecycle/integrity is substantially implemented and has a passing step in the partial CI run. Android election coverage is substantial but not fully parity-verified or device-QA verified.

## 2. Academic Tasks

Tasks are a distinct add-on and also overlap the M8 LMS-lite requirements.

- I-LEARN has task creation, publish, student submission/autosave, late/deadline controls, faculty grading, rubric JSON, analytics and gradebook bridge.
- The task service enforces exact teaching-load ownership and the campus `tasks` feature flag server-side.
- Basic Education tasks map to WW/PT/QA; College tasks map to FINAL.
- The task E2E script tests ownership, tenant scope, deadlines, submission, grading and gradebook behavior.
- The Tasks matrix step in Full CI #46478137085 completed successfully before the integration job was cancelled.
- SFC Connect supports student/faculty task lists, detail/start/autosave/submit/history, faculty load picker, create/publish and manual grading queue. Native quiz authoring, task edit/archive/duplicate, bulk actions, analytics and gradebook-push API remain absent.

**Assessment:** Web task workflows are substantial; mobile tasks are partially integrated. Do not mark the whole Tasks add-on Complete until current full CI and mobile QA pass.

## 3. Discipline & Student Welfare

The owner-approved scope is both Discipline and Student Welfare under one navigation/module area. However:

- No discipline or welfare API module, Prisma model, route, page or dedicated test was found in the current I-LEARN source tree.
- The source-tree search found no discipline/welfare/guidance implementation paths.
- The owner has approved the domain scope only. Case categories, investigator/reviewer/final decision-maker roles, delegation, conflict-of-interest rules, guardian/student disclosure, sensitive evidence storage, retention, safeguarding escalation and appeal policy remain unresolved.

**Assessment:** Blocked / decision required; implementation is not evidenced. Do not store confidential case evidence in the general media upload pipeline or expose case details to students/parents until the data model, permissions, retention and evidence-storage policy are approved.

## 4. Super Admin whole-school governance

The current implementation provides two useful foundations:

1. **Network dashboard:** read-only per-campus and network metrics for enrollment/capacity, collections, attendance and at-risk counts.
2. **Campus admissions pause:** Super Admin can pause new admissions drafts and final submissions for one campus, with an applicant-facing message and audit event.

It does **not** yet implement the full requested school-wide control plane:

- No generic workflow/process engine that can pause/allow arbitrary module workflows.
- No organization-level policy inheritance and controlled campus overrides.
- No subscription/license entitlement manager.
- No general emergency hold/maintenance controls across grading, finance, elections, attendance and other modules.
- No unified audit explorer/operational trace across all modules.
- No complete network user/role administration control plane in the Android companion.

The admission pause is intentionally scoped to new applicant intake; it does not imply a general campus shutdown or pause of existing registrar review.

**Assessment:** Partially implemented. Keep process controls feature-specific, server-enforced, audited and protected against global bypass of grades, payments, ballots and attendance approval.

## 5. Cross-cutting release blockers that affect the add-ons

- M7.9 grade publication: student portal grade payload returns saved score rows without review/lock/publication filtering.
- M11.3 sacramental data: highly sensitive records are stored as ordinary fields and exposed in the student faith view without the specified field-level encryption/disclosure controls.
- Historical production payment/security incident remains unresolved by evidence; current recovered source is not the exact deployed payment-handler source.
- Self-hosted runner reliability/trust must be independently re-established before release-build provenance is relied upon.

No application source, schema, production data, environment variables, credentials or deployment were modified during this review.
