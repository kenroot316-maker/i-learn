# AASS — Automated Advance School System
## Enterprise Planning Documentation Package · v1.0 Draft · 2026-10-09

AASS is a **cloud-based, multi-tenant SaaS platform** for Philippine educational institutions — covering **Junior High School (G7–10), Senior High School (G11–12, DepEd strands), and College (CHED programs)** under one multi-campus network. It serves **Catholic and non-Catholic schools on one platform**: the comprehensive Faith Formation module is a per-campus toggle, not a separate product. The system is designed so every academic standard workflow — admissions, enrollment, scheduling, grading, attendance, billing, compliance — feels **smart, fast, and efficient** at every level, from the network Super Admin down to the student and parent.

---

## Document Index

| # | Document | What it answers | Audience |
|---|----------|-----------------|----------|
| 01 | [Vision, Scope & Stakeholder Analysis](01-vision-scope-and-stakeholder-analysis.md) | Why build it, what's in/out of scope, who uses it, success KPIs | Executives, sponsors, product |
| 02 | [Business Process Blueprints](02-business-process-blueprints.md) | How every core workflow works end-to-end (AS-IS vs TO-BE, 12 processes with diagrams) | Domain experts, BA, QA |
| 03 | [Feature Catalog & Module Specifications](03-feature-catalog-and-modules.md) | All 15 modules (M1–M15), 174 prioritized features, user stories, data entities | Product, engineering, estimation |
| 04 | [Technical Architecture & Technology Stack](04-technical-architecture-and-tech-stack.md) | How it's built: multi-tenancy, data model, full stack with rationale, ADRs | Engineering leadership, architects |
| 05 | [Security, Compliance & Integration Specifications](05-security-compliance-and-integrations.md) | RA 10173 privacy, Catholic data ethics, DepEd/CHED/PAASCU, payment & messaging integrations | Security, compliance, DPO, integrations |
| 06 | [Roadmap, Phases & Delivery Plan](06-roadmap-phases-and-delivery-plan.md) | When and by whom: phases P0–P4, pilot strategy, team, costs, risks, migration | PMO, sponsors, delivery team |

**Suggested reading order:** 01 → 06 (the business path) · 01 → 02 → 03 (the product path) · 03 → 04 → 05 (the engineering path).

---

## Key Facts

| Dimension | Decision |
|---|---|
| Market & compliance | Philippines — DepEd (SF1/SF2/SF5/SF6/SF9/SF10, EBEIS/LIS), CHED, PAASCU, RA 10173 |
| Deployment | Cloud SaaS, multi-tenant (Organization → Campus → Academic Year → Term) |
| Levels | JHS, SHS (STEM/ABM/HUMSS/GAS/TVL), College — one level-type-driven academic engine |
| Catholic integration | Comprehensive Faith Formation module (sacramental records, retreats, service hours, formation reports) — toggleable per campus; non-Catholic schools simply disable it |
| Modules | 15 canonical modules M1–M15 (see doc 03) |
| Roles | 11 canonical roles: Super Admin, Campus Admin, Registrar, Principal, Dean, Faculty, Student, Parent/Guardian, Accounting/Cashier, FFC, HR Officer |
| Core stack | Next.js/TypeScript · NestJS modular monolith · PostgreSQL 16 RLS multi-tenancy · Redis/BullMQ · NATS · Keycloak SSO+MFA · K8s/ECS + Terraform · Metabase BI |
| AI/smart features | Early-warning at-risk students, AI sectioning & scheduling optimizer, OCR enrollment documents, auto-generated DepEd forms, parent FAQ chatbot (P2–P4) |
| Payments | GCash, Maya, Dragonpay/Xendit, over-the-counter cashier — auto OR issuance & reconciliation |
| Delivery | P0 Design (wks 1–6) → P1 Foundation (mo 2–5) → P2 Academic Core (mo 5–9) → P3 Formation & Intelligence (mo 9–12) → P4 Scale & AI (year 2) |

---

## The Signature Differentiators

1. **One engine, three levels.** Basic Ed (grades, quarters, WW-PT-QA transmutation) and College (programs, semesters, units, GWA) run on a single academic engine whose behavior is driven by level type — no forks, no parallel systems.
2. **Compliance is generated, not typed.** Official DepEd forms (SF9 report card, SF10 permanent record, SF1/SF2/SF5/SF6) are produced from live data with template versioning — a registrar's multi-day ordeal becomes minutes.
3. **Configurable, not forked, for faith formation.** Catholic schools get a full spiritual-formation suite under strict data-ethics controls; non-Catholic schools flip one toggle. One codebase serves both.
4. **Built backwards from the Philippine school calendar.** Foundation lands before enrollment season (March–May); Academic Core lands before first-quarter grade submission — the pilot campus runs *on* AASS, not around it.

---

## Status & Next Steps

**Status:** Planning complete at v1.0 draft. All six documents are internally consistent on module IDs, roles, phases, stack, and compliance terminology.

**Recommended next steps:**
1. **Review & validate** docs 01 and 02 with real stakeholders (a registrar, a principal, an accountant) — the processes are the contract.
2. **Approve the phase scope** in doc 06, especially the P1 exit criteria and pilot campus selection criteria.
3. **Scaffold the project** — upon approval, create the monorepo (NestJS backend, Next.js frontend, infrastructure-as-code) following the architecture in doc 04.
4. **Begin Phase 0** — UX design system, final data model, compliance gap analysis, and pilot campus recruitment.


## Current implementation security runbooks

For the current I-LEARN implementation, see [Sacramental data security and controlled migration](security/SACRAMENTAL-DATA-SECURITY.md) and the [Sacramental records production release runbook](security/SACRAMENTAL-PRODUCTION-RELEASE-RUNBOOK.md). These documents distinguish implemented safeguards from production approvals that are still outstanding.
