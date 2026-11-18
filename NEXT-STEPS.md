# I-LEARN — production setup checklist

**Live system:** [https://i-learn-ten.vercel.app](https://i-learn-ten.vercel.app)  
**API health:** [https://i-learn-api.vercel.app/v1/health](https://i-learn-api.vercel.app/v1/health)  
**Repository:** [kenroot316-maker/i-learn](https://github.com/kenroot316-maker/i-learn)

I-LEARN is deployed as a separate system with its own Vercel frontend/API projects and its own Neon database. This checklist is for the live I-LEARN tenant only. It does not apply to SFC-CSR or the older AASS projects.

## Current starting point

The production tenant has one organization, one Main Campus, and one active Super Admin account. It has no students, staff beyond that administrator, academic year, term, sections, subjects, enrollments, election, or payment records. Main Campus has no academic levels selected and no admissions code configured.

This is intentionally a clean setup. Do not insert sample students, invented school-year dates, pretend staff, or fake payment records into production.

## Step 1 — Secure administrator access

1. Sign in at [I-LEARN sign in](https://i-learn-ten.vercel.app/sign-in).
2. Open [Account settings](https://i-learn-ten.vercel.app/account).
3. Change the initial administrator password to a unique password of at least 10 characters.
4. Keep it private and store it in your password manager.

The self-service password feature is deployed. The password is not changed automatically by deployment.

## Step 2 — Configure the real campus academic levels

Open [Main Campus settings](https://i-learn-ten.vercel.app/admin/campuses/6441edb7-8cf3-4338-a80a-897b5776f279).

Select only the level types that this campus actually operates:

- **JHS** — Junior High School
- **SHS** — Senior High School
- **COLLEGE** — College

A school may operate more than one level. Save the actual configuration; do not select defaults just to clear the readiness checklist.

## Step 3 — Set the academic calendar

Open [Registrar academic setup](https://i-learn-ten.vercel.app/registrar/academic).

Create the real academic year and its term(s), with official school dates and naming. I-LEARN supports the academic structures needed for JHS/SHS and College, but term type and year boundaries must match the school's actual calendar.

Do not use sample dates in production.

## Step 4 — Build academic structures

With the correct academic year selected:

1. Create the real grade levels/programs and sections.
2. Create the campus subjects and relevant subject details.
3. Assign advisers and faculty.
4. Set the actual section-subject teaching loads and class schedules.
5. Review section capacities and conflicts before enrollment.

## Step 5 — Provision staff and learners

Use the admin user-management and registrar workflows to create real accounts for the school's registrar, campus administrator, principal/dean, faculty, accounting personnel and other required roles.

Then register/import real student details and enroll them into the correct academic year and section. Link guardians only from verified family records. Use the school's authorized source documents and protect minors' personal information.

No operational staff or student records are preloaded.

## Step 6 — Configure admissions

The admissions module is in the application. Main Campus currently has no public admission code. Configure the actual admission window, requirements, application code and reviewing staff before publishing the public application link.

Do not share a public application link until the campus-specific code and admissions rules have been checked.

## Step 7 — Activate other modules when the school is ready

- **Standard Elections:** enabled for Main Campus, but there is no election or voter roll. Create an election only after the term, eligible roles/levels and real campus user records are complete.
- **Tasks and online quizzes:** keep gated until the campus intends to use them and the correct operating tier/settings are approved.
- **Attendance ID scanning:** keep disabled until staff/student IDs, kiosk process, devices and attendance windows are ready.
- **Faith Formation:** currently off. Enable only when the campus confirms the module applies to its program and the responsible coordinator is appointed.
- **Advanced Elections:** requires the appropriate entitlement; do not enable it by changing a flag alone.

## Step 8 — Payments and finance

Production mock payments are disabled. The app must not report mock GCash/Maya activity as money received. There is no verified live payment-provider connection for this I-LEARN tenant yet.

Start with actual fee items, assessments, finance permissions and manual payment recording under the school's accounting controls. Online payment can be enabled only after selecting a provider, configuring merchant credentials and verified webhooks, and completing sandbox/reconciliation tests.

## Step 9 — Backups and release safeguards

The Neon Free plan currently has a six-hour history-retention window, no configured scheduled snapshots, and no protected production branch. The plan did not allow the production branch to be protected. This is a recovery risk; the system does not yet have a confirmed daily-backup guarantee.

A paid Neon upgrade or backup add-on requires owner approval. No billing or plan changes are made automatically.

All source changes go through GitHub PRs and CI, frontend/API Vercel previews, role-based verification and then a production deployment. Never run `db:push`, seed or arbitrary SQL on the production branch.

## Direct links

| Area | Link |
|---|---|
| Network admin | [Admin portal](https://i-learn-ten.vercel.app/admin) |
| Campus settings | [Main Campus](https://i-learn-ten.vercel.app/admin/campuses/6441edb7-8cf3-4338-a80a-897b5776f279) |
| Staff/accounts | [User management](https://i-learn-ten.vercel.app/admin/users) |
| Registrar | [Registrar portal](https://i-learn-ten.vercel.app/registrar) |
| Academic setup | [Academic setup](https://i-learn-ten.vercel.app/registrar/academic) |
| Student register | [Students](https://i-learn-ten.vercel.app/registrar/students) |
| Admissions | [Admissions](https://i-learn-ten.vercel.app/registrar/admissions) |
| Finance | [Finance portal](https://i-learn-ten.vercel.app/finance) |
| Elections | [Election management](https://i-learn-ten.vercel.app/admin/elections) |
| Account security | [Change password](https://i-learn-ten.vercel.app/account) |

For the complete observed deployment, security, database, test and recovery state, see [docs/production-readiness.md](docs/production-readiness.md).
