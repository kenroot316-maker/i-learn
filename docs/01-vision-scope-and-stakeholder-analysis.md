# AASS — Vision, Scope & Stakeholder Analysis

AASS (Automated Advance School System) is a cloud-based, multi-tenant school management platform purpose-built for Philippine educational institutions, serving Catholic and non-Catholic schools alike within a single configurable platform. This document establishes the product vision, defines the scope boundary (goals and non-goals), maps the six institutional pain points AASS resolves to concrete capabilities, and analyzes the organizational, governance, and stakeholder landscape across the eleven canonical roles. It is the anchor document of the planning package: every module ID (M1–M15), role name, phase tag (P0–P4), and terminology used by sibling documents traces back to definitions fixed here.

**Cross-references:** [02-business-process-blueprints.md](02-business-process-blueprints.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)

---

## Table of Contents

1. [Executive Vision](#1-executive-vision)
2. [Goals & Non-Goals](#2-goals--non-goals)
3. [Pain Point → Solution Mapping](#3-pain-point--solution-mapping)
4. [Organizational & Governance Model](#4-organizational--governance-model)
5. [Stakeholder & Role Analysis](#5-stakeholder--role-analysis)
6. [Per-Role Portal Summary](#6-per-role-portal-summary)
7. [Success Metrics & KPIs](#7-success-metrics--kpis)
8. [Assumptions, Constraints & Dependencies](#8-assumptions-constraints--dependencies)
9. [Guiding Principles](#9-guiding-principles)
10. [Document Ownership & Status](#10-document-ownership--status)

---

## 1. Executive Vision

### 1.1 What AASS Is

AASS is a **smart, fast, efficient** school operating system delivered as multi-tenant SaaS. It runs the complete academic and administrative life of a Philippine school — from applicant inquiry to alumni relations, from Grade 7 home room to college graduation — on one platform, one database, one login experience.

A single AASS deployment can operate:

- **Junior High School** (Grades 7–10) and **Senior High School** (Grades 11–12, DepEd strands: STEM, ABM, HUMSS, GAS, TVL) under DepEd governance;
- **College programs** (CHED-recognized) with semesters, credit units, and General Weighted Average (GWA) computation;
- **Any mix of the above** within one campus, or across many campuses — the academic engine is level-type-driven, not a separate product per level: Basic Ed behaves as grades/quarters/WW-PT-QA, College behaves as programs/semesters/units/term grading, all from one codebase.

Catholic schools get a complete **Faith Formation module (M11)** — religion grades, sacramental records, retreats, liturgical attendance, Christian service hours — activated per campus by a toggle. Non-Catholic schools simply never enable it. One platform, two markets.

### 1.2 Mission

> **Mission:** To automate, accelerate, and elevate Philippine school operations — turning every enrollment, grade, fee, report, and conversation into a digital flow that is smart (AI-assisted and insight-driven), fast (minutes instead of days), and efficient (one system instead of ten spreadsheets) — while honoring the distinct educational, regulatory, and spiritual mission of every campus we serve.

### 1.3 The "Smart, Fast, Efficient" Promise

| Promise | Meaning in Practice | Where It Lives |
|---|---|---|
| **Smart** | AI early-warning detects at-risk students weeks before failure; a sectioning/scheduling optimizer balances loads automatically; OCR extracts data from enrollment documents; an LLM parent FAQ chatbot answers routine questions with privacy guardrails. | M14, M7, M5, M4, M12 |
| **Fast** | Enrollment that took days of queues completes in minutes; grades compute as teachers encode; official forms (SF1, SF9, SF10) generate on demand; payments post to student ledgers in real time. | M4, M7, M13, M9 |
| **Efficient** | One record per student across admission → enrollment → attendance → grading → billing; one permission model; one audit trail; network-wide dashboards instead of per-campus spreadsheets. | M3, M2, M13, M14 |

### 1.4 Five Differentiators

1. **Unified multi-level engine — Basic Ed + College in one system.** Most competitors are either DepEd-centric (SF forms, quarters) or CHED-centric (semesters, units). AASS runs both level types side-by-side in one academic engine and one student record. A school operating both Senior High School and College programs needs one system, not two — and a student transitioning between them keeps one identity.

2. **Catholic + non-Catholic configurability.** Faith Formation (M11) is comprehensive — not a bolt-on — yet fully toggleable per campus. A diocese can run mixed Catholic campuses with sacramental records and retreat tracking, while a secular corporation's campus ignores M11 entirely. Sacred data is treated as what it is: highly sensitive, separately protected.

3. **DepEd/CHED-native compliance.** Official school forms (SF1, SF2, SF5, SF6, SF9, SF10) are generated natively from operational data; EBEIS/LIS interoperability is designed in; CHED semester enrollment reporting and graduate tracer support ship in the college pathway; PAASCU accreditation evidence is assembled by query, not by archive hunt. Compliance is a by-product of daily use, not an annual fire drill. (See [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md).)

4. **AI-smart operations.** Four AI capabilities with clear educational value: at-risk student early warning, smart sectioning/scheduling optimization, OCR for enrollment documents, and a privacy-guarded LLM parent FAQ chatbot (P4). AI recommendations are always explainable and always subordinate to human decisions.

5. **Multi-campus network governance.** Organizations (school networks, dioceses, corporations) govern centrally: centralized identity (Keycloak, realm-per-organization), network-level policies and analytics, campus-level autonomy in operations. Row-Level Security in PostgreSQL 16 enforces the boundary technically, not just procedurally. (See [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md).)

---

## 2. Goals & Non-Goals

### 2.1 Goals (In Scope)

| # | Goal | Phase | Related Modules |
|---|---|---|---|
| G1 | Multi-tenant organization → campus hierarchy with Row-Level Security isolation and per-campus feature toggles (including the M11 Catholic toggle) | P1 | M1, M2 |
| G2 | Enterprise identity: Keycloak OIDC SSO, MFA, realm-per-organization, role-based access across 11 canonical roles | P1 | M2 |
| G3 | Complete Student Information System: learner profile, masterlist, sectioning, student lifecycle from applicant to alumni-trackable | P1 | M3 |
| G4 | Online admissions and registrar operations: inquiry → application → entrance assessment → enrollment → records management | P1 | M4 |
| G5 | Academic management: curriculum, offerings, sections, timetabling for Basic Ed and College level types from one engine | P2 | M5 |
| G6 | Attendance: homeroom and per-subject daily attendance, parent notification, absenteeism analytics | P2 | M6 |
| G7 | Grading & assessment: WW-PT-QA components for Basic Ed quarters, term/unit-based grading for College, GWA computation, grade sheets, honors computation | P2 | M7 |
| G8 | Finance & billing: tuition and fee structures, assessment, payment plans, discounts/scholarships, surcharges, official receipt issuance, GCash/Maya/Dragonpay/Xendit/bank/OTC payments, cashiering | P2 | M9 |
| G9 | Communication & portals: web portals for all roles, announcements, messaging, notifications with delivery tracking | P1 (skeletons), P2 (full) | M12 |
| G10 | Faith Formation (toggleable per campus): religion grades, sacramental records, retreats/recollections, Mass attendance, Christian service hours with approval workflow, spiritual formation reports, FFC/clergy dashboards | P3 | M11 |
| G11 | LMS-lite: course pages, learning materials, assignments/submissions, simple gradebooks feeding M7 | P3 | M8 |
| G12 | HR & Faculty: employee records, plantilla, load management, leave, payroll-ready data handoff | P3 | M10 |
| G13 | Compliance & government reporting: SF1, SF2, SF5, SF6, SF9, SF10 auto-generation; EBEIS/LIS interoperability; CHED enrollment reports; graduate tracer support; PAASCU evidence packs | P1 (SF1), P2 (SF9/SF10/SF2/SF5/SF6), P3 (CHED) | M13 |
| G14 | Analytics, BI & dashboards: operational dashboards per role, Metabase BI layer, network-level cross-campus comparison | P3 | M14 |
| G15 | AI capabilities: at-risk early warning, smart sectioning/scheduling optimizer, OCR enrollment documents, LLM parent FAQ chatbot with privacy guardrails | P4 | M14, M5, M4, M12 |
| G16 | Mobile apps (React Native) for parents and students: notifications, grades, attendance, fees, communication | P4 | M12 |
| G17 | Extended campus suite: Library, Facilities, Clinic, Guidance, Alumni | Future (post-P4) | M15 |
| G18 | Integration marketplace and public APIs: REST + OpenAPI 3.1 versioned /v1, webhooks | P3 (APIs), P4 (marketplace) | platform-wide |

### 2.2 Non-Goals (Explicitly Out of Scope)

| # | Non-Goal | Rationale | Note |
|---|---|---|---|
| N1 | Full payroll processing | Payroll is dominated by specialized Philippine providers; AASS provides clean HR data handoff (M10) and expects accounting systems to consume it | Revisit post-P4 |
| N2 | Full LMS with SCORM/xAPI compliance, video conferencing, plagiarism detection | AASS is LMS-*lite* feeding grades to M7; heavy pedagogy tooling integrates rather than duplicates | Integration path via marketplace (P4) |
| N3 | DepEd LIS/EBEIS replacement | AASS interoperates with LIS; it does not replace government systems | See [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) |
| N4 | Government accounting compliance (COA) for public schools | AASS targets private schools; public-sector fund accounting is a different regime | Possible future vertical |
| N5 | On-premise deployment | Cloud multi-tenant SaaS only; this is what makes compliance, updates, and pricing viable | Architecture fixed — see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) |
| N6 | Single-tenant bespoke installations for individual schools | Multi-tenancy is the business model; per-school forks violate the "configurable, not forked" principle (Section 9) | — |
| N7 | M15 extended suite (Library, Facilities, Clinic, Guidance, Alumni) at launch | Deferred to keep P1–P3 focused on core academic and financial value | M15 marked future |
| N8 | Native mobile apps before P4 | Web portals are responsive-first; mobile investment waits for validated workflows | G16 |
| N9 | Proctoring, plagiarism, or exam-security tooling | Out of product DNA; partner integrations preferred | Marketplace |
| N10 | Treating Catholic features as a separate product/SKU with divergent code | One codebase, one toggle — faith formation is configuration, not a fork | Differentiator 2; M11 |
| N11 | Non-Philippine localization (multi-currency, foreign DepEd-equivalent systems) at v1 | Philippine focus is the wedge market; internationalization is deferred | Revisit after P4 |
| N12 | Automating sacramental validity or canonical determinations | M11 records and reports; clergy make spiritual determinations | M11 design boundary |

---

## 3. Pain Point → Solution Mapping

Philippine private schools report six recurring operational pains. Each maps to concrete AASS modules and a measurable improvement target (KPIs detailed in Section 7).

| # | Pain Point | How It Manifests Today (Typical Manual / Fragmented Practice) | AASS Solution | Modules | Measurable Improvement |
|---|---|---|---|---|---|
| PP1 | **Academic performance tracking** | Grades live in teachers' personal Excel files; consolidation for report cards takes weeks; struggling students surface only at quarter-end; no early warning; honors computation is error-prone | Real-time gradebook (WW-PT-QA / term-unit), automatic grade computation and SF9/SF10 generation, AI at-risk early warning (P4), analytics dashboards for Principal/Dean, GWA automation for College | M7, M14, M5, M3 | Grading cycle from weeks to days; at-risk detection 4–6 weeks earlier than quarter-end review |
| PP2 | **Administrative efficiency** | Enrollment via paper forms and queues; duplicated data entry across registrar, accounting, and adviser files; sectioning done on whiteboards; scheduling takes weeks each summer | Online admissions and enrollment, single student record feeding all modules, optimizer-assisted sectioning and scheduling, workflow-driven registrar operations | M4, M3, M5 | Enrollment processing time reduced ~70–80%; data entered once, reused everywhere |
| PP3 | **Resource management** | Section sizes unbalanced; teacher loads invisible until conflicts; rooms double-booked; no asset/facility visibility (future M15) | Smart sectioning and scheduling optimizer (P4), load management in M10, timetable conflict detection in M5, facilities module roadmap (M15) | M5, M10, M15 | Section size variance cut substantially; scheduling conflicts detected at creation, not at class start |
| PP4 | **Compliance & reporting** | SF forms assembled by hand from multiple sources; LIS encoding duplicated from local records; CHED reports manual; accreditation evidence gathering takes months | Forms generated from live data (SF1, SF2, SF5, SF6, SF9, SF10), EBEIS/LIS interop, CHED enrollment reports and graduate tracer support, PAASCU evidence packs by query | M13, M7, M4, M14 | Compliance submission timeliness near 100%; form preparation from days to minutes |
| PP5 | **Communication** | Announcements via paper circulars and Viber groups; parents learn of absences days late; no auditable record of what was told to whom | Multi-channel notifications with delivery tracking (email/SMS/push), portals for parents/students/faculty, absence alerts same-day, LLM parent FAQ chatbot (P4), full communication audit trail | M12, M6, M9 | Notification reach rate ≥ 95%; same-day absence notification |
| PP6 | **Financial management** | Tuition tracked in ledgers and spreadsheets; payment posting lags; balances discovered at exam time; discounts/scholarships error-prone; OR issuance manual | Fee assessment at enrollment, payment plans, surcharges and discounts automated, GCash/Maya/Dragonpay/Xendit/bank/OTC posting in real time, cashiering with OR issuance, balance visibility to parents | M9, M12, M4 | Fee collection rate improvement (+10–20 pts); payment posting lag eliminated |

---

## 4. Organizational & Governance Model

### 4.1 Tenancy Hierarchy

AASS models school administration as a four-level hierarchy. Every data row is scoped by campus (and, where academic, by academic year and term), enforced technically by PostgreSQL Row-Level Security (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)).

```mermaid
graph TD
    subgraph Org["Organization — school network / diocese / corporation"]
        direction TB
        SETTINGS["Network settings · identity realm (Keycloak) · global policies · network analytics"]
    end
    Org --> CA["Campus A<br/>Basic Ed only (e.g., JHS + SHS)<br/>Catholic toggle: ON"]
    Org --> CB["Campus B<br/>Basic Ed + College (mixed)<br/>Catholic toggle: OFF"]
    Org --> CC["Campus C<br/>College only<br/>Catholic toggle: ON"]
    CA --> AYA["Academic Year 2026–2027"]
    AYA --> TA["Term: Q1 · Q2 · Q3 · Q4<br/>(Basic Ed — 4 quarters)"]
    CB --> AYB["Academic Year 2026–2027"]
    AYB --> TB1["Basic Ed terms: Q1–Q4"]
    AYB --> TB2["College terms: 1st Sem · 2nd Sem · optional Summer"]
    CC --> AYC["Academic Year 2026–2027"]
    AYC --> TC["Terms: 1st Sem · 2nd Sem · optional Summer<br/>(College — CHED programs, units, GWA)"]
    TA --> LV1["Grades 7–10 (JHS)"]
    TA --> LV2["Grades 11–12 (SHS: STEM, ABM, HUMSS, GAS, TVL)"]
    TC --> LV3["College programs & year levels"]
```

Key structural rules:

1. **One Organization may own many Campuses.** A campus is the school: it holds students, faculty, sections, fees, and forms.
2. **Each Campus declares its level mix** — JHS only, JHS+SHS, SHS+College, College only — any combination. The academic engine adapts behavior by level type: Basic Ed uses grade levels, quarters, and WW-PT-QA grading; College uses programs, semesters, credit units, and term grading with GWA.
3. **Each Campus runs its own Academic Years and Terms.** A network's campuses may follow different calendars (e.g., a college campus on a different semester start than its Basic Ed sibling).
4. **The M11 Faith Formation toggle is per campus**, so a diocese can mix Catholic and non-Catholic campuses under one organization without changing anything else.

### 4.2 Network-Level vs Campus-Level Responsibilities

| Concern | Network Level (Super Admin) | Campus Level (Campus Admin + staff) |
|---|---|---|
| Identity & access | Owns the Keycloak realm, MFA policy, SSO, creates Campus Admins, defines role templates | Creates and manages campus users within granted role templates |
| Tenancy & billing | Organization subscription, campus provisioning/retirement, plan and seat management | Campus user counts within plan |
| Academic structure | Approves network-wide standards (e.g., grading policy floors), cross-campus comparability | Curriculum, offerings, sections, calendars, scheduling per campus |
| Student data | Cross-campus student transfers within the organization, network masterlist, deduplication | Admissions, enrollment, records, daily student operations |
| Grading | Policy oversight, network reports | Grade encoding, computation, report card release |
| Finance | Network fee policy ceilings, scholarship programs, consolidated financial reporting | Fee structures, assessment, cashiering, collections, OR issuance |
| Compliance | Consolidated government reporting oversight, network accreditation support | Campus SF generation, LIS/CHED submissions, local records |
| Communication | Network-level announcements to all campuses | Campus announcements, parent/faculty messaging |
| Faith Formation | Network-level formation curriculum standards (if Catholic org) | M11 operations per campus; FFC assignments |
| Analytics | Network dashboards, cross-campus benchmarking, Metabase BI | Campus operational dashboards |
| AI & data policy | AI governance, model/feature enablement, privacy guardrails | Local adoption and workflow integration |

The split principle: **the network sets policy and sees everything; the campus owns operations and its own data.** A diocese is simply an Organization whose campuses happen to share a bishop and an M11 curriculum standard; a secular corporation is an Organization whose campuses share a board and a P&L. **Both fit the same model unchanged** — the difference is which toggles are on and which policies the network chooses to set, not a different architecture.

### 4.3 Governance Bodies

- **Network Governing Council** (Super Admin + organization leadership): subscription, campuses, network policies, AI governance.
- **Campus Management Committee** (Campus Admin, Registrar, Principal/Dean, Accounting, HR): campus operations, calendar, fee structures, staffing.
- **Academic Council** (Principal + Dean per campus): curriculum, grading policy, promotion/retention decisions, honors.
- **Formation Board** (FFC + clergy, Catholic campuses only): M11 program oversight, sacramental record stewardship, retreat/service approvals.

---

## 5. Stakeholder & Role Analysis

### 5.1 Role Relationship Map

```mermaid
graph TD
    SA["Super Admin<br/>(network level)"] --> CA["Campus Admin"]
    SA --> HO["Network oversight:<br/>all campuses, all modules"]
    CA --> REG["Registrar"]
    CA --> PRIN["Principal (Basic Ed)"]
    CA --> DEAN["Dean (College)"]
    CA --> ACCT["Accounting/Cashier"]
    CA --> HRO["HR Officer"]
    CA --> FFC["Faith Formation Coordinator"]
    REG --> STU["Student"]
    PRIN --> FAC["Faculty"]
    DEAN --> FAC
    HRO --> FAC
    FAC --> STU
    STU --> PAR["Parent/Guardian"]
    PAR -->|"enrollment, fees, consent"| REG
    PAR -->|"fees, statements"| ACCT
    PAR -->|"grades, attendance, announcements"| STU
    FFC -->|"formation records"| STU
    REG -->|"employee lifecycle"| HRO
    FAC -->|"grades, attendance"| REG
    ACCT -->|"assessment/enrollment status"| REG
    PRIN -->|"academic approvals"| REG
    DEAN -->|"academic approvals"| REG
```

### 5.2 Canonical Roles

---

#### 5.2.1 Super Admin (network level)

**Mission:** Govern the organization — its campuses, identity, policies, and network-wide intelligence.

**Key responsibilities:**
- Provision and retire campuses; configure organization-wide settings and feature toggles (including M11 per campus).
- Own the identity realm: Keycloak configuration, SSO, MFA policy, role template governance.
- Appoint Campus Admins; delegate and audit authority.
- Set network policies: grading floors, fee ceilings, communication standards, data privacy procedures.
- Oversee cross-campus transfers, network masterlists, and consolidated analytics.
- Govern AI enablement and data policy (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

**What they get from AASS (top capabilities):**
1. Single pane of glass across all campuses and all modules.
2. Campus provisioning wizard with per-campus toggles (M11, level mix, calendars).
3. Network-wide dashboards and cross-campus benchmarking (M14).
4. Consolidated compliance oversight (M13) — submission status of every SF/CHED report per campus.
5. Cross-campus student transfer with full record portability.
6. Identity and access governance: MFA enforcement, role templates, delegated administration.
7. Full audit trail across the organization.
8. Subscription, plan, and seat management.

**Primary modules:** M1, M2, M14, M13 (oversight), M9 (consolidated). **Access/scope:** Network — all campuses, all data; configuration authority.

---

#### 5.2.2 Campus Admin

**Mission:** Run the campus as a business — people, processes, calendars, and configuration.

**Key responsibilities:**
- Configure campus profile, calendars (academic year, terms/quarters), toggles, and local policies.
- Manage campus user accounts and role assignments from network templates.
- Coordinate enrollment periods, section offerings, and campus-wide announcements.
- Monitor campus operational health: enrollment counts, attendance rates, collections, ticket backlogs.
- Own campus-level reference data: rooms, subjects, fee structures (with Accounting), school year setup.

**What they get from AASS (top capabilities):**
1. Campus control center: one dashboard for enrollment, attendance, finance, and staffing pulses.
2. Academic year/term setup wizard (4 quarters for Basic Ed; semesters + optional summer for College).
3. Role-assignment console restricted to network-granted templates.
4. Campus announcement broadcasting with delivery tracking (M12).
5. Configuration toggles including M11 activation for the campus.
6. Operational reports: enrollment trends, section fill rates, collection rates.
7. Approval workflows for registrar and finance actions.
8. Reference data management (rooms, facilities, subjects, fees).

**Primary modules:** M1, M2, M12, M14, M4, M9 (configuration). **Access/scope:** Campus — all campus data; no access to other campuses; cannot alter network policy.

---

#### 5.2.3 Registrar

**Mission:** Own the student record from first inquiry to last transcript — accurate, complete, compliant.

**Key responsibilities:**
- Manage inquiries, applications, entrance assessments, and enrollment workflow.
- Maintain learner records, masterlists, sectioning execution, and student status (enrolled, transferred, dropped, promoted).
- Generate official school forms (SF1, SF2, SF5, SF6, SF9, SF10) and support EBEIS/LIS encoding.
- Process requests: transcript of records, certifications, transfer credentials (with CHED pathways for college).
- Execute registration in coordination with Accounting (assessment clearance) and Principal/Dean (academic approval).
- Maintain section rosters and adviser assignments.

**What they get from AASS (top capabilities):**
1. Full admissions funnel pipeline with applicant status tracking and communication (M4).
2. One-click enrollment with assessment linkage to M9 and clearance workflow.
3. Auto-generated official school forms from live data (M13).
4. Sectioning workbench with capacity rules and (P4) optimizer suggestions.
5. Masterlist and SF2 attendance sheets always current.
6. Student transfer/credential workflows with document tracking.
7. Duplicate-detection and data-quality tools on student records (M3).
8. Registrar analytics: funnel conversion, enrollment yield, records requests backlog.

**Primary modules:** M4, M3, M13, M5 (sections). **Access/scope:** Campus — all student records within the campus.

---

#### 5.2.4 Principal (Basic Ed)

**Mission:** Ensure academic quality and student formation across Grades 7–12 of the campus.

**Key responsibilities:**
- Approve curriculum implementation, grading policies, and academic calendars for Basic Ed levels.
- Oversee faculty loads and teaching assignments (with HR).
- Review grade distributions, honor rolls, promotion/retention decisions.
- Monitor attendance, discipline, and at-risk cohorts.
- Approve report card release (SF9/SF10).
- Supervise adviser system and homeroom program.

**What they get from AASS (top capabilities):**
1. Academic dashboard: grade distribution, at-risk lists, attendance trends by section and subject (M14).
2. Grade-sheet review and release workflow (M7 → M13 forms).
3. WW-PT-QA grading policy configuration and validation for Basic Ed.
4. Faculty load and teaching-assignment oversight (with M10).
5. Approval queues: promotions, retentions, honors, interventions.
6. Early-warning alerts for at-risk students (P4 AI) with intervention tracking.
7. Section health views: sizes, teacher allocation, room usage.
8. Communication tools to faculty and parents (M12).

**Primary modules:** M5, M7, M6, M14, M10 (loads). **Access/scope:** Campus — all Basic Ed academic data within the campus.

---

#### 5.2.5 Dean (College)

**Mission:** Ensure academic quality, program compliance, and student progression in college programs.

**Key responsibilities:**
- Govern CHED-recognized programs: curriculum, course offerings, units, prerequisites.
- Approve class schedules, faculty assignments, and overload requests per semester.
- Oversee enrollment/advising for semesters; manage adding/dropping within windows.
- Review grades of record, GWA computations, academic standings, and graduation eligibility.
- Support CHED reporting and graduate tracer initiatives (with M13).
- Chair academic councils and handle academic cases.

**What they get from AASS (top capabilities):**
1. Program and curriculum manager with versioning and CHED alignment views (M5).
2. Semester offering planning: courses, sections, faculty, rooms, conflict detection.
3. Enrollment/advising workbench: unit loads, prerequisites, adding/dropping (M4, M5).
4. Grades of record and GWA dashboards; academic standing automation (M7).
5. Graduation audit: candidate tracking, clearance orchestration.
6. CHED enrollment report generation and graduate tracer data support (M13).
7. Faculty scheduling with load and qualification visibility (M10 integration).
8. College analytics: retention, per-program performance, semester enrollment trends (M14).

**Primary modules:** M5, M7, M4, M13, M14, M10 (loads). **Access/scope:** Campus — all College academic data within the campus.

---

#### 5.2.6 Faculty

**Mission:** Teach, assess, and form students — with administration that disappears into the background.

**Key responsibilities:**
- Take daily/per-subject attendance and submit to M6.
- Encode grades and assessments per WW-PT-QA components (Basic Ed) or term/unit assessments (College).
- Maintain class records; justify grades; participate in promotion/standing reviews.
- Advise students (homeroom for Basic Ed; advising for College).
- Post learning materials, assignments, and announcements (M8, M12).
- Recommend students for intervention, honors, or formation activities.

**What they get from AASS (top capabilities):**
1. Class record digitized: attendance, grade components, auto-computed quarterly/term grades.
2. SF9/SF10-ready grade encoding — no more consolidation spreadsheets (M7, M13).
3. One-tap attendance with automatic parent notification flows (M6).
4. Course pages and assignment management (M8-lite).
5. Student 360 view for advisees: grades, attendance, fees flags (read-permitted), formation notes as authorized.
6. Load and schedule visibility with conflict-free timetables (M5).
7. At-risk flags and intervention tracking for their classes (P4, M14).
8. Direct messaging with parents/students through the official channel (M12) — no personal Viber required.

**Primary modules:** M6, M7, M8, M12, M5 (view). **Access/scope:** Campus — full data for own classes; read-only for advisees; no campus administration.

---

#### 5.2.7 Student

**Mission:** Learn, track their own progress, and manage their school life digitally.

**Key responsibilities:**
- View and track grades, attendance, schedules, and requirements.
- Complete requirements: assignments, service hours (where applicable), clearances.
- Keep personal and family records current with the Registrar.
- Follow enrollment/re-enrollment windows and financial obligations.
- (Catholic campuses) participate in and log formation activities.

**What they get from AASS (top capabilities):**
1. Student portal/dashboard: schedule, grades per quarter/semester, GWA (college), attendance summary.
2. Assignment and course-material access (M8).
3. Online enrollment/re-enrollment steps with status tracking (M4).
4. Account balance and payment history visibility (M9).
5. Announcements and direct messaging with teachers (M12).
6. Document request submission (M4) with status tracking.
7. (Catholic campuses) formation portfolio: service hours, retreat records, formation reports (M11).
8. (P4) mobile app experience for everything above (M12).

**Primary modules:** M12 (portal), M7, M8, M9 (view), M4 (self-service), M11 (Catholic). **Access/scope:** Own data only.

---

#### 5.2.8 Parent/Guardian

**Mission:** Stay informed and financially engaged in the child's education without physically chasing the school.

**Key responsibilities:**
- Provide consent and accurate family information during admission/enrollment.
- Pay tuition and fees; manage payment plans.
- Monitor child's grades, attendance, and school announcements.
- Respond to school communications (absence alerts, conferences, formation activities).
- (Catholic campuses) support formation requirements (retreat consent, service verification).

**What they get from AASS (top capabilities):**
1. Parent portal: per-child dashboard of grades, attendance, schedules, balances.
2. Real-time absence notifications on the day they occur (M6, M12).
3. Online enrollment/re-enrollment for their child with document upload (M4).
4. Online payments: GCash, Maya, bank transfer, Dragonpay/Xendit — with official receipts (M9).
5. Statement of account, payment plans, and discounts visibility (M9).
6. Announcements, calendar events, and teacher messaging (M12).
7. LLM FAQ chatbot for routine questions with privacy guardrails (P4, M12/M14).
8. Multi-child management under one login (siblings across levels/campuses of the same org).

**Primary modules:** M12 (portal), M9, M4, M7 (view), M6 (view). **Access/scope:** Own children's data only.

---

#### 5.2.9 Accounting/Cashier

**Mission:** Collect, record, and reconcile every peso — with receipts, plans, and clean books.

**Key responsibilities:**
- Maintain fee structures: tuition, miscellaneous, other fees per level/program.
- Assess students at enrollment; apply discounts, scholarships, surcharges; set payment plans.
- Receive and post payments: over-the-counter cashiering, GCash, Maya, Dragonpay/Xendit, bank transfer.
- Issue official receipts and statements of account; manage aging and follow-ups.
- Handle refunds, adjustments, and withdrawals per policy.
- Provide financial reports to Campus Admin and network (collections, receivables).

**What they get from AASS (top capabilities):**
1. Assessment engine: fee matrices per level/program/strand with automatic computation at enrollment (M9, M4).
2. Cashiering desk: OTC collections with OR issuance and end-of-day cash reconciliation.
3. Online payment gateway integration with automatic posting to student ledgers.
4. Discount/scholarship management with approval workflows and audit.
5. Payment plan scheduling with automatic surcharge application per policy.
6. Receivables dashboard: aging, delinquency lists, collection rate trends.
7. Enrollment-clearance integration: financial holds surface in registrar workflow (M4 linkage).
8. Financial reports for PAASCU and network consolidation (M13, M14).

**Primary modules:** M9, M4 (assessment link), M12 (parent billing comms), M14 (reports). **Access/scope:** Campus — all financial data within campus; student financial records; no academic encoding.

---

#### 5.2.10 Faith Formation Coordinator (FFC)

**Mission:** Animate the spiritual formation program of a Catholic campus and steward its sacred records.

**Key responsibilities:**
- Administer Religion/Christian Living Education grades in coordination with Faculty and M7.
- Maintain sacramental records: baptism, first communion, confirmation (highly sensitive data).
- Plan and track retreats, recollections, and liturgical/Mass attendance.
- Operate the Christian service hours program: logging, verification, and approval workflow.
- Produce spiritual formation reports for parents, Principal, and (network-level) diocese.
- Coordinate clergy access and parish linkage for sacramental documentation.

**What they get from AASS (top capabilities):**
1. Formation dashboard: program calendar, participation rates, service-hour completion per section and student.
2. Religion-grade integration with the main report card and M7 computation.
3. Sacramental records vault with elevated access controls, consent tracking, and audit (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).
4. Retreat/recollection management: batches, consent forms, attendance, fees linkage (M9 optional).
5. Mass/liturgical attendance tracking tools.
6. Christian service-hours workflow: student submissions → FFC verification → approval → transcript of formation.
7. Spiritual formation report generator per student, section, and campus.
8. FFC/clergy dashboards for follow-up on students needing formation support.

**Primary modules:** M11 (core), M7 (religion grades), M12 (communication), M9 (formation fees). **Access/scope:** Campus — all formation data within campus; sacramental vault access is privileged and audited.

---

#### 5.2.11 HR Officer

**Mission:** Manage the people who run the school — records, loads, leaves, and readiness for payroll.

**Key responsibilities:**
- Maintain employee records: faculty and non-teaching staff, credentials (license/PRC status for faculty), contracts.
- Manage plantilla and positions; coordinate teaching loads with Principal/Dean and M5.
- Administer leave tracking and attendance for employees.
- Onboard/offboard staff with identity provisioning handoff to M2.
- Prepare payroll-ready data handoff (salaries, load-based pay, deductions) to the payroll provider (N1 boundary).
- Support accreditation evidence for faculty qualifications (PAASCU).

**What they get from AASS (top capabilities):**
1. Employee 360: credentials, contracts, loads, leaves in one record (M10).
2. Teaching-load management integrated with scheduling (M10 + M5).
3. Leave management with approval workflow and balances.
4. Credential expiry alerts (licenses, trainings) with compliance views.
5. Onboarding/offboarding workflows tied to Keycloak account lifecycle (M2).
6. Payroll handoff exports to external providers (clean boundary, no payroll inside AASS).
7. Faculty qualification reports for CHED compliance and PAASCU (M13).
8. HR analytics: headcount, attrition, load distribution (M14).

**Primary modules:** M10, M2 (accounts), M5 (loads), M13 (credential reports). **Access/scope:** Campus — all employee data within campus (sensitive; see privacy controls in [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

---

### 5.3 Secondary Personas

- **Applicant / Prospective Family (pre-enrollment):** interacts with M4 admissions funnel — inquiry form, application portal, entrance assessment scheduling, enrollment offer. Not yet a Student; has limited, self-scoped access until converted to enrollee. Conversion creates the single student record that follows them onward.
- **Alumni (future, M15):** post-graduation record holders — transcript requests, alumni engagement, giving campaigns. The M3 student record is designed to graduate into an alumni record without migration. Tracer data also feeds CHED graduate tracer support (M13).
- **Clergy / Parish Partner (Catholic campuses, M11):** read-focused access to formation program data and, with consent and audit, sacramental documentation relevant to their parishioners. Access is privileged, scoped, and fully audited.
- **Auditor / Accreditor (e.g., PAASCU visit):** time-boxed, scoped access to evidence packs assembled by M13 rather than live system access where possible.

---

## 6. Per-Role Portal Summary

Web portals are responsive-first from P1; the React Native mobile app (P4) targets Student and Parent first, then Faculty.

| Role | Web Portal | Mobile (P4) | Headline Features |
|---|---|---|---|
| Super Admin | Network Console | — | Campus provisioning, toggles (incl. M11), identity/SSO/MFA governance, network dashboards, consolidated compliance status, cross-campus transfers, audit trail |
| Campus Admin | Campus Control Center | — | Calendar/terms setup, user & role management, announcements, operational dashboards, configuration, approvals |
| Registrar | Registrar Workbench | — | Admissions funnel, enrollment processing, masterlists, sectioning, SF form generation, records requests, LIS interop |
| Principal (Basic Ed) | Academic Command (Basic Ed) | — | Grade distributions, WW-PT-QA policy, approvals (promotion/honors), at-risk lists, attendance overview, faculty loads |
| Dean (College) | Academic Command (College) | — | Programs & curriculum, semester offerings, advising/enrollment oversight, GWA & standings, graduation audit, CHED reports |
| Faculty | Faculty Workspace | Yes (P4) | Attendance taking, gradebook encoding, class records, course pages, assignments, advisee views, messaging |
| Student | Student Portal | Yes (P4) | Schedule, grades/GWA, attendance, assignments, balance, document requests, formation portfolio (Catholic) |
| Parent/Guardian | Parent Portal | Yes (P4) | Multi-child dashboard, grades & attendance, absence alerts, online payments, statements, announcements, FAQ chatbot (P4) |
| Accounting/Cashier | Finance Desk | — | Assessment engine, cashiering & OR issuance, gateway posting, discounts/plans, receivables & collections reports |
| Faith Formation Coordinator | Formation Suite (M11) | — | Religion grades, sacramental vault, retreats & recollections, Mass attendance, service hours workflow, formation reports |
| HR Officer | HR Manager | — | Employee records, plantilla & loads, leave management, credential tracking, onboarding/offboarding, payroll handoff |

---

## 7. Success Metrics & KPIs

KPIs are grouped by the six pain points (Section 3). Baselines are typical manual/fragmented Philippine private-school practice, used for goal-setting; each tenant calibrates its own baseline during P0 Discovery (see [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)). All KPIs are instrumented via M14 and OpenTelemetry-backed product analytics (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)).

### 7.1 Academic Performance Tracking (PP1)

| KPI | Definition | Baseline (typical manual) | Target |
|---|---|---|---|
| Grading cycle completion time | Last grade encoded → report cards (SF9) released | 3–6 weeks | ≤ 5 school days |
| Grade consolidation effort | Faculty-hours per section per quarter | 2–4 hours | ≤ 15 minutes |
| At-risk detection lead time | Weeks before quarter-end that a struggling student is flagged | 0 (quarter-end only) | 4–6 weeks earlier (P4 AI) |
| Grade accuracy/complaint rate | Grade-correction requests per quarter per 100 students | 5–10 | ≤ 1 |

### 7.2 Administrative Efficiency (PP2)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| Enrollment processing time | Complete application → enrolled, per student | 1–5 days of visits/queues | ≤ 30 minutes of active steps |
| Data re-encoding rate | Times the same student datum is manually entered | 3–5 across forms | 1 (single record) |
| Sectioning turnaround | Enrollment data complete → sections finalized | 1–2 weeks | ≤ 2 days (optimizer-assisted, P4) |
| Records request turnaround | Document request → released | 3–7 days | ≤ 1 day (e-requests) |

### 7.3 Resource Management (PP3)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| Section size variance | Max-min section size within a grade/program | Uncontrolled (±15 or worse) | ≤ ±5, optimizer-balanced |
| Scheduling conflicts at class start | Conflicts discovered after the term starts | Recurrent | 0 (conflict-checked at creation) |
| Room utilization | Scheduled use vs available capacity | Untracked | Tracked, ≥ 70% effective use |
| Faculty load balance | Load spread vs policy bounds | Manual, uneven | 100% within policy bounds |

### 7.4 Compliance & Reporting (PP4)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| Compliance submission timeliness | SF/CHED reports submitted on or before deadline | 70–85% | ≥ 98% |
| SF form preparation time | Request → printed/generated SF | Hours–days of assembly | ≤ 5 minutes (auto-generated) |
| LIS/EBEIS encoding duplication | Extra hours re-encoding government data | Full duplication | Eliminated via interop export |
| Accreditation evidence assembly | Time to compile PAASCU evidence pack | 1–3 months | ≤ 1 week (query-assembled) |

### 7.5 Communication (PP5)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| Notification reach rate | Announcements/alerts successfully delivered (email/SMS/push) | Unmeasured, paper-dependent | ≥ 95% confirmed delivery |
| Absence notification latency | Student marked absent → parent notified | Same day at best, often days | ≤ 30 minutes |
| Parent engagement | Parents active in portal/app monthly | < 20% | ≥ 60% |
| FAQ resolution via chatbot | Routine parent queries self-served (P4) | 0 | ≥ 50% deflection with privacy guardrails |

### 7.6 Financial Management (PP6)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| Fee collection rate | Collected vs assessed within period | 75–85% | ≥ 95% |
| Payment posting lag | Payment made → reflected in ledger | 1–3 days | Real time |
| Cashier reconciliation time | End-of-day close per cashier | 1–2 hours | ≤ 15 minutes |
| Delinquency discovery | Balance issues surfaced | At exam/exam-hold time | Continuous, with early reminders |
| Scholarship/discount error rate | Misapplied discounts found in audit | Recurrent | ≤ 1% with approval audit |

### 7.7 Adoption (Cross-Cutting)

| KPI | Definition | Baseline | Target |
|---|---|---|---|
| System adoption rate per role | Active users / provisioned users, per role, monthly | n/a (new system) | ≥ 90% Faculty, ≥ 80% Parents, ≥ 95% Staff roles by end of first academic year |
| SF-form digital share | Forms generated from AASS vs assembled manually | 0% | 100% for in-scope forms |
| Offline-channel decline | Paper circulars / Viber announcements in use | 100% | < 10% of communications |

---

## 8. Assumptions, Constraints & Dependencies

### 8.1 Assumptions

1. **Internet reliability:** Campuses have usable internet connectivity sufficient for a cloud SaaS; where connectivity is intermittent, the responsive web portals remain usable in degraded flows and critical data entry is queued client-side where feasible. This is a risk managed in [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md) and [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md).
2. **Device availability:** Staff have shared or personal computers/laptops; parents overwhelmingly have Android-capable smartphones (hence mobile-first-for-parents in P4).
3. **Government calendars:** Schools follow the DepEd school calendar for Basic Ed and CHED academic calendar conventions for college; AASS supports both concurrently per campus.
4. **Data accuracy at migration:** Tenant onboarding includes data migration/cleansing from legacy spreadsheets; quality of the source data is the tenant's responsibility with AASS tooling assistance.
5. **School-side change management:** Each tenant designates an on-site champion per campus; AASS provides training materials and playbooks (see [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)).

### 8.2 Constraints

1. **Data Privacy Act of 2012 (RA 10173):** All processing of student, parent, employee, and sacramental data must comply — consent management, purpose limitation, retention schedules, breach procedures, and NPC-aligned practices. See [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md). Sacramental records (M11) are treated as highly sensitive with elevated controls.
2. **DepEd/CHED rule changes:** Form layouts, grading component weights (WW-PT-QA), and reporting schemas change by issuance; AASS absorbs these via configuration, not code forks.
3. **Philippine payment rails:** GCash/Maya/Dragonpay/Xendit integration behavior, settlement times, and fee structures are externally determined; design must tolerate settlement lag and webhook retries.
4. **Budget and team cadence:** Delivery must fit the phase plan (P0–P4); scope discipline is enforced by the non-goals in Section 2.2.
5. **One codebase:** No tenant-specific forks; all differentiation is configuration/toggles (Section 9).

### 8.3 Dependencies

1. **DepEd LIS/EBEIS availability and formats:** SF generation and interop assume current LIS format specifications; outages or format changes in LIS affect M13 release timing but never block core school operations (AASS runs independently; interop is export/sync, not runtime-coupled).
2. **Payment gateway partners:** GCash, Maya, Dragonpay/Xendit account provisioning per tenant; delays in merchant onboarding delay go-live of online payments per tenant, not the platform.
3. **Keycloak as identity foundation:** SSO/MFA capability depends on Keycloak operations within the platform stack (realm-per-organization).
4. **Cloud and infrastructure services:** PostgreSQL 16, Redis/BullMQ, NATS JetStream, S3-compatible storage, Kubernetes/ECS Fargate — see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md).
5. **Tenant readiness:** Accurate prior-year data, named champions, and completed P0 discovery per tenant condition tenant go-live dates.
6. **CHED program recognition records:** College-level features assume the tenant's programs are CHED-recognized; AASS records but cannot remediate unrecognized programs.

---

## 9. Guiding Principles

1. **Configurable, not forked.** One codebase serves every tenant. Catholic formation (M11), level mixes, grading weights, fee structures, and calendars are all toggles and configuration. If a requirement seems to demand a fork, the design is wrong.
2. **Compliance is generated, not typed.** Official forms and government reports (SF1–SF10, CHED reports) are by-products of daily operations. If staff ever re-type data to produce a form, that is a defect.
3. **Mobile-first for parents.** Parent engagement decides renewal and collection. Portals, notifications, payments, and (P4) the mobile app are designed around a parent on a phone, not a registrar at a desk.
4. **Audit everything.** Every grade change, fee adjustment, record edit, sacramental-record access, and permission grant is logged, attributable, and reportable. Trust in a school system is evidentiary.
5. **One student, one record.** From applicant to alumni-trackable, a single identity accrues academic, financial, attendance, and formation history. No parallel files, no re-keying.
6. **The engine adapts to the level, not the reverse.** Basic Ed and College share one academic engine whose behavior is driven by level type — the same student transitions across levels without system boundaries.
7. **AI recommends, humans decide.** Every AI output (at-risk flags, sectioning plans, chatbot answers) is explainable, reviewable, and overridable, with privacy guardrails by design.
8. **Security and privacy are architecture, not features.** Row-Level Security tenancy, realm-per-organization identity, MFA, and least-privilege RBAC are load-bearing structure — see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md).
9. **Sacred data deserves special care.** Sacramental records and formation data are handled with elevated sensitivity: strict access, consent, and audit as defined in [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md).
10. **Fast value, then depth.** Phase sequencing (P1 foundation → P2 academic/finance core → P3 formation & intelligence → P4 scale & AI) puts the tenant's day-one pain (enrollment, grades, fees, forms) before advanced capability — see [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).

---

## 10. Document Ownership & Status

| # | Document | Owner | Status | Version | Date |
|---|---|---|---|---|---|
| 01 | [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) | Vision & Stakeholders workstream | **Authored — complete (this document)** | v1.0 Draft | 2026-10-09 |
| 02 | [02-business-process-blueprints.md](02-business-process-blueprints.md) | Business Processes workstream | Authored by parallel agent | v1.0 Draft | 2026-10-09 |
| 03 | [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) | Feature Catalog workstream | Authored by parallel agent | v1.0 Draft | 2026-10-09 |
| 04 | [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) | Technical Architecture workstream | Authored by parallel agent | v1.0 Draft | 2026-10-09 |
| 05 | [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) | Security & Compliance workstream | Authored by parallel agent | v1.0 Draft | 2026-10-09 |
| 06 | [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md) | Roadmap & Delivery workstream | Authored by parallel agent | v1.0 Draft | 2026-10-09 |

*All six documents constitute the AASS Planning Package v1.0 (Draft, 2026-10-09). Terminology, module IDs (M1–M15), role names, and phase tags (P0–P4) are canonical per this document and must be used consistently across the package.*
