# Source-derived route and API inventory

Generated from the repository tree at the upgrade branch snapshot. This is a navigation/API surface inventory, not a claim that every workflow is complete.

- Frontend page entrypoints: **71**
- API controllers: **24**
- API modules: **22**

## Role and workspace route map
### SuperAdmin / Campus Admin
- `/admin`
- `/admin/network`
- `/admin/campuses`
- `/admin/campuses/:id`
- `/admin/users`
- `/admin/staff`
- `/admin/audit`
- `/admin/attendance`
- `/admin/announcements`
- `/admin/elections`
- `/admin/elections/:id`

### Registrar
- `/registrar`
- `/registrar/academic`
- `/registrar/admissions`
- `/registrar/admissions/:id`
- `/registrar/approvals`
- `/registrar/enrollment`
- `/registrar/students`
- `/registrar/students/:id`
- `/registrar/reports`

### Principal / Dean
- `/admin/attendance`
- `/registrar/academic`
- `/registrar/reports`

### Faculty
- `/faculty`
- `/faculty/classes`
- `/faculty/students`
- `/faculty/attendance`
- `/faculty/tasks`
- `/faculty/tasks/:id`
- `/faculty/tasks/:id/grading`
- `/faculty/tasks/:id/questions`
- `/faculty/gradebook`
- `/faculty/announcements`

### Student
- `/student`
- `/student/schedule`
- `/student/tasks`
- `/student/tasks/:id`
- `/student/grades`
- `/student/attendance`
- `/student/fees`
- `/student/faith`
- `/student/announcements`

### Parent / Guardian
- `/parent`
- `/parent/children`
- `/parent/children/:id`
- `/parent/payments`
- `/parent/announcements`

### Accounting
- `/finance`
- `/finance/fees`
- `/finance/assessments`
- `/finance/payments`
- `/finance/reports`

### Faith Formation Coordinator
- `/faith`
- `/faith/sacraments`
- `/faith/retreats`
- `/faith/service`
- `/faith/reports`

### Voting participants
- `/vote`
- `/vote/:id`
- `/vote/:id/ballot`
- `/vote/:id/receipt`
- `/vote/:id/results`
- `/vote/:id/verify`

## Frontend route entrypoints
- `apps/web/src/app/(account)/account/page.tsx`
- `apps/web/src/app/(admin)/admin/announcements/page.tsx`
- `apps/web/src/app/(admin)/admin/attendance/page.tsx`
- `apps/web/src/app/(admin)/admin/audit/page.tsx`
- `apps/web/src/app/(admin)/admin/campuses/[id]/page.tsx`
- `apps/web/src/app/(admin)/admin/campuses/page.tsx`
- `apps/web/src/app/(admin)/admin/elections/[id]/page.tsx`
- `apps/web/src/app/(admin)/admin/elections/page.tsx`
- `apps/web/src/app/(admin)/admin/network/page.tsx`
- `apps/web/src/app/(admin)/admin/page.tsx`
- `apps/web/src/app/(admin)/admin/staff/page.tsx`
- `apps/web/src/app/(admin)/admin/users/page.tsx`
- `apps/web/src/app/(apply)/apply/new/page.tsx`
- `apps/web/src/app/(apply)/apply/page.tsx`
- `apps/web/src/app/(apply)/apply/status/page.tsx`
- `apps/web/src/app/(apply)/apply/submitted/page.tsx`
- `apps/web/src/app/(faculty)/faculty/announcements/page.tsx`
- `apps/web/src/app/(faculty)/faculty/attendance/page.tsx`
- `apps/web/src/app/(faculty)/faculty/classes/page.tsx`
- `apps/web/src/app/(faculty)/faculty/gradebook/page.tsx`
- `apps/web/src/app/(faculty)/faculty/page.tsx`
- `apps/web/src/app/(faculty)/faculty/students/page.tsx`
- `apps/web/src/app/(faculty)/faculty/tasks/[id]/grading/page.tsx`
- `apps/web/src/app/(faculty)/faculty/tasks/[id]/page.tsx`
- `apps/web/src/app/(faculty)/faculty/tasks/[id]/questions/page.tsx`
- `apps/web/src/app/(faculty)/faculty/tasks/page.tsx`
- `apps/web/src/app/(faith)/faith/page.tsx`
- `apps/web/src/app/(faith)/faith/reports/page.tsx`
- `apps/web/src/app/(faith)/faith/retreats/page.tsx`
- `apps/web/src/app/(faith)/faith/sacraments/page.tsx`
- `apps/web/src/app/(faith)/faith/service/page.tsx`
- `apps/web/src/app/(finance)/finance/assessments/page.tsx`
- `apps/web/src/app/(finance)/finance/fees/page.tsx`
- `apps/web/src/app/(finance)/finance/page.tsx`
- `apps/web/src/app/(finance)/finance/payments/page.tsx`
- `apps/web/src/app/(finance)/finance/reports/page.tsx`
- `apps/web/src/app/(parent)/parent/announcements/page.tsx`
- `apps/web/src/app/(parent)/parent/children/[id]/page.tsx`
- `apps/web/src/app/(parent)/parent/children/page.tsx`
- `apps/web/src/app/(parent)/parent/page.tsx`
- `apps/web/src/app/(parent)/parent/payments/page.tsx`
- `apps/web/src/app/(registrar)/registrar/academic/page.tsx`
- `apps/web/src/app/(registrar)/registrar/admissions/[id]/page.tsx`
- `apps/web/src/app/(registrar)/registrar/admissions/page.tsx`
- `apps/web/src/app/(registrar)/registrar/announcements/page.tsx`
- `apps/web/src/app/(registrar)/registrar/approvals/page.tsx`
- `apps/web/src/app/(registrar)/registrar/enrollment/page.tsx`
- `apps/web/src/app/(registrar)/registrar/page.tsx`
- `apps/web/src/app/(registrar)/registrar/reports/page.tsx`
- `apps/web/src/app/(registrar)/registrar/students/[id]/page.tsx`
- `apps/web/src/app/(registrar)/registrar/students/page.tsx`
- `apps/web/src/app/(scan)/scan/page.tsx`
- `apps/web/src/app/(student)/student/announcements/page.tsx`
- `apps/web/src/app/(student)/student/attendance/page.tsx`
- `apps/web/src/app/(student)/student/faith/page.tsx`
- `apps/web/src/app/(student)/student/fees/page.tsx`
- `apps/web/src/app/(student)/student/grades/page.tsx`
- `apps/web/src/app/(student)/student/page.tsx`
- `apps/web/src/app/(student)/student/schedule/page.tsx`
- `apps/web/src/app/(student)/student/tasks/[id]/page.tsx`
- `apps/web/src/app/(student)/student/tasks/page.tsx`
- `apps/web/src/app/(vote)/vote/[id]/ballot/page.tsx`
- `apps/web/src/app/(vote)/vote/[id]/page.tsx`
- `apps/web/src/app/(vote)/vote/[id]/receipt/page.tsx`
- `apps/web/src/app/(vote)/vote/[id]/results/page.tsx`
- `apps/web/src/app/(vote)/vote/[id]/verify/page.tsx`
- `apps/web/src/app/(vote)/vote/page.tsx`
- `apps/web/src/app/dashboard/page.tsx`
- `apps/web/src/app/notifications/page.tsx`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/sign-in/page.tsx`

## API controllers
- `apps/api/src/modules/academic/academic.controller.ts`
- `apps/api/src/modules/academic/reports.controller.ts`
- `apps/api/src/modules/admissions/admissions.controller.ts`
- `apps/api/src/modules/admissions/admissions.public.controller.ts`
- `apps/api/src/modules/announcements/announcements.controller.ts`
- `apps/api/src/modules/attendance/attendance.controller.ts`
- `apps/api/src/modules/audit/audit.controller.ts`
- `apps/api/src/modules/auth/auth.controller.ts`
- `apps/api/src/modules/elections/elections.controller.ts`
- `apps/api/src/modules/enrollment/enrollment.controller.ts`
- `apps/api/src/modules/excuses/excuses.controller.ts`
- `apps/api/src/modules/faith/faith.controller.ts`
- `apps/api/src/modules/finance/finance.controller.ts`
- `apps/api/src/modules/grading/grading.controller.ts`
- `apps/api/src/modules/health/health.controller.ts`
- `apps/api/src/modules/media/media.controller.ts`
- `apps/api/src/modules/network/network.controller.ts`
- `apps/api/src/modules/notifications/notifications.controller.ts`
- `apps/api/src/modules/portal/portal.controller.ts`
- `apps/api/src/modules/profiles/profiles.controller.ts`
- `apps/api/src/modules/students/students.controller.ts`
- `apps/api/src/modules/tasks/tasks.controller.ts`
- `apps/api/src/modules/tenancy/tenancy.controller.ts`
- `apps/api/src/modules/users/users.controller.ts`

## API modules
- `apps/api/src/modules/academic/academic.module.ts`
- `apps/api/src/modules/admissions/admissions.module.ts`
- `apps/api/src/modules/announcements/announcements.module.ts`
- `apps/api/src/modules/attendance/attendance.module.ts`
- `apps/api/src/modules/audit/audit.module.ts`
- `apps/api/src/modules/auth/auth.module.ts`
- `apps/api/src/modules/elections/elections.module.ts`
- `apps/api/src/modules/enrollment/enrollment.module.ts`
- `apps/api/src/modules/excuses/excuses.module.ts`
- `apps/api/src/modules/faith/faith.module.ts`
- `apps/api/src/modules/finance/finance.module.ts`
- `apps/api/src/modules/grading/grading.module.ts`
- `apps/api/src/modules/health/health.module.ts`
- `apps/api/src/modules/media/media.module.ts`
- `apps/api/src/modules/network/network.module.ts`
- `apps/api/src/modules/notifications/notifications.module.ts`
- `apps/api/src/modules/portal/portal.module.ts`
- `apps/api/src/modules/profiles/profiles.module.ts`
- `apps/api/src/modules/students/students.module.ts`
- `apps/api/src/modules/tasks/tasks.module.ts`
- `apps/api/src/modules/tenancy/tenancy.module.ts`
- `apps/api/src/modules/users/users.module.ts`

## Audit priorities for implementation
1. Compare each route against the role navigation registry and the API controller's role/tenant guards.
2. For each table, verify server-side pagination/filter/sort, safe exports, mobile fallback, and empty/loading/error states.
3. For each mutation, verify lifecycle preconditions, idempotency, audit transaction coupling, and tenant RLS.
4. Verify faculty tasks, submissions, gradebook, and attendance against assigned teaching loads only.
5. Verify student and guardian records through relationship-scoped API tests, not UI hiding.
6. Verify election lifecycle, voter eligibility snapshot, anonymous ballot separation, concurrency, receipt, tally, and recount.
7. Verify network governance capabilities are separately authorized; the existing network summary endpoint is read-only and must not be mistaken for a workflow control plane.
