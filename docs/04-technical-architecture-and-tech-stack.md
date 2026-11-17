# AASS — Technical Architecture & Technology Stack

This document defines the technical architecture, multi-tenancy design, domain data model, and full technology stack for the **Automated Advance School System (AASS)** — a cloud-based, multi-tenant SaaS platform serving Junior High School, Senior High School, and College levels in the Philippines, for both Catholic and non-Catholic schools. It translates the product vision and feature catalog into concrete engineering decisions: architecture principles, module boundaries, the PostgreSQL Row-Level Security tenancy model, key runtime flows, the complete stack table with rationale and alternatives considered, deployment topology, performance targets, the AI architecture, and the Architecture Decision Record (ADR) index that governs future change.

**Cross-references:** [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [02-business-process-blueprints.md](02-business-process-blueprints.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)

---

## Table of Contents

1. [Architecture Principles](#1-architecture-principles)
2. [Multi-Tenancy Design](#2-multi-tenancy-design)
3. [System Architecture](#3-system-architecture)
4. [Module Boundaries & Service Extraction Path](#4-module-boundaries--service-extraction-path)
5. [Domain Data Model](#5-domain-data-model)
6. [Key Sequence Flows](#6-key-sequence-flows)
7. [Full Technology Stack Table](#7-full-technology-stack-table)
8. [API Strategy](#8-api-strategy)
9. [Environments & Deployment Topology](#9-environments--deployment-topology)
10. [Performance & Scale Targets](#10-performance--scale-targets)
11. [AI Architecture](#11-ai-architecture)
12. [Caching & Offline Strategy](#12-caching--offline-strategy)
13. [ADR Index](#13-adr-index)

---

## 1. Architecture Principles

Every engineering decision in AASS is evaluated against the following nine principles. They are ordered by precedence: when two principles conflict, the earlier one wins.

| # | Principle | Meaning in AASS | Practical consequence |
|---|-----------|-----------------|----------------------|
| P-1 | **Modular monolith first** | One deployable backend, strict internal module boundaries. We do not start with microservices. | NestJS workspace with one module per bounded context (M1–M14); modules communicate only through published contracts, never by reaching into each other's tables. |
| P-2 | **Event-driven internally** | Side effects between modules flow through an event bus with a transactional outbox, not direct synchronous calls. | Enrollment completion publishes `enrollment.confirmed`; M9, M6, M12, and M13 each react independently. The outbox pattern guarantees no event is lost on commit. |
| P-3 | **API-first** | Every capability is exposed first as a versioned REST API; web and mobile clients are consumers of the same API, never privileged back-channels. | OpenAPI 3.1 contract is generated from code and published; the Next.js frontend calls `/v1` exactly like a school's integration partner would. |
| P-4 | **Multi-tenant secure-by-design** | Tenant isolation is enforced in the database layer, not by developer discipline. | PostgreSQL Row-Level Security (RLS) on every tenant-owned table; the application cannot forget to filter by `organization_id`/`campus_id`. |
| P-5 | **Config over fork** | Catholic-school capability (M11 Faith Formation) is a per-campus feature toggle, never a code fork or separate edition. | Campus-level feature flags resolved into runtime config; a campus turning on M11 enables routes, menus, and jobs — no rebuild, no branch. |
| P-6 | **Boring, proven technology** | Choose technologies with large communities, long support horizons, and predictable operations. Boring is a feature. | PostgreSQL, Redis, NestJS, Next.js — all mature; innovation budget is spent on the AI layer (M14) where differentiation lives. |
| P-7 | **Everything observable** | Every request, job, and event carries correlation IDs and OpenTelemetry traces from the first commit. | OTel instrumentation is a definition-of-done item for every module; dashboards exist before features ship. |
| P-8 | **Level-type-driven academic engine** | One academic engine whose behavior is driven by level type (Basic Ed vs College), not two parallel systems. | Basic Ed: quarters, WW–PT–QA grading, SF9/SF10. College: semesters, units, GWA, term grading. Same code paths, different configuration and validators. |
| P-9 | **PH-compliance as an architectural concern** | DepEd/CHED reporting, the Data Privacy Act (RA 10173), and PH payment rails shape architecture, not just UI. | Forms engine, EBEIS/LIS export adapters, PH-region hosting, and GCash/Maya/Dragonpay/Xendit connectors are first-class components. |

These principles deliberately favor delivery speed and operational simplicity in P1–P2 while preserving clean seams (P-1, P-2) so that high-load concerns can be extracted as services in P3–P4 (see [Section 4](#4-module-boundaries--service-extraction-path)).

---

## 2. Multi-Tenancy Design

### 2.1 Tenant hierarchy mapped to the data model

The organizational hierarchy from [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) (M1) maps directly onto rows in the database:

```
Organization (school network / diocese / corporation)
└── Campus (an individual school)
    └── AcademicYear (e.g., SY 2026–2027)
        └── Term (Basic Ed: Q1–Q4 · College: 1st Sem, 2nd Sem, optional Summer)
            └── Sections, Offerings, Enrollments, Grades, Invoices …
```

Every tenant-owned table carries `organization_id` (NOT NULL) and, where meaningful, `campus_id` and `term_id`. This gives three isolation "rings":

- **Ring 0 — Organization:** hard isolation boundary. A user from Organization A can never read Organization B under any circumstance, enforced by RLS.
- **Ring 1 — Campus:** the unit of feature configuration (M11 toggle, level types offered, grading schemes). Cross-campus visibility within one organization (e.g., a diocesan superintendent viewing all schools) is granted explicitly via role assignments, not by weakening Ring 0.
- **Ring 2 — Academic Year / Term:** the unit of temporal scoping. Most academic queries are automatically constrained to the "active term" context to keep queries fast and reports correct.

### 2.2 Shared-schema multi-tenancy with Row-Level Security

**Decision (ADR-002):** all tenants share one PostgreSQL 16 database (logical schema `app`), with tenant isolation enforced by RLS policies keyed on session variables.

**How tenant context works per request:**

1. On authentication, the API resolves the caller's `organization_id` (and permitted `campus_ids`) from the identity token (Keycloak, M2) and caches the resolution in Redis.
2. Each request acquires a pooled connection and sets the tenant context as a PostgreSQL session GUC — `SET LOCAL app.organization_id = '…'` (and optionally `app.campus_id`) — inside the transaction.
3. RLS policies such as `USING (organization_id = current_setting('app.organization_id')::uuid)` filter every read and validate every write. `SET LOCAL` ensures the context dies with the transaction, preventing leakage across pooled reuse.

**Connection pooling / pgBouncer considerations:**

- Because `SET LOCAL` is transaction-scoped, AASS uses **transaction-mode pooling** (pgBouncer or the driver's built-in pool in front of Postgres). Session-level `SET` is prohibited by lint rule and code review checklist.
- The API's connection pool is sized per instance (`~20` connections) with a global cap well below `max_connections`; the tenant GUC is applied per transaction, making pooled connections tenant-agnostic between transactions.
- A "tenant context missing" fail-closed policy applies: if the GUC is unset, RLS denies all rows; the API layer additionally rejects any query attempt outside an open tenant-scoped transaction.

### 2.3 Why not schema-per-tenant or DB-per-tenant

| Option | Pros | Cons | Verdict |
|--------|------|------|---------|
| **Shared schema + RLS (chosen)** | One migration for all tenants; cheapest to operate; trivial cross-tenant analytics for the Super Admin; backup/restore is one pipeline; scales to thousands of campuses. | Requires rigorous RLS discipline; noisy-neighbor risk; schema bloat if a single tenant needs exotic columns. | **Chosen** for all standard tiers. |
| Schema-per-tenant | Stronger logical isolation; easy per-tenant restore. | Thousands of schemas make migrations, connection pooling, and monitoring painful; catalog bloat; cross-tenant reporting requires UNION views. | Rejected for the standard tier. |
| Database-per-tenant | Maximum isolation; per-tenant tuning and residency. | Highest cost and operational burden; cross-tenant features (network dashboards, platform analytics) require federation; migration rollout becomes a fleet problem. | Rejected as default; kept as an **escalation path**. |

**Escalation path (dedicated DB tier):** a large diocese or university network with contractual data-isolation or residency requirements may be placed on a dedicated PostgreSQL cluster. Because every query already flows through a tenant-context layer, supporting a dedicated DB means routing the same code to a different connection string — a deployment configuration, not a code fork. The M11 sacramental records of such networks may also fall under this tier (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

### 2.4 Campus feature flags (the M11 pattern)

Feature flags are stored **per campus** (table `campus_feature_flag`: campus, feature key, enabled, config JSON) and resolved into a typed runtime configuration object cached in Redis (30 s TTL, invalidated on write via event `campus.config_changed`).

- Examples: `module.m11_faith_formation` (Catholic toggle), `levels.college_enabled`, `grading.ww_pt_qa_weights`, `payments.gcash_enabled`, `ai.early_warning_enabled`.
- M11 ON ⇒ Faith Formation routes, FFC role assignments, sacramental record storage, and formation schedules activate for that campus only. M11 OFF ⇒ no M11 tables are written, no M11 jobs scheduled, and sacramental data is invisible — no separate product edition exists.
- Flag evaluation is fail-closed: an unknown feature key or a cache miss falls back to the organization default, never to "enabled."

### 2.5 Noisy-neighbor controls

- **Database:** per-tenant statement-level budgets enforced via `statement_timeout` and `idle_in_transaction_session_timeout`; heavy reports/forms run only through BullMQ workers, never in the request path; a per-tenant concurrent-job quota in the queue layer.
- **HTTP:** per-tenant rate limits at the API gateway (see [Section 8](#8-api-strategy)) with 429 responses and `Retry-After`.
- **Queues:** BullMQ queues are partitioned per tenant class (standard/premium); a runaway tenant cannot starve others.
- **Observability:** per-tenant labels on latency and error metrics so the noisiest tenant is identifiable within minutes.

---

## 3. System Architecture

The system is a modular monolith (NestJS) behind a Next.js frontend, backed by PostgreSQL, Redis, S3-compatible object storage, and NATS JetStream, with background workers for everything that must not block a request. Identity is centralized in Keycloak; BI runs against a warehouse schema via Metabase; the observability plane is OpenTelemetry → Grafana/Loki/Tempo.

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        B["Browser<br/>(Next.js app)"]
        M["Mobile (React Native)<br/>P4: student/parent/faculty"]
        EXT["Integrations<br/>(EBEIS/LIS, payment webhooks)"]
    end

    subgraph Edge["Edge"]
        CDN["CDN + WAF<br/>(static assets, DDoS)"]
    end

    subgraph AppTier["Application Tier — Kubernetes / ECS Fargate"]
        WEB["Next.js 14+ SSR/ISR<br/>(Vercel or self-hosted)"]
        API["NestJS Modular Monolith<br/>M1 Tenancy · M2 IAM · M3 SIS · M4 Admissions/Registrar<br/>M5 Academic · M6 Attendance · M7 Grading · M8 LMS-lite<br/>M9 Finance · M10 HR · M11 Faith Formation (toggle)<br/>M12 Comms & Portals · M13 Compliance · M14 AI/BI hooks"]
        WRK["BullMQ Workers<br/>reports/forms generation · notification fan-out<br/>payment reconciliation · OCR/AI jobs"]
        KC["Keycloak<br/>OIDC/SAML SSO + MFA<br/>realm-per-organization"]
    end

    subgraph DataTier["Data Tier"]
        PG[("PostgreSQL 16<br/>primary + read replica<br/>shared schema + RLS")]
        RD[("Redis<br/>cache · sessions · rate limits")]
        NATS[("NATS JetStream<br/>event bus (Kafka migration path)")]
        S3[("S3-compatible storage<br/>documents · OCR scans · photos<br/>presigned URLs")]
        CH[("Warehouse schema<br/>(ClickHouse path at scale)")]
    end

    subgraph AITier["AI Services Layer (M14)"]
        AISRVC["Early-warning model · sectioning/scheduling optimizers<br/>OCR pipeline · LLM chatbot (PII guardrails, self-host option)"]
    end

    subgraph Platforms["External Platforms"]
        PAY["GCash · Maya ·<br/>Dragonpay · Xendit"]
        SMS["PH SMS aggregators"]
        EMAIL["SES / Resend"]
        LLM["LLM providers /<br/>self-hosted Llama"]
    end

    subgraph Obs["Observability Plane"]
        OTC["OTel Collector"] --> GRAF["Grafana"]
        OTC --> LOKI["Loki (logs)"]
        OTC --> TEMPO["Tempo (traces)"]
    end

    subgraph Analytics["Analytics"]
        META["Metabase<br/>(warehouse schema)"]
    end

    B --> CDN --> WEB
    M --> CDN --> API
    EXT --> CDN --> API
    WEB --> API
    API --> PG
    API --> RD
    API --> S3
    API -- outbox --> NATS
    NATS -- events --> WRK
    WRK --> PG
    WRK --> S3
    WRK --> SMS
    WRK --> EMAIL
    WRK --> PAY
    WRK --> AISRVC
    API --> KC
    WEB --> KC
    AISRVC --> LLM
    PG -- CDC/ETL --> CH
    CH --> META
    API --> OTC
    WRK --> OTC
```

**Runtime roles of each component:**

- **Next.js app** — server-rendered portal shell for web (Super Admin console, campus admin, registrar, faculty, student/parent portals). Deployed on Vercel for speed-to-market in P1, with a self-hosted Kubernetes option for networks requiring full data residency.
- **NestJS API** — the single backend deployable. Modules M1–M14 are NestJS modules (bounded contexts) with published in-process contracts; M13's DepEd/CHED exports and M9's payment adapters plug in as internal providers.
- **BullMQ workers** — four worker pools: (1) report/form generation (SF1–SF10, SF5/SF6, report cards, CHED reports), (2) notification fan-out (SMS/email/push), (3) payment reconciliation (webhook verification → invoice matching → OR issuance), (4) OCR/AI jobs (document pipelines, embeddings, model scoring).
- **Keycloak** — OIDC for web/mobile, SAML for school Google Workspace/Microsoft Entra SSO, MFA for admin roles; one realm per organization so dioceses manage their own identity federation (see ADR-004).
- **NATS JetStream** — durable event bus fed by the transactional outbox; stream per domain, consumer per interested module. Kafka remains the documented migration path if per-tenant event volume or ecosystem needs outgrow NATS (ADR-003).
- **S3-compatible storage** — student documents, Form 137 scans, OCR uploads, photos; all access via short-lived presigned URLs; server-side encryption; lifecycle to infrequent-access tiers.
- **Metabase** — read-only BI against a warehouse schema refreshed by CDC/ETL from Postgres; ClickHouse is the scale-out path when Metabase-on-Postgres aggregation latency degrades (ADR-007).

---

## 4. Module Boundaries & Service Extraction Path

### 4.1 Module ownership map

Each NestJS module owns its tables exclusively; cross-module reads go through its published API (in-process interface now, network service later if extracted). Each module publishes the events listed; all events are written via the outbox in the same transaction as the state change.

| Module | Bounded context | Owned tables (indicative) | Publishes (indicative events) |
|--------|-----------------|---------------------------|-------------------------------|
| M1 Tenancy & Organization | Org/campus registry, academic calendar | `organization`, `campus`, `campus_feature_flag`, `academic_year`, `term` | `campus.created`, `term.activated`, `campus.config_changed` |
| M2 Identity, Access & RBAC | Users, roles, permissions | `user_account`, `role`, `role_assignment`, `api_key` | `user.created`, `user.role_changed` |
| M3 SIS | Student records, people, guardians | `person`, `student`, `guardian`, `student_guardian`, `student_status_history`, `student_document` | `student.created`, `student.status_changed` |
| M4 Admissions & Registrar | Applications, enrollment | `application`, `enrollment`, `section_enrollment`, `section_offering` | `application.submitted`, `enrollment.confirmed`, `enrollment.withdrawn` |
| M5 Academic Management | Curriculum, subjects, sections, scheduling | `level_type`, `grade_level`, `strand`, `program`, `curriculum`, `curriculum_subject`, `subject`, `section`, `schedule`, `room` | `section.published`, `schedule.conflict_detected` |
| M6 Attendance | Daily/period attendance | `attendance_record`, `attendance_summary` | `attendance.marked_absent`, `attendance.dropped_below_threshold` |
| M7 Grading & Assessment | Components, grades, locks, honors | `assessment_component`, `grade_period`, `grade`, `honors_record` | `grade.submitted`, `grade.period_locked` |
| M8 LMS-lite | Materials, assignments, submissions | `course_material`, `assignment`, `submission` | `assignment.due_soon`, `submission.graded` |
| M9 Finance & Billing | Fees, invoices, payments | `fee_structure`, `fee_component`, `fee_assessment`, `invoice`, `payment_plan`, `payment`, `discount`, `refund`, `official_receipt` | `invoice.issued`, `payment.received`, `invoice.settled`, `invoice.overdue` |
| M10 HR & Faculty | Employees, loads, payroll hooks | `employee`, `faculty_load`, `leave_request` | `faculty.load_assigned` |
| M11 Faith Formation (toggle) | Sacramental & formation records | `sacramental_record`, `formation_activity`, `formation_attendance`, `service_hour`, `spiritual_report` | `formation.activity_recorded` |
| M12 Communication & Portals | Notifications, announcements | `notification`, `announcement`, `announcement_read` | `notification.dispatch_requested` |
| M13 Compliance & Reporting | SF1–SF10, SF5/SF6, EBEIS/LIS, CHED | `generated_form`, `compliance_export` | `form.generated`, `export.completed` |
| M14 Analytics, BI & AI | Warehouse feeds, model artifacts | `ai_model_run`, `risk_score_snapshot`, `feature_snapshot` | `ai.risk_flag_raised` |

### 4.2 Extraction candidates, in order

Extraction is driven by load characteristics, not fashion. The first service extracted is the one whose load profile (spiky, high-throughput, or risky) most disturbs the request path.

| Order | Candidate | Trigger to extract | Why it is first |
|-------|-----------|--------------------|-----------------|
| 1 | **Notifications (email/SMS/push)** | Sustained fan-out > ~50k msgs/day or a provider outage impacting API latency | Pure consumers of events; no transactional coupling to core data; failure domain is isolated; independently scalable and retryable. |
| 2 | **Report/form generation (SF forms, report cards, PDFs)** | Peak report-card deadlines causing worker queue backlog or DB pressure | CPU/PDF heavy, bursty at quarter ends; stateless; benefits from dedicated autoscaling and generous timeouts. |
| 3 | **AI services (M14)** | GPU/self-hosted model workloads, models needing separate release cadence | Different runtime (Python), different scaling (GPU/CPU), different compliance review; must never share fate with enrollment. |
| 4 | **Analytics warehouse ingestion** | CDC/ETL load competing with OLTP | Continuous batch/stream workload; decoupling protects the transactional database and lets the warehouse evolve independently. |

### 4.3 What stays in the monolith and why

M1–M10 core academic and financial flows stay in the single deployable through at least year 2: they share rich transactional semantics (enrollment ⇄ billing ⇄ grading ⇄ registrar), and splitting them early would convert in-process consistency into distributed-transaction complexity for no scalability gain at target campus sizes ([Section 10](#10-performance--scale-targets)). The outbox/event discipline already in place means any later extraction is a deployment change, not a redesign.

### 4.4 Contract-first discipline

Even in-process, every module exposes a **microservice-style contract**: a NestJS microservice-style API surface (commands as request/response interfaces, events as typed payloads) with its own DTO layer, generated OpenAPI fragments, and versioned event schemas. A module consuming another's data must call its interface or subscribe to its events — direct SQL against another module's tables is a lint-enforced violation. This is what makes the extraction path in 4.2 a mechanical change: swap an in-process transport for NATS request/reply without touching call sites.

---

## 5. Domain Data Model

The ERD below shows ~40 core entities grouped by domain. Every tenant-owned table carries `organization_id` (+ `campus_id`/`term_id` where meaningful) and is protected by RLS policies as described in [Section 2](#2-multi-tenancy-design); the `tenant_scope` marker notes this once to avoid cluttering every entity.

```mermaid
erDiagram
    %% TENANCY (M1)
    ORGANIZATION ||--o{ CAMPUS : "owns"
    CAMPUS ||--o{ CAMPUS_FEATURE_FLAG : "configures"
    CAMPUS ||--o{ ACADEMIC_YEAR : "runs"
    ACADEMIC_YEAR ||--o{ TERM : "divided into"

    %% PEOPLE (M2/M3/M10)
    ORGANIZATION ||--o{ USER_ACCOUNT : "has"
    USER_ACCOUNT }o--|| PERSON : "identity for"
    PERSON ||--o| STUDENT : "is a"
    PERSON ||--o| EMPLOYEE : "is a"
    STUDENT ||--o{ STUDENT_GUARDIAN : "has"
    GUARDIAN ||--o{ STUDENT_GUARDIAN : "links to"
    PERSON ||--o{ GUARDIAN : "acts as"

    %% ACADEMIC (M5)
    CAMPUS ||--o{ LEVEL_TYPE : "offers"
    LEVEL_TYPE ||--o{ GRADE_LEVEL : "contains"
    LEVEL_TYPE ||--o{ STRAND : "SHS strands"
    LEVEL_TYPE ||--o{ PROGRAM : "College programs"
    PROGRAM ||--o{ CURRICULUM : "prescribes"
    GRADE_LEVEL ||--o{ CURRICULUM : "prescribes"
    CURRICULUM ||--o{ CURRICULUM_SUBJECT : "includes"
    CURRICULUM_SUBJECT }o--|| SUBJECT : "references"
    CAMPUS ||--o{ SECTION : "offers"
    SECTION }o--|| GRADE_LEVEL : "belongs to"
    CAMPUS ||--o{ ROOM : "has"
    TERM ||--o{ SECTION_OFFERING : "schedules"
    SECTION ||--o{ SECTION_OFFERING : "offered as"
    SECTION_OFFERING }o--|| SUBJECT : "for subject"
    SECTION_OFFERING ||--o{ SCHEDULE : "meets in"
    SCHEDULE }o--|| ROOM : "in"

    %% ENROLLMENT (M3/M4)
    TERM ||--o{ APPLICATION : "receives"
    APPLICATION ||--o| ENROLLMENT : "converts to"
    STUDENT ||--o{ ENROLLMENT : "enrolls per term"
    ENROLLMENT ||--o{ SECTION_ENROLLMENT : "takes"
    SECTION_OFFERING ||--o{ SECTION_ENROLLMENT : "has"
    STUDENT ||--o{ STUDENT_STATUS_HISTORY : "tracked via"

    %% ASSESSMENT (M7)
    TERM ||--o{ GRADE_PERIOD : "defines"
    SECTION_OFFERING ||--o{ ASSESSMENT_COMPONENT : "graded via"
    SECTION_ENROLLMENT ||--o{ GRADE : "earns"
    GRADE }o--|| GRADE_PERIOD : "per period"
    STUDENT ||--o{ HONORS_RECORD : "may earn"

    %% FINANCE (M9)
    CAMPUS ||--o{ FEE_STRUCTURE : "defines"
    FEE_STRUCTURE ||--o{ FEE_COMPONENT : "composed of"
    STUDENT ||--o{ FEE_ASSESSMENT : "assessed"
    FEE_STRUCTURE ||--o{ FEE_ASSESSMENT : "applies"
    FEE_ASSESSMENT ||--o{ INVOICE : "billed as"
    INVOICE ||--o{ PAYMENT_PLAN : "may split"
    INVOICE ||--o{ PAYMENT : "settled by"
    INVOICE ||--o{ DISCOUNT : "reduced by"
    INVOICE ||--o{ REFUND : "may refund"
    PAYMENT ||--o| OFFICIAL_RECEIPT : "issued"

    %% FORMATION (M11, campus-toggleable)
    STUDENT ||--o{ SACRAMENTAL_RECORD : "has (sensitive)"
    TERM ||--o{ FORMATION_ACTIVITY : "hosts"
    STUDENT ||--o{ FORMATION_ATTENDANCE : "attends"
    FORMATION_ACTIVITY ||--o{ FORMATION_ATTENDANCE : "records"
    STUDENT ||--o{ SERVICE_HOUR : "logs"
    STUDENT ||--o{ SPIRITUAL_REPORT : "receives"

    %% COMMS & COMPLIANCE (M12/M13)
    USER_ACCOUNT ||--o{ NOTIFICATION : "receives"
    CAMPUS ||--o{ ANNOUNCEMENT : "publishes"
    ORGANIZATION ||--o{ AUDIT_LOG : "records"
    ENROLLMENT ||--o{ GENERATED_FORM : "renders"
    GENERATED_FORM }o--|| COMPLIANCE_EXPORT : "may feed"
```

**Entity notes (one line each):**

| Domain | Entity | Description |
|--------|--------|-------------|
| Tenancy | `Organization` | Tenant root: school network, diocese, or single-school corporation; owns everything below it. |
| Tenancy | `Campus` | An individual school; unit of feature flags, level mix (JHS/SHS/College), and branding. |
| Tenancy | `CampusFeatureFlag` | Per-campus module/config toggle row (e.g., M11 on/off) resolved into runtime config. |
| Tenancy | `AcademicYear` | School year for a campus (e.g., SY 2026–2027) with start/end dates. |
| Tenancy | `Term` | Grading/billing period: Q1–Q4 for Basic Ed; 1st/2nd semester (+ summer) for College. |
| People | `Person` | Natural-person identity shared by student/guardian/employee roles to avoid duplicate identities. |
| People | `UserAccount` | Login identity linked to Keycloak subject and one `Person`; carries M2 role assignments. |
| People | `Student` | Learner profile: level placement,LRN, permanent record pointers, status lifecycle. |
| People | `Guardian` | Parent/guardian profile with contact and relationship metadata. |
| People | `StudentGuardian` | Student↔guardian link with relationship type, custody, and ordering for notifications. |
| People | `Employee` | Staff/faculty profile: position, plantilla, and M10 attributes. |
| Academic | `LevelType` | Discriminator JHS / SHS / College that drives engine behavior (P-8). |
| Academic | `GradeLevel` | Grade 7–12 within Basic Ed level types. |
| Academic | `Strand` | DepEd SHS strand (STEM, ABM, HUMSS, TVL, etc.). |
| Academic | `Program` | CHED program with units metadata and semester structure. |
| Academic | `Curriculum` | Versioned program of study per grade level/program effective from a school year. |
| Academic | `CurriculumSubject` | Curriculum line item: subject, term placement, prerequisites, unit/credit weight. |
| Academic | `Subject` | Canonical subject catalog (Filipino, Math, thesis, NSTP, etc.). |
| Academic | `Section` | A class group (e.g., 8-St. Augustine) with adviser and capacity. |
| Academic | `SectionOffering` | A subject taught to a section in a term, by a faculty member. |
| Academic | `Schedule` | Recurring meeting slot (day, time, room) for an offering. |
| Academic | `Room` | Physical/virtual venue with capacity. |
| Enrollment | `Application` | Admissions record pre-enrollment: requirements checklist, screening results. |
| Enrollment | `Enrollment` | Student's registration for a term; the transactional anchor for sectioning and billing. |
| Enrollment | `SectionEnrollment` | Student's seat in one section offering; carries the grade ledger pointer. |
| Enrollment | `StudentStatusHistory` | Audit of status transitions (enrolled, dropped, transferred, graduated). |
| Assessment | `AssessmentComponent` | WW/PT/QA for Basic Ed or term-exam/unit components for College, with weights. |
| Assessment | `GradePeriod` | Lockable grading window within a term (quarter or semester exam period). |
| Assessment | `Grade` | The earned score/letter per component/enrollment with submission and lock state. |
| Assessment | `HonorsRecord` | With-honors/awards determination per period with GPA basis. |
| Finance | `FeeStructure` | Reusable fee template per grade level/program and school year. |
| Finance | `FeeComponent` | Line item: tuition, misc, lab, and other fees with payment-schedule hints. |
| Finance | `Assessment` (fee assessment) | Computed charges for a student in a term from a fee structure. |
| Finance | `Invoice` | Billable document with due dates, balances, and per-term linkage. |
| Finance | `PaymentPlan` | Installment schedule agreed for an invoice. |
| Finance | `Payment` | Money-in record with channel (GCash/Maya/Dragonpay/Xendit/cash) and reconciliation state. |
| Finance | `Discount` | Scholarship/sibling/employee discount applied at assessment or invoice level. |
| Finance | `Refund` | Credit-out record with approval chain. |
| Finance | `OfficialReceipt` | Serial-numbered OR issued against payments (BIR-aligned). |
| Formation | `SacramentalRecord` | Baptism/First Communion/Confirmation/ marriage records — highly sensitive, M11-only, restricted-access. |
| Formation | `FormationActivity` | Retreats, recollections, CLE classes, outreach activities. |
| Formation | `FormationAttendance` | Student attendance for formation activities. |
| Formation | `ServiceHour` | Christian-living/outreach hour logs with verification. |
| Formation | `SpiritualReport` | Periodic formation narrative per student (FFC-authored). |
| Comms/Compliance | `Notification` | Per-user message record with channel, delivery state, and fan-out batch reference. |
| Comms/Compliance | `Announcement` | Campus/org broadcast with audience targeting and read receipts. |
| Comms/Compliance | `AuditLog` | Append-only security/compliance event trail (RA 10173 accountability). |
| Comms/Compliance | `GeneratedForm` | Rendered SF1/SF2/SF5/SF6/SF9/SF10/CHED artifacts with source-snapshot references. |

---

## 6. Key Sequence Flows

Three flows that exercise the riskiest integration seams: payment webhooks (exactly-once money semantics), the grade-lock → document generation pipeline, and the attendance → parent notification path.

### 6.1 Enrollment with online payment (GCash)

```mermaid
sequenceDiagram
    autonumber
    actor G as Parent/Guardian
    participant Web as Portal (Next.js)
    participant API as NestJS API (M9/M4)
    participant PG as PostgreSQL
    participant PX as Xendit/GCash
    participant WH as Webhook Endpoint
    participant W as Worker (reconciliation)
    participant NATS as NATS (outbox events)

    G->>Web: Review invoice → "Pay via GCash"
    Web->>API: POST /v1/payments/intents (Idempotency-Key)
    API->>PG: INSERT payment_intent (idempotency_key UNIQUE)
    API->>PX: Create GCash charge (reference = intent id)
    PX-->>API: checkout URL
    API-->>Web: checkout URL (202)
    G->>PX: Authorize payment in GCash app
    PX->>WH: POST webhook (signed payload)
    WH->>API: Verify signature → enqueue job (202)
    W->>PG: Load intent, re-verify status with PX (server-to-server)
    W->>PG: TX: INSERT payment, UPDATE invoice balance, outbox(payment.received)
    W->>PX: ACK webhook (only after commit)
    NATS-->>W: payment.received → check invoice.settled
    W->>PG: Invoice fully paid → outbox(invoice.settled)
    NATS-->>W: invoice.settled → M4 release enrollment hold
    W->>PG: Mark enrollment confirmed → outbox(enrollment.confirmed)
    NATS-->>G: SMS/email: "Enrollment confirmed" (M12 fan-out)
    Note over W: Duplicate webhook ⇒ idempotency key + payment provider reference match ⇒ no double credit
```

Guarantees: webhook acceptance is decoupled from reconciliation (always 202); money state changes only after server-to-server verification with the provider; `Idempotency-Key` on the intent plus provider reference uniqueness prevents double crediting; enrollment confirmation is an event consumer, keeping M9 and M4 decoupled.

### 6.2 Quarterly grade lock → SF9 generation

```mermaid
sequenceDiagram
    autonumber
    actor F as Faculty
    participant API as NestJS API (M7)
    participant P as Principal (approval)
    participant PG as PostgreSQL
    participant NATS as NATS
    participant W as Worker (forms)
    participant S3 as Object Storage
    actor R as Registrar

    F->>API: POST /v1/grades/bulk (section offering, quarter)
    API->>PG: Validate vs WW-PT-QA weights, persist grades (draft)
    API-->>F: submitted for period lock
    P->>API: POST /v1/grade-periods/{id}/lock
    API->>PG: TX: lock grade period (grades immutable) + outbox(grade.period_locked)
    NATS-->>W: grade.period_locked
    W->>PG: Snapshot grades for section (read-consistent)
    W->>W: Render SF9 (Form 138) PDFs via forms engine (M13)
    W->>S3: Store PDFs (private, presigned access only)
    W->>PG: generated_form rows + outbox(form.generated)
    NATS-->>R: Notify: SF9 batch ready
    R->>API: GET /v1/forms/{id}/download → presigned URL
    Note over W: Also emits to warehouse for M14 analytics (GWA distributions, failing-grade alerts)
```

Guarantees: locking is transactional and one-way (unlock requires a privileged amendment flow with audit trail); SF9 renders from a snapshot, so late edits after lock are impossible; generation is asynchronous with per-student retry, never blocking the lock action.

### 6.3 Attendance absence → parent SMS

```mermaid
sequenceDiagram
    autonumber
    actor T as Faculty (adviser)
    participant API as NestJS API (M6)
    participant PG as PostgreSQL
    participant NATS as NATS
    participant W as Worker (notifications)
    participant SMS as PH SMS aggregator
    actor G as Parent/Guardian

    T->>API: POST /v1/attendance/bulk (section, date, absences)
    API->>PG: TX: persist attendance + outbox(attendance.marked_absent)
    NATS-->>W: attendance.marked_absent
    W->>PG: Resolve guardians (priority order), check dedupe window & quiet hours
    W->>PG: Create notification rows (queued)
    W->>SMS: Send SMS per guardian (batch, with retry policy)
    SMS-->>W: Delivery receipt (webhook)
    W->>PG: Update delivery state (sent/delivered/failed)
    Note over W: If absences ≥ threshold in term → additional event attendance.dropped_below_threshold → M14 early-warning flag + adviser task
```

Guarantees: dedupe window prevents duplicate SMS for the same student/date; guardians are notified in priority order from `student_guardian`; delivery receipts reconcile final state; failure to send never rolls back attendance.

---

## 7. Full Technology Stack Table

ORM decision (ADR-005): **Prisma** is chosen. Both Prisma and Drizzle are excellent TypeScript ORMs with strong Postgres support; the deciding factors are (a) Prisma's first-class transactional client API, which fits the `SET LOCAL` tenant-context pattern and outbox transactions; (b) schema-as-DSL with generated types that keep 30+ domain models consistent across the team; (c) broader hiring pool and documentation depth for a multi-team build. Drizzle is the runner-up — its SQL-first style is more transparent for RLS-heavy work and it is lighter at runtime; it remains the documented replacement if Prisma migration ergonomics or raw-SQL escape-hatch needs (RLS policies, GUC session setup) become painful.

| Layer | Choice | Version | Rationale | Alternatives considered (and why rejected) |
|-------|--------|---------|-----------|---------------------------------------------|
| Frontend web | Next.js (React) + TypeScript | 14+ | App Router SSR/ISR for portals, first-class API integration, huge talent pool, Vercel or self-host parity. | Vue/Nuxt (smaller PH enterprise pool); Angular (heavier, slower iteration for portal UX). |
| Mobile | React Native (Expo) | P4 | Shares TypeScript/React skills and business logic with web; single codebase for student/parent/faculty apps. | Flutter (non-React skill set, duplicated logic); native iOS/Android (2× cost, unjustified at 3 thin apps). |
| UI kit | Tailwind CSS + shadcn/ui | latest | Design-system control without vendor lock-in; accessible primitives (Radix) out of the box; copies live in-repo. | MUI (opinionated look, bundle weight); Chakra (slower v3 migration risk); Ant Design (enterprise but visually rigid). |
| Backend framework | NestJS (Node.js) + TypeScript | 10+ | Modular architecture maps 1:1 to bounded contexts; DI, guards, interceptors fit RBAC/tenancy middleware; same language as web. | Go (great performance, slower feature delivery for CRUD-heavy domain, fewer PH full-stack hires); Java/Spring (heavier ops, slower startup, costlier talent). |
| API style | REST + OpenAPI 3.1, versioned `/v1` | — | Universal integrator support (EBEIS/LIS, payment rails); contract generation from decorators; simplest to secure and document. | GraphQL (deferred — see [Section 8](#8-api-strategy)); gRPC (poor browser/integration ergonomics for this audience). |
| Database | PostgreSQL | 16 | RLS for tenant isolation, mature JSONB + full-text search, window functions for GWA/rankings, CDC for the warehouse. | MySQL/MariaDB (no native RLS — tenancy would rely on app discipline); MongoDB (document model fights relational grading/finance integrity). |
| ORM | Prisma | 5+ | Typed client across 40+ models; transactional API fits tenant GUC + outbox; strong migrations; hire-friendly. | Drizzle (strong runner-up — SQL-first, lighter; documented replacement); TypeORM (weaker type safety and migration story). |
| Cache / sessions / rate limits | Redis | 7.x | Sub-ms reads for session, permission, and feature-flag lookups; atomic counters for rate limiting; pub/sub for cache invalidation. | Memcached (no persistence, no pub/sub, no rich types); in-process cache (fails with >1 replica). |
| Job queues | BullMQ | 5+ | Native Redis integration, delayed/repeatable jobs, per-queue concurrency and priorities; perfect for reports, fan-out, reconciliation. | RabbitMQ (extra broker to operate for the same worker semantics); pg-boss (simpler but adds OLTP load and weaker UI tooling). |
| Event bus | NATS JetStream | 2.10+ | Lightweight, durable streams + consumers, at-least-once with explicit acks, tiny ops footprint; Kafka migration path preserved via outbox + envelope format. | Kafka (powerful but heavy ops/cost at current scale); RabbitMQ streaming (weaker replay and ecosystem for CDC-style consumption). |
| Object storage | S3-compatible (MinIO self-host / AWS S3) | — | Presigned-URL access for documents/OCR/photos; encryption, versioning, lifecycle policies; portable across on-prem (diocese DCs) and cloud. | Google/Azure Blob (fine but PH-region latency/pricing favors AWS ap-southeast-1); DB BLOBs (bloats backups, kills replication efficiency). |
| Identity | Keycloak (OIDC/SAML, MFA) | 24+ | Realm-per-organization gives dioceses self-managed SSO; SAML for Google Workspace/Microsoft Entra; battle-tested MFA; avoids building auth (ADR-004). | Custom auth (months of work, high risk, no federation); Auth0/Clerk (per-MAU cost at school scale, weaker self-host/residency story); Ory (younger ecosystem). |
| BI | Metabase on warehouse schema | 0.50+ | Self-service dashboards for Super Admin/diocese; SQL + GUI modes; open-source licensing; ClickHouse swap later (ADR-007). | Embedded React chart libs only (no self-service); Tableau/Power BI (licensing cost, weak embedding economics for SaaS). |
| Search | Postgres FTS now → OpenSearch path | — | Trilingual-enough FTS (en/fil) for students/subjects/announcements with zero extra infra; escalate to OpenSearch when typo-tolerance/facets demand it. | Elasticsearch/OpenSearch from day 1 (extra cluster to operate before need); Algolia/Typesense (per-record cost, another vendor). |
| AI/ML platform | Python services + scikit-learn/LightGBM; Feast-style feature store (P4) | — | Rules-first early warning in P2, gradient boosting in P4 with SHAP explainability for teacher-facing flags; decoupled runtime (ADR: extraction candidate 3). | Doing ML in Node (weak ecosystem); AutoML-only (opaque, hard to explain to teachers). |
| OCR pipeline | Google Document AI or AWS Textract + human-in-the-loop | — | Classification → extraction → confidence-thresholded manual validation queue for Form 137/report cards; handles PH form variants with custom training later. | Tesseract-only (insufficient accuracy on varied school forms); pure-manual entry (a core pain point AASS must remove). |
| LLM | Managed LLM APIs with guardrails; self-hosted Llama (vLLM) option | — | FAQ/chatbot over school content with retrieval; PII guardrails and no-student-data-in-prompts policy; self-hosted path for privacy-sensitive dioceses. | Fine-tuned proprietary-only models (cost, residency); embedding LLM calls in the API request path (latency + coupling). |
| IaC | Terraform | 1.9+ | Provider-neutral (AWS now, on-prem K8s later); module-per-tier; plan/apply review gates. | Pulumi (fine, but HCL is the wider hiring standard); CloudFormation (AWS-locked, verbose). |
| CI/CD | GitHub Actions | — | Monorepo-native (path filters, Turborepo), OIDC-to-cloud deploys, PR preview environments; migration-friendly. | GitLab CI (would force repo migration); Jenkins (heavy maintenance). |
| Container platform | Kubernetes (self-host/EKS) or ECS Fargate | — | Fargate for minimal ops in P1; K8s for diocese on-prem and fine-grained autoscaling as services extract in P3–P4. | Bare EC2/VMs (manual scaling, drift); serverless containers only (cold starts on bursty enrollment traffic). |
| Observability | OpenTelemetry → Grafana + Loki + Tempo | — | One vendor-neutral pipeline for metrics/logs/traces; per-tenant labels built in; self-hostable for residency-sensitive deployments. | Datadog (excellent but costly at multi-tenant cardinality); New Relic (same); ELK-only (no unified traces). |
| Error tracking | Sentry | — | Release-aware exception grouping, source maps for Next.js, performance sampling; cheap early-warning for regressions. | GlitchTip (viable self-host fallback); Grafana Faro (younger, less mature grouping). |
| Email | AWS SES (bulk) / Resend (transactional dev DX) | — | SES for low-cost high-volume school blasts; Resend for DX during P1; both support PH deliverability basics. | SendGrid/Mailgun (higher cost per volume); PH carriers' SMTP (unreliable deliverability). |
| SMS | PH local aggregators (e.g., Semaphore, SMSGlobal PH routes, Twilio PH) | — | Local routing keeps PH mobile-terminated costs low and supports sender-ID branding; abstraction layer allows per-tenant provider choice. | Single global provider only (PH route pricing); email-as-SMS (unreliable, unbranded). |
| Payments | GCash, Maya via Dragonpay / Xendit aggregators | — | Covers the dominant PH e-wallets plus cards/over-the-counter through one integration; webhook + server-to-server verification per [Section 6.1](#61-enrollment-with-online-payment-gcash). | Direct GCash/Maya partner APIs (per-wallet integrations, slower to market); PayPal (low PH consumer adoption for tuition). |

---

## 8. API Strategy

- **Style and contract.** REST with OpenAPI 3.1 generated from NestJS decorators; the rendered contract is published at `/docs` and versioned in-repo. The Next.js web app, React Native mobile app, and all partner integrations consume the same `/v1` API (P-3).
- **Versioning.** URL-versioned `/v1`. Breaking changes ship as `/v2` with a minimum 6-month dual-running window for tenants with active integrations; additive changes (new optional fields, new endpoints) never bump the version.
- **Pagination.** Cursor pagination (`?limit=50&cursor=…`, base64 keyset) on all collection endpoints — offset pagination is prohibited because term-sized result sets (section rosters, SF5 rows, ledger pages) shift under concurrent writes.
- **Idempotency.** Payment initiation, enrollment submission, and grade bulk-upload accept an `Idempotency-Key` header (UUID); the key is stored with a 24-h response replay window. This is mandatory on any endpoint that moves money or creates enrollment state.
- **Webhooks.** Outbound webhooks for integrators (SIS sync, LMS, billing) with HMAC-SHA256 signatures, per-endpoint secrets, automatic retry with exponential backoff (max 24 h), and a delivery log visible to tenant admins. Payment webhooks *inbound* follow the verification discipline of [Section 6.1](#61-enrollment-with-online-payment-gcash).
- **Rate limiting.** Per-tenant token buckets at the gateway (Redis-backed): generous default (e.g., 600 req/min per tenant), tighter buckets on auth and payment endpoints, per-API-key quotas for service integrations. 429s carry `Retry-After`; sustained abuse triggers a tenant-level soft lock with admin notification, never silent throttling of a school's enrollment day.
- **Service integrations.** Machine-to-machine access via scoped API keys (`api_key` table, M2) with prefix detection (`aass_live_…`), rotation, last-used tracking, and per-key IP allowlists for government export jobs.
- **Deprecation policy.** Deprecations are announced via `Deprecation`/`Sunset` headers, changelog, email to tenant admins, and a compliance dashboard tile in M13; sunset dates are tied to academic-year boundaries so schools never migrate mid-enrollment.
- **GraphQL, deferred.** Rejected for v1 with rationale: (a) our clients are first-party with known data needs — REST shapes suffice; (b) per-tenant field-level authorization in GraphQL duplicates RBAC complexity the REST layer already handles via guards + RLS; (c) query-cost control (depth/complexity limits) is extra surface area for a multi-tenant system; (d) integration partners (EBEIS/LIS, payment rails) are REST/webhook-native. Revisit only if portal UIs develop severe over-fetching pain that caching cannot solve.

---

## 9. Environments & Deployment Topology

### 9.1 Environments

| Environment | Purpose | Data | Hosting |
|-------------|---------|------|---------|
| **dev** | Local + PR preview environments | Synthetic seed data; each PR gets an ephemeral namespace with a seeded DB | Local + ephemeral K8s/ECS namespaces |
| **staging** | Release candidate verification, integration testing with real provider sandboxes | Anonymized copy of prod schema + seeded demo campuses (one Catholic JHS/SHS, one college, one diocese org) | AWS ap-southeast-1, production-shaped but smaller |
| **prod** | Live tenants | Real tenant data, RLS enforced, PITR backups | AWS ap-southeast-1 primary, blue-green |

### 9.2 Blue-green deployments

The NestJS API and Next.js frontend deploy blue-green behind the load balancer: green is deployed against the current schema, warmed (health checks + smoke suite), then traffic shifts in 10% increments with automatic rollback on error-budget burn. NATS consumers and BullMQ workers use drain-and-replace (new worker generation joins, old generation finishes in-flight jobs with a 15-min grace period). Webhooks are processed by both generations during overlap — idempotency keys make this safe.

### 9.3 Database migration strategy (expand-contract)

All schema changes follow **expand → migrate data → contract**, keeping N-1 application compatibility so blue-green rollbacks never hit missing columns:

1. **Expand:** additive migration (new nullable column/table) — backward compatible, deployable immediately.
2. **Migrate:** backfill in batched background jobs (BullMQ), dual-write or read-with-fallback in app code during transition.
3. **Contract:** after the full fleet runs the new version (and rollback window closes), drop/reshape in a follow-up release.

Every migration is reviewed with: rollback plan, estimated lock time (no long `ALTER`s on hot tables — use `CREATE INDEX CONCURRENTLY`, `NOT NULL` via check-constraint + validation), and RLS policy updates in the same changeset so new tables are born tenant-scoped.

### 9.4 Feature flag promotion path

Flag lifecycle: `dev → staging → prod (internal tenants) → prod (pilot campus) → 100% rollout → cleanup`. The M11 Catholic toggle never auto-promotes — it is a permanent per-campus configuration, not a rollout flag; the promotion path above applies to *features*, while `module.m11_faith_formation` is a *capability* set at campus onboarding and changeable by Super Admin/FFC governance.

### 9.5 PH-region hosting and data residency (RA 10173)

- **Primary region: AWS ap-southeast-1 (Singapore).** Selected for the best balance of latency to PH users, service maturity (RDS, MSK-alternatives, EKS/Fargate), and pricing. Manila region coverage is monitored; migration is a Terraform variable exercise, not an architecture change.
- **RA 10173 posture:** personal data is stored and processed in-region; cross-border transfer (e.g., LLM API calls) is governed by the PII guardrails in [Section 11](#11-ai-architecture) and [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) — no student PII leaves the region in prompts or embeddings without a lawful basis and NPC-compliant contractual clauses.
- **Self-hosted option:** the entire stack (K8s, Postgres, Redis, NATS, MinIO, Keycloak, self-hosted Llama) is deployable inside a diocese's own data center for networks with contractual residency requirements — the same Terraform/containers, different target.
- **Backups:** automated daily snapshots + PITR (RDS), cross-region copy for DR, quarterly restore drills; M11 sacramental records get additional backup encryption keys.

---

## 10. Performance & Scale Targets

| Dimension | Small campus | Medium campus | Large campus |
|-----------|--------------|---------------|--------------|
| Students | 500 | 2,000 | 10,000 |
| Total users (students+parents+faculty+staff) | ~1,000 | ~4,000 | ~20,000 |
| Peak concurrency (enrollment day, 8–10 AM) | ~120 | ~500 | ~2,500 |
| Sustained RPS at peak | ~40 | ~150 | ~700 |
| Peak event: grade-submission deadline (last 2 h of quarter) | ~25 RPS writes | ~90 RPS writes | ~400 RPS writes |
| p95 API latency (reads) | ≤ 300 ms | ≤ 300 ms | ≤ 350 ms |
| p95 API latency (writes, transactional) | ≤ 500 ms | ≤ 500 ms | ≤ 600 ms |
| Section/roster page (server-rendered) p95 | ≤ 1.5 s | ≤ 1.5 s | ≤ 2.0 s |
| SF9 batch (400 students) SLA | ≤ 5 min | ≤ 10 min | ≤ 30 min (parallelized) |
| SF5/SF6 whole-school reports SLA | ≤ 3 min | ≤ 5 min | ≤ 15 min |
| Attendance→SMS notification latency | ≤ 60 s | ≤ 60 s | ≤ 2 min under load |
| Availability SLO | 99.5% | 99.5% | 99.9% (premium tier) |

**Burst profile.** The system is designed around three annual spikes — enrollment day, grade-submission deadlines, and report-card release. All three are absorbed by: read replicas for portal-heavy reads, Redis for session/flag/roster caching, queues for report generation (enqueued, SLA-notated, never blocking), and horizontal API autoscaling on request depth plus queue lag.

**Scaling levers per tier.**

- Small/medium: single API deployment (2–4 replicas), one primary + one replica, shared worker pool. No premature sharding.
- Large: read replicas added (portal reads pinned to replica), worker pools split per queue class, per-tenant queue priority, CDN-cached announcements/assets, optional warehouse push-down for heavy M14 dashboards.
- Platform-level (hundreds of campuses): the ClickHouse warehouse (ADR-007), service extraction per [Section 4.2](#42-extraction-candidates-in-order), and per-region cell split if a single Postgres write primary becomes the constraint (~10k concurrent heavy users is the modeled ceiling before cell-based architecture is evaluated).

---

## 11. AI Architecture

AI in AASS (M14) is delivered through a dedicated **AI services layer** — internal to the monolith in P2, extracted per the candidate list in [Section 4.2](#42-extraction-candidates-in-order) as workloads specialize. Governance rule: no model output reaches a student-affecting decision without a human in the loop (adviser, registrar, or dean).

```mermaid
flowchart LR
    subgraph Sources["Operational data (Postgres, event streams)"]
        G["Grades M7"]
        A["Attendance M6"]
        F["Finance M9"]
        S["SIS M3"]
    end
    subgraph Pipeline["Feature pipeline"]
        CDC["CDC/ETL"] --> FS["Feature store schema<br/>(warehouse, P4)"]
    end
    subgraph AIS["AI services layer"]
        EW["Early-warning<br/>risk model"]
        OPT["Sectioning & scheduling<br/>optimizers (CP-SAT)"]
        OCR["OCR pipeline"]
        LLM["LLM chatbot"]
    end
    subgraph Human["Human-in-the-loop"]
        T["Teacher/Adviser review"]
        R["Registrar validation queue"]
        C["Campus Admin answers"]
    end
    Sources --> CDC
    FS --> EW
    EW --> T
    OPT --> R
    OCR --> R
    LLM --> C
    T --> G2["Interventions logged<br/>→ next training cycle"]
```

### 11.1 Data pipeline and feature store

- **P2:** features computed as SQL views over operational tables (attendance rate per term, grade deltas, assessment trends, payment delinquency) materialized nightly into a `feature_snapshot` schema; the rules engine consumes them directly.
- **P4:** CDC feeds a warehouse/ClickHouse feature store with point-in-time correctness so training data never leaks future terms; Feast-style offline/online parity for serving risk scores within portal requests (precomputed nightly + event-triggered refresh on `grade.period_locked`, `attendance.dropped_below_threshold`).

### 11.2 Early-warning model

- **P2 — rules first:** transparent, teacher-explainable rules (e.g., "2 consecutive failing grades in a subject" OR "attendance < 85% in current quarter" OR "invoice > 30 days overdue AND grade drop"). Every flag carries its trigger reasons in plain language.
- **P4 — gradient boosting (LightGBM/XGBoost):** supersedes rules for flag ranking, trained on historical term outcomes; **SHAP-style per-student attributions are mandatory for any teacher-facing risk flag** — a teacher sees "why" (top 3 contributing factors, in school terms, not SHAP jargon) before acting. Confidence thresholding sends low-confidence cases back to rules-mode review.
- Ethics/compliance: flags are advisory only, audited via `ai_model_run` records, and never exposed to students; RA 10173 data-subject rights cover any profile data used (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

### 11.3 Sectioning and scheduling optimizers

Modeled as **constrained optimization, not ML**: Google OR-Tools **CP-SAT** over hard constraints (room capacity, teacher load limits, curriculum prerequisites, single-session-per-subject conflicts) and soft objectives (balanced section sizes, minimized teacher gaps, SHS strand affinity, college unit-load rules for maximum/minimum units per semester). Runs as async BullMQ/worker jobs producing ranked candidate schedules that registrars edit and approve; `schedule.conflict_detected` events feed the constraint model incrementally during enrollment.

### 11.4 OCR pipeline

Four stages: (1) **classification** of the uploaded document (Form 137 page, birth certificate, report card, ID); (2) **extraction** (Textract/Document AI general + PH-form-specific templates and custom-trained variants for school-issued forms); (3) **confidence routing** — high-confidence fields auto-populate drafts, low-confidence fields enter a **human-in-the-loop validation queue** where registrar staff correct overlays; (4) **feedback loop** — corrections are retained as labeled data to fine-tune PH-form templates. Originals and OCR artifacts live in S3 with presigned access only; corrections are audit-logged.

### 11.5 LLM chatbot with PII guardrails

```mermaid
sequenceDiagram
    autonumber
    actor U as Student/Parent (portal)
    participant API as NestJS API (M12)
    participant G as Guardrail layer
    participant V as Vector store (FAQ, handbook, calendar)
    participant L as LLM (managed API or self-hosted Llama)
    actor H as Campus Admin (escalation)

    U->>API: "When is the enrollment deadline for Grade 11?"
    API->>G: PII scrub (names, LRN, invoice IDs) + prompt-injection filters
    G->>V: Retrieval over tenant-scoped school FAQ/handbook (campus_id filter)
    V-->>G: Top-k chunks (no student PII in corpus)
    G->>L: Composed prompt (system policy + retrieved chunks + question)
    L-->>G: Draft answer
    G->>API: Output filter (no PII echo, no policy advice, citation links)
    API-->>U: Answer + "Was this helpful?" + escalation link
    U->>API: Escalate → ticket to Campus Admin (M12)
    Note over L: Guardrails: no student PII in prompts, no grades/finance answers (routed to portal data instead),<br/>self-hosted Llama (vLLM) option for privacy-sensitive dioceses, per-tenant rate limits
```

Architecture rules (ADR-008): retrieval over **campus-authored content only** (handbook, FAQ, calendar, curriculum summaries) — never over student records; questions touching grades/balances are answered by pointing to the portal's authoritative data, not by generation; all chats are logged with retention limits; human escalation is one click into M12; a self-hosted Llama deployment (vLLM on GPU nodes) is the default for networks that contractually prohibit cross-border processing.

---

## 12. Caching & Offline Strategy

### 12.1 What is cached where

| Layer | Cached content | TTL / invalidation |
|-------|----------------|--------------------|
| CDN | Static assets, JS/CSS bundles, public marketing, school logos, published announcement pages | Immutable hashed assets (1 y); HTML/ISR revalidation |
| Next.js | ISR for term calendars, announcement lists, curriculum catalogs | Tag-based revalidation on events (`term.activated`, `announcement.published`) |
| Redis | Sessions, resolved RBAC permission sets, campus feature-flag config, hot reference data (subjects, rooms, fee structures), rate-limit counters | 30 s–15 min by class; event-driven invalidation via Redis pub/sub on writes |
| Postgres | Materialized views for heavy aggregates (GWA per section, attendance summaries, billing aging) | Refreshed nightly + on key events |
| Mobile (P4) | Portal read models (schedules, grades, announcements) in local DB | Pull-to-refresh + push-triggered sync |

Cache keys are tenant-prefixed (`t:{orgId}:…`) and RLS-independent: a cache is a data plane, so tenant scoping is enforced at the cache API boundary, not by convention.

### 12.2 Teacher offline grade capture tolerance

Rural PH connectivity is a first-class constraint, not an edge case. The grade-entry screen (P2) and mobile attendance capture (P4) operate in an **offline-tolerant mode**:

- Writes are captured locally (IndexedDB / mobile SQLite) with client-generated UUIDs and a device clock-capture timestamp.
- On reconnect, entries sync via the bulk endpoints with `Idempotency-Key` = local UUID; the server rejects conflicting overwrites (e.g., grade period already locked) into a **review queue** surfaced to the teacher, never silently applied.
- Tolerance boundary: offline grade capture works within an open, unlocked grading period; locked periods are read-only offline by design (prevents whole classes of conflicts).

### 12.3 Sync conflict rules

1. **Last-writer-wins** for field-disjoint edits (e.g., attendance mark vs comment) with automatic merge.
2. **Server-authoritative rejection** for protected state transitions (grade period locked, enrollment already confirmed, invoice already settled): the client entry is preserved in the review queue with a diff view.
3. **Human resolution** for overlapping edits to the same grade cell: both values kept (server value active), teacher sees an explicit conflict card to confirm or restore their entry — no background overwriting of locked/locked-adjacent data.
4. All conflict resolutions write `AuditLog` entries for registrar visibility.

---

## 13. ADR Index

| ADR | Title | Status | Decision (one line) |
|-----|-------|--------|---------------------|
| ADR-001 | Modular monolith over microservices | Accepted | Build M1–M14 as one NestJS deployable with contract-enforced module boundaries; extract services only per the load-triggered path in Section 4.2. |
| ADR-002 | Shared-schema multi-tenancy with PostgreSQL RLS | Accepted | All tenants share one schema; isolation via RLS + per-transaction `SET LOCAL` tenant GUCs; dedicated DB tier reserved as a contractual escalation. |
| ADR-003 | NATS JetStream over Kafka initially | Accepted | Start on NATS JetStream for durable events with an outbox; envelope format and stream naming keep a Kafka migration mechanical if volume/ecosystem demands. |
| ADR-004 | Keycloak for identity, not custom auth | Accepted | Realm-per-organization Keycloak provides OIDC/SAML, MFA, and federation; building auth in-house is rejected on risk and time. |
| ADR-005 | Prisma as ORM (Drizzle documented replacement) | Accepted | Prisma's typed client and transactional API fit tenant-GUC + outbox flows and team scale; Drizzle remains the fallback for RLS-heavy raw-SQL ergonomics. |
| ADR-006 | Shared forms engine for DepEd/CHED documents | Accepted | SF1–SF10/SF5/SF6 and CHED reports render from one snapshot-based template engine (M13) with versioned templates, not per-report bespoke code. |
| ADR-007 | Warehouse-first BI (Metabase → ClickHouse path) | Accepted | BI reads from a CDC-fed warehouse schema via Metabase, never the OLTP primary; ClickHouse is the scale-out swap when aggregation latency breaches targets. |
| ADR-008 | LLM guardrails and self-hosted option | Accepted | LLM chatbot is retrieval-only over campus-authored content with PII scrubbing, output filtering, human escalation, and a self-hosted Llama path for residency-sensitive networks. |
| ADR-009 | PH-region hosting (AWS ap-southeast-1) | Accepted | Host primary and backups in-region for RA 10173 alignment and PH latency; self-hostable Terraform stack preserves an on-prem diocese option. |
| ADR-010 | Expand-contract database migrations | Accepted | All schema changes are backward-compatible (expand → backfill → contract) to keep blue-green rollbacks safe during academic-calendar-critical windows. |

**ADR process:** any change to the decisions above requires a new ADR (superseding the old), review by the architecture owner, and a changelog entry in this document's git history. ADRs are immutable once Accepted — corrections are made by supersession, not edit.

---

*AASS Technical Architecture & Technology Stack — v1.0 · Maintained by the AASS platform engineering team · Companion documents: [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [02-business-process-blueprints.md](02-business-process-blueprints.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)*
