# AASS — M4 Admissions & the Public Intake Portal

Module documentation for the **M4 Admissions** slice as implemented in this
repository: the public intake portal for **new** students, and the registrar
review desk that decides their applications. It is the first surface in this
product reachable with **no account**.

This document records what the module is, the Philippine regulatory basis it
implements, its RA 10173 (Data Privacy Act) posture, the design rules that must
not be broken, its honest limits, and where the code lives. It is the companion
to the M4 blueprints in [02-business-process-blueprints.md](02-business-process-blueprints.md)
(Processes 1 and 2) and [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md)
(§M4), which this module finally implements — in part.

> **Status, 2026-10-14.** The Prisma schema, the RLS entries, and the applicant
> web helpers are on disk. The API module (`modules/admissions`), the web
> `page.tsx` files, and the seed's checklist block are being written
> concurrently by other agents. Where a file does not yet exist this document
> says **planned** rather than describing it as built. Check with `Glob` before
> asserting any file exists.

## 1. What this module is

The module has two halves, and they are deliberately different systems wearing
one name:

- **The applicant portal** — signed out, public, mobile-first. A family types a
  campus code, answers a form whose questions change by level, uploads or
  defers documents, acknowledges the privacy notice, and receives a **tracking
  code**. They never create an account.
- **The registrar review desk** — inside the existing registrar portal, behind
  the usual login. A registrar watches submissions, reads documents, requests
  more, defers items, rejects or approves, and provisions an accepted applicant
  into the school.

Four product decisions fix the shape of everything below:

1. **Applicants get a tracking code, no account.** The code is shown once on
   submission and stored only as a SHA-256 hash. It is a claim stub, not a
   password, and it is the only thing that can read an application back.
2. **Entry is an open admission window plus a campus code.** The public form is
   closed wherever no window is open. "Closed" is derived from
   `AdmissionWindow` rows, never hardcoded.
3. **The document checklist is registrar-configurable per level.** What a JHS
   applicant must present is not what a College applicant must present, and the
   form is **generated** from `AdmissionRequirement` rows rather than from a
   fixed template — which is how the checkout shape changes without a schema
   change.
4. **Approval provisions Person + Student + Guardian/Parent linkage in one
   transaction.** When guardian details are supplied, the guardian can receive a
   PARENT account; the registrar assigns the learner to a section separately
   through the Enrollment workspace after approval. Nothing about the applicant
   is written to a permanent, tenant-scoped identity table before acceptance.

The last of these is new work, not wiring. As of the reconnaissance recorded in
[SHARED-MEMORY.md](agents/SHARED-MEMORY.md), nothing in the product composes
`Person` + `Student` + a login in one step, and there is **no invite or
password-reset flow at all** — no token table and no `mustChangePassword`
column. The approval transaction and the invite mechanism are both built here.

## 2. The Philippine regulatory basis

This section is the reason the module documents itself. The rules below decide
what the form may ask for, and two of them decide what it may **not**.

Markers used throughout: **[V]** = verified against a cited issuance or
statute; **[C]** = customary practice with no regulator mandate. Anything not
confidently sourced is flagged as uncertain rather than asserted.

### 2.1 The enrollment rule currently in force

**DepEd Order No. 017, s. 2025** (Revised Basic Education Enrollment Policy) is
the enrollment rule **currently in force**. It **repealed DepEd Order No. 3, s.
2018**, which is still widely cited online — often paired with an August 31
deadline that no longer applies. Under the policy in force the fallback
enrollment deadline is **31 October**. [V]

The implementable consequence: the module must not carry an August 31 deadline,
and any copy that names a deadline must name 31 October.

### 2.2 Birth certificate

A **PSA/NSO birth certificate** is required. A **local civil registrar (LCR) or
barangay certification is expressly accepted** in the interim when the PSA
copy is not yet in hand. [V]

The implementable consequence: the birth-certificate requirement is one
checklist row whose `guidance` text names the interim alternatives — not two
requirements and not a hard block on the PSA copy.

### 2.3 SF9 may be asked for; SF10 may not — the load-bearing rule

**SF9 (Form 138), the report card, is the document the family may lawfully be
asked to present. SF10 (Form 137), the permanent record, is NOT.**

**DepEd Order No. 54, s. 2016** requires the permanent record to move
**school-to-school through the Learner Information System (LIS)**, and
parents/guardians are **not allowed to hand-carry it**. [V]

This is exactly *why* `AdmissionRequirementMode.SCHOOL_REQUESTS` exists. A
requirement in that mode renders as "we will request this from your school" and
**has no upload slot at all**. If a future change gives a `SCHOOL_REQUESTS`
requirement an upload control, it has asked a family to do the one thing DO 54
forbids, and the module's central regulatory claim is broken. This is the single
most easily-broken rule in the module.

### 2.4 Missing documents, and the Affidavit of Undertaking

An **Affidavit of Undertaking** permits temporary/conditional enrollment while
the PSA birth certificate, SF9 or SF10 are still missing. [V] This is the legal
basis for the module's "defer a document and still submit" behaviour: an
applicant may set a requirement to `DEFERRED` with a `deferredUntil` date and
still submit the application.

The product expression of this is already written down at
**[docs/02:74-75](02-business-process-blueprints.md)**: *"Registrar may enroll
conditionally with a tracked deficiency list and deadline"* and *"Transferee
without Form 137/SF10: temporary enrollment with document follow-up task"*. The
implementation stores that tracked deficiency as the `DEFERRED` document state
plus `deferredUntil`, so a deferred item is a row the registrar can see, never a
silent gap.

### 2.5 ESC and the SHS Voucher Program are different programs

These are **not** interchangeable, and they are keyed to different levels. [V]

| Program | Level | Applied for | Notes |
|---|---|---|---|
| **Educational Service Contracting (ESC)** | JHS, Grades 7–10 | **Once, at Grade 7** | A DepEd contracting subsidy for JHS |
| **SHS Voucher Program (QVA/QVR)** | SHS, Grades 11–12 | At entry to Senior High | A **separate** program, with QVA/QVR applicant/recipient states |

**DepEd Order No. 11, s. 2026** is the current consolidated E-GASTPE rule. [V]

The implementable consequence: the intake form records the applicant's level and
type, which is enough to know which program a family is *potentially* under. The
module does **not** administer either program — voucher codes are M3/M9 data
(the catalog lists ESC/voucher billing under M9), and the checkbox that decides
eligibility is not in scope here. What matters is that nothing in this module
conflates the two, or offers an "ESC" label at Grade 11.

### 2.6 Catholic campuses: the Baptismal Certificate is customary, not mandated

A **Baptismal Certificate is customary, not a DepEd or PSA mandate**. [C] It
must be modelled as an **optional, registrar-configured** requirement — never
hardcoded — and a **non-Catholic applicant submits a Certificate of Religious
Affiliation instead**. [C]

More broadly: **no regulator prescribes ID photo sizes, medical/dental
certificates, or baptismal certificates**. [C] All of these are **school
policy**, and the checklist models them as configurable `AdmissionRequirement`
rows so a campus can change them without a schema change. The applicant's
`religion` field (`Application.religion`) exists only because Catholic campuses
ask; it is sensitive personal information (§3) and is never used to screen.

### 2.7 Per-level checklist, as the module intends to generate it

The table below is the design the checklist is generated from. The concrete rows
live in the seed (see §6) and are editable per campus; **the registrar
configures this, the applicant's form is generated from it**. Mode semantics
follow `AdmissionRequirementMode`:

| Requirement | JHS | SHS | College | Mode | Basis |
|---|---|---|---|---|---|
| PSA birth certificate (LCR/barangay cert accepted meanwhile) | yes | yes | yes | `UPLOAD` | [V] |
| SF9 / Form 138 (report card) | yes | yes | yes | `UPLOAD` or `DECLARE` | [V] |
| SF10 / Form 137 (permanent record) | transferee / returning | transferee / returning | transferee / returning | **`SCHOOL_REQUESTS`** — no upload slot | [V] |
| Honorable dismissal | — | transferee | transferee | `UPLOAD` | [V] |
| Good moral certificate | transferee | transferee | transferee | `UPLOAD` | [C] |
| ID photo (size per campus) | per campus | per campus | per campus | `DECLARE` | [C] |
| Medical / dental certificate | per campus | per campus | per campus | `UPLOAD` | [C] |
| Baptismal certificate (Catholic campus) | optional | optional | optional | `UPLOAD` | [C] |
| Certificate of religious affiliation (non-Catholic, Catholic campus) | as needed | as needed | as needed | `UPLOAD` | [C] |

The three modes mean:

| Mode | What it renders | Why |
|---|---|---|
| `UPLOAD` | An upload slot | The family holds the document |
| `DECLARE` | A tick-box, nothing crosses the wire | The item is presented on site — an ID photo, a physical report card a clerk checks |
| `SCHOOL_REQUESTS` | "We will request this from your school" — **no upload slot** | DO 54, s. 2016 (§2.3) |

A requirement's `levelTypes` and `applicantTypes` are arrays; **an empty array
means "all"**, never a wildcard sentinel string.

### 2.8 Carried-forward uncertainties

The original regulatory research **could not read the 2010 MRPS section numbers
in DepEd Order No. 88, s. 2010, nor the MORPHE article/section numbers in CHED
Memorandum Order No. 40, s. 2008, from primary text**. [uncertain] Those
citation numbers are therefore **not asserted here**, and must not be asserted
downstream until read from the primary documents. Everything else in this
section is cited to the issued document named.

> **A note on citations.** External issuances are cited by their issuance number
> and linked to the issuing authority: DepEd orders to
> [deped.gov.ph](https://www.deped.gov.ph/), RA 10173 and NPC issuances to
> [privacy.gov.ph](https://privacy.gov.ph/). Repo-internal references link to
> the file.

## 3. RA 10173 (Data Privacy Act) applicability

### 3.1 Lawful basis is Sec. 13(b), not legitimate interest

The lawful basis for collecting birth certificates and report cards is **RA
10173 Sec. 13(b), "provided for by existing laws and regulations"** — that is,
mandated by the DepEd/CHED rules in §2 — **not** "legitimate interest". [V]

**Consent is the correct basis only for processing *beyond* the mandate** — for
anything the school is not required to collect. This distinction matters because
it inverts the usual instinct: the birth certificate is not collected because
the family consented, it is collected because a regulation requires it, and the
privacy notice says so.

This is a **correction to [docs/05:427](05-security-compliance-and-integrations.md)**,
whose retention table lists "Admissions inquiries (non-enrolled)" against the
basis "Legitimate interest". See §7.

### 3.2 Sensitive personal information

**Education information and religious affiliation are sensitive personal
information under RA 10173 Sec. 3(l).** [V]

The implementable consequence: `Application.religion` and the education fields
carry the higher protection the Act gives sensitive data, and the module's own
`AdmissionEvent` log records **no applicant data** — its `meta` is small and
non-personal, and its IP field is an HMAC (`ipHash`), never the raw address.

### 3.3 A minor cannot give the consent the Act requires

**A minor cannot give the consent the Act requires — the parent or legal
guardian must.** [V] This is the holding of **NPC Advisory Opinion 2020-046**.
[V]

This is why `Application.consentName` exists: the application stores the **name
typed by the person giving consent**, which for a minor is the parent or
guardian. `consentVersion` and `consentAt` record *what was actually agreed to,
and when*; bumping `AdmissionWindow.privacyNoticeVersion` does **not**
retroactively rewrite a stored acknowledgement.

### 3.4 NPC registration and child-oriented transparency

- **NPC Circular 2022-04** sets the registration thresholds: registration is
  required where a controller processes the personal data of **250 or more
  employees**, **or** sensitive personal information of **1,000 or more
  individuals**. [V] A platform handling schools' learner data at scale crosses
  the sensitive-data threshold.
- **NPC Advisory 2024-03** concerns child-oriented transparency and calls for a
  **Child Privacy Impact Assessment before launching** a system that processes
  children's data. [V] The module's public intake is precisely such a surface.

### 3.5 Where the retention limit lives

The **retention limit lives in RA 10173 Sec. 11**, not Sec. 21. [V] Sec. 21 is
about breach notification; citing it for retention is a commonly repeated error.
The module's retention commitment is concrete and per-application: uploads are
deleted after `Application.documentsDeleteAfter` (defaulted from
`AdmissionWindow.documentsDeleteAfterDays`, default 30 days), stored as a field
so the promise shown to the applicant is checkable, not aspirational.

## 4. The design rules that must not be broken

Each rule below is load-bearing; each carries its reason. This is the section a
future change should be checked against.

### 4.1 The campus code lives on `Campus`, which has no RLS

`Campus.admissionCode` is the shared code a family types to reach a campus's
form. **It is stored on `Campus`, which deliberately has NO RLS** — it is
already read outside a tenant by `tenancy.controller.ts`.

Why this placement, and not another:

- A code resolves to a `campusId` **with no tenant set**. Every later read or
  write of the five admissions tables then runs inside
  `withTenant(thatCampusId)`.
- **Putting the code on an RLS-scoped table would make it unresolvable *before*
  a tenant was known** — the lookup would fail closed against itself.
- A **separate non-RLS lookup table would be a second thing to keep secure**,
  for no gain.

**The code is a shared speed bump, not a credential.** It gates who may
**start** an application; it **never** gates who may **read** data, because
every applicant-facing read is scoped to **one application** by that applicant's
own tracking code. The code is stored in clear (a registrar must be able to
re-share it), it never appears in a URL, and rotating it is one click.

One schema detail follows from this and is easy to "fix" incorrectly:
`admissionCode` is **`String? @unique`** — nullable *and* unique, deliberately.
Postgres treats NULLs as distinct, so many campuses may have no code while no two
may share one. An empty-string default — the repo's usual convention — would
make the **second** codeless campus collide. This is the one place the
`@default("")` convention must not apply.

### 4.2 No `Person` row is created at intake

`Person` has **no `campusId` and no RLS** by design — it is cross-campus
identity. An unverified applicant written there would be **permanent, unscoped
personal data that no tenant guard can ever reach**.

So an applicant's typed details live on `Application`, and become a `Person`
only on **approval** (§1, decision 4). Provision only on acceptance.

### 4.3 Anonymous events go to `AdmissionEvent`, never `AuditLog`

Two independent reasons, either sufficient:

- **`AuditLog.userId` is non-nullable and FK'd to `User`**, so a submit by
  someone with no account is simply **unloggable** there.
- **`AuditLog`'s RLS policy is network-visible** (`campusId IS NULL OR campusId
  = tenant`), which would expose every campus's intake volume to the whole
  network — and applicant probes must not be network-visible.

`AdmissionEvent` carries a real `campusId` and takes the standard policy. Its
`kind` is a **String, not an enum**, so adding an event kind
(`SUBMITTED`, `VIEWED`, `CODE_FAILED`, `RATE_LIMITED`, `UPLOADED`, `DECIDED`,
`DOC_REJECTED`, `ROTATED`, `PURGED`) never requires a migration.

### 4.4 A wrong code gives no oracle

**A wrong campus code, a code at a campus with no open window, and a wrong
tracking code must all return the same 404.** There is no distinct "this campus
exists but has no open window" answer, and no distinct "that tracking code is
close" answer. The status lookup returns a reference or a bare 404 — never a
hint.

### 4.5 Level branching is validated server-side

The applicant's level (`JHS` / `SHS` / `COLLEGE`) determines which fields exist —
grade level, SHS track and strand, College program and prior strand. **The
server validates this independently of the client.** The web form hides the
fields that do not apply, but a request carrying a JHS payload with a `strand` is
a **data-integrity bug, not a harmless extra key**, and the API refuses it
regardless of what the form rendered.

### 4.6 Also load-bearing

- **The tracking code is stored only as a hash.** `sha256` of a 256-bit random;
  shown once, never retrievable. `codeRotatedAt` invalidates every device still
  holding the old code. This is the election-receipt pattern, and for the same
  reason: a stored plaintext code would be a password.
- **A draft carries its own token.** `draftTokenHash` lets a browser resume an
  unfinished application before a permanent code exists; it is discarded on
  submit or by garbage collection.
- **The window's "open" state is the server's.** Effective openness is
  `status = OPEN` **and** `now` inside `[opensAt, closesAt]`, evaluated
  server-side. The client never re-derives it from dates, because a phone with a
  wrong clock must not see a form the server will refuse.
- **`submissionCap` bounds the whole window; the rate limiter bounds one
  source.** The aggregate cap is what actually protects the disk.

## 5. Honest limits

These are stated rather than softened. A reader who needs to know whether the
module is release-ready needs them.

- **There is no antivirus scanning anywhere in this codebase.**
  [docs/05:261](05-security-compliance-and-integrations.md) promises AV scanning
  — a ClamAV worker on BullMQ, a quarantine bucket, promotion only after a clean
  scan. **None of that exists.** Uploads are validated by **magic bytes and size
  only** (and, where applicable, a dimension-parse polyglot check). A clean scan
  is not a claim this module can make; the doc's promise is aspirational until
  the worker is built.
- **A PDF is served as an attachment and never rendered inline.** A PDF is a
  script-bearing container, and this pipeline does not sanitise it.
  [docs/05:262](05-security-compliance-and-integrations.md) says PDFs are
  "sanitized where rendered inline" — since there is no sanitiser here, the
  module's answer is to never render one inline. A document is downloaded, not
  previewed in the page.
- **Rate limiting is in-process only.** There is no `@nestjs/throttler` and no
  shared store; the limiter is per-process, so it does not bound a family of
  requests spread across API instances. The per-window `submissionCap` is the
  cross-instance bound the limiter is not.
- **This build host must not collect real applicants' data.** The project's
  standing caveat applies with full force here: the build host carries an
  **active, uncleaned NetSupport RAT**. Real applicants' personal data and
  identity documents must **not** be collected on this machine. A real PSA
  certificate on this host is an **RA 10173 incident independent of the RAT** —
  the regulator's concern is the disclosure itself, not its cause. **Synthetic
  applicants only** until the build moves off this host.

## 6. Where things live

Accurate to what is on disk as of 2026-10-14. Items marked **planned** do not
exist yet; three agents are writing them concurrently.

| Thing | Path | State |
|---|---|---|
| API module | `apps/api/src/modules/admissions/` | **planned** |
| Applicant route group | `apps/web/src/app/(apply)/` | group + `_lib/` on disk; `page.tsx` files **planned** |
| Applicant helpers | `apps/web/src/app/(apply)/_lib/{types,levels,tracking,draft,downscale}.ts` | on disk |
| Applicant fetch layer | `apps/web/src/lib/public-api.ts` | on disk |
| Registrar route | `apps/web/src/app/(registrar)/registrar/admissions/` | **planned** (nav entry already exists) |
| Registrar nav entry | `apps/web/src/lib/portals.ts` (`Admissions` → `/registrar/admissions`) | on disk |
| Schema models | `apps/api/prisma/schema.prisma` — `AdmissionWindow`, `AdmissionRequirement`, `Application`, `ApplicationDocument`, `AdmissionEvent` | on disk |
| Schema enums | same file — `AdmissionWindowStatus`, `AdmissionStatus`, `ApplicantType`, `AdmissionRequirementMode`, `ApplicantDocumentStatus` | on disk |
| Campus code column | same file — `Campus.admissionCode` | on disk |
| RLS entries | `scripts/db/001-rls.sql` — the five admissions tables take the standard policy | on disk |
| Seed block | `apps/api/prisma/seed.ts` — the per-level checklists of §2.7 | **planned** |

Two details worth carrying:

- The applicant half has **no `SessionProvider`** and no `middleware.ts` guard —
  the web app separates public from portal client-side, and only `/` and
  `/sign-in` otherwise render without a token. A public route group must not
  mount the session provider.
- `public-api.ts` is **deliberately not** `api()` from `lib/api.ts`: `api()`
  redirects every 401 to `/sign-in`, and an applicant has no account, so a 401
  on this half is an inline answer about a code, not a session problem. The
  applicant fetch sends **no `Authorization` and no `x-tenant-id` header** — the
  tenant is resolved server-side from the campus code, and an anonymous request
  must never choose its own campus.

## 7. Reconciliation with the blueprints

The blueprints in docs 02 and 03 describe the full M4 module. This slice is the
**public intake portal for new students** — a deliberate part, not the whole.

### Where it matches

- **Online application portal** ([03 §M4.1](03-feature-catalog-and-modules.md)):
  public-facing, mobile-friendly, per level type. Implemented.
- **Application pipeline** ([03 §M4.2](03-feature-catalog-and-modules.md)):
  the schema's `AdmissionStatus` is ordered like the catalog's
  Received → Screening → Exam → Interview → Approved → Enrolled, plus
  `NEEDS_DOCUMENTS` and `WAITLISTED`.
- **Enrollment period management**
  ([03 §M4.3](03-feature-catalog-and-modules.md), [docs/03:189](03-feature-catalog-and-modules.md)):
  `AdmissionWindow` opens and closes intake per level, server-evaluated.
- **Requirement checklist** ([03 §M4.6](03-feature-catalog-and-modules.md)):
  `AdmissionRequirement` + `ApplicationDocument`, registrar-configured per
  level and type.
- **Conditional enrollment with a tracked deficiency**
  ([docs/02:74-75](02-business-process-blueprints.md)): the `DEFERRED` state
  plus `deferredUntil` (§2.4).

### Where it deliberately diverges, and why

- **`ApplicationStage` / `PipelineConfig` are not modelled.** The catalog
  imagines a configurable kanban; the implementation has a fixed
  `AdmissionStatus` enum. A configurable pipeline is more machinery than a
  first intake slice needs, and an enum cannot drift out of sync with the
  service that writes it. Revisit only if campuses need different stages.
- **`EntranceExamSession` / `ExamResult` / `InterviewSlot` are not modelled.**
  Exam scheduling appears only as the `EXAM_SCHEDULED` status. Sessions,
  capacity, self-registration and results encoding are **not built**.
- **`WaitlistEntry` is not modelled.** `WAITLISTED` is a status, not a queue
  with promotion. Automatic slot-release (docs/02:78) is not implemented.
- **`TransfereeEvaluation` / `EnrollmentBatch` / `CertificateRequest` /
  `TransferCredential` are not modelled.** Transferee credit evaluation
  ([docs/03:206](03-feature-catalog-and-modules.md)) and registrar certificate
  issuance are out of this slice.
- **OCR-assisted document intake** ([docs/02:47](02-business-process-blueprints.md),
  [03 §M4.6](03-feature-catalog-and-modules.md)) is **not implemented.** There is
  no OCR pipeline; documents are stored, not read.
- **Application-fee payment** ([03 §M4.11](03-feature-catalog-and-modules.md))
  is **not in this slice** — intake does not gate on payment here.
- **The blueprint lists "Form 137 / SF10" and "2x2 photo" as applicant inputs**
  ([docs/02:34](02-business-process-blueprints.md)). The implementation
  **does not solicit the SF10 from the family** (§2.3 — it is `SCHOOL_REQUESTS`,
  no upload slot), and **does not hardcode a photo size** (§2.6 — it is a
  configurable `DECLARE` item). These are deliberate corrections of the
  blueprint, not gaps in it: docs/02:75 already agrees in spirit by generating
  a request letter to the previous school for a transferee without Form 137.
- **Strands, programs and departments are not models.**
  `Section.program` is a free-form nullable string and grade levels are
  free-form strings. The web form's option catalog lives in
  `(apply)/_lib/levels.ts`, and the server derives `department` from the chosen
  program. This follows the existing level-branching precedent rather than
  inventing program models for one form.

### What in the existing docs now contradicts the implementation

These are the passages a future reader should not trust as-is:

- **[docs/05:261](05-security-compliance-and-integrations.md)** promises
  **antivirus scanning** (ClamAV/BullMQ, quarantine bucket). Nothing implements
  it; uploads are magic-byte and size validated only. (§5)
- **[docs/05:262](05-security-compliance-and-integrations.md)** says PDFs are
  "sanitized where rendered inline". There is no PDF sanitiser, and the module
  never renders one inline — it serves it as an attachment. (§5)
- **[docs/05:427](05-security-compliance-and-integrations.md)** retains
  "Admissions inquiries (non-enrolled)" for **2 years** on the basis
  "**Legitimate interest**", "auto-purge with notice". Two problems: the lawful
  basis for the mandated documents is **Sec. 13(b), not legitimate interest**
  (§3.1), and there is **no purge job** — the module stores a
  per-application `documentsDeleteAfter` commitment for the *documents*, but no
  scheduler enforces the 2-year inquiry purge. The 2-year purge is a promise
  the codebase does not keep.
- **[docs/02:34](02-business-process-blueprints.md)** lists **Form 137 / SF10**
  and a **2x2 photo** among the applicant's required inputs. The implementation
  lawfully may not ask for the SF10 (§2.3) and does not fix a photo size
  (§2.6).
