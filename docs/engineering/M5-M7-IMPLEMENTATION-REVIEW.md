# M5–M7 Initial Implementation Review

**Baseline branch:** `test/11-role-tenant-qa`  
**Scope:** M5 Academic Management; M6 Attendance; M7 Grading & Assessment  
**Review result:** No feature in these modules is declared fully Complete. Statuses are reflected in `docs/FEATURE-TRACEABILITY-MATRIX.md`.

## 1. M5 — Academic Management

| Requirement | Finding | Status |
|---|---|---|
| M5.1 Curriculum versioning | No Curriculum model, effective academic-year version or historical curriculum linkage was found in the reviewed schema/API. | Missing |
| M5.2 Subject catalog | Subject CRUD exists with code, name, levelType, gradeLevel, College units, weight group and MAPEH relationships. MELC/CMO references, core/applied/specialized/elective taxonomy and versioning are absent. | Partially complete |
| M5.3 SHS strand subject mapping | Section and application records carry free-form program/track labels; no per-strand subject-set mapping for STEM/ABM/HUMSS/GAS/TVL was found. | Missing |
| M5.4 College curriculum with prerequisite trees & unit rules | Subject.units exists and College grade calculations use units. No prerequisite/corequisite graph, total program unit requirement or term-load cap model was found. | Partially complete |
| M5.5 Offering management per term | SectionSubject links section, subject, faculty, term and schedule; unique term offerings are supported. No open/close state, offering capacity or merged-class support was found. | Partially complete |
| M5.6 Section management | Section supports name, gradeLevel, levelType, program, adviser and capacity. Heterogeneous/homogeneous balancing and MAPEH/TLE split governance are absent. | Partially complete |
| M5.7 Timetable builder with conflict detection | AcademicService checks invalid schedule entries and rejects overlapping faculty, section or same-room bookings within a campus/term. The schedule is JSON with a free-text room string; the UI is a form-based schedule editor, not the catalog's full drag/drop/publish calendar. | Partially complete |
| M5.8 Room & facility registry | No Room/Facility model, availability windows or maintenance-block workflow was found. | Missing |
| M5.9 Academic calendar builder | AcademicYear and Term configuration exists. Holidays, school-day calendars, exam periods and distribution days were not found. | Partially complete |
| M5.10 Faculty load view & overload warnings | Faculty assignment and load views exist; no DepEd/department maximum thresholds or overload-warning rules were found. | Partially complete |
| M5.11 College scheduling types | Generic weekly day/time schedule and Subject.units exist. Automatic lecture/lab-hour derivation, MWF/TTh patterns and cross-enrollment rules were not found. | Partially complete |
| M5.12 Curriculum checklist / prospectus per student | No curriculum prospectus, degree audit or remaining-subject progress model was found. | Missing |
| M5.13 Smart sectioning assist | No section-balancing suggestion or optimizer was found. | Missing |
| M5.14 Cross-level specialist scheduling | Conflict detection can catch a shared faculty member's overlapping teaching loads in the same campus/term. A specialist-specific cross-level planning workflow is not present. | Partially complete |

### M5 source evidence reviewed

- `apps/api/prisma/schema.prisma`: AcademicYear, Term, Section, Subject and SectionSubject. No Curriculum or Room model was found.
- `apps/api/src/modules/academic/academic.controller.ts` and `academic.service.ts`: year/term, section, subject, faculty and load endpoints.
- `apps/api/src/modules/academic/academic.schedule-conflicts.ts`: pure schedule-overlap detection for faculty, section and room.
- `apps/web/src/components/registrar/AcademicSetup.tsx`: academic setup, section/subject creation, load assignment and schedule editor.
- `scripts/verify/academic-grading.mjs`: academic lists, faculty load view, level filtering and schedule-conflict checks.

## 2. M6 — Attendance

| Requirement | Finding | Status |
|---|---|---|
| M6.1 Homeroom attendance | Section/adviser roster and attendance sessions support homeroom roll call, with a null loadId distinguishing homeroom from subject sessions. Current completed trusted CI evidence must be rerun before release sign-off. | Partially complete |
| M6.2 Per-subject attendance | Attendance sessions and records support a SectionSubject load, including College subject attendance. Current completed trusted CI evidence must be rerun before release sign-off. | Partially complete |
| M6.3 Late & early dismissal logging | AttendanceRecord includes timeIn, timeOut and minutesLate; scan IN/OUT updates the same record. Guardian release authorization and early-dismissal tracking are not modeled. | Partially complete |
| M6.4 Absence reason codes & excuse workflow | ExcuseLetter supports guardian submissions, adviser decisions, audit events and family notifications. Reason is free text rather than configurable reason codes. | Partially complete |
| M6.5 Threshold alerts | No configurable threshold rules or automatic adviser/parent/guidance alerts for absence/tardiness counts or percentages were found in AttendanceService. | Missing |
| M6.6 SF2 feed | `GET /attendance/sf2` composes monthly section-level DepEd attendance data. Full M13 handoff and a current successful end-to-end SF2 workflow remain to be verified. | Partially complete |
| M6.7 Attendance analytics | Per-student and section summaries exist; full trend analytics, chronic-absence watchlists and intervention workflow are not established. | Partially complete |
| M6.8 Offline-tolerant capture | No local attendance queue, offline persistence, retry or conflict-safe synchronization was found in the web application. | Missing |
| M6.9 Perfect attendance recognition lists | No quarterly perfect-attendance recognition candidate/list workflow was found. | Missing |
| M6.10 RFID/biometric gate integration readiness | ID-based scan endpoints, scan ledger, IN/OUT and deduplication exist. No RFID/biometric device adapter, event-ingest contract or parent entry/exit alert pipeline was found. | Partially complete |

### M6 source evidence reviewed

- `apps/api/prisma/schema.prisma`: AttendanceRecord, AttendanceSession and AttendanceScan.
- `apps/api/src/modules/attendance/attendance.controller.ts` and `attendance.service.ts`: roster, mark, summary, SF2, session lifecycle and scan endpoints.
- `apps/api/src/modules/excuses/excuses.service.ts`: guardian-linked excuse submission, decision, notification and audit.
- `apps/web/src/components/faculty/AttendanceTaker.tsx` and `attendance/AdminAttendance.tsx`: manual attendance surfaces.
- `scripts/verify/attendance.mjs`: session uniqueness, scan ledger, wrong/unknown/duplicate scans, late/too-early rules, IN/OUT, closed-session and role restrictions.

## 3. M7 — Grading & Assessment

| Requirement | Finding | Status |
|---|---|---|
| M7.1 WW/PT/QA weighting per subject type | Fixed DO 8 weight families and MAPEH component grouping are implemented. Editable per-campus policy weight configuration was not found. | Partially complete |
| M7.2 Component score encoding & auto-computation | Batch WW/PT/QA score entry, maximum-score validation, automatic weighted initial grade and final transmutation exist. Full current-head E2E run has not completed successfully. | Partially complete |
| M7.3 Grade transmutation table management | A central official transmutation table and pure computation functions exist. Per-campus editable/versioned transmutation tables are absent. | Partially complete |
| M7.4 Quarterly consolidation & GWA | Term GWA is computed; College GWA is unit-weighted when units are present. Full quarter-to-quarter progression and promotion decision workflow needs further evidence. | Partially complete |
| M7.5 College term grading with INC/completion | College equivalent/remark grading exists. INC deadlines, completion submission and conversion workflow were not found. | Partially complete |
| M7.6 Grade lock & unlock approval | Finalize → review → lock and unlock-request approval exist, with audited break-glass unlock. Automatic lock at term close and complete Principal/Dean role-matrix evidence remain incomplete. | Partially complete |
| M7.7 Grade audit trail | Grade changes emit audit events. However, score-save audit metadata records counts of filled/saved/cleared cells rather than each score's before/after value; a dedicated immutable grade-history ledger was not found. | Partially complete |
| M7.8 Auto SF9 & SF10 generation | SF9 single/batch and SF10 report endpoints and CSV exports exist. Versioned report templates and complete M13 template governance are not established. | Partially complete |
| M7.9 Grade visibility rules | No publish/unpublish control was found. More seriously, `buildGradesPayload` reads all Grade rows for a student's enrollments without filtering on ClassRecordReview status or Grade.lockedAt. It returns saved component rows to the student portal before the record is reviewed/locked. This is a high-priority privacy/academic-governance defect requiring a server-side publication gate. | Missing |
| M7.10 Faculty deliberation workflow | ClassRecordReview supports a review gate, but no deliberation-session entity, failure-list workflow or promoted/retained/summer decision record was found. | Partially complete |
| M7.11 Basic Ed honors computation | No honors threshold/conduct-grade eligibility computation workflow was found. | Missing |
| M7.12 Dean's list computation | No College Dean's List eligibility/computation workflow was found. | Missing |
| M7.13 Remedial / retention workflows | No remedial, retention, summer-class or retake workflow was found. | Missing |
| M7.14 Competency/MELC mastery tracking | No competency/MELC mastery model or per-learner capture workflow was found. | Missing |

### M7 source evidence reviewed

- `apps/api/prisma/schema.prisma`: Grade, ClassRecordReview and GradeUnlockRequest.
- `apps/api/src/modules/grading/grading.service.ts`: score save, finalize, transmutation, review, lock, unlock and unlock requests.
- `apps/api/src/modules/grading/grading.transmutation.ts`: fixed transmutation table, weight-family and College-equivalent functions.
- `apps/api/src/modules/grading/grading.controller.ts`: role splits for grade read/write/review/unlock.
- `apps/api/src/modules/academic/reports.controller.ts` and `reports.service.ts`: SF9, SF10, SF5 and SF6 endpoints.
- `apps/api/src/modules/portal/portal-data.ts`: student portal grade payload; currently no publication/lock filter.
- `apps/web/src/components/faculty/Gradebook.tsx`: score entry, finalize, review/lock and unlock-request UI.
- `scripts/verify/academic-grading.mjs`: score validation, save/finalize, review, lock, blocked edits, unlock request and approval.

## 4. Priority issue — student grade publication gate

The student portal calls `buildGradesPayload`, which selects Grade rows by enrollment IDs and returns components/finals without checking whether the associated class record is reviewed or locked. The catalog requires portal views to respect deliberation/publication state. This is not just an unfinished UI control: it is a server-side data-disclosure boundary.

**Required next action:** before any production rollout, implement a server-side publish state/visibility rule and add negative integration tests proving that students and parents cannot retrieve draft, unreviewed or unpublished scores, including by direct API calls. Do not attempt to fix this by hiding frontend components alone.

No application code, schema, production data, credentials, environment variables or production deployment were modified during this review.
