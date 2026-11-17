# AASS — Roadmap, Phases & Delivery Plan

This document defines how the AASS (Automated Advance School System) is delivered: the phase-by-phase roadmap from discovery through Year-2 scale-out, the milestones and acceptance gates that govern each phase, the pilot strategy for the first Philippine campuses, and the team, methodology, cost, risk, change-management, migration and support frameworks that keep delivery honest. It is the operational counterpart to the product's "why" and "how": where this document states **what is built, when, by whom and how it is verified**, the vision and stakeholder analysis ([01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md)) defines why it is worth building, the process blueprints ([02-business-process-blueprints.md](02-business-process-blueprints.md)) define the domain workflows, the feature catalog ([03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md)) enumerates the M1–M15 modules referenced throughout, the technical architecture ([04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)) defines how it is built, and the security and compliance baseline ([05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)) defines the guardrails every phase must respect.

**Cross-references:** [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [02-business-process-blueprints.md](02-business-process-blueprints.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · this document: 06-roadmap-phases-and-delivery-plan.md.

---

## 1. Delivery Strategy Overview

AASS is delivered as a **value-early, pilot-first program** governed by the Philippine academic calendar. The single most important scheduling fact is that Philippine schools enroll from roughly **March to May** and open classes around **June–August** (exact dates follow the DepEd issuance for each school year; private and Catholic schools commonly open in June). Therefore the plan is built backwards from the school calendar: **Phase 1 (Foundation) must complete before peak enrollment**, and **Phase 2 (Academic Core) must complete before the first quarter-grade submission window**, so that the pilot campus runs its first school year on AASS rather than around it.

### 1.1 Guiding Principles

1. **Value-early.** Each phase must leave the pilot campus able to do something real and previously painful — enroll students (P1), run attendance and grades (P2), see the school on a dashboard (P3). No phase ends in "infrastructure only."
2. **Enrollment-ready before SY start.** Admissions, student records and SF1 generation (M4, M3, M13-SF1) go live before the March–May enrollment window of the target school year. This is the program's hard deadline.
3. **One pilot campus per level type.** One Basic Ed campus (Grades 7–12) and one college unit, so the level-type-driven academic engine (quarter-based Basic Ed vs semester-based College) is validated in production, not in theory.
4. **Feature-flag rollout.** Every module ships behind per-campus, per-role flags (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)). Flagged rollout lets us enable a campus the day it is ready instead of waiting for a release train.
5. **Compliance is a workstream, not a phase.** DepEd forms (SF1 in P1; SF9/SF10/SF2/SF5/SF6 in P2; CHED reports in P3) and RA 10173 privacy controls are acceptance criteria inside the phases that touch them, per [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md).
6. **AI earns its way in.** AI features (early-warning, optimizers, OCR at scale, LLM chatbot) arrive in P3/P4, after the platform has produced clean, trusted operational data for at least two grading periods.
7. **The calendar is the constraint, not the competitor.** Freeze windows (enrollment, SY opening, grade submission, graduation) pause risky changes rather than compete with them (see Section 11).

### 1.2 Calendar Anchors vs Phase Requirements

| School-calendar anchor | Typical window | Delivery requirement |
|---|---|---|
| Peak enrollment | March–May | P1 (M1, M2, M3 core, M4, SF1) complete and drilled by end of P1 |
| SY opening / first 2 weeks | June–August | Attendance (M6) live before SY opening; scheduler (M5) stable |
| Q1 / Q3 grade submission | quarter ends (Aug, Oct, Jan, Mar) | Grading (M7) and SF9/SF10 live before first submission window |
| Tuition first due dates | June–August | Billing (M9) live by first due date; digital channels GA by July |
| Semester boundary (College) | ~Oct and ~Mar | CHED reporting (M13) available before first semester-end |
| Graduation | March–April | Maintenance freeze; reports and honors computations (M7) proven in prior terms |

### 1.3 Feature-Flag Rollout

- Flags are **per campus → per module → per feature**, stored in configuration service, toggled without redeploy.
- Rollout pattern per feature: internal dogfood → pilot campus (flag on) → pilot cohort (e.g., 2 grade levels) → whole pilot campus → new campuses at onboarding.
- Flag lifecycle rule: every flag is either converted to permanent configuration or removed within two releases; a stale-flag audit is part of each quarterly planning.
- Rollback is a flag flip, not a rollback deployment — this underpins the cut-over and support commitments in Sections 10–11.

### 1.4 Master Timeline

Indicative anchor: **kickoff Monday, 2 November 2026**. The phase durations (P0 = weeks 1–6; P1 = months 2–5; P2 = months 5–9; P3 = months 9–12; P4 = Year 2) are contractual for this program; a later kickoff shifts all dates but not the relative structure, and P1 must still land before the next March–May enrollment window to preserve the value-early strategy.

```mermaid
gantt
    title AASS Master Delivery Timeline (indicative, kickoff 2026-11-02)
    dateFormat  YYYY-MM-DD
    axisFormat  %b %y
    todayMarker off

    section Phases
    P0 Discovery and Design (wks 1-6)          :p0, 2026-11-02, 2026-12-13
    P1 Foundation (months 2-5)                 :p1, 2026-12-14, 2027-04-02
    P2 Academic Core (months 5-9)              :p2, 2027-04-05, 2027-07-23
    P3 Formation and Intelligence (months 9-12):p3, 2027-07-26, 2027-10-29
    P4 Scale and AI (Year 2)                   :p4, 2027-11-01, 2028-10-31

    section School calendar
    Peak enrollment SY 2027-2028               :sc1, 2027-04-01, 2027-05-31
    SY 2027-2028 classes (Jun-Mar)             :sc2, 2027-06-01, 2028-03-31
    Peak enrollment SY 2028-2029               :sc3, 2028-04-01, 2028-05-31

    section Milestones
    Enrollment-ready (P1 exit)                 :milestone, m1, 2027-04-02, 0d
    Academic core live (P2 exit)               :milestone, m2, 2027-07-23, 0d
    Year-1 GA (P3 exit)                        :milestone, m3, 2027-10-29, 0d
    Year-2 GA (P4 exit)                        :milestone, m4, 2028-10-31, 0d
```

**Overlap note.** Phases overlap by design at their boundaries: the last P1 sprint (early April 2027) doubles as enrollment-drill hardening while P2 curriculum work starts; the last P2 sprint doubles as P3's formation-module onboarding. Sprint numbering below (P0 = S1–S3, P1 = S4–S11, P2 = S12–S19, P3 = S20–S26, P4 = S27+) reflects the 2-week cadence anchored at kickoff; Year 1 is exactly 26 sprints.

---

## 2. Phase Specifications

Each phase below states objectives, scope (in/out with canonical module IDs from [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md)), key deliverables, exit criteria with concrete acceptance tests, dependencies, phase-specific risks, sprint-level demo milestones, and a user-facing milestone narrative.

### 2.1 P0 — Discovery & Design (Weeks 1–6, Sprints 1–3)

**Objectives.** De-risk the build before writing production features: finalize the canonical data model, stand up the UX design system, run the architecture spikes that could invalidate the stack, close the compliance gap analysis, and sign the pilot campuses. P0 buys certainty cheaply.

**Scope.**

| Area | In | Out |
|---|---|---|
| Data & domain | Canonical multi-tenant data model v1.0 (Organization → Campus → AY → Term; level-type-driven academic engine); process-blueprint validation workshops with pilot registrars (with [02-business-process-blueprints.md](02-business-process-blueprints.md)) | No production features; no tenant data migrated |
| UX | Design system v0.9 (tokens, core components, form patterns for DepEd-style documents) in Figma | Full portal screens (built in P1+) |
| Architecture spikes | Keycloak OIDC + MFA proof; PostgreSQL 16 RLS cross-tenant isolation proof; SF1 print-ready rendering proof; GCash/Dragonpay sandbox call; OCR feasibility on sample Form 137 scans; NATS + BullMQ event skeleton | Mobile; AI/ML (P4); multi-region (P4) |
| Compliance | Gap analysis vs DepEd SF1–SF10, EBEIS/LIS fields, CHED report formats, PAASCU data needs, RA 10173 (with [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)) | Implementation of fixes (assigned to P1–P3) |
| Program | Pilot campus selection + MOA (1 Basic Ed, 1 College; at least one Catholic and one non-Catholic); P1 backlog groomed ≥ 90% for Sprints 4–7; IaC baseline (Terraform, GitHub Actions), staging environment | Marketing site; commercial pricing finalization ([01](01-vision-scope-and-stakeholder-analysis.md)) |

**Key deliverables.** ERD + data dictionary v1.0; ADR set from all six spikes; design-system package consumed by the Next.js scaffold; compliance gap register with owners and target phases; signed pilot MOAs; P1-ready backlog; staging environment deployable from CI.

**Exit criteria & acceptance tests.**

| # | Criterion | Verification |
|---|---|---|
| P0-1 | RLS spike demonstrates tenant A cannot read tenant B data via API under an adversarial test script | Automated spike test + recorded demo |
| P0-2 | Keycloak spike provisions a test user with MFA whose role claims are enforced by a NestJS guard; setup reproducible in < 1 day from IaC | Re-run from clean checkout |
| P0-3 | SF1 rendering spike produces a print-ready SF1 PDF from seeded sample data matching the pilot campus's specimen | Side-by-side vs campus specimen |
| P0-4 | Payment sandbox call completes (order → redirect → webhook → ledger entry stub) | Spike repo + demo |
| P0-5 | OCR spike extracts ≥ 90% field accuracy on 10 clean Form 137 scans; below-threshold behavior defined | Sample report |
| P0-6 | Pilot campuses signed: 1 Basic Ed + 1 College; Catholic and non-Catholic representation confirmed | Signed MOAs |
| P0-7 | Compliance gap register reviewed with pilot registrars; every gap assigned to a phase | Register + review minutes |
| P0-8 | P1 Sprints 4–7 stories meet Definition of Ready (Section 6) | Backlog audit |

**Dependencies.** Registrar availability before the enrollment rush; pilot MOA signatures; specimen DepEd forms and Form 137 samples from the pilot campuses.

**Phase-specific risks.** Registrar unavailability (mitigate: pre-book workshops, pay honoraria); private-school form layout variations beyond DepEd specimens (mitigate: collect specimens from both pilots in week 1); over-design in P0 (mitigate: 6-week timebox, spikes not products).

**Sprint demo milestones.**

| Sprint | Demo milestone |
|---|---|
| S1 | Validated process walkthrough (enrollment, attendance, grading, billing) + data model draft |
| S2 | RLS isolation spike + Keycloak MFA spike, live |
| S3 | SF1 rendering spike, design-system walkthrough, pilot plan and compliance register sign-off |

**User-facing milestone narrative.** Nothing is user-facing yet — by design. The pilot registrar ends P0 having validated the blueprints and seen clickable mockups of her own enrollment workflow; the campus administrator has signed the pilot MOA knowing exactly what "enrollment-ready" will mean in April.

### 2.2 P1 — Foundation (Months 2–5, Sprints 4–11)

**Objectives.** Stand up the multi-tenant platform and the enrollment value stream so the pilot campus can **enroll its students for SY 2027–2028 on AASS**: tenancy and organization management, identity and RBAC, the student core, the admissions-to-enrollment pipeline with SF1 generation, portal skeletons, and the onboarding tooling that makes the next campus cheap to add.

**Scope.**

| Area | In | Out |
|---|---|---|
| M1 Tenancy & Organization Management | Organization/campus/AY/term setup; tenant provisioning wizard; campus profile | Advanced network policies (P2+) |
| M2 Identity, Access & RBAC | Keycloak SSO, canonical roles (Super Admin, Campus Admin, Registrar, Principal, Dean, Faculty, Student, Parent/Guardian, Accounting/Cashier, FFC, HR Officer), MFA for staff roles, audit log | Delegated admin federation (P4) |
| M3 SIS (core) | Student profiles, family/guardian links, requirements checklist, enrollment history shell, Excel-template import | Health/guidance records (M15, P4) |
| M4 Admissions & Registrar | Public online application form (with RA 10173 consent capture), admissions pipeline/stages, enrollment workflow (new, transferee, returnee), basic section placement, **SF1 generation** | Section scheduler (P2) |
| M12 Communication & Portals | Portal skeletons (student/parent login, profile, announcements shell); notifications framework | SMS/email campaigns full (P2) |
| M13 Compliance (partial) | SF1; EBEIS/LIS field mapping documented | SF2/5/6/9/10 (P2), CHED (P3) |
| Enablement | Pilot-campus onboarding tooling; import templates; deployment to production multi-tenant environment | Onboarding of non-pilot campuses |

**Key deliverables.** Production environment (per [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)); tenant provisioning wizard; RBAC matrix implemented and tested; online admissions application; enrollment workflow with registrar worklists; SF1 PDF per campus template; bulk student import (Excel) with validation report; student/parent portal skeletons with credentials issuance.

**Exit criteria & acceptance tests.**

| # | Criterion | Verification |
|---|---|---|
| P1-1 | **A pilot registrar enrolls 100 students end-to-end with SF1 generated in < 5 minutes per student batch of 10** (the flagship P1 test) | Enrollment-drill UAT, Sprint 11, timed |
| P1-2 | Cross-tenant isolation holds in production configuration: automated test suite + manual pen-test checklist pass | QA security report |
| P1-3 | A Super Admin provisions a new campus (org → campus → AY → terms → roles) in < 30 minutes using the wizard | Timed demo |
| P1-4 | 100 concurrent authenticated portal sessions with p95 page load < 2 s | Load test on staging |
| P1-5 | MFA enforced for all staff roles; student/parent logins work with issued credentials | Security checklist + UAT |
| P1-6 | Admission form captures RA 10173-compliant consent; consent records are queryable and revocable | Compliance review per [05](05-security-compliance-and-integrations.md) |
| P1-7 | Excel import loads 1,000-student masterlist with ≤ 2% quarantine rate and a readable error report | Trial import on pilot data |
| P1-8 | Pilot registrar and campus admin complete scripted UAT scenarios unassisted | UAT sign-off |

**Dependencies.** P0 outputs (model, design system, spikes); pilot campus data extract (current masterlists); DepEd LIS field mapping; holiday-season capacity plan (Sprints 4–5 straddle December).

**Phase-specific risks.** Guardian-identity complexity (multiple children, split households) — mitigate with blueprint-driven guardian model and UAT edge cases; SF1 layout variations per campus — mitigate with template configuration, not hardcoding; enrollment edge cases (transferees without SF1 history) — mitigate with placeholder workflows.

**Sprint demo milestones.**

| Sprint | Demo milestone |
|---|---|
| S4 | Tenancy & organization wizard (M1) — first campus created on staging |
| S5 | RBAC + MFA + audit log (M2); student core CRUD (M3) |
| S6 | Excel masterlist import with quarantine queue; student profile deep-dive |
| S7 | Admissions pipeline stages and registrar worklists (M4) |
| S8 | Public application form with consent capture; portal skeletons (M12) |
| S9 | **SF1 generation v1** — pilot registrar compares against her own output |
| S10 | End-to-end enrollment workflow (application → enrolled → portal credentials) |
| S11 | **Enrollment drill: 100 students, timed, pilot-campus UAT sign-off** (P1 exit gate) |

**User-facing milestone narrative.** *What a registrar can do at the end of Phase 1:* she logs in with MFA, sets up the academic year and terms, publishes the online application form, watches applicants flow into her pipeline, imports or encodes students, enrolls them into their level/strand placement, generates print-ready SF1 forms, and hands students and parents their portal credentials — confident that she can only ever see her own campus's data. The Campus Admin can do all of this for any section of his campus; the Super Admin can do it for both pilots and spin up the next campus in half an hour.

### 2.3 P2 — Academic Core (Months 5–9, Sprints 12–19)

**Objectives.** Make the school run day-to-day on AASS during SY 2027–2028: curriculum, sections and scheduling (M5); attendance (M6); DepEd-weighted grading with SF9/SF10 (M7); billing with GCash/Maya payments (M9); full notifications and parent portal (M12); and the remaining Basic Ed reports (M13). This phase is timed so attendance is live **before SY opening (June 2027)** and grading before the **first quarter submission window (August 2027)**.

**Scope.**

| Area | In | Out |
|---|---|---|
| M5 Academic Management | Curriculum per level type (JHS subjects; SHS strands STEM/ABM/HUMSS/GAS/TVL; CHED programs with prerequisites), offerings, section management, master scheduler with conflict detection | Room/facility optimization AI (P4) |
| M6 Attendance | Homeroom and per-period attendance, teacher web flow, excuse/late handling, SF2 source data | Biometric devices; native mobile (P4) |
| M7 Grading & Assessment | Grading periods (4 quarters Basic Ed; 2 semesters + summer College), DepEd component weights (WW/PT/QA), transmutation, grade sheets, honors computation basics, SF9/SF10 | Standards-based College grade-point policies beyond CHED minimum (P3/P4 refinement) |
| M9 Finance & Billing | Fee assessment per grade level/strand/program, billing statements/SOA, payment integration (GCash, Maya via Dragonpay/Xendit), posting to student ledger, official receipts, cashier over-the-counter recording | Full AR aging/credit control workflows (P2 tail → P3), payroll (never in this phase; HR in P3) |
| M12 Communication | SMS + email notifications (absence alerts, due-date reminders, announcements), full parent portal | In-app chat; chatbot (P3/P4) |
| M13 Compliance | SF2, SF5, SF6, SF9, SF10 from live data | CHED reports (P3) |

**Key deliverables.** Master scheduler; attendance capture flow proven on low-end devices; grading workbook-equivalent with validation and transmutation; payment gateway in production with automatic ledger posting; SF suite (SF2/SF5/SF6/SF9/SF10) generated from live data; parent portal GA with SMS/email notifications.

**Exit criteria & acceptance tests.**

| # | Criterion | Verification |
|---|---|---|
| P2-1 | A teacher records attendance for a 45-student section in < 90 seconds on a mid-range phone browser | Timed UAT during week 1 of SY |
| P2-2 | Grades encode with DepEd weights and transmutation; SF9 prints correctly for a full grade level vs pilot registrar's manual output | Side-by-side comparison, Q1 window |
| P2-3 | A parent pays tuition via GCash and the official receipt posts to the student ledger automatically within 5 minutes | First real transaction trace |
| P2-4 | SF2 daily attendance and SF5/SF6 regenerate from live data and match the pilot registrar's manual reports | Report parity sign-off |
| P2-5 | Section schedule for one SHS grade level generates with zero teacher/section conflicts | Scheduler run + principal review |
| P2-6 | 80% of pilot faculty complete attendance + grading UAT scenarios unassisted | UAT scorecard |
| P2-7 | Absence SMS reaches the guardian within 10 minutes of homeroom submission | Notification log sample |

**Dependencies.** P1 (students, RBAC, portals); DepEd grading issuances current for SY 2027–2028; payment gateway merchant onboarding (KYC can take 4–6 weeks — start in P1); SMS aggregator contract.

**Phase-specific risks.** Grading-rule variation between DepEd policy and private-school handbooks — mitigate with configurable component weights validated per campus; payment KYC/merchant-approval delay — mitigate by starting onboarding during P1; SHS strand blocking and College prerequisites complexity — mitigate with level-type-driven engine (contract in [03](03-feature-catalog-and-modules.md)); teacher device constraints — mitigate with low-bandwidth, mobile-first flows.

**Sprint demo milestones.**

| Sprint | Demo milestone |
|---|---|
| S12 | Curriculum builder per level type (M5) |
| S13 | Sections and offerings management; strand/program mapping |
| S14 | Master scheduler v1 — first conflict-free SHS schedule |
| S15 | **Attendance GA (M6)** — live before SY 2027–2028 opening; absence SMS demo |
| S16 | Grading setup: periods, components, weights, transmutation (M7) |
| S17 | **SF9/SF10 generation + grade encoding GA** — ready for Q1 submission |
| S18 | Billing, SOA, cashier recording; payment sandbox → production attempt (M9) |
| S19 | SF2/SF5/SF6 parity sign-off; payments GA; **P2 exit gate** |

**User-facing milestone narrative.** *What a faculty member can do at the end of Phase 2:* she sees her teaching loads, takes attendance in under two minutes each morning (and a guardian gets an SMS when her child is absent), encodes quarterly grades against DepEd weights with the system doing the transmutation, and prints SF9-ready outputs. *What a parent can do:* log in, see announcements and attendance, receive due-date reminders, and settle tuition via GCash with the receipt appearing on the student ledger. The cashier records over-the-counter payments and reconciles the day's collections in one screen.

### 2.4 P3 — Formation & Intelligence (Months 9–12, Sprints 20–26)

**Objectives.** Deliver the differentiating layer: the toggleable Faith Formation module (M11), LMS-lite (M8), HR & faculty management (M10), analytics (M14 via Metabase), and CHED compliance reporting (M13) — completing the Year-1 GA scope.

**Scope.**

| Area | In | Out |
|---|---|---|
| M11 Faith Formation (Catholic toggle) | Per-campus toggle with data segregation; formation calendar (retreats, recollections, masses, outreach); service-hours tracking; Christian Living/Religion activity records; FFC dashboards | Sacramental registry full digitization (P4 evaluation); any non-Catholic exposure — hard requirement |
| M8 LMS-lite | Course pages per section, materials, assignments, basic quizzes, submission tracking, gradebook hooks into M7 | Advanced authoring, SCORM, plagiarism AI (P4) |
| M10 HR & Faculty Management | Employee records, teaching loads, leave tracking, credentials (PRC license, seminars) with expiry alerts, evaluation-lite | Payroll, BIR filings, 201 files full workflow (post-P4 backlog, Section 12) |
| M14 Analytics, BI & AI | Metabase deployment; dashboards: enrollment funnel, attendance signals (rules-based early warning), collections, grade distributions; PAASCU accreditation export packs | ML models (P4); executive AI narratives (P4) |
| M13 Compliance | CHED reports for the college pilot (enrollment, faculty, graduation data); EBEIS/LIS export validation | Government portal integrations (per [05](05-security-compliance-and-integrations.md), P4) |
| M12 | Help center + rules-based FAQ chatbot v1 | LLM chatbot (P4) |

**Key deliverables.** Campus-level faith-formation toggle with auditable data segregation; LMS-lite GA for pilot sections; HR records for all pilot faculty and staff; embedded Metabase dashboards for Principal/Dean/Campus Admin/Super Admin; CHED report templates accepted by the pilot college; help center live.

**Exit criteria & acceptance tests.**

| # | Criterion | Verification |
|---|---|---|
| P3-1 | FFC at the Catholic pilot plans a recollection, takes attendance, and tracks completion — and **no faith-formation data is visible or queryable for the non-Catholic campus** with the toggle off | Toggle audit test + privacy review |
| P3-2 | A faculty member posts an assignment in LMS-lite; submissions flow to the M7 gradebook without re-encoding | End-to-end demo |
| P3-3 | CHED report generated for the pilot college matches its manual submission format | Registrar/Dean sign-off |
| P3-4 | A Principal or Dean answers 10 standard operational questions (enrollment status, attendance rates, collections) from dashboards without SQL or exports | Scripted dashboard walkthrough |
| P3-5 | HR Officer records all pilot faculty with PRC credentials and expiry alerts fire correctly | Data-entry UAT |
| P3-6 | PAASCU-style export pack compiles requested evidence lists from live data | Pilot admin review |

**Dependencies.** P2 grading and schedule data (dashboards are only as good as two months of live data); pilot FFC availability (Catholic campus); Metabase deployment; College registrar for CHED templates.

**Phase-specific risks.** Faith-data sensitivity (formation and religion-activity records are intimate data) — mitigate with hard toggle-off data segregation, field-level access review per [05](05-security-compliance-and-integrations.md); LMS scope creep (teachers expecting Canvas-grade features) — mitigate with explicit "lite" contract in [03](03-feature-catalog-and-modules.md); HR data privacy — personnel files under RA 10173 with stricter access; dashboard adoption — mitigate with the 10-questions script as the acceptance bar.

**Sprint demo milestones.**

| Sprint | Demo milestone |
|---|---|
| S20 | Faith toggle + formation calendar (M11) on Catholic pilot |
| S21 | Formation records privacy controls + FFC dashboard; toggle audit test passed |
| S22 | LMS-lite course pages and materials (M8) |
| S23 | Assignments and quizzes with gradebook sync — LMS-lite GA |
| S24 | HR & faculty records, loads, credentials (M10) |
| S25 | Metabase dashboards + rules-based early-warning signals (M14) |
| S26 | CHED reports + PAASCU packs; help center + FAQ bot; **Year-1 GA review / P3 exit gate** |

**User-facing milestone narrative.** *What a Principal or Dean can do at the end of Phase 3:* open one screen and see enrollment health, attendance trends, collection rates and grade distributions for their campus — and export the pack their accreditors ask for. *What the FFC at the Catholic campus can do:* run the whole formation calendar — plan the retreat, track attendance and service hours — knowing with audited certainty that none of it touches the non-Catholic campus. Faculty run their classes with materials and assignments that flow straight into grades.

### 2.5 P4 — Scale & AI (Year 2, Sprints 27+)

**Objectives.** Convert two terms of trusted production data into the AI differentiators, take the platform mobile, add the first Extended Campus Suite modules, open the integration surface, and prove the platform scales toward 50 campuses.

**Scope.**

| Area | In | Out |
|---|---|---|
| AI (within M14, per [04](04-technical-architecture-and-tech-stack.md)) | Early-warning ML (attendance + grades + assessment signals → at-risk flags with explanations); sectioning/scheduling optimizer; OCR pipeline GA for historical Form 137/report cards; LLM chatbot (parent/student FAQ, English + Filipino, RAG over help center) | Automated grading decisions; any consequential automated action on students — human-in-the-loop only |
| Mobile (M12 extension) | React Native apps: teacher attendance + grade encoding; parent/student portal | Faculty HR app (later) |
| M15 Extended Campus Suite | First modules: Library, Clinic, Guidance; then Facilities and Alumni per demand | Canteen/procurement (Section 12 backlog) |
| Integration marketplace | Public API, webhooks, partner onboarding framework, first integrations (e.g., payment, library, content partners) | Arbitrary third-party app store (curated partner list first) |
| Scale & ops | 50-campus load tests (10k concurrent), read replicas, multi-region considerations, DR with tested RTO/RPO, integration support runbooks | Full multi-region active-active (evaluated, not committed) |

**Key deliverables.** AI features behind flags with measured precision; optimizer adopted by at least one pilot scheduler; mobile apps in app stores; Library/Clinic/Guidance modules; marketplace beta with 2–3 partners; DR failover evidence.

**Exit criteria & acceptance tests.**

| # | Criterion | Verification |
|---|---|---|
| P4-1 | Early-warning flags validated against teacher judgment: top-decile flag precision ≥ 60% on the pilot's own historical term, with explainable reasons shown to advisers | Backtest + adviser review panel |
| P4-2 | Optimizer produces a conflict-free schedule for a full SHS campus in < 15 minutes, satisfying teacher-load and strand constraints | Scheduler bake-off vs manual |
| P4-3 | Mobile attendance works offline-tolerantly and syncs without loss on reconnection | Field test on campus with poor signal |
| P4-4 | Load test: 50 campuses / 10,000 concurrent users, p95 < 2.5 s, error rate < 0.1% | Load-test report |
| P4-5 | DR failover rehearsal achieves RTO < 4 h, RPO < 15 min | DR drill evidence |
| P4-6 | Chatbot resolves ≥ 50% of FAQ intents without human handoff in pilot | Intent-resolution analytics |
| P4-7 | AI usage of student data passes consent/privacy review (RA 10173) with model-usage disclosure | Compliance sign-off per [05](05-security-compliance-and-integrations.md) |

**Dependencies.** At least two full grading periods of pilot data; MLOps stack decisions ([04](04-technical-architecture-and-tech-stack.md)); app-store developer accounts; LLM/OCR vendor contracts; partner interest from the marketplace pipeline.

**Phase-specific risks.** AI trust deficit (teachers override flags) — mitigate with explanation-first design and adviser validation panels; model bias against low-bandwidth/low-attendance contexts — mitigate with fairness review per campus type; app-store review delays — mitigate with early beta submissions; LLM cost at scale — mitigate with caching, small-model routing, hard monthly budgets; marketplace support burden — mitigate with curated partners and SLAs (Section 11).

**Sprint demo milestones (quarterly rhythm).**

| Period | Demo milestone |
|---|---|
| Nov–Dec 2027 (S27–S30) | Public API v1; early-warning ML alpha on historical pilot term |
| Jan–Mar 2028 (S31–S36) | Scheduling optimizer alpha; OCR GA processing real backlog scans; mobile beta (teacher attendance) |
| Apr–Jun 2028 (S37–S42) | AI feature beta cohort; LLM chatbot alpha; Library + Clinic modules |
| Jul–Oct 2028 (S43–S52) | Mobile apps GA in stores; Guidance + Facilities; marketplace beta; 50-campus load test; DR drill; **P4 exit gate** |

**User-facing milestone narrative.** *What an adviser can do in Year 2:* receive a short, explainable list of students showing early signs of academic risk — weeks before quarter grades would have revealed it — and act on it. *What a registrar can do:* let the optimizer draft the master schedule and spend her time on exceptions. *What a parent can do:* ask the app in Filipino why the balance shows what it shows and get an instant, correct answer.

---

## 3. Milestone Timeline Table

All dates derive from the 2026-11-02 kickoff anchor (Section 1.4). Verification refers to the artifact that proves the milestone, not just a claim.

| ID | Milestone | When | Phase | Owner | Verification |
|---|---|---|---|---|---|
| M-01 | Program kickoff, P0 start | Wk 1 — Nov 2, 2026 | P0 | PM | Steering minutes |
| M-02 | Pilot campuses signed (1 Basic Ed, 1 College; Catholic + non-Catholic) | Wk 4 — Nov 2026 | P0 | PM | Signed MOAs |
| M-03 | Data model v1.0 + design system walkthrough | Wk 5 — Nov 2026 | P0 | Tech Lead / UX | Review recording |
| M-04 | **P0 exit gate** (spikes, compliance register, backlog ready) | Wk 6 — Dec 11, 2026 | P0 | PM | Gate checklist |
| M-05 | Multi-tenant foundation demo (M1/M2: wizard, RBAC, MFA) | S5 — Jan 2027 | P1 | Tech Lead | Demo recording |
| M-06 | Admissions pipeline + public application form live | S7–S8 — Feb 2027 | P1 | Product (PM) | Staging URL + demo |
| M-07 | SF1 v1 approved by pilot registrars | S9 — Mar 2027 | P1 | BA | Registrar sign-off |
| M-08 | Enrollment drill: 100 students end-to-end, SF1 < 5 min | S11 — Apr 2, 2027 | P1 | QA | Timed UAT report |
| M-09 | **P1 exit gate: enrollment-ready** | Apr 2, 2027 | P1 | PM | Gate checklist + pilot sign-off |
| M-10 | Pilot enrollment for SY 2027–2028 running on AASS | Apr–May 2027 | P1→P2 | PM / Change Lead | Enrollment funnel dashboard |
| M-11 | Attendance GA + absence SMS (before SY opening) | S15 — May 28, 2027 | P2 | Tech Lead | Production usage stats |
| M-12 | Grading GA + SF9/SF10 (before Q1 submission) | S17 — Jun 25, 2027 | P2 | BA | Q1 encoding UAT |
| M-13 | Payments live: first GCash/Maya transaction reconciled to ledger | S18–S19 — Jul 2027 | P2 | Accounting SME | Transaction trace + OR |
| M-14 | SF2/SF5/SF6 parity vs manual reports | S19 — Jul 2027 | P2 | Registrar (pilot) | Parity sign-off |
| M-15 | **P2 exit gate: academic core live** | Jul 23, 2027 | P2 | PM | Gate checklist |
| M-16 | Faith toggle validated on both pilots (segregation audit) | S21 — Aug 2027 | P3 | Compliance + BA | Audit test evidence |
| M-17 | LMS-lite GA in pilot sections | S23 — Sep 2027 | P3 | Product (PM) | Adoption stats |
| M-18 | Metabase dashboards + early-signal rules accepted | S25 — Oct 2027 | P3 | Tech Lead | 10-questions walkthrough |
| M-19 | CHED reports accepted by pilot college; **Year-1 GA / P3 exit gate** | S26 — Oct 29, 2027 | P3 | PM | Dean sign-off + gate checklist |
| M-20 | AI early-warning alpha on historical term | Q1 P4 — Feb 2028 | P4 | Data/AI Lead | Backtest report |
| M-21 | Mobile apps beta (teacher + parent) | Q2–Q3 P4 — Jul 2028 | P4 | Tech Lead | Store beta cohort |
| M-22 | Marketplace beta + 50-campus load test + DR drill | Q4 P4 — Sep–Oct 2028 | P4 | DevOps Lead | Reports + drill evidence |
| M-23 | **P4 exit gate: Year-2 GA** | Oct 31, 2028 | P4 | PM | Gate checklist |

---

## 4. Pilot Strategy

The pilot is a production proof at two deliberately different campuses — it validates the level-type-driven engine, the Catholic toggle, deployment economics and support model before any network rollout. Pilot scale is capped deliberately (Section 7 tiers) so failures are cheap and lessons are dense.

### 4.1 Pilot Selection Criteria

| Criterion | Basic Ed campus (Grades 7–12) | College unit |
|---|---|---|
| Size | 500–1,500 students (large enough to matter, small enough to support) | 1,000–3,000 students |
| Coverage | JHS + SHS with at least 3 DepEd strands represented | Program mix incl. at least one program with prerequisites |
| Digital maturity | Existing Excel/DepEd-LIS usage; no entrenched legacy SIS (or one we can export) | Spreadsheet-driven registrar; willing to dual-run one term |
| Champion | Named registrar + principal sponsor + 2 teacher champions | Named registrar + dean sponsor |
| Calendar fit | Can start on AASS for SY 2027–2028 enrollment (April 2027) | Can start by 1st Semester SY 2027–2028 |
| Representation | At least one pilot must be Catholic (M11 on) and one non-Catholic (M11 off) to validate the toggle in both directions | Same rule applies |
| Connectivity | Realistic campus internet (not best-case fiber demo conditions) | Same rule applies |
| Willingness | Signed MOA covering data use, feedback cadence, reference rights, and graceful exit | Same rule applies |

### 4.2 Pilot Success Metrics

| Metric | Target by end of first full term |
|---|---|
| Students enrolled via AASS | ≥ 95% of active students |
| SF1/SF9/SF10 accuracy vs manual verification | 100% on sampled audit (n ≥ 50 per form) |
| Enrollment processing time (application → enrolled) | ≤ 3 working days median (vs current baseline measured in P0) |
| Attendance capture rate (homeroom, on time) | ≥ 90% of school days |
| Grading submitted on time, all quarters/semesters | ≥ 95% of sections |
| Digital payment share of collections | ≥ 40% by 2nd term |
| Support tickets per 100 active users/month | ≤ 10, trending down |
| Faculty weekly active usage | ≥ 85% |
| Parent portal activation | ≥ 60% of guardians |
| Pilot NPS (staff) | ≥ +30 |

### 4.3 Feedback Cadence

- **Bi-weekly:** sprint review with pilot stakeholders (registrar, one champion per campus, rotating principal/dean attendance) — 60 minutes, remote, recorded; feedback lands in the next sprint's backlog or the parking-lot register.
- **Monthly:** pilot steering (school leadership + PM) on metrics, risks, and escalation items.
- **Per term:** formal retrospective aligned to the academic calendar (post-enrollment, post-Q1 grades, post-semester) — the term retrospective is a graduation-criterion input.
- **Continuous:** in-product feedback widget + champion WhatsApp/channel group with 1-business-day acknowledgment SLA.

### 4.4 Graduation Criteria (Pilot → Network Rollout)

A campus cohort (or the network) graduates from pilot status when **all** of the following hold:

1. Two consecutive terms with Section 4.2 targets met.
2. Zero Sev-1 incidents breaching SLA in the last term (Section 11).
3. Data-quality audit ≥ 98% on a sampled re-validation of core student and finance records.
4. Champion coverage: every campus has ≥ 2 trained champions (Section 9).
5. Support runbook and onboarding playbook updated with pilot lessons; campus onboarding time ≤ 5 working days.
6. Migration playbook validated on a second campus's real data (the first "wave-2" campus).
7. Commercial model validated (Section 7.6 economics) and reference rights granted.

### 4.5 Data Migration Waves

| Wave | Contents | Rationale & timing |
|---|---|---|
| Wave 1 — Current students | Active enrollees, guardians, sections, current-term schedules | Enrollment-critical; must be complete before the campus goes live (Section 10) |
| Wave 2 — Historical records | Prior report cards/SF9-SF10 history, Form 137 scans (OCR-assisted), Form 137 academic history, alumni-lite records | Needed for registrar requests and continuity; OCR pipeline from P0 spike, GA in P4; runs after go-live without blocking enrollment |
| Wave 3 — Finance balances | Outstanding balances, payment history summaries, ledger opening balances | Needed before first billing run; requires reconciliation with the campus accounting office sign-off |

Each wave follows the migration method in Section 10 (mapping → trial load → reconciliation → sign-off). Wave 1 has a hard cut-over checklist; Waves 2–3 are rolling and parallel to school operations.

---

## 5. Team Composition & Roster Plan

One stable team carries P0–P3 (no hand-offs between phases); P4 adds data/AI and integration depth. All roles are full-time unless noted. Domain expertise (Philippine education) is deliberately embedded, not consulted occasionally — DepEd grading and forms logic is the domain complexity the program must internalize (Risk R-01, Section 8).

### 5.1 Roster per Phase

| Role | P0 (1.5 mo) | P1 (4 mo) | P2 (4.5 mo) | P3 (3.5 mo) | P4 (12 mo) |
|---|---|---|---|---|---|
| Program Manager | 1 | 1 | 1 | 1 | 1 |
| BA / Domain Expert (Philippine education) | 1 | 1 | 1 | 1 | 0.5 |
| Tech Lead | 1 | 1 | 1 | 1 | 1 |
| Full-stack Engineers (NestJS/Next.js) | 2 | 4 | 5 | 5 | 6 |
| QA Engineer | 0.5 | 1 | 2 | 2 | 2 |
| UX Designer | 1 | 1 | 0.5 | 0.5 | 0.5 |
| DevOps (part-time P0–P1) | 0.5 | 1 | 1 | 1 | 1 |
| Data/AI Engineer | – | – | – | 1 | 2 |
| Change Management / Training Lead | – | – | 0.5 | 1 | 1 |
| **Total FTE** | **7.0** | **10.0** | **12.0** | **13.5** | **15.0** |

Notes: the Accounting/Cashier and Registrar subject-matter input comes from the pilot campuses (honoria) plus the BA; the Faith Formation Coordinator of the Catholic pilot joins P3 reviews as a domain advisor; mobile work in P4 is done by the full-stack engineers with React Native experience per [04](04-technical-architecture-and-tech-stack.md).

### 5.2 RACI-lite

R = Responsible, A = Accountable, C = Consulted, I = Informed.

| Activity | PM | Tech Lead | BA | Eng | QA | DevOps | UX | Change Lead |
|---|---|---|---|---|---|---|---|---|
| Roadmap & phase gates | A/R | C | C | I | I | I | I | C |
| Backlog & priorities | A | C | R | C | C | I | C | C |
| Architecture & ADRs | C | A/R | C | C | I | C | I | I |
| Module delivery (M1–M15) | I | A | C | R | C | C | C | I |
| Compliance sign-off (DepEd/CHED/RA 10173) | A | C | R | C | C | I | I | C |
| Pilot UAT & drills | A | C | R | C | R | I | C | C |
| Go/no-go for campus go-live | A/R | C | C | I | C | C | I | R |
| Training & adoption | I | I | C | I | I | I | C | A/R |
| Production support & incidents | I | A | I | R | C | R | I | C |

### 5.3 Headcount Ramp

| Phase | Months | Total FTE | Δ vs previous | Ramp events |
|---|---|---|---|---|
| P0 | Nov 2026 – mid Dec 2026 | 7.0 | +7.0 | Core team formed; BA and UX from day 1 |
| P1 | Dec 2026 – Apr 2027 | 10.0 | +3.0 | 2 engineers + QA for enrollment build; DevOps to full-time |
| P2 | Apr – Jul 2027 | 12.0 | +2.0 | +1 engineer (scheduler/payments), +1 QA (report parity), Change Lead starts 0.5 |
| P3 | Jul – Oct 2027 | 13.5 | +1.5 | Data/AI engineer onboards; Change Lead to full-time |
| P4 | Nov 2027 – Oct 2028 | 15.0 | +1.5 | +1 Data/AI, +1 engineer (mobile/integrations); BA steps back to 0.5 |

Year-1 average is ≈ 11 FTE; the ramp is deliberately gentle so domain knowledge accumulates in the same people (Risk R-08 mitigation).

---

## 6. Delivery Methodology

- **Cadence:** 2-week sprints; sprint 0 planning at kickoff; global sprint numbering S1–S52+ (Section 1.4).
- **Definition of Ready:** story has Given/When/Then acceptance criteria; UX spec attached or "no UI" declared; data-model impact noted; RA 10173/PII flag set if applicable; estimate ≤ 8 points (split otherwise); test data identified. A story not meeting DoR cannot enter a sprint commitment.
- **Definition of Done:** merged to trunk with 2 approvals; unit + integration tests passing with ≥ 80% coverage on changed code; deployed to staging behind a feature flag; observability added (OpenTelemetry spans/metrics per [04](04-technical-architecture-and-tech-stack.md)); user-facing docs updated; ADR written if architectural; security checklist completed for PII-touching features; accepted by PM/BA in review or demo.
- **Sprint review with pilot stakeholders** every second Friday (Section 4.3) — the review is a working session with real pilot data where possible, not a slide show.
- **Quarterly planning aligned to the DepEd calendar:** quarterly boundaries at Nov / Feb / May / Aug. The May quarter is planned around enrollment support and SY-start stability; the Aug quarter around grading season; feature launches never land inside a freeze window (Section 11).
- **Trunk-based development:** short-lived branches, CI on every PR (lint, typecheck, unit, integration), e2e smoke on trunk merge, feature flags for all incomplete or staged-rollout work ([04](04-technical-architecture-and-tech-stack.md)); no release branches except emergency hotfixes.
- **Bug triage SLAs:**

| Severity | Definition | Response | Fix target | Vehicle |
|---|---|---|---|---|
| Sev-1 | System down / enrollment-day or grade-submission-day outage | 30 min, 24/7 | Workaround < 4 h, fix < 24 h | Hotfix out-of-band |
| Sev-2 | Major function degraded in active season (e.g., grade encoding down during submission week) | 2 business hrs | < 2 business days | Hotfix or next release |
| Sev-3 | Minor defect, workaround exists | 1 business day | Next sprint | Regular release |
| Sev-4 | Cosmetic / polish / enhancement | 2 business days | Backlog, prioritized quarterly | Roadmap |

- **Quality gates:** PR template with compliance checklist for PII features; dependency vulnerability scanning; staging is pilot-like (seeded with anonymized pilot-shaped data); production deploys are gated on smoke tests and are prohibited during freeze windows except Sev-1 hotfixes.

---

## 7. Cost Model (Indicative)

**All figures in this section are indicative planning ranges, not commitments.** FX assumption: 1 USD ≈ PHP 58 (as of planning date, October 2026). Team costs assume a Philippines-based core team, fully loaded (salaries + benefits + overhead). Infrastructure assumes the canonical stack of [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) on K8s/ECS Fargate + Terraform, PostgreSQL 16, Redis, NATS JetStream, S3, Keycloak, Metabase, OpenTelemetry + Grafana.

### 7.1 Cloud Infrastructure by Phase and Network Size (monthly)

| Tier | Scale | P1 | P2 | P3 | P4 |
|---|---|---|---|---|---|
| Tier 1 — 1 campus | ≤ 1,200 students | PHP 40–70k (USD 700–1,200) | PHP 55–90k (USD 950–1,550) | PHP 60–100k (USD 1,030–1,720) | PHP 70–120k (USD 1,200–2,070) |
| Tier 2 — 5 campuses | ≤ 7,500 students | PHP 90–160k (USD 1,550–2,760) | PHP 120–200k (USD 2,070–3,450) | PHP 130–220k (USD 2,240–3,790) | PHP 150–260k (USD 2,590–4,480) |
| Tier 3 — 50 campuses | ≤ 75,000 students | – | PHP 450–750k (USD 7,760–12,930) | PHP 500–850k (USD 8,620–14,660) | PHP 600k–1.1M (USD 10,340–18,970) |

Includes: compute (Fargate tasks for NestJS services), managed PostgreSQL 16 (+ read replicas at Tier 3), Redis/BullMQ, NATS, S3 + CDN, Keycloak, Metabase, observability stack, backups, non-prod environments, and (Tier 3 / P4) DR standby. Scale steps assume deployment topologies from [04](04-technical-architecture-and-tech-stack.md).

### 7.2 Third-Party Services

| Service | Cost basis | Indicative cost |
|---|---|---|
| SMS (per [05](05-security-compliance-and-integrations.md)) | per SMS | PHP 0.50–1.00 (USD 0.009–0.017) per SMS; a 1,000-student campus in season ≈ PHP 5–10k/month |
| Payment MDR (GCash/Maya via Dragonpay/Xendit) | % + fixed | ~2.0–2.5% + PHP 10–15 per transaction; pass-through to schools or built into pricing |
| Email (SES-class) | per 1,000 emails | ≈ USD 0.10 per 1,000; < PHP 6k/month typical |
| Identity (Keycloak) | self-hosted | Infra included in 7.1; managed-IDaaS alternative would add USD 300–1,500+/mo at scale — **decision: self-hosted Keycloak** |
| BI (Metabase) | OSS self-hosted | Infra included; Metabase Pro would add ~USD 500+/mo — **decision: OSS edition initially** |
| OCR / LLM APIs (P3–P4) | per use / tokens | PHP 15–60k/month depending on migration volume and chatbot traffic; controlled by caching + budgets |
| App stores | fixed | USD 99/yr (Apple) + USD 25 once (Google) |

### 7.3 Team Cost by Phase

Assumption: blended fully-loaded **PHP 230–280k per FTE per month (USD 4.0–4.8k)**.

| Phase | FTE-months | Team cost (PHP) | Team cost (USD) |
|---|---|---|---|
| P0 (1.5 mo × 7.0) | 10.5 | 2.4–2.9M | 41–51k |
| P1 (4 mo × 10.0) | 40 | 9.2–11.2M | 159–193k |
| P2 (4.5 mo × 12.0) | 54 | 12.4–15.1M | 214–260k |
| P3 (3.5 mo × 13.5) | 47.3 | 10.9–13.2M | 187–228k |
| **Year 1 subtotal** | **151.8** | **34.9–42.5M** | **602–733k** |
| P4 (12 mo × 15.0) | 180 | 41.4–50.4M | 714–869k |

### 7.4 Total Program Estimates

| Period | Team | Cloud infra | Third-party | **Total (PHP)** | **Total (USD)** |
|---|---|---|---|---|---|
| Year 1 (P0–P3) | 34.9–42.5M | 1.2–2.5M | 0.5–1.2M | **36.6–46.2M** | **631–796k** |
| Year 2 (P4) | 41.4–50.4M | 1.8–3.2M | 1.0–2.0M | **44.2–55.6M** | **762–958k** |

Contingency guidance: carry 15–20% on Year-1 totals (Risk R-11) and review at each phase gate.

### 7.5 Cost-per-Student-per-Year Economics

Platform operating cost (infra + support share + third-party baseline), excluding product development amortization (recovered via commercial pricing, [01](01-vision-scope-and-stakeholder-analysis.md)) and payment MDR pass-through.

| Network size | Operating cost/yr | **Cost per student per year (PHP)** | **(USD)** |
|---|---|---|---|
| 1 campus / ~1,000 students | PHP 0.66–1.14M | **660–1,140** | 11–20 |
| 5 campuses / ~7,500 students | PHP 1.6–2.6M | **208–352** | 3.6–6.1 |
| 50 campuses / ~75,000 students | PHP 7.2–12.6M | **96–168** | 1.7–2.9 |

Variable add-ons per student per year: SMS PHP 40–100; LLM/OCR PHP 20–80 (from P4); payments MDR 2.0–2.5% of online collections. The 6–12x economy of scale from Tier 1 to Tier 3 is the core argument for network/diocese-level selling.

---

## 8. Risk Register

Probability/impact: H = high, M = medium, L = low. Owners are roles from Section 5.

| ID | Risk | P | I | Mitigation | Owner |
|---|---|---|---|---|---|
| R-01 | **DepEd grading domain complexity** (weights, transmutation, honors, exceptions) proves harder than estimated and slips P2 | M | H | Embedded BA/domain expert; grading engine behind config not code; Q1-window acceptance test (P2-2) with pilot registrar parity sign-off; start DepEd issuance analysis in P0 | BA |
| R-02 | **Teacher adoption/resistance** — attendance and grading seen as surveillance or extra work | M | H | 3-hour practical training (Section 9), < 90-sec attendance flow (P2-1), champion model, adopt metrics with intervention thresholds, principal sponsor | Change Lead |
| R-03 | **Data migration from Excel/legacy** fails on dirty data (duplicate LRNs, inconsistent names, broken histories) | H | M | Wave model (4.5), quarantine queues, 3 trial migrations, OCR with human review, cut-over checklist + rollback (Section 10) | BA / QA |
| R-04 | **Campus internet reliability** disrupts daily operations | M | M | Low-bandwidth mobile-first flows, offline-tolerant attendance (P4-3), SMS fallback notifications, status page comms | Tech Lead |
| R-05 | **Scope creep** — especially LMS expectations and finance edge cases | H | M | Feature catalog is the contract ([03](03-feature-catalog-and-modules.md)); parking-lot register reviewed at quarterly planning; phase exit criteria are fixed; flags enable later delivery without slips | PM |
| R-06 | **Payment integration delays** (merchant KYC, gateway approvals) push M9 GA past first due dates | M | M | Start merchant onboarding in P1; sandbox spike in P0; over-the-counter recording GA first so cashiers never block; digital channels GA by July | Tech Lead |
| R-07 | **Catholic module data-sensitivity mishandling** damages diocese trust | L | H | Hard toggle-off segregation (P3-1 audit test), field-level access review per [05](05-security-compliance-and-integrations.md), FFC in design reviews, no analytics on faith data without explicit consent | PM / Compliance |
| R-08 | **Key-person dependency** (domain knowledge concentrated in 1–2 people) | M | M | Pairing rotation, ADRs and runbooks mandatory, BA shadowed by second analyst from P2, no single-owner modules | Tech Lead |
| R-09 | **Regulatory changes** — DepEd form or grading revisions mid-year | M | M | Forms rendered from versioned templates; form-definition config per SY; monitoring DepEd issuances as a standing BA duty; parity tests re-run on template change | BA |
| R-10 | **Pilot campus availability** — school priorities (real ones: enrollment, inspections) outweigh pilot duties | M | M | MOA with named champions and honoraria; ask for small time-boxed commitments; dual-track UAT (scripted + observational); never schedule asks in freeze weeks | PM |
| R-11 | **Budget overrun** (infra growth, LLM costs, extended phases) | M | M | Phase-gate reviews with cost vs Section 7 model; 15–20% contingency; infra budgets + alerts per environment; monthly finance review from P1 | PM |
| R-12 | **Timeline compression before SY** — pressure to cut P2 scope or testing to hit June | M | H | The calendar is planned-in, not fought (Section 1.2); attendance GA before SY opening is protected; scope-cut order pre-agreed (LMS polish → payments cohorts → scheduler edge cases); drill-based go/no-go (P1-1, P2-2) so pressure meets evidence | PM |

Escalation: any risk turning H/H is escalated to the steering committee within 5 business days with a written response plan.

---

## 9. Change Management & Training

Technology adoption is the pilot's real test — the training model is role-based, practical, and reinforced by campus champions.

### 9.1 Role-Based Training Tracks

| Track | Audience | Duration | Format | Content focus | Certification |
|---|---|---|---|---|---|
| Registrar track | Registrar + assistants | 2 days hands-on | Live, pilot-data sandbox | Admissions pipeline, enrollment, SF suite, import/quarantine, cut-over tasks | Scenario-based assessment |
| **Faculty track** | All teachers | **3-hour practical** | Live + guided self-serve | Attendance in < 90 s, grade encoding with weights, LMS-lite basics, where to get help | Attendance + first real submission |
| Admin track | Campus Admin, Principal/Dean | 1 day | Live | Campus setup, dashboards, user management, approval flows | Walkthrough sign-off |
| Finance track | Accounting/Cashier | 1 day | Live | Fee assessment, SOA, cashier recording, payment reconciliation | Reconciliation drill |
| FFC track | Faith Formation Coordinator | Half day | Live (Catholic pilot only) | Formation calendar, records, privacy boundaries | Toggle-audit walkthrough |
| Parent/Student track | Guardians, students | Self-serve + orientation | Video + quick cards (EN/Filipino) | Portal login, announcements, payments, consent management | Activation (first login) |

### 9.2 Super-User / Champion Model

- **2 champions per campus** (typically  registrar staff + senior teacher), selected by school leadership, given early access one sprint ahead, direct channel to the team, and recognition in the MOA.
- Champions run first-line questions, validate UAT scenarios, and co-deliver the faculty track; monthly champion calls feed the parking-lot register.
- Champion coverage is a graduation criterion (Section 4.4).

### 9.3 Enablement Assets

- **Quick-reference cards** per role per workflow (enrollment day, attendance, grade submission, cut-over) — laminated and PDF, English + Filipino.
- **Help center + chatbot from P2** (rules-based FAQ bot v1 in P3; LLM chatbot in P4), embedded in portals.
- In-product guided tours on first use of each major workflow; release notes in plain language per sprint review.

### 9.4 Adoption Metrics & Intervention Thresholds

| Metric | Target | Intervention threshold | Intervention |
|---|---|---|---|
| Faculty weekly active usage | ≥ 85% | < 80% by week 4 of a term | Champion 1:1 sessions; principal visibility report |
| Attendance captured by 8:30 AM | ≥ 80% of sections | < 70% in any 2-week window | Morning SMS reminder + section-level report to principal |
| Grading on-time submission | ≥ 95% | < 90% at quarter midpoint | On-site/remote support days during submission window |
| Parent portal activation | ≥ 60% | < 40% after 1st quarter | Orientation push at parent-assembly dates; SMS-led activation |
| Support tickets per 100 users/month | ≤ 10 | > 15 for 2 consecutive months | Root-cause review; targeted retraining or UX fix |
| Feature adoption of new release (30 days) | ≥ 50% of eligible users | < 30% | Review discoverability; champion demo at assembly |

---

## 10. Migration Strategy

Migration is a first-class workstream: Philippine schools run on Excel masterlists, DepEd LIS exports and paper histories, and a failed migration is the fastest way to lose a campus.

### 10.1 Source Inventory (typical)

| Source | Typical format | Notes |
|---|---|---|
| Enrollment masterlists | Excel/CSV (often SF1-derived) | Primary Wave-1 source; formats vary per campus |
| DepEd LIS export | CSV/xls (where school uses LIS) | Best-quality core fields (LRN, names, DOB) |
| Student permanent records | **Form 137 scans** (PDF/JPG) | OCR pipeline with human review (P0 spike → GA P4) |
| Report cards | SF9 paper/scans, prior SIS exports | Historical grades for Wave 2 |
| Legacy SIS (if any) | Vendor export | Contract export early; some vendors charge or stall — start in P0 |
| Finance records | Excel ledgers, cashier logs | Wave 3; requires accounting sign-off |
| Faculty/staff records | Excel 201-file extracts | Simplified set for M10 (P3) |

### 10.2 Mapping & Validation Rules

- Field-level mapping document per source per campus (BA-owned), version-controlled with the import templates.
- Validation rules: PSA-style name normalization, birthdate format enforcement, LRN presence + duplicate detection, gender/level/strand enum checks, guardian–student link integrity, term/AY consistency.
- Reconciliation: record counts in = loaded + quarantined; 5% random sample manual verification per wave; finance balances must tie to the campus's own trial balance to the peso before Wave-3 sign-off.
- Errors go to a **quarantine queue** with human-fix workflows — imports never fail silently and never auto-guess.

### 10.3 OCR-Assisted Historical Import

Pipeline: S3 upload → OCR extraction → confidence scoring → human-in-the-loop review UI (side-by-side image vs extracted fields) → staged load → parity check. Records below the confidence threshold (default 85%) always require human confirmation; reviewer actions feed back into extraction tuning. Scope is bounded by Wave-2 priorities (recent 2 years first, older archives on demand).

### 10.4 Trial Migrations

Minimum **three full trial cycles per campus** before cut-over: T1 validates mapping on a real extract (data understanding); T2 runs full volume for performance and quarantine-rate validation (targets: quarantine ≤ 2%, duration < 1 school day); T3 is the dress rehearsal executing the complete cut-over checklist including SF1 regeneration comparison. Each trial ends with a written reconciliation report.

### 10.5 Cut-over Checklist (per campus)

1. Legacy edit freeze announced (typically a long weekend before enrollment peak).
2. Final delta extract from legacy sources.
3. Wave-1 load + automated reconciliation.
4. 5% sample verification by registrar; SF1 regenerated for sample and compared to legacy output.
5. Wave-3 finance opening balances tied to trial balance (accounting sign-off).
6. Portal credentials issued (students/guardians/staff); MFA enforced for staff.
7. Champions complete champion checklist; support tiering activated (Section 11).
8. Legacy system kept **read-only** for at least one full term as reference.
9. Go/no-go meeting with campus leadership; rollback decision point pre-agreed.

### 10.6 Rollback Plan

- Dual-run design: AASS live while legacy remains read-only reference for a full term — the fallback for records is always retrievable.
- If a Sev-1-class data defect is found within the decision window (first 3 school days post-cut): freeze AASS writes, restore last validated dataset, re-run corrected delta within 24 hours; campus reverts to manual/legacy workflow with champion support for the interim.
- Every rollback concludes with a written post-mortem and a revised T3 checklist before the next attempt; a campus that has rolled back restarts at T2.

---

## 11. Support & SLAs (Post-Launch)

### 11.1 Tiered Support Model

| Tier | Who | Handles | Escalates to |
|---|---|---|---|
| T0 | Campus champions | How-to questions, first-line triage, known-issue workarounds | T1 same day |
| T1 | Network Super Admin (+ help center/chatbot) | Account/access issues, configuration, data-entry corrections | T2 |
| T2 | AASS support (post-GA: 2–4 FTE incl. on-call rotation) | Defects, integration issues, data anomalies, guided fixes | T3 |
| T3 | Engineering on-call | Sev-1/Sev-2 incidents, hotfixes, infra events | — |

### 11.2 Severity Matrix

| Severity | Examples | Response | Resolution target | Comms |
|---|---|---|---|---|
| Sev-1 | Multi-campus outage; enrollment-day or grade-submission-day failure; data loss risk | 30 min, 24/7 | Workaround < 4 h; fix < 24 h | Status page + direct notice ≤ 30 min; updates hourly |
| Sev-2 | Single-campus major function degraded in active season; payment posting failures | 2 business hrs | 1 business day | Status page + notice ≤ 2 h; updates 4-hourly |
| Sev-3 | Non-blocking defects with workarounds | 1 business day | 5 business days | Ticket updates |
| Sev-4 | Cosmetic issues, enhancement requests | 2 business days | Roadmap | Ticket updates |

Seasonal adjustment: during enrollment peak and grade-submission windows, Sev-2 response tightens to 1 hour and an on-call engineer is pre-assigned.

### 11.3 Maintenance Windows & Status

- **Maintenance window:** Saturdays 22:00–Sunday 04:00 PHT.
- **Freeze periods (no non-emergency maintenance or releases):** enrollment peak (March–May), SY opening + first 2 weeks, quarter/semester-end grade submission windows, graduation period, and campus-notified exam weeks. Only Sev-1 hotfixes proceed during freeze.
- **Public status page** with per-component status and incident history; tenant-level status embedded in admin portals; planned-maintenance notices ≥ 5 business days ahead.

---

## 12. Post-P4 Horizon (Ideas Backlog — Not Committed)

The items below are explicitly **ideas, not commitments**; none is promised in any phase gate. They are re-evaluated at annual planning against demand evidence from pilots and the commercial model ([01](01-vision-scope-and-stakeholder-analysis.md)).

| Idea | Description | Why it might matter |
|---|---|---|
| Full HRIS/payroll | PH payroll with BIR/SSS/PhilHealth/Pag-IBIG filings, 201-file workflows, benefits | Completes M10; strong retention lever for school employers |
| Procurement/inventory/canteen | School store, uniforms, canteen POS integration, asset inventory | Natural M15 extension; small but recurring revenue lines |
| Multi-country compliance packs | Localization packs for other SEA markets (forms, calendars, ID standards) | Leverages the multi-tenant, level-type-driven engine beyond PH |
| Parent marketplace | Curated uniforms, books, transport, insurance with school approval flows | Ecosystem play; requires trust and RA 10173 care |
| AI academic advising | College-program guidance for SHS students, career-pathing, intervention recommendations | Deepens the M14 AI story; needs P4 model maturity |
| National expansion programs | DepEd-wide partnerships, diocese-level framework agreements | Commercial scale path per [01](01-vision-scope-and-stakeholder-analysis.md) |
| White-label diocese portals | Branded network portals for large diocese/corporation tenants | Fits M1 hierarchy; premium tier candidate |
| Alumni engagement suite | Deeper alumni CRM, giving/campaigns beyond M15-lite | Long-tail community value |

---

## 13. Decision Log

| Date | Decision | Rationale | Decided by |
|---|---|---|---|
| 2026-10-09 | **Philippines-first compliance** — DepEd/CHED/RA 10173 are designed in from P0 before any other market | Largest addressable segment for the founding team; compliance-native product is the moat; localization packs for other markets deferred to horizon | Planning session |
| 2026-10-09 | **Cloud SaaS, multi-tenant** (Organization → Campus hierarchy with PostgreSQL 16 RLS) — no per-campus installs | One codebase, cheaper operations at every tier (Section 7.5 economics), instant cross-campus improvements; RLS spike de-risks isolation in P0 | Planning session |
| 2026-10-09 | **Modular monolith** (NestJS) over microservices for P1–P3 | Small team, tightly coupled school domain, operational simplicity; module boundaries preserve future extraction if scale demands it | Planning session |
| 2026-10-09 | **TypeScript full-stack** (Next.js + NestJS) | Shared types/schemas across UI and API, large PH hiring pool, faster iteration for a domain-heavy product | Planning session |
| 2026-10-09 | **Comprehensive toggleable Faith Formation module (M11)** with hard per-campus data segregation | Catholic schools are a major PH segment; the toggle lets mixed networks (Catholic + non-Catholic) run one platform; validated on both pilot types in P3 (P3-1) | Planning session |
| 2026-10-09 | **DepEd-forms-native as the flagship differentiator** (SF1/SF2/SF5/SF6/SF9/SF10 generated from live data, EBEIS/LIS-aligned) | Registrars' single biggest pain is forms and reports; a system that prints correct SF9 on day one wins the demo and the renewal | Planning session |
| 2026-10-09 | **AI in P3/P4, not P1** | AI needs clean, trusted production data and domain-correct foundations first; early-warning and optimizers are credible only after two grading periods of real usage | Planning session |
| 2026-10-09 | **Pilot-first rollout** — one Basic Ed campus + one college unit (one Catholic, one non-Catholic) before any network expansion | Validates the level-type-driven engine and the Catholic toggle in production; keeps early failure cheap; graduation criteria (Section 4.4) gate scale-out | Planning session |

---

*End of document. Changes to phase scope, gates, or the decision log require steering-committee approval and an update to this file.*
