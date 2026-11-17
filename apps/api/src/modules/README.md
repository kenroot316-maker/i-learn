# AASS API — Module Map

NestJS modular monolith. Each directory is a bounded context with published
contracts (docs/04 §4). IDs match docs/03-feature-catalog-and-modules.md; phases
match docs/06-roadmap-phases-and-delivery-plan.md.

| Module | Directory | Status | Phase |
|--------|-----------|--------|-------|
| M1 Tenancy & Organization Management | `modules/tenancy` | **Slice implemented** (org/campus CRUD, feature flags) | P1 |
| M2 Identity, Access & RBAC | `modules/auth` | **Slice implemented** (JWT + RolesGuard; Keycloak OIDC + MFA replaces credential check in P1) | P1 |
| M3 Student Information System | `modules/students` | **Slice implemented** (RLS-scoped list/create — the tenant-isolation reference implementation) | P1 |
| M4 Admissions & Registrar | `modules/admissions` | **Slice implemented** (public intake portal `/v1/admissions/public/*` — no-auth, header-token credentials; registrar review desk `/v1/admissions/*` — windows, queue, decision + Person/Student provisioning, campus-code rotate) | P1 |
| M5 Academic Management | `modules/academic` | Planned — level-type-driven engine (JHS/SHS/College) | P2 |
| M6 Attendance | `modules/attendance` | Planned — emits `aass.attendance.*` events | P2 |
| M7 Grading & Assessment | `modules/grading` | Planned — WW/PT/QA + college terms, grade ledger | P2 |
| M8 LMS-lite | `modules/lms` | Planned | P3 |
| M9 Finance & Billing | `modules/finance` | Planned — assessment, GCash/Maya/Dragonpay, OR ledger | P2 |
| M10 HR & Faculty | `modules/hr` | Planned — PRC/LET credentials, teaching loads | P3 |
| M11 Faith Formation (toggle) | `modules/formation` | Planned — **campus-gated by `faithFormationEnabled`**; sacramental records are field-encrypted (docs/05 §7) | P3 |
| M12 Communication & Portals | `modules/comms` | Planned — BullMQ fan-out to SMS/email | P1 (portals) / P2 (channels) |
| M13 Compliance & Reporting | `modules/compliance` | Planned — SF form generation workers | P1 (SF1) / P2 (rest) |
| M14 Analytics, BI & AI | `modules/analytics` | Planned — rules-based early warning first | P3 |

Common infrastructure lives in `src/common` (PrismaService, tenant context via
AsyncLocalStorage, `withTenant()` RLS helper).
