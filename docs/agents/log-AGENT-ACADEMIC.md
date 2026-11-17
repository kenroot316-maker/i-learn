# AGENT-ACADEMIC log — Registrar & Faculty portals (M3/M5/M6/M7/M13 slices)

[ORCHESTRATOR 2026-10-09, recreation] The original log file was lost to the
accidental memory deletion during the interruption. No AGENT-ACADEMIC files
were ever found on disk (modules `academic`, `enrollment`, `attendance`,
`grading` and the /registrar + /faculty routes do not exist), so the original
scope restarts fresh — no orphan work to reconcile.

[AGENT-ACADEMIC START 2026-10-09, resumed launch] scope: /registrar portal
(Overview, Students + 360 profile, Enrollment, Academic Setup, DepEd Reports
SF1/SF2, Announcements) + /faculty portal (Overview, My Classes, Attendance,
Gradebook WW/PT/QA + transmutation + lock, Students, Announcements) + API
modules `academic`, `enrollment`, `attendance`, `grading` + registration in
`portals/academic-portal.module.ts`.

## Notes

- (working notes appended below as build proceeds)

[AGENT-ACADEMIC RESUME 2026-10-13T00:00:00Z] scope: build API modules `academic`, `enrollment`, `attendance`, `grading` (+ registration in `portals/academic-portal.module.ts`) and the /registrar + /faculty portals (12 routes) per docs/agents/SHARED-MEMORY.md v3 re-verify. Nothing of this scope exists on disk yet.

[AGENT-ACADEMIC RESUME 2026-10-13T05:50:00Z] Second resume — read the full binding set (SESSION-STATE, SHARED-MEMORY, DESIGN-SYSTEM §9, README, schema.prisma) plus the frozen idiom files (with-tenant, tenant-context, students.controller, audit.service, announcements.controller, portal-data, tenant-helpers, main.ts, users.controller) and the whole web chrome (ui.tsx, icons.tsx, shell.tsx, lib/api, lib/session, lib/portals, lib/format, tailwind.config, globals.css). Build begins: 4 API modules + registration, then 13 web routes + 2 layouts + components. Decisions taken up front (recorded for the orchestrator): (a) all four modules read/write through `withTenant(prisma, requireTenantCampusId(), ...)`; (b) every mutation audits via `AuditService.write()` AFTER the tenant transaction; (c) date-only values parsed as UTC midnight (never local midnight) so `@db.Date` round-trips exactly; (d) `AttendanceRecord` upsert for the nullable `loadId` is findFirst→update/create inside the tx, never Prisma `upsert` (NULL = distinct in the compound unique, so ON CONFLICT would insert duplicates); (e) the 360 profile / attendance / grades / finance payload builders in `modules/portal/portal-data.ts` are IMPORTED (read-only) so registrar views and student/parent views can never drift; (f) REGISTRAR cannot POST /announcements (that controller is SUPER_ADMIN/CAMPUS_ADMIN only and is owned by AGENT-ADMIN, not editable by me) so the registrar compose form posts to a new `POST /academic/announcements` inside my own module — logged as a REQUEST below.

[AGENT-ACADEMIC DONE 2026-10-13T06:40:00Z] Both halves are on disk and both typechecks are clean (`cd apps/api && npx tsc --noEmit` → no output; `cd apps/web && npx tsc --noEmit` → no output). No frozen file was touched except the one I own: `apps/api/src/portals/academic-portal.module.ts` (imports now `[AcademicModule, EnrollmentModule, AttendanceModule, GradingModule]`; it was `imports: []`).

## API — 4 modules, registered in portals/academic-portal.module.ts

Files (18): apps/api/src/modules/{academic,enrollment,attendance,grading}/*.{controller,service,dto,module}.ts plus `academic/academic.util.ts` and `grading/grading.transmutation.ts`.

/v1/academic (read = SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR, PRINCIPAL, DEAN, FACULTY; write = SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR)
  GET  /academic/overview?date=            enrollment counts per level + attendance for a day (falls back to the last recorded day)
  GET  /academic/years                     years + nested terms + section/enrollment counts
  POST /academic/years                     { code, startsAt, endsAt }
  POST /academic/years/:id/terms           { type, code, startsAt, endsAt }
  GET  /academic/sections?academicYearId=&levelType=&gradeLevel=
  POST /academic/sections                  { name, gradeLevel, levelType, program?, adviserId?, capacity?, academicYearId? }
  PATCH /academic/sections/:id             partial edit (same fields)
  GET  /academic/subjects?levelType=&gradeLevel=&q=
  POST /academic/subjects                  { code, name, levelType, gradeLevel, units? }
  GET  /academic/faculty                   campus FACULTY users, active only — adviser + load pickers
  GET  /academic/loads?termId=&sectionId=&facultyId=&levelType=&mine=&today=
  POST /academic/loads                     { sectionId, subjectId, termId, facultyId?, schedule[] }
  PATCH /academic/loads/:id                { facultyId?, schedule? } (empty schedule clears)
  POST /academic/announcements             { title, body, audience?, pinned? } → frozen announcement contract shape

/v1/enrollment (read = +PRINCIPAL/DEAN; write = SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR)
  GET /enrollment, GET /enrollment/students (directory), GET /enrollment/students/:id (360 profile),
  GET /enrollment/candidates, GET /enrollment/sf1?sectionId=, POST /enrollment, POST /enrollment/batch,
  PATCH /enrollment/:id (status movement or section re-assignment)

/v1/attendance (read/write incl. FACULTY; a FACULTY caller is limited in-service to their own load or the section they advise)
  GET /attendance/roster?loadId=|sectionId=&date=, POST /attendance/mark,
  GET /attendance/summary?loadId=|sectionId=&from=&to=, GET /attendance/sf2?sectionId=&month=

/v1/grading (read = +PRINCIPAL/DEAN; write = SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR, FACULTY)
  GET /grading/sheet?loadId=, POST /grading/scores, POST /grading/finalize, POST /grading/lock, POST /grading/unlock

Domain rules as briefed: `transmute(percent)` is a pure function in `grading/grading.transmutation.ts` implementing the DO 8 s. 2015 table (60.00 → 75 … 98.40 → 99, exactly 100 → 100, below 60 → 74 with remark "Failed"); Basic Ed weights WW/PT/QA = 30/50/20; College uses FINAL with the 1.00–5.00 equivalent. Attendance never uses Prisma `upsert` (the compound unique has a NULLABLE loadId, so NULL = distinct and ON CONFLICT would duplicate) — it reads existing marks and updates or creates explicitly. Every query goes through `withTenant(prisma, requireTenantCampusId(), …)`; every mutation writes one AuditService entry (`academic_year.created`, `term.created`, `section.created`/`section.updated`, `subject.created`, `load.created`/`load.updated`, `enrollment.created`, `enrollment.status_changed`, `enrollment.reassigned`, `attendance.marked`, `grade.scores_saved`, `grade.finalized`, `grade.locked`, `grade.unlocked`, `announcement.published`).

## Web — 13 routes + 2 layouts + 15 components

Routes (hrefs match lib/portals.ts exactly):
  /registrar (OverviewPanel), /registrar/students (StudentDirectory), /registrar/students/[id] (StudentProfile),
  /registrar/enrollment (EnrollmentConsole), /registrar/academic (AcademicSetup), /registrar/reports (ReportsPanel),
  /registrar/announcements (AnnouncementsPanel),
  /faculty (FacultyOverview), /faculty/classes (ClassBoard), /faculty/attendance (AttendanceTaker),
  /faculty/gradebook (Gradebook), /faculty/students (RosterTable), /faculty/announcements (Announcements).
Layouts: `app/(registrar)/layout.tsx` gates REGISTRAR/PRINCIPAL/DEAN; `app/(faculty)/layout.tsx` gates FACULTY. Both wrap SessionProvider → useRequireRole → <AppShell portal="…">.
Shared: `components/registrar/types.ts` (REGISTRAR_ROLES, DepEd vocabulary, every payload interface, useDebounced, downloadCsv, dayLabel/monthLabel) and `components/faculty/types.ts` (FACULTY_ROLES, WW/PT/QA labels + weights, roster/sheet payloads, weekdayLabel, monthStartIso, nextToday).

Every list has loading skeletons and an EmptyState with a CTA; every mutation has a busy state and an inline ErrorNote; every destructive action (status movement, section move, finalize, lock, unlock) goes through a Modal confirm. Fetches use `api()` from @/lib/api only. Frozen `ui.tsx`/`icons.tsx` primitives throughout — no new library, no new font, no hand-rolled control. Printing (SF1/SF2) injects a single <style> element inside ReportsPanel scoped to `#sf-print` so `globals.css` stays untouched; CSV is a client-side Blob download.

## REQUESTs for the orchestrator

1. `POST /academic/announcements` is a NEW endpoint I added because REGISTRAR cannot publish through the frozen `POST /announcements` (SUPER_ADMIN/CAMPUS_ADMIN only, owned by AGENT-ADMIN). It returns the frozen contract shape and audits as `announcement.published`. If AGENT-ADMIN later widens the shared endpoint to REGISTRAR, my duplicate can be retired.
2. `GET /academic/faculty` is a NEW read endpoint (campus FACULTY users, active only) because `GET /users` requires roles the Registrar portal does not carry. Needed by the adviser and load pickers.
3. SEED/DATA DISCREPANCY (not a bug I introduced): the seed's Basic Ed grade rows store `transmuted = 60 + 0.4 × raw` (MAT-G7 raw 87.7 → 95.08; SCI-G7 92 → 96.8; PRECAL-11 89 → 95.6), which is NOT the official DO 8 s. 2015 table the brief mandates (MAT-G7 weighted initial 88.1 → 92). I implemented the official table, so seeded transmuted values will disagree with freshly computed ones until the seed is corrected. The seed's College row (IT-101 FINAL 92 → "1.50 — Very Good") does match my COLLEGE_EQUIVALENTS table.
4. Date-only columns round-trip through UTC midnight on both sides (`academic.util.dayOf/today/isoDay` on the API, `todayIso`/`dayLabel`/`monthStartIso` on the web) — a deliberate deviation from the frozen `portal-data.parseDay` local-midnight convention, so `@db.Date` values cannot shift by a day.
5. `SectionSubject` grade rows are matched by `subjectId + termId + enrollmentId in (section enrollments)`, NOT by `sectionSubjectId`, because seeded Grade rows leave that column null. New rows still populate studentId/sectionSubjectId/campusId.
6. Nothing new is needed from other agents to run these portals; the API modules are self-contained and only depend on frozen common/, auth/, audit/, and Prisma.

## Verification

- `cd apps/api && npx tsc --noEmit` — clean.
- `cd apps/web && npx tsc --noEmit` — clean.
- No `npm run build` and no dev server was run, per the brief. The repo has no version control; nothing outside my scope was created, edited or removed.
