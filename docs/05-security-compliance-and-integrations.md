# AASS — Security, Compliance & Integration Specifications

**Document:** 05 of 06 — Planning Documentation Package
**Product:** AASS (Automated Advance School System) — cloud-based, multi-tenant SaaS for Philippine basic education (K-12) and higher education (College), serving Catholic and non-Catholic schools on one platform
**Status:** Planning / Pre-implementation (P0 Discovery & Design)
**Owners:** Security Engineering, Data Privacy Office (to be designated), Integrations Team

## Purpose

This document defines the security architecture, data privacy and Catholic data ethics program, government and accreditation compliance capabilities, external integration specifications, and resilience targets for AASS. It translates the module catalog and technical architecture of the shared decision contract into concrete, verifiable controls: how users authenticate and are authorized across the Organization → Campus → Academic Year → Term hierarchy, how sensitive data — including minors' records and toggleable sacramental records — is protected and lawfully processed under RA 10173, how grades and financial records are kept immutable and auditable, how AASS produces DepEd/CHED/PAASCU outputs, and how payments, messaging, government systems, and ecosystem tools are integrated under a governed, PCI-DSS-scoped model. Every control is mapped to an implementing module (M1–M15) and a delivery phase so that compliance is planned, not retrofitted.

**Cross-references:** [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [02-business-process-blueprints.md](02-business-process-blueprints.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)

## Table of Contents

- **PART A — Security Architecture**
  - 1. Identity & Access Management
  - 2. Authorization Model (RBAC, Scoping, Segregation of Duties)
  - 3. Data Protection
  - 4. Application Security
  - 5. Audit & Monitoring
- **PART B — Data Privacy & Catholic Data Ethics**
  - 6. RA 10173 (Data Privacy Act of 2012) Compliance Program
  - 7. Catholic Data Ethics Charter
  - 8. Academic & Financial Data Integrity
- **PART C — Government & Accreditation Compliance**
  - 9. DepEd Integration
  - 10. CHED & Accreditation
- **PART D — Integration Specifications**
  - 11. Payment Gateways
  - 12. Messaging (SMS, Email, Push)
  - 13. Government System Exchange Patterns
  - 14. Ecosystem Integrations
  - 15. Integration Governance
- **PART E — Resilience**
  - 16. Backup & Disaster Recovery
- **Compliance Checklist Summary**

---

# PART A — SECURITY ARCHITECTURE

## 1. Identity & Access Management

AASS uses **Keycloak as the central identity provider**, deployed **realm-per-organization** (M1/M2, per the architecture baseline in [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)). Authentication is OIDC/OAuth 2.1 everywhere; there are no parallel, product-local password stores.

### 1.1 OIDC flows by client type

| Client type | Flow | Notes |
|---|---|---|
| Next.js web portal (student/parent/faculty/admin) | Authorization Code + PKCE | BFF-style token handling; access tokens held server-side where feasible; httpOnly, Secure, SameSite=Lax session cookies |
| Mobile apps (P4) | Authorization Code + PKCE | System browser / Custom Tab only (no webview); refresh-token rotation with reuse detection |
| Server-to-service (internal modules, batch jobs) | Client Credentials grant | Confidential clients in Keycloak; short-lived tokens; no shared static tokens |
| Third-party integrations (outbound webhooks inbound consumers) | Client Credentials or signed webhooks | Covered in Section 14; no implicit flow, no ROPC grant anywhere |

```mermaid
sequenceDiagram
    participant U as User (Browser/Mobile)
    participant W as AASS Client (Next.js / Mobile)
    participant K as Keycloak (Organization Realm)
    participant A as NestJS API (/v1)
    U->>W: Open protected route
    W->>K: Auth request (code + PKCE, scope: openid profile aass)
    K->>U: Login page + MFA challenge (per role policy, Sec. 1.3)
    U->>K: Credentials + second factor
    K->>W: Redirect with authorization code
    W->>K: Token exchange (code + code_verifier)
    K-->>W: ID token + access token (JWT: org, campus, role claims) + refresh token
    W->>A: API call with Bearer access token
    A->>A: Verify signature/aud, resolve permissions, set campus-scoped query + Postgres RLS context
    A-->>W: Response
    W->>K: Refresh with rotation when access token expires
```

### 1.2 Realm-per-organization model

- **One Keycloak realm per Organization** (school network, diocese, corporation). Campuses are *not* separate realms; campus separation is enforced by authorization scoping and Postgres RLS (Section 2.4), not by realm proliferation.
- Benefits: per-organization user isolation, independent password/MFA/brute-force policy, custom branding and terms per client, and clean data residency boundaries for future regional deployments.
- Realms are provisioned, configured, and versioned by the **Tenancy provisioning service (M1)** through the Keycloak Admin API — realm creation is part of organization onboarding, with a golden realm template (IaC-managed) so policy drift between tenants is impossible.
- Realm count is a managed capacity concern: the platform expects thousands of organizations long-term; a realm-sharding and import/export strategy is validated in P1 load tests (see [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md), P1 exit criteria).

### 1.3 MFA enforcement policy matrix

| Role (canonical) | MFA policy | Allowed second factors | Rationale |
|---|---|---|---|
| Super Admin (network) | **Mandatory** — always | WebAuthn (preferred), TOTP | Network-wide administrative power |
| Campus Admin | **Mandatory** — always | WebAuthn, TOTP | Full campus configuration authority |
| Registrar | **Mandatory** — always | WebAuthn, TOTP | Bulk PII access, official records |
| Principal / Dean | **Mandatory** — always | WebAuthn, TOTP | Grade-lock and override authority |
| Accounting/Cashier | **Mandatory** — always | WebAuthn, TOTP | Money movement, OR series |
| HR Officer | **Mandatory** — always | WebAuthn, TOTP | Payroll and personnel PII |
| Faith Formation Coordinator (FFC) | **Mandatory** — always | WebAuthn, TOTP | Sacramental/formation data (M11) |
| Faculty | **Encouraged → mandatory** by P3 for grade-approving faculty; opt-in otherwise | TOTP, email OTP | Grade write access; ramp via onboarding campaign |
| Student | Optional (age-appropriate) | TOTP, email OTP | Minors' usability; portal read-mostly |
| Parent/Guardian | Opt-in, strongly encouraged | SMS OTP, TOTP | Financial actions (enrollment, fees) |

Policy is enforced at the realm level via Keycloak authentication flows bound to role conditions, so enforcement survives local customization. Step-up authentication (re-authentication or MFA challenge) is required for sensitive operations: grade-lock override, fee waiver above threshold, role grants, sacramental record export, and refund approval.

### 1.4 Password and credential policy

- Minimum length 12 characters; strength metered (zxcvbn score ≥ 3); checked against a known-breach denylist using k-anonymity range queries (no plaintext password leaves the realm).
- No forced periodic rotation (NIST SP 800-63B guidance); forced reset on compromise indicators, admin reset, or MFA factor changes.
- Brute-force protection: escalating lockout (5 failures → 15 min, repeated failures → admin review), CAPTCHA at threshold, and alerting into SIEM (Section 5.4).
- Recovery is identity-verified: self-service via verified email/SMS with rate limits; registrar-assisted identity verification for students/parents per campus policy, fully audited.

### 1.5 Session lifecycle

| Parameter | Web | Mobile |
|---|---|---|
| Access token TTL | 10 minutes | 10 minutes |
| Refresh token | Rotating on every use; reuse detection kills the session family | Rotating; 30-day "remember device" with re-PIN |
| SSO session idle / max | 30 min / 12 h | 30 days max with device binding |
| Concurrent sessions | Limited per role (e.g., cashier: 1 active) | Per role |
| Logout | Front-channel + back-channel logout to all clients | Token revocation |

Sessions and refresh tokens are revoked automatically upon role change, campus transfer, deactivation, or termination — triggered by an M2 event consumed over NATS JetStream (Section 14.4).

### 1.6 Directory sync and just-in-time provisioning

- **SCIM 2.0-style provisioning / directory sync** with **Google Workspace** and **Microsoft 365**: staff accounts, org-unit membership, and status changes (hire/transfer/exit) flow into Keycloak. De-provisioning in the source of truth (HR module M10 status change → directory → Keycloak) is the authoritative kill switch for access.
- **Just-in-time (JIT) provisioning** for federated staff logins: first login creates the Keycloak user with roles *staged but not granted* until an M2 administrator (or automated HR-driven rule) maps them — no silent privilege acquisition.
- Student/parent identities are provisioned from SIS/Admissions (M3/M4), never self-registered; parents are linked to students via verified guardian relationships.

### 1.7 Service accounts and API keys

- Machine identities are Keycloak **confidential clients** (client credentials) with least-privilege client scopes — never shared human accounts.
- Long-lived **API keys** exist only for legacy partner compatibility: they are tenant-scoped, stored hashed, prefix-identifiable (`aass_live_…`), rate-limited, rotation-scheduled (90 days), and revocable per key without affecting siblings.
- All service-account usage is attributed in audit logs to the owning integration and installation ticket.

---

## 2. Authorization Model (RBAC, Scoping, Segregation of Duties)

### 2.1 Roles and scopes

AASS implements RBAC over the **11 canonical roles** with three scope levels. A user's effective permission is the intersection of *role grants × scope × campus context*.

| Scope level | Meaning | Example |
|---|---|---|
| **Network** | All campuses of the organization | Super Admin sees consolidated BI (M14) |
| **Campus** | One campus only | Registrar of Campus A cannot read Campus B students |
| **Own-data** | Records where the user is subject, teacher-of, or verified guardian-of | Student sees own grades; Parent sees own children only |

### 2.2 Permission catalog structure

Permissions follow `resource:action` with scope implied by role assignment, e.g. `grades:write`, `grades:approve`, `grades:lock-override`, `sacramental:read`, `finance:waive`, `finance:refund:approve`, `rbac:grant`. The catalog is a versioned artifact in M2 (seeded in code, manageable per tenant within guardrails) and drives:

- NestJS route guards and service-layer `@RequirePermission` checks;
- UI conditional rendering (a hidden action is also a denied API action — never the reverse);
- Postgres RLS policy parameters (Section 2.4);
- The permission report the DPO and auditors use as evidence (Section 6.6).

Illustrative catalog slice:

| Module | Representative permissions | Default holders |
|---|---|---|
| M3 SIS | `student:read`, `student:write`, `student:export` | Registrar, Campus Admin |
| M7 Grading | `grades:write`, `grades:approve`, `grades:lock-override`, `grades:read` | Faculty (write), Principal/Dean (approve/override) |
| M9 Finance | `assessment:configure`, `payment:post`, `waive:create`, `waive:approve`, `refund:create`, `refund:approve` | Accounting/Cashier, Campus Admin (approve) |
| M11 Faith Formation | `sacramental:read`, `sacramental:write`, `sacramental:export`, `formation:report:write` | FFC, designated clergy only (Charter, Section 7) |
| M2 RBAC | `rbac:grant`, `rbac:revoke`, `rbac:catalog:manage` | Super Admin, Campus Admin (campus-limited) |

### 2.3 Delegation patterns

Delegation is **explicit, time-boxed, and audited** — never implicit role copying:

- **Grade-lock override delegation:** a Principal may delegate `grades:lock-override` for a *specific term and grade level* to an Academic Coordinator for a defined window (e.g., correction period), auto-expiring at window end; every use still requires a reason code and posts to the audit ledger (Section 5.2).
- **Cashier delegation:** a Campus Admin may temporarily grant `payment:post` during peak enrollment; SoD rules still apply (Section 2.5).
- Delegations are first-class records (delegator, delegate, permission, scope, window, reason) and are revoked automatically; the delegate acts under their own identity, never the delegator's.

### 2.4 Campus scoping enforced at two layers (defense-in-depth)

1. **Application layer (NestJS):** every query is built through a tenancy-aware repository that injects `organization_id` and `campus_id` from the JWT/session context; a missing context is an exception, not a full-table scan. Integration tests fail the build on any repository escape hatch.
2. **Database layer (PostgreSQL 16 RLS):** policies key on session variables (`app.current_org`, `app.current_campus`, `app.current_user`) set per connection/request from validated claims. Super-users and the migration role bypass RLS explicitly and are tracked. RLS is the backstop even if an application bug produces an unscoped query.

Result: cross-campus data leakage requires simultaneous failure of the application scoping, the RLS policy, and the test suite — the single-tenant-per-connection model in [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) is thereby verifiable, not aspirational.

### 2.5 Segregation-of-duties (SoD) rules

| # | Rule | Enforcement |
|---|---|---|
| SoD-1 | **Grade encoder ≠ grade approver**: a user holding `grades:write` cannot hold `grades:approve` for the same section/term | Hard block in role grant + workflow check |
| SoD-2 | **Assessment configuration ≠ payment posting**: `assessment:configure` and `payment:post` cannot both be held campus-wide | Hard block in role grant |
| SoD-3 | **Refund creator ≠ refund approver** | Workflow requires distinct users |
| SoD-4 | **No self-service privilege grant**: `rbac:grant` cannot target the actor's own account | Hard block + audit alert |
| SoD-5 | **Waivers above campus threshold require dual approval** (creator + Campus Admin) | Workflow with step-up auth |
| SoD-6 | **Sacramental data is FFC/clergy-only**; administrators receive existence metadata only (Charter, Section 7) | Deny-by-default RLS + field-level encryption keys (Section 3.2) |

SoD conflicts are evaluated at grant time by the M2 rule engine and continuously via a nightly reconciliation job that reports existing violations to Super Admins and the DPO.

---

## 3. Data Protection

### 3.1 Encryption at rest and in transit

- **At rest:** AES-256 on all stores — PostgreSQL (volume + database-level), Redis (encrypted at rest), S3-compatible object storage (SSE with KMS-managed keys), and all backups (Section 16). KMS-managed customer master keys with per-environment separation; key rotation scheduled; deletion of an organization triggers crypto-shredding of tenant-scoped data keys in addition to logical purge.
- **In transit:** TLS 1.2+ (1.3 preferred) on all public endpoints; HSTS; internal service-to-service traffic on private networks with mTLS planned for P4; webhook receivers enforce TLS with certificate validation (no `verify=false` anywhere, enforced by lint rule).
- **Field-level encryption** (envelope encryption) for the highest-sensitivity classes: **sacramental records (M11)**, selected SIS fields (government IDs, health notes), and staff bank/payroll details. Field keys are scoped so that decryption requires both the KMS key grant *and* an authorization context — sacramental field keys are further restricted to the FFC/clergy context (Section 7).

### 3.2 Tokenization of payment data

- **AASS never stores PANs, CVVs, or gateway wallet credentials.** Payments use the gateway's hosted checkout / tokenized customer profiles (Section 11); AASS persists only gateway tokens, last-4 digits, brand, and expiry display metadata.
- Recurring/instalment billing uses gateway token charges; card data never transits AASS servers. This keeps AASS in **PCI-DSS SAQ-A** posture (Section 11.7).

### 3.3 PII inventory (data element × sensitivity × retention × access)

This inventory is the working input to the NPC registration record (Section 6.4) and is maintained by the DPO in the processing register.

| Data element | Module | RA 10173 category | Sensitivity | Retention | Primary access |
|---|---|---|---|---|---|
| Student demographics (name, DOB, address, LRN) | M3/M4 | Personal information | High | Permanent (permanent record) | Registrar, Campus Admin, Faculty (assigned) |
| Government IDs (PSA birth cert no., etc.) | M3/M13 | Sensitive personal information | High | Permanent | Registrar only |
| Health / medical notes | M3 | Sensitive personal information | High | 1 yr after exit unless consented | Registrar, Nurse role (planned M15) |
| Grades / SF9 / SF10 equivalents | M7/M13 | Personal information | High | Permanent | Faculty (assigned), Registrar, Principal/Dean |
| Attendance records | M6 | Personal information | Medium | 5 yrs | Faculty (assigned), Registrar, Parent |
| Discipline records | M3 | Sensitive personal information | High | 5 yrs after graduation | Principal, Dean, Registrar |
| Guardian contacts & relationships | M3/M12 | Personal information | Medium | While enrolled + 2 yrs | Registrar, Accounting |
| Financial transactions (ORs, balances) | M9 | Personal information | High | 10 yrs (BIR) | Accounting, Cashier, Campus Admin |
| Sacramental records (baptism, first communion, confirmation) | M11 | Sensitive personal information | **Critical** | Permanent (pastoral record) | FFC + designated clergy only |
| Spiritual formation reports | M11 | Sensitive personal information | High | Until graduation + 1 yr | FFC, assigned formators only |
| Staff payroll & bank details | M10 | Sensitive personal information | High | 10 yrs (BIR/labor) | HR Officer, Payroll |
| Biometric attendance templates (future) | M6/M15 | Sensitive personal information | Critical | Until exit; opt-in only | Attendance system only |

### 3.4 Masking rules in non-production environments

- **No real PII in development or test.** Staging is seeded with generated synthetic data (statistically realistic, referentially intact, BIR-OR-series valid) built by the data-fabrication service in P1.
- Where support requires copying production data for diagnosis, an **anonymization pipeline** runs first: deterministic hashing of identifiers, name/address/DOB masking, grade/amount jittering where analysis allows, and field-level re-encryption under non-prod keys. The pipeline is the only sanctioned path; direct database restores into lower environments are blocked by network policy.
- Production exports (CSV, PDF reports) apply **masking by default** for roles without `export:unmasked` (e.g., registrars see `Dela Cruz, J*** M.` in bulk lists; full values require step-up approval and are audit-logged).

---

## 4. Application Security

### 4.1 Standards baseline

AASS targets **OWASP ASVS Level 2** verification for all v1 modules and **OWASP Top 10** coverage in every release gate. ASVS requirements are tracked in the verification backlog so gaps are visible items, not folklore.

### 4.2 Secure SDLC (GitHub Actions)

| Stage | Control | Gate |
|---|---|---|
| Commit | Secret scanning (gitleaks), pre-commit hooks | Block push of detected secrets |
| PR | SAST (CodeQL), dependency review, IaC scanning (checkov/tfsec), container scan | Block merge on high/critical |
| CI | Unit + integration tests incl. authz/RLS tests, SBOM generation (CycloneDX) | Block on test/authz failure |
| Staging | DAST (OWASP ZAP) nightly, API contract fuzzing | Report; block release on high findings |
| Release | Signed images, provenance, manual security review for changes touching auth/tenancy/payments | Release checklist |

Dependencies are monitored continuously (automated PRs for vulnerabilities); a patch SLA applies: critical 7 days, high 30 days.

### 4.3 Input validation and output encoding

- All external input validated at the API edge with schema validation (class-validator/Zod contracts generated from the OpenAPI 3.1 spec); unknown fields rejected in strict endpoints.
- Output encoding is inherited from React/Next.js auto-escaping; dangerously-set HTML is confined to sanitized, allowlisted rich text (LMS-lite content, announcements) via server-side sanitization.
- Strict **Content-Security-Policy** (nonce-based), `X-Content-Type-Options`, frame-ancestors denylist; tenant custom domains are separated so one tenant's cookies can never be scoped onto another's origin.
- SQL is parameterized exclusively via the ORM/query builder; raw-SQL escape hatches require a code-owner review tag.

### 4.4 File upload and download handling

- Uploads use **presigned S3 URLs**: the API issues a scoped, short-lived URL after validating declared type/size; the client uploads directly to object storage — files never pass through application servers.
- Server-side validation: magic-byte/MIME sniffing, extension allowlists per purpose (photos, documents, LMS submissions), size caps, and **antivirus scanning** (ClamAV worker on BullMQ). Files land in a **quarantine bucket** and are promoted to the live bucket only after a clean scan; infected files are deleted with an audit event and notification.
- Images are re-encoded server-side (strips EXIF GPS and embedded payloads); PDFs are sanitized where rendered inline.
- Downloads use short-lived signed URLs with `Content-Disposition: attachment` for non-media types; access checks occur at URL issuance, and issuance is audit-logged for sensitive classes (Section 5.2).

### 4.5 Rate limiting and brute-force protection

- Redis-backed token-bucket limits per IP, per user, and per route class (auth, file upload, report export, webhook receiver), with stricter limits on authentication and export endpoints.
- Bulk-export endpoints carry an additional quota per role and day; exceeding it alerts the SIEM (Section 5.4) rather than silently extending the quota.
- Login endpoints: progressive delay, CAPTCHA after threshold, lockout alerts to Campus Admin.

### 4.6 CSRF and CORS

- Cookie-based sessions use `SameSite=Lax`/`Strict` plus double-submit CSRF tokens for state-changing browser requests; Bearer-token API calls (mobile) are CSRF-exempt by design.
- CORS is a strict per-tenant allowlist (custom domains, official mobile origins); wildcard origins are prohibited in production configuration and blocked by config-lint.

### 4.7 Secrets management

- All secrets live in the cloud secret manager (AWS Secrets Manager / Vault), referenced by Terraform; **no secrets in repositories, images, or CI variables beyond short-lived federated tokens** (GitHub Actions OIDC → cloud roles).
- Rotation: database credentials 90 days; gateway and messaging keys per-partner contract (Section 15); Keycloak realm signing keys automatic rotation. Rotation is rehearsed, not just documented.
- Developer laptops use brokered secret retrieval for sandbox environments only (Section 15.1); production secrets are unreachable from workstations.

---

## 5. Audit & Monitoring

### 5.1 Audit log design

Every security-relevant action writes an **immutable, append-only audit record**:

- **Who:** actor ID, realm/organization, campus context, roles at time of action, service identity if machine.
- **What:** action code, resource type/ID, **before/after diff** (JSON patch of changed fields), reason code where required.
- **When:** UTC timestamp plus Asia/Manila presentation; **Where:** IP, device fingerprint class, request/correlation ID.
- **Tamper evidence:** records are append-only (no UPDATE/DELETE grants), hash-chained (each entry carries the hash of the previous), and periodically anchored (daily digest stored to separate storage with object-lock).
- Storage: partitioned audit tables hot for 90 days, then to cold object storage; queryable via the audit console (M2) with PII-masking rules applied to viewers.

### 5.2 Audit event catalog (critical actions)

| Event | Captured beyond standard | Additional control |
|---|---|---|
| Grade change after posting | Original grade, new grade, reason code, approver | Dual authorization (Section 8.1) |
| Grade-lock override | Lock scope, window, delegator if delegated | Step-up auth; Principal notification |
| Fee waiver / discount | Amount, threshold bucket, approver | Dual approval above threshold (SoD-5) |
| Refund issued | Gateway reference, approver, ledger reversal link | SoD-3 |
| Sacramental record **view** | Record ID, purpose (read-purpose tagging), duration | Access itself is the alertable event (Section 5.4) |
| Sacramental record edit/export | Diff or export manifest, approval reference | FFC + clergy only; export dual-approved |
| Student record edit | Diff; LRN changes flagged | Registrar-only fields listed in PII inventory |
| Role grant / revoke | Grant scope, SoD evaluation result | SoD-4 self-grant block |
| Bulk export (any module) | Row count, filters, destination | SIEM rule BX-1 |
| Admission decision override | Original ranking outcome, reason | Registrar + Principal sign-off |
| Data subject request action | Request type, SLA clock events | DPO workflow (Section 6.5) |
| Failed logins / lockouts | Actor, source | SIEM rule IA-1 |

### 5.3 SIEM and alerting

Logs flow (OpenTelemetry → Loki/Grafana stack per the architecture baseline) into detection rules including:

| Rule | Trigger | Response |
|---|---|---|
| IA-1 | Repeated failed logins / lockouts per user or source | Alert → Campus Admin |
| BX-1 | Bulk export exceeding role/day thresholds | Page DPO + Security on-call |
| SR-1 | **Any off-hours access to sacramental records** (outside approved windows) | Immediate alert to DPO + School Head; access persists but is investigated |
| PR-1 | Privilege escalation patterns (grant followed by sensitive action) | Alert → Super Admin |
| IT-1 | Impossible travel / concurrent geographically distinct sessions | Step-up challenge + alert |
| PAY-1 | Payment webhook signature failures or replay attempts | Alert → Integrations on-call |

### 5.4 Privacy stance on session monitoring (explicit)

**AASS does not perform session recording, keystroke logging, or screen capture of end users.** User activity monitoring is limited to the structured audit events above, which are necessary for security and accountability. This is a deliberate privacy decision: schools are high-trust environments serving minors, and covert surveillance tooling would violate both the Catholic Data Ethics Charter (Section 7) and the proportionality principle of RA 10173. Administrative "watch" tooling (e.g., live exam proctoring) is out of scope for v1 and would require its own PIA and consent design.

---

# PART B — DATA PRIVACY & CATHOLIC DATA ETHICS

## 6. RA 10173 (Data Privacy Act of 2012) Compliance Program

AASS operates as a **platform**; the school organization is the primary personal information controller, and AASS (the company) acts as personal information processor for school data plus controller for platform operational data. Both roles are covered by one program with two registers.

### 6.1 Data processing inventory / mapping per module

| Module | Processing activity | Data subjects | Data categories | Notes |
|---|---|---|---|---|
| M3/M4 SIS, Admissions | Collection, storage, use, disclosure to DepEd | Applicants, students, parents | Demographics, LRN, records | Permanent records |
| M5/M6/M7 Academic, Attendance, Grading | Assessment and recording | Students | Grades, attendance, promotion | Basis of SF generation |
| M8 LMS-lite | Learning activity processing | Students, faculty | Submissions, progress | Retention per term policy |
| M9 Finance | Billing, payments, refunds | Parents, students | Financial transactions | BIR retention |
| M10 HR | Employment processing | Faculty, staff | Payroll, evaluations | BIR/labor retention |
| M11 Faith Formation (toggle) | Sacramental and formation records | Students | **Sensitive** (sacraments) | Section 7 Charter |
| M12 Communication | Notification delivery | Students, parents, staff | Contact info, message logs | Opt-out honored |
| M13 Compliance | Report generation/exchange | Students, staff | Aggregated + roster data | Legal obligation |
| M14 Analytics/AI | Profiling at-risk learners, forecasts | Students (pseudonymized where possible) | Academic + engagement signals | PIA required (6.6) |
| Platform ops | Security, support, backups | All users | Credentials metadata, logs | Legitimate interest |

### 6.2 Lawful basis matrix

| Processing activity | Lawful basis | Consent mechanics |
|---|---|---|
| Enrollment, grading, records (core service) | Contract / legitimate educational interest | Enrollment contract; no extra consent required |
| DepEd/CHED/BIR reporting | Legal obligation | n/a |
| Marketing, newsletters, third-party offers | **Consent** | Separate, granular opt-in; withdrawal honored in ≤ 5 days |
| Student photographs / event media publication | **Consent** | Per-use categories (internal display, social media, print) with guardian consent for minors |
| Platform security, fraud prevention, audit | Legitimate interest | Documented balancing assessment |
| Health/emergency handling | Vital interest | Documented per incident |
| Analytics & AI on learner data | Legitimate interest + transparency, with consent where profiling has significant effects (e.g., at-risk flagging surfaced to parents) | PIA per 6.6 |

Marketing consent is never bundled with enrollment consent — the consent architecture in M4/M12 enforces separate, revocable toggles.

### 6.3 Minors' data — parent/guardian consent workflows

- Admission collects **verified guardian relationships** (M3) before any consent can be recorded; consents are per-child, timestamped, versioned, and auditable.
- Age-appropriate design: student portal features expand by grade level (e.g., JHS students cannot message staff directly without guardian visibility settings; SHS/College gain autonomy per campus policy).
- Consent re-capture points: initial enrollment, SHS entry, transfer-in, and any new processing introduced mid-year (displayed as a versioned notice with accept/decline).
- Withdrawal of consent for optional processing does not degrade core education service — the architecture separates core (contract) from optional (consent) data flows at the field level.

### 6.4 NPC registration and DPO designation

- **Data Protection Officer** designated before go-live (platform DPO; per-organization DPO contact captured in M1 onboarding), registered with the **National Privacy Commission**.
- **Data Processing System (DPS) registration** filed with NPC where thresholds apply (sensitive personal information at scale — AASS clearly qualifies), with the PII inventory (3.3) and processing inventory (6.1) as annexes; registration renewed per NPC rules with an annual internal compliance review.
- Privacy notices (platform + per-school) published in the enrollment flow and portals, in English and Filipino, in plain language.

### 6.5 Data subject rights workflows

AASS implements access, correction, erasure/blocking, portability (export), and objection workflows in M2 (case management) with DPO routing:

| Right | Workflow | SLA |
|---|---|---|
| Access | Identity verification (registrar-assisted for minors' accounts) → scoped data assembly from M3/M7/M9/M11 masks → delivery via secure portal download | Respond within 30 days; target 10 working days |
| Correction | Request → verification → registrar review → field-level correction with **audit diff**; disputed items support an accompanying statement | 30 days |
| Erasure/blocking | Applies to optional/marketing/admissions-inquiry data; **carve-outs below** | 30 days with documented disposition |
| Portability | Structured export (JSON/CSV) of provided data | 30 days |
| Objection | Stops optional processing (marketing, media) | 5 days |

**Educational-record retention carve-outs:** erasure requests cannot compel deletion of permanent academic records (SF10/Form 137 equivalent), government-mandated reports already filed, financial records within BIR retention, or sacramental records held under Canon-law parish obligations — the requester receives a written explanation of the legal basis for retention. Deletion is performed as logical purge plus crypto-shredding of field-level keys where field encryption applies.

### 6.6 Privacy Impact Assessment schedule

- **PIA mandatory** before launch of: every new module (P1–P4 gate), any AI/ML feature touching learner data (M14, and any formation-adjacent AI per Section 7), biometric attendance (M15), and any new cross-border or third-party data sharing.
- **Annual** program-wide PIA refresh; **event-driven** PIA on material change (new gateway, new government reporting template with added fields, new SSO provider).
- PIAs are stored in the compliance repository with NPC-style structure (necessity, proportionality, risks, safeguards) and reviewed by the DPO and Security Engineering.

### 6.7 Breach notification procedure (72-hour)

Personal data breaches follow a rehearsed incident procedure; the DPO is the single notification authority. Notification to the **NPC within 72 hours** and to affected data subjects without undue delay where the breach is likely to cause harm (criteria per NPC advisory standards: sensitive data involved, unauthorized acquisition reasonably believed, scale, identifiability).

```mermaid
flowchart TD
    A["Incident detected<br/>(SIEM alert, staff report, partner notice)"] --> B["Triage by on-call Security<br/>within 1 hour"]
    B --> C{"Personal data<br/>involved?"}
    C -- No --> D["Log as security event;<br/>standard incident runbook"]
    C -- Yes --> E["Containment + evidence preservation;<br/>DPO engaged immediately"]
    E --> F["DPO risk assessment<br/>scope, data classes, subjects<br/>within 24 hours"]
    F --> G{"Harm criteria met?<br/>(sensitive data / identity fraud / scale)"}
    G -- "Yes" --> H["Notify NPC within 72 hours of knowledge<br/>+ notify affected data subjects<br/>(portal, email, SMS; multilingual)"]
    G -- "No" --> I["Documented decision record;<br/>NPC log entry per advisory;<br/>monitor for changed assessment"]
    H --> J["Remediation + root-cause fix;<br/>credit-monitoring style support if identity fraud risk"]
    I --> J
    J --> K["Post-incident review within 2 weeks:<br/>control updates, PIA refresh,<br/>registrar/school communication pack"]
```

Drills: one tabletop breach exercise per release train (P2 onward) involving a fictional school scenario; findings feed the runbook.

### 6.8 Retention schedule

| Record class | Retention | Basis | Disposal |
|---|---|---|---|
| Student permanent academic record (SF10-equivalent, grades, promotion) | **Permanent** (while platform hosts the school; exportable on exit) | DepEd record-keeping; school obligation | Returned/exported to school on termination; then purged |
| Sacramental records | Permanent pastoral record | Canon law / diocese policy; Charter §7 | Exported to parish/diocese on campus exit; never destroyed without diocese instruction |
| Admissions inquiries (non-enrolled) | 2 years | Legitimate interest | Auto-purge with notice |
| Withdrawn students' operational data | 3 years after withdrawal | School policy | Purge; permanent record exported first |
| Attendance records | 5 years | School policy | Purge |
| Discipline records | 5 years after graduation | School policy | Purge |
| Financial records (ORs, invoices, settlements) | **10 years** | BIR | Secure purge after tax audit clearance |
| Payroll/HR records | 10 years | BIR/labor law | Secure purge |
| Audit logs | 90 days hot / 6 years archived | Security & evidence | Immutable archive, then delete |
| LMS submissions | 1 year after term end | School policy | Purge (artifacts returned to student on request) |
| Communication logs (SMS/email delivery) | 2 years | Legitimate interest | Purge |
| Analytics aggregates (non-identifying) | Indefinite | No personal data | n/a |
| CCTV-type data (if campus systems integrated later) | Out of scope v1 | — | Requires PIA |

---

## 7. Catholic Data Ethics Charter

The Catholic module (M11) is **toggleable per campus**, and its data is categorically different from academic data. This charter binds AASS the platform, not only campus administrators, and is contractual for all AASS staff and contractors.

**C1 — Sacramental records are pastoral records, not system records.** Baptism, first communion, and confirmation entries are treated as sacred/pastoral records held *in trust*. Access is **strict need-to-know: the campus FFC and designated clergy only** (plus the sacramental record itself being visible to the student's own parent portal summary where the school chooses). No other role — including Super Admin, Campus Admin, and AASS engineers — can read content. Enforcement: field-level encryption keyed to the FFC/clergy context, deny-by-default RLS (SoD-6), and content stripping from all APIs an FFC context does not call.

**C2 — Never in academic surfaces.** Sacramental data is excluded from academic dashboards, report cards, SF generation, BI datasets (M14), LMS context, and default bulk exports. The BI ingestion pipeline has a schema-level deny list for M11 sensitive tables.

**C3 — Never commercial.** Sacramental and spiritual formation data is never used for marketing, product analytics, model training, benchmarking, or any commercial purpose, by AASS or any tenant. Contractual prohibition flows to subprocessors.

**C4 — Export is exceptional and dual-controlled.** Export requires a recorded purpose, FFC request, and a second approval (School Head/diocese delegate as configured), is step-up authenticated, produces a signed export manifest, and alerts the DPO. Bulk export of sacramental data outside diocese-defined processes is technically blocked above a small threshold.

**C5 — Spiritual formation data serves formation only.** Formation reports, retreat notes, and counseling-type notes are visible solely to the FFC and formators assigned to the student; parents see only what the school's formation policy publishes (typically summaries). These records are never inputs to grading, discipline automation, or admissions scoring.

**C6 — Conscience clauses.** Staff who are not Catholic, or who object on conscience grounds, are never assigned M11 data roles; opting out carries no employment consequence and is administrable in M2. Role catalogs exclude FFC permissions from default bundles precisely so that non-participation is the silent default.

**C7 — Parish/diocese sharing by explicit consent only.** Sharing sacramental data with a parish, diocese, or another school occurs only with explicit (documented) consent of the data subject/parents or a diocese governance instruction, via the secure export path of C4 — never by file share or email attachment.

**C8 — Ethics review for AI touching formation data.** Any AI/ML feature that would process spiritual formation or sacramental-adjacent data requires prior sign-off from a standing review panel (FFC representative + DPO + School Head + AASS AI lead), its own PIA, and adherence to C3. Default posture: formation data is **out of scope** for all AI features in P3/P4 roadmaps ([06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)).

Non-Catholic campuses are unaffected: M11 is never provisioned for them, and the same protections apply to any "values formation" data they choose to record in M11's generic mode (sensitivity defaults remain high).

---

## 8. Academic & Financial Data Integrity

### 8.1 Grade immutability (ledger-style)

- Once **posted** (approver action), grades are immutable rows in a grade ledger. Corrections are **new correcting entries** referencing the original, carrying a **reason code** (encoding error, recompute, appeal outcome, official examination result), the requester, the approver, and timestamps. Computed views (report card, GPA, SF9/SF10) always resolve the latest effective entry; history is never overwritten.
- **Changes after posting require dual authorization** (Section 5.2): the originating faculty (or registrar for administrative corrections) requests; the Principal/Dean approves — SoD-1 prevents self-approval. Overrides of term grade locks use the delegation mechanism (2.3).
- The ledger enforces monotonic posting-period rules: entries cannot be backdated before the term's lock without a lock-override event.

### 8.2 SF9/SF10 generation integrity

- Each generated SF9/SF10 (and any official transcript) is written with a **generation log** (template version, source term snapshots, user, time) and a **SHA-256 checksum**; the checksum is embedded in the PDF metadata and stored on the record. Re-generation creates a new version rather than replacing, so a verifier can confirm the exact content a school issued on a date.
- Term-level **source snapshots** (the grade ledger state at generation time) are retained, making printed-vs-system discrepancies diagnosable without speculation.

### 8.3 Financial records immutability

- **Official Receipt (OR) series are sequential per campus and cannot be deleted or renumbered.** Cancellations are **void entries** with reason and approval; errors are corrected by **reversal entries**, preserving the full chain — aligned with BIR requirements for official receipts and bookkeeping integrity.
- Payment postings are ledger events keyed to gateway references or cashier sessions (Section 11.6); assessment changes after billing do not silently restate posted invoices — adjustments are numbered documents.
- Finance reports (OR registers, collection summaries) reconcile to the ledger by construction; a daily integrity job verifies OR-series continuity and ledger checksums, alerting Accounting on gaps.

---

# PART C — GOVERNMENT & ACCREDITATION COMPLIANCE

## 9. DepEd Integration

### 9.1 School forms generated from live data

| Form | Content | AASS source |
|---|---|---|
| **SF1** — School Register | Enrolled learners per section/grade, with LRN and demographics | M3/M4 enrollment state |
| **SF2** — Learners' Daily Class Attendance | Daily attendance per section | M6 attendance ledger |
| **SF5** — Report on Promotion & Level of Proficiency | Promotion status, final grades per learner | M7 grading + M5 enrollment |
| **SF6** — Summary Report on Promotion | Section/grade-level promotion summary | Aggregation of SF5 |
| **SF9** — Learner's Progress Report Card | Per-learner quarterly grades | M7 (checksummed, Section 8.2) |
| **SF10** — Learner's Permanent Academic Record | Multi-year permanent record | M7 ledger history across years |

(SF3/SF4/SF7/SF8 are supported by the same engine on the roadmap; the form engine is template-driven for all school forms.)

- **Template versioning:** each form template is a versioned configuration (layout, columns, codes) tagged with the governing **DepEd issuance** (e.g., the DO adopting the current school-form suite and subsequent amendment orders). When DepEd revises a form, a new template version is released; schools generate against the required version, and old versions remain renderable for historical records. Template changes never require code deployment.
- Generated forms carry generation metadata (version, checksum, date, user) supporting audit and accreditation evidence.

### 9.2 EBEIS / LIS interoperability strategy

DepEd systems exchange primarily via **file-based templates** (LIS/EBEIS downloads and uploads) rather than stable public APIs; AASS therefore implements:

1. **Import:** LIS official exports (masterlists, learner profiles) are ingested with field-mapping configuration and validation reports, so mid-year transfers and year-end rollovers reconcile.
2. **Export:** AASS produces LIS-ready files matching current LIS template formats (CSV/XLSX with exact header conventions), with a **pre-export validation gate**: required fields, LRN format (12-digit, uniqueness), duplicate detection, date/age sanity, and completeness percentages — a school cannot export a file that fails gate thresholds without an explicit override that is logged.
3. **Field mapping tables:** a maintained mapping matrix (AASS canonical field ↔ LIS field ↔ SF field) per template version, version-controlled with the templates, so DepEd format changes are configuration updates.
4. **Where APIs become available** (DepEd has been progressively opening interfaces), adapters are added behind the same integration-governance framework (Section 15) without changing school workflows.

### 9.3 K-12 data element alignment

- **LRN is a first-class field**: captured at admission (or flagged missing), validated for format/uniqueness, and required before year-end SF generation — the validation gate prevents the classic year-end scramble.
- Canonical K-12 vocabulary (grade levels, sections, subjects per MELC/MSHS tracks, SHS strands per DepEd classification, quarter structure) is encoded in the academic engine so forms are translation, not invention (M5 level-type-driven design per the contract).

## 10. CHED & Accreditation

### 10.1 CHED reporting (College level)

- **Semester enrollment reporting:** per-program/major/year-level enrollment counts, with demographic and load data per CHED templates, generated from M5/M3 at the semester census date; export via the file-exchange pattern of 9.2.
- **Graduation lists** and completion reports per program at term end.
- **Graduate tracer data capture:** at graduation, alumni records (M3 extension) capture contact, employment, further-study intents; the **Alumni portal (M12)** runs structured touchpoint surveys at +1/+3/+5 years feeding CHED tracer-study exports. Consent-gated per Section 6.2; surveys are optional and never block records release.

### 10.2 PAASCU accreditation support

- **Evidence pack assembly:** a PAASCU-area-mapped report library (philosophy & objectives, faculty, curriculum & instruction, student services, library, physical plant, administration) auto-collates live reports (faculty credentials from M10, outcomes from M7, services utilization from M6/M8/M9) into survey-ready folders.
- **Document vault:** evidence documents link from each area; version snapshots freeze the pack for a survey visit window with a manifest and checksums, so the school can demonstrate exactly what was submitted.
- Multi-campus organizations consolidate per campus or network-level as the accreditation scope requires.

---

# PART D — INTEGRATION SPECIFICATIONS

## 11. Payment Gateways

Supported at launch: **GCash, Maya, Dragonpay, Xendit** — integrated through an internal **Payment Gateway Abstraction (M9)** so schools enable gateways per campus with configuration, not code. Dragonpay/Xendit act as aggregators where direct wallet integration is impractical.

### 11.1 Common payment flow

```mermaid
sequenceDiagram
    participant P as Parent/Student (Portal)
    participant A as AASS API (M9)
    participant G as Gateway (GCash/Maya/Dragonpay/Xendit)
    participant W as Webhook Receiver
    P->>A: Pay invoice (amount, method)
    A->>A: Create PaymentIntent (idempotency key)
    A->>G: Create checkout session (tokenized; description, reference)
    G-->>P: Hosted checkout redirect / wallet deeplink
    P->>G: Authorize (MPIN/OTP inside gateway)
    G-->>P: Success/failure + redirect back
    G->>W: Webhook payment.succeeded / failed (signed)
    W->>W: Verify HMAC + timestamp; dedupe by event id
    W->>A: Post payment to ledger; issue OR; link to invoice
    A-->>P: Receipt (portal + email/SMS via M12)
```

- **Idempotency:** every PaymentIntent carries a client idempotency key; webhook handlers deduplicate on gateway event IDs; posting to the ledger is transactional with the receipt issuance so a retried webhook can never double-post.
- **Signature verification:** all webhooks verify HMAC signatures and reject stale timestamps (replay protection); failures alert PAY-1 (Section 5.3).

### 11.2 Gateway profiles

| Gateway | Modes | Typical settlement | Refunds | Notes |
|---|---|---|---|---|
| GCash | e-wallet redirect/deeplink; via direct or aggregator | T+1 to T+2 | Supported (often via aggregator) | Mass-market PH wallet; sender-name rules per campus |
| Maya | Cards + e-wallet, Maya Business plugins | T+1 to T+3 | Supported | Card tokenization via Maya vault |
| Dragonpay | Aggregator: wallets, online banking, OTC counters, ECPay | T+2 to T+3 | Supported (API) | Broad OTC network; instruction-based payments confirmed via webhook |
| Xendit | Aggregator: wallets, cards, VA/OTC | T+1 to T+2 | Supported (API) | Strong dashboard reconciliation exports |

Per-gateway sandbox credentials, test numbers/scenarios, and webhook URLs are provisioned per environment (Section 15.1). Amounts are integer centavos end-to-end; float arithmetic is prohibited by lint and code review.

### 11.3 Reconciliation model

```mermaid
flowchart LR
    S["Daily settlement file<br/>(per-gateway export/API pull)"] --> I["Ingest + normalize<br/>(fee, gross, net, ref)"]
    I --> M["Auto-match engine<br/>(reference + amount + date window)"]
    M -- Matched --> U["Update clearing status;<br/>close ledger item"]
    M -- Exception --> Q["Exception queue:<br/>missing ref, amount mismatch,<br/>duplicate, refund pending"]
    Q --> R["Accounting resolution workflow<br/>(assign, investigate, reason code)"]
    R --> U
    U --> V["Daily reconciliation report<br/>(per campus, per gateway)"]
```

Exception-queue items carry SLAs and aging alerts; month-end close blocks on unreconciled items above a configurable threshold.

### 11.4 Refunds and failed-payment recovery

- Refunds initiate from M9 (SoD-3: distinct approver), execute via gateway refund API where supported (otherwise manual-credit workflow with the same ledger reversal), and always produce paired ledger entries.
- **Dunning:** failed or expired payments trigger a configurable recovery ladder — portal banner, email, SMS reminder, optional retry charge for tokenized methods — with quiet hours (Section 12.1) and a cap per enrollment period; prolonged failure can trigger enrollment-hold flags per school policy (visible, explainable, auditable).

### 11.5 Over-the-counter cashier flow and OR series

- Cashiers record cash/check/direct payments in a **cashier session** (opening float, per-transaction OR issuance from the campus **OR series**, end-of-day close with declared vs recorded totals and variance report). OR series follow Section 8.3 immutability (BIR-aligned: sequential, voidable-not-deletable, per-campus series).
- OTC payments received at partner counters (Dragonpay/ECPay-style) are confirmed by webhook/settlement file, never by manual entry alone.

### 11.6 PCI-DSS scope containment statement

AASS maintains a **SAQ-A (Card-not-present, fully outsourced) posture**: card data is captured only inside gateway-hosted checkout/iFrames or wallet apps; AASS stores no PAN/CVV and processes no unencrypted cardholder data. Controls: tokenization only, strict CSP allowing gateway frames from an allowlist, no card fields in AASS DOM, gateway PCI DSS Level 1 attestation on file, annual SAQ A self-assessment, and quarterly review that no integration change reintroduces card data into AASS scope (design review is mandatory for any payment-path change).

## 12. Messaging

### 12.1 SMS (Philippine aggregators)

- Adapter-based integration with PH SMS aggregators (provider-agnostic; per-campus sender-ID registration handled at onboarding since PH sender IDs are registered per telco/brand).
- **Templates with variables** approved per campus (no free-text blasts from non-admin roles); delivery reporting (DLR: sent/delivered/failed) ingested into M12 and visible per campaign.
- **Anti-spam rules:** quiet hours (default 20:00–07:00 except emergency broadcast type), daily per-recipient caps, category opt-outs honored, and emergency override restricted to Campus Admin with audit.

### 12.2 Email (SES/Resend)

- Sending via SES/Resend with **per-campus sending subdomains** (e.g., `mail.campusA.edu.ph`) so reputation isolates per tenant; **SPF, DKIM (rotating keys), and DMARC** (p=quarantine roadmap) configured automatically at onboarding with DNS instructions verified by the platform.
- Bounce/complaint webhooks feed a **suppression list** (hard bounces and complaints suppressed platform-wide); soft bounces retry with backoff. Transactional (receipts, OTP) and bulk (newsletters, consent-based) traffic use separate pools.

### 12.3 Push notifications

- Web push (PWA) from P2; mobile push (P4) via provider SDKs; topics per campus/grade-level/section plus targeted per-user. Sensitive content is never body-text in push previews (lock-screen privacy); deep links require fresh auth per Section 1.5.

## 13. Government Systems (exchange patterns)

DepEd LIS/EBEIS and CHED exchanges follow one pattern: **file-based exchange with data-quality gates** — template-versioned export → validation gate (9.2) → school review and sign-off → checksummed file handoff (portal upload/SFTP where the agency supports it) → acknowledgment/import-receipt archived. Inbound agency files pass the same validation on import. Data-quality dashboards (M13) show per-campus readiness (missing LRNs, incomplete demographics) ahead of reporting deadlines.

## 14. Ecosystem Integrations

### 14.1 Google Workspace / Microsoft 365

- **SSO:** federated OIDC through Keycloak (Section 1.6) — staff use school Google/M365 identities; students optionally per campus policy.
- **Calendar sync:** class schedules (M5) and school events publish to staff/student calendars; room/teacher conflicts check both directions at schedule change.
- **Drive/OneDrive links** for LMS-lite materials (links only — content stays in tenant-controlled storage for retention compliance).

### 14.2 LTI 1.3 (external learning tools)

AASS acts as an **LTI 1.3 Platform**: teachers launch approved external tools (publishers, labs, plagiarism checkers) from M8 with LTI Advantage services (Deep Linking, Names & Role, Assignment & Grade Services where grade columns map to M7). Security: per-tool client registration, JWKS-based signing, tool allowlist per campus, and no PII beyond the minimal launch context (name, role, roster scope) per campus LTI policy.

### 14.3 ZIP-gradebook import (migration)

A documented ZIP package (CSV per subject/section + manifest: school year, term, section codes, faculty mapping, header schema version) allows bulk grade import during onboarding migration; imports pass validation gates (row counts vs enrollment, value ranges, orphan detection) and land as **pre-posting drafts** requiring normal approval — migration never bypasses Section 8 controls.

### 14.4 Outbound webhooks

- Event catalog per module (e.g., `enrollment.confirmed`, `grade.posted`, `payment.succeeded`, `invoice.overdue`, `announcement.published`); consumers register per organization with secret + HTTPS endpoint.
- Payloads signed **HMAC-SHA256** with timestamp headers; consumer verification handshake required at registration.
- **Retries:** exponential backoff (5 attempts over 24 h), then disabled with owner notification; delivery attempts and response codes visible in the integration health dashboard (15.3).
- A lightweight **Zapier-style automation marketplace** (per-tenant app connections) is a P4 item — built on the same webhook + OAuth client-credentials foundation, requiring the Section 15 governance review before any app is published.

## 15. Integration Governance

### 15.1 Environment strategy

Every external integration gets **sandbox credentials per environment** (dev/staging/prod), stored in the secret manager (4.7), with gateway test numbers and messaging test lines documented per integration. Staging runs the full webhook loop against sandbox endpoints; production webhooks are never reachable from non-prod networks.

### 15.2 Credential vaulting and rotation

Per-integration credentials are individually scoped and rotatable; rotation events are change-managed (runbook per integration) and rehearsed. No integration shares credentials with another; no human uses integration credentials interactively.

### 15.3 Health dashboards

Each integration exposes health metrics (success rate, latency p95, queue depth, last successful exchange, signature failures) into the Grafana stack with alert thresholds and an on-call runbook link — a red gateway is visible before schools call.

### 15.4 Partner SLA register (contractual targets)

| Partner class | Target SLA items |
|---|---|
| Payment gateways | API uptime ≥ 99.9%; webhook delivery ≤ 5 min from settlement event; settlement file daily by 12:00 PHT; P1 support response ≤ 2 business hours |
| SMS aggregator | Delivery ≤ 30 s for transactional; DLR reporting within 24 h; ≥ 98% delivery on PH mobile networks |
| Email (SES/Resend) | ≥ 99.9% API uptime; bounce/complaint feedback ≤ 15 min |
| Government exchanges | Agency availability is outside AASS control — SLA replaced by internal export-readiness gates and deadline calendars per campus |
| Identity (Keycloak cloud) | ≥ 99.95% uptime; token endpoint p95 ≤ 300 ms |

---

# PART E — RESILIENCE

## 16. Backup & Disaster Recovery

### 16.1 RPO/RTO targets

| Asset | RPO | RTO | Mechanism |
|---|---|---|---|
| PostgreSQL (transactional) | **15 min** | **1 h** | Continuous WAL archiving + PITR; streaming replica; automated failover |
| Object storage (documents, submissions, receipts PDFs) | 24 h | 4 h | Versioning + cross-region replication; lifecycle-protected immutable bucket for receipts/records |
| Redis (cache/queues) | Rebuildable | 1 h | BullMQ jobs persisted via NATS JetStream where durable; cache cold-start acceptable |
| NATS JetStream | 15 min | 1 h | Persistent streams + snapshot |
| Keycloak (identity) | 1 h | 4 h | Realm export/config-as-code + database backup |
| Audit archive | 24 h | 8 h | Object-locked storage, cross-region |
| **Full region loss** | 15 min | **8 h** | Warm standby in secondary region (replicated DB + IaC-provisioned compute); DNS/connection-string failover runbook |

### 16.2 Backup protection and restore testing

- All backups **encrypted with KMS keys independent of production** (separate key policy so a production compromise cannot delete backups); deletion protection and immutability windows on record-class buckets.
- **Restore testing cadence:** automated PITR restore to an isolated environment weekly (integrity + application smoke test); quarterly full DR game day including a region-failover tabletop; results logged as compliance evidence (feeds the checklist below). Backups that are never restored are treated as non-existent.

### 16.3 DR runbook outline

1. Declare incident (severity matrix; who declares: on-call + engineering lead).
2. Assess scope (datastore, region, tenant-wide vs single-tenant).
3. Communicate (status page, tenant notification template — itself a privacy-sensitive communication reviewed by DPO if personal data involved, per 6.7).
4. Execute failover or restore path per asset table.
5. Verify (data integrity checks: ledger checksums 8.3, OR-series continuity, grade-ledger spot checks, identity realm health).
6. Return-to-primary and post-incident review with RPO/RTO attainment recorded.

---

# Compliance Checklist Summary

| # | Requirement | Standard | Implementation module | Verification method | Phase |
|---|---|---|---|---|---|
| 1 | OIDC SSO with MFA; mandatory MFA for privileged roles | OWASP ASVS L2 / internal | M2 (Keycloak) | Realm config export + auth flow test | P1 |
| 2 | Realm-per-organization tenant isolation | Internal / DPA | M1/M2 | Pen test cross-realm + RLS tests | P1 |
| 3 | RBAC scoped permissions, 11 canonical roles | Internal / ASVS | M2 | Permission catalog audit report | P1 |
| 4 | Two-layer campus scoping (app + Postgres RLS) | Internal | M1–M9 | Automated authz/RLS test suite | P1 |
| 5 | Segregation of duties (grades, payments, RBAC) | Internal control | M2/M7/M9 | SoD rule engine report | P1–P2 |
| 6 | Encryption at rest (AES-256/KMS) and TLS 1.2+ | OWASP / DPA | Platform (04-arch) | Config scan + cert audit | P1 |
| 7 | Field-level encryption of sacramental records | DPA (sensitive PI) / Charter C1 | M11 | Key-policy review + access test as non-FFC | P2 |
| 8 | No PAN storage; SAQ-A payment posture | PCI-DSS SAQ-A | M9 + gateways | Annual SAQ A + design review gate | P1 |
| 9 | Immutable append-only audit log with hash chain | DPA / internal | M2 platform | Log-tamper test; retention check | P1 |
| 10 | No session recording / keystroke logging | DPA proportionality / Charter | Platform | Code & telemetry review | P1 |
| 11 | No real PII in non-prod; masking pipeline | DPA | Platform/M2 | Environment audit | P1 |
| 12 | NPC registration, DPO designation, privacy notices | RA 10173 | M1/M13 | NPC certificate; notice review | P1 |
| 13 | Lawful-basis matrix; unbundled marketing consent | RA 10173 | M4/M12 | Consent-flow test; DPO review | P1–P2 |
| 14 | Guardian consent workflows for minors | RA 10173 | M3/M4 | Workflow demo + consent ledger audit | P1 |
| 15 | Data subject rights with retention carve-outs (SLA 30 d) | RA 10173 | M2 (DSR cases) | DSR drill with sample request | P2 |
| 16 | 72-hour breach notification procedure | RA 10173 | M13/DPO process | Tabletop exercise report | P2 |
| 17 | Retention schedule enforced (incl. BIR 10-yr finance) | RA 10173 / BIR | M3/M9/M13 | Retention job dry-run report | P2–P3 |
| 18 | Catholic data ethics charter controls (C1–C8) | Charter (contractual) | M11/M14 | Charter control audit; BI deny-list test | P2 |
| 19 | Grade ledger immutability + dual-approval corrections | Internal / DepEd integrity | M7 | Ledger tamper test + approval flow demo | P2 |
| 20 | SF9/SF10 checksums + generation logs | DepEd / internal | M13 | Checksum verification test | P2 |
| 21 | OR series sequential, void/reversal only | BIR | M9 | Series continuity integrity job | P1 |
| 22 | DepEd SF1–SF10 generation with template versioning | DepEd | M13 | Form render vs template sample set | P2 |
| 23 | EBEIS/LIS export with validation gates + LRN checks | DepEd | M13 | Gate rejection test (bad LRN/duplicates) | P2 |
| 24 | CHED semester reports + graduate tracer capture | CHED | M13/M12 | Export sample vs CHED template | P3 |
| 25 | PAASCU evidence pack assembly + vault snapshots | PAASCU | M13 | Pilot evidence pack review | P3 |
| 26 | Signed, idempotent payment webhooks | PCI / internal | M9 | Replay + duplicate-post test | P1 |
| 27 | Settlement reconciliation with exception queue | Internal | M9 | Reconciliation drill (seeded exceptions) | P2 |
| 28 | SMS quiet hours, opt-out, per-campus sender ID | Internal / PH regs | M12 | Campaign rule test | P2 |
| 29 | SPF/DKIM/DMARC per campus + suppression list | Internal | M12 | DNS + send test at onboarding | P2 |
| 30 | LTI 1.3 with allowlist + minimal launch data | 1EdTech / DPA | M8 | LTI conformance test launch | P3 |
| 31 | Outbound webhooks: HMAC signing, retry policy | Internal | Platform | Signature + retry simulation | P2 |
| 32 | Per-integration sandbox creds, vaulting, rotation | Internal | Platform (15) | Secrets audit + rotation drill | P1–P2 |
| 33 | RPO 15 min / RTO 1 h database; restore tests weekly | Internal resilience | Platform (16) | DR game day report | P1, quarterly |
| 34 | Full-region DR plan (RPO 15 min / RTO 8 h) | Internal resilience | Platform (16) | Failover tabletop + live test | P2 |
| 35 | OWASP ASVS L2 alignment + secure SDLC gates | OWASP | Platform (04/Sec) | SAST/DAST reports; ASVS workbook | P1→P4 |

---

*End of document 05. Security, privacy, and integration changes to the shared decision contract should be raised to the planning leads and reflected across [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) through [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).*
