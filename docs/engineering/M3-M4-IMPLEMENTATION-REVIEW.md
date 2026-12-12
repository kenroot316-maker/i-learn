# M3–M4 Initial Implementation Review

**Baseline branch:** `test/11-role-tenant-qa`  
**Scope:** M3 Student Information System; M4 Admissions & Registrar  
**Review result:** No feature in these modules is declared fully Complete. Statuses are reflected in `docs/FEATURE-TRACEABILITY-MATRIX.md`.

## 1. M3 — Student Information System

| Requirement | Finding | Status |
|---|---|---|
| M3.1 Student 360 profile | Registrar profile UI and `EnrollmentService.profile` aggregate enrollment history, guardian links, attendance, grades and finance. The reviewed payload/UI does not include the complete document vault and formation timeline described in the catalog. | Partially complete |
| M3.2 PSA birth certificate data capture | Person stores names, sex, birthDate, email, phone and free-form address; admissions stores birthPlace. The reviewed Person/Student schema does not store a PSA registry number or a complete PSA document metadata record. | Partially complete |
| M3.3 Guardian relationship management | Guardian and GuardianStudent models support multiple guardian-to-student links and a relationship string. Custody notes, pickup authorization and governed contact/portal-link mapping are not present in the reviewed model. | Partially complete |
| M3.4 Document vault with expiry tracking | MediaAsset is campus-scoped and checksum-backed, and admissions uses ApplicationDocument. No StudentDocument relation, document expiry date, student checklist/completeness or expiry workflow was found. The media subsystem also documents no antivirus scanning. | Partially complete |
| M3.5 Enrollment history & LRN management | Student has a unique nullable LRN and Enrollment records are unique per student/academic year; profile shows enrollment history. LRN format/authority validation and ESC voucher-code lifecycle were not found. | Partially complete |
| M3.6 Student search & duplicate detection | LRN uniqueness prevents duplicate LRN values. Admissions computes/stores an application duplicate key, but the reviewed public service only computes and persists it; a duplicate-candidate lookup/review workflow was not established. Fuzzy student identity matching is not evidenced. | Partially complete |
| M3.7 Bulk import/export | EnrollmentService has a batch enrollment operation and SF1 CSV export. No validated CSV/XLSX student migration import with row-level error reporting was found. Batch enrollment is not equivalent to legacy data import. | Partially complete |
| M3.8 Student ID & QR generation | No student-ID issuance model, QR payload/print workflow or dedicated verification evidence was found in the reviewed schema/API/UI. QR-based attendance/scanning elsewhere is not proof of the student ID feature. | Missing |
| M3.9 Student movement history | Enrollment history is visible per academic year. No dedicated transfer-in/out, section-change, progression/dropout movement event model with reasons was found. | Partially complete |
| M3.10 Sibling linking & family grouping | GuardianStudent permits a guardian to link to multiple children, supporting parent portal child lists. No separate family-group entity or sibling-discount calculation linkage was established. | Partially complete |
| M3.11 Basic health profile summary | Person/Student have no health summary fields in the reviewed schema; no health profile workflow was found. The Health module is a health-check endpoint, not a student clinic record system. | Missing |
| M3.12 Address & contact normalization | Person stores a single free-form address, email and phone. Admissions captures street/barangay/city/province, but PSGC-backed validation and normalized address/contact workflows are not evidenced. | Partially complete |
| M3.13 Alumni conversion | No Alumni model or graduation-to-alumni conversion process was found. | Missing |
| M3.14 Custom fields per campus | No custom-field definitions, typed values, visibility policy or campus schema extension engine was found. | Missing |

### M3 source evidence reviewed

- `apps/api/prisma/schema.prisma`: Person, Student, Guardian, GuardianStudent, Enrollment and MediaAsset models.
- `apps/api/src/modules/students/students.controller.ts`: minimal student list/create API.
- `apps/api/src/modules/enrollment/enrollment.service.ts`: directory, batch enrollment, learner profile and SF1 operations.
- `apps/web/src/components/registrar/StudentProfile.tsx`: profile view for demographics, LRN, enrollment history, guardians, attendance, grades and finance.
- `apps/api/src/modules/media/media.controller.ts` and `media.service.ts`: shared media asset upload/read/delete, not a full student document lifecycle.
- `apps/api/src/modules/admissions/admissions.public.service.ts`: duplicate key computation/storage on applications; no duplicate-candidate review flow found in the reviewed occurrences.

## 2. M4 — Admissions & Registrar

| Requirement | Finding | Status |
|---|---|---|
| M4.1 Online application portal | Public campus resolution, draft save/resume, uploads, defer/declare, submit, tracking-code status and applicant lookup exist. The current admissions design explicitly excludes application-fee payment. | Partially complete |
| M4.2 Application pipeline / kanban | Registrar queue and a fixed AdmissionStatus enum exist, including submitted, under review, needs documents, exam scheduled, waitlisted, approved/rejected and other states. The design record explicitly says ApplicationStage/PipelineConfig and configurable kanban stages are not modeled. | Partially complete |
| M4.3 Batch enrollment & enrollment period management | Campus admission windows are configurable and EnrollmentService has batch enrollment for existing students. Admissions decisions/provisioning are individual; bulk approval of applicant records into enrolled students was not evidenced. | Partially complete |
| M4.4 Enrollment register (master list) | Registrar enrollment directory, enrollment records and SF1/SF1 CSV export exist. Full real-time section/level slot and capacity management remains incomplete and is not proven by the current admission matrix. | Partially complete |
| M4.5 Entrance exam scheduling & results encoding | AdmissionStatus includes EXAM_SCHEDULED, but there are no EntranceExamSession or ExamResult models, session capacity, applicant self-registration or results workflow. | Missing |
| M4.6 Requirement checklist with OCR assist | AdmissionRequirement supports configurable per-window, per-level and applicant-type checklists; applicants upload/defer/declare documents and registrars review them. OCR extraction is explicitly not implemented. | Partially complete |
| M4.7 Interview/assessment appointment booking | No InterviewSlot/appointment booking, interviewer calendar or calendar sync workflow was found. | Missing |
| M4.8 Section assignment during enrollment | Acceptance transaction creates Person and Student and may create a draft Enrollment in the first matching section with remaining capacity. This is not a full manual/assisted section assignment flow with balancing and program/strand constraints; deterministic first-match behavior needs product/QA review. | Partially complete |
| M4.9 Transferee handling | Application captures previous school, address and last grade completed. No TransfereeEvaluation, subject-credit evaluation, placement recommendation or honor disposition workflow exists in the reviewed design record. | Partially complete |
| M4.10 Waitlisting & slot management | WAITLISTED is an application status. The design record explicitly states there is no WaitlistEntry queue or automatic slot-release/promotion. | Partially complete |
| M4.11 Application fee collection | The admissions design explicitly states application-fee payment is not part of the current slice. | Missing |
| M4.12 Re-enrollment campaign | No returning-student campaign, pre-filled re-enrollment packet or clearance workflow was found. | Missing |
| M4.13 Registrar certificates & transfer credentials | The design record explicitly says CertificateRequest and TransferCredential are not modeled; no request-to-issue workflow was found. | Missing |

### M4 source evidence reviewed

- `apps/api/src/modules/admissions/admissions.public.controller.ts` and `admissions.public.service.ts`: public applicant lifecycle and token-protected draft/status/document actions.
- `apps/api/src/modules/admissions/admissions.controller.ts` and `admissions.service.ts`: registrar review, decisions, requirement configuration, document status and campus-code rotation.
- `apps/api/prisma/schema.prisma`: AdmissionWindow, AdmissionRequirement, Application and ApplicationDocument.
- `apps/web/src/app/(apply)/` and `apps/web/src/components/registrar/admissions/`: public applicant and registrar review surfaces.
- `scripts/verify/admissions.mjs`: draft, token privacy, checklist, document deferral/declaration, submit/status, registrar review, tenant isolation, waitlist status, reopening, approval provisioning, duplicate approval refusal and admissions pause.
- `scripts/verify/admissions-rls.mjs`: admissions table RLS and runtime-role boundary checks.
- `docs/08-admissions.md` §5 and §4.4: useful honest limits for OCR, exams/interviews, waitlist promotion, transferee evaluation, application fees and certificates. Its §6 file inventory is explicitly dated 2026-10-14 and is stale for current source paths; do not use that old inventory table as current implementation evidence.

## 3. Additional risks and follow-up

1. **Applicant data handling:** the admissions document says uploads are validated by magic bytes and size, but no antivirus scanning/quarantine worker exists. Do not collect real applicants' sensitive documents on a host with unresolved security findings.
2. **Rate limiting:** public admissions throttling is process-local. The aggregate per-window submission cap provides a separate bound, but does not replace a shared distributed limiter for all abuse cases.
3. **Account invitation:** acceptance may create a student login with an unguessable temporary password, but the admissions service documents no email delivery/invite flow. An operational, secure first-login handoff is still needed.
4. **Section allocation:** acceptance can choose the first matching section with room and create a draft enrollment. Verify that this behavior is intended, deterministic under concurrency, and consistent with registrar approval policy.
5. **Duplicate detection:** a computed duplicate key is not sufficient by itself. Implement candidate retrieval, human review and false-positive handling before calling duplicate detection complete.
6. **No production applicant data in QA:** keep all admission verification synthetic and isolated.

No application code, schema, production data, credentials, environment variables or production deployment were modified during this review.
