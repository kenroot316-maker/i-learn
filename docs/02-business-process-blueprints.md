# AASS — Business Process Blueprints

This document defines the canonical end-to-end business process blueprints for the **AASS (Automated Advance School System)**, a cloud-based multi-tenant SaaS platform for Philippine basic education (JHS/SHS) and college institutions. Each blueprint specifies the purpose, actors, triggers, inputs and outputs, the AASS modules touched, a target-state process flow, exception handling, and an **AS-IS vs TO-BE** comparison against the typical manual practices of Philippine schools. These blueprints are the authoritative bridge between the product vision (see [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md)) and the feature catalog (see [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md)); they also anchor the delivery sequencing in [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).

**Cross-references:** [01-vision-scope-and-stakeholder-analysis.md](01-vision-scope-and-stakeholder-analysis.md) · [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) · [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md) · [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) · [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md)

## How to Read This Document

- **Module IDs (M1–M15)** refer to the canonical AASS module catalog defined in [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md).
- **Roles** use the canonical AASS names: Super Admin, Campus Admin, Registrar, Principal (Basic Ed), Dean (College), Faculty, Student, Parent/Guardian, Accounting/Cashier, Faith Formation Coordinator (FFC), HR Officer.
- **Phases** P0–P4 follow [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md). "P2 (core), P3 (enhancement)" means minimal usable scope ships in P2 and reaches full scope in P3.
- **AS-IS** describes the typical current state in manually operated Philippine schools; **TO-BE** describes the process with AASS deployed. Mermaid diagrams show the happy path; exceptions follow each diagram.
- Every process executes inside an Organization → Campus → Academic Year → Term tenant scope enforced by PostgreSQL Row-Level Security (see [04-technical-architecture-and-tech-stack.md](04-technical-architecture-and-tech-stack.md)). Catholic-only processes (Process 9) are gated by the per-campus Faith Formation toggle.

---

## Process 1 — Admissions & Enrollment, Basic Education (JHS/SHS)

### Purpose

Convert an inquiry into an enrolled, sectioned, and properly recorded student in a single tracked pipeline — covering new students, transferees, and returning old students — while producing the enrollment data that feeds SF1 and the rest of the academic year.

### Actors

Parent/Guardian (primary applicant actor), Student (applicant), Registrar, Campus Admin, Accounting/Cashier, Faculty (entrance exam proctor), Super Admin (network-level enrollment policy).

### Trigger

Inquiry submitted (walk-in, phone, or website inquiry form) or the opening of the enrollment window for the incoming Academic Year.

### Inputs

- Inquiry record (contact details, grade level applied for, campus) and online application form data (M4)
- Requirements: PSA birth certificate, Form 137 / SF10 (transferees and old students), report card (SF9-based), good moral certificate (transferees), 2x2 photo, others per campus policy
- Entrance exam schedule slot selection and exam result
- Fee schedule per level (M9) for assessment

### Outputs

- Enrolled student record in M3 (SIS) with permanent record data seeded from SF10, plus section assignment in M5
- Official enrollment status and assessed billing account in M9
- Updated SF1 (Enrollment List) per section (M13)
- Enrollment funnel statistics for Campus Admin and Super Admin dashboards (M14)

### System Modules Touched

M4 Admissions & Registrar (primary), M9 Finance & Billing, M5 Academic Management, M3 SIS, M12 Communication & Portals, M13 Compliance & Government Reporting (SF1), M14 Analytics (OCR-assisted document intake, funnel analytics).

### Flow

```mermaid
flowchart TD
    A[Parent/Guardian submits inquiry<br/>web form or walk-in] --> B[Registrar qualifies inquiry<br/>M4 pipeline stage move]
    B --> C[Parent creates portal account<br/>and files online application M4]
    C --> D{Applicant type}
    D -->|New student| E[Schedule entrance exam<br/>slot booking in M4]
    D -->|Transferee| F[Upload requirements with<br/>OCR-assisted intake M14]
    D -->|Old student re-enrollment| G[Pre-filled re-enrollment form<br/>record verified in M3]
    E --> H[Entrance exam administered<br/>result encoded by Registrar]
    F --> H
    H --> I{Exam result and<br/>requirements complete?}
    I -->|No| I1[Conditional hold or deny<br/>notify via M12]
    I -->|Yes| J[Pay reservation fee<br/>M9 cashier or online]
    J --> K[Assess fees: tuition + misc<br/>+ previous balance M9]
    K --> L[Enrollment confirmation<br/>Registrar approves M4]
    L --> M[Section assignment M5<br/>manual or AI-assisted per Process 3]
    M --> N[Student record created in M3<br/>SF10 data seeded for transferees]
    N --> O[SF1 enrollment list<br/>auto-updated M13]
    O --> P[Welcome pack and credentials<br/>issued via M12 portals]
```

### Exceptions & Edge Cases

- **Incomplete requirements at confirmation:** Registrar may enroll conditionally with a tracked deficiency list and deadline; overdue deficiencies block SF1 inclusion and report card release (configurable per campus).
- **Transferee without Form 137/SF10:** temporary enrollment with document follow-up task; AASS generates a request letter template addressed to the previous school.
- **Failed entrance exam:** route to "denied" or "conditional/probationary admission" per campus policy; appeals logged in M4 with Campus Admin override (audit-trailed).
- **Section capacity reached:** M5 blocks over-enrollment beyond the DepEd-allowed class size; Registrar opens a new section or places the applicant on a waitlist with automatic promotion when a slot frees.
- **Reservation fee unpaid past deadline:** application auto-expires with courtesy reminders (M12); slot released back to the pool.
- **Previous balance carried over:** M9 includes the outstanding balance in the assessment; Campus Admin may grant a payment-plan exception.
- **Mid-year / late / over-age applicants:** partial-quarter fee proration (M9), back-dated entries limited by lock windows (M7), and age-bracket flags requiring a Registrar justification note.

### AS-IS vs TO-BE

| Aspect | AS-IS (typical manual PH school) | TO-BE (with AASS) |
|---|---|---|
| Inquiry capture | Logbooks, loose index cards, verbal notes | Structured pipeline in M4 with source tracking and funnel analytics |
| Application form | Paper form filled at the registrar window, retyped later | Online form with parent self-service, validated at entry |
| Requirements tracking | Checklist card in a folder; verbal follow-up | Digital checklist with expiry alerts and parent-visible status |
| Document intake | Photocopies filed physically, manual encoding | Upload with OCR-assisted extraction; registrar verifies extracted fields |
| Section assignment | Manual listing, often unbalanced | Balanced sectioning with AI assistance (Process 3) |
| SF1 | Handwritten/retyped at quarter end | Auto-generated continuously from enrollment data (M13) |
| Parent visibility | None — repeated phone calls to registrar | Real-time application status in the parent portal (M12) |

### Phase Availability

P1 (core admissions: applications, requirements checklist, reservation, SF1, portal skeletons), P2 (OCR-assisted intake maturity, full fee assessment integration), P3 (AI funnel analytics).

---

## Process 2 — Admissions & Enrollment, College Variant

### Purpose

Manage program applications through admission decisions and the **Certificate of Registration (COR)** lifecycle — program enrollment, unit/fee assessment, payment, official enrollment, and the add/drop window — while capturing CHED-reportable data at the source.

### Actors

Student (applicant/enrollee), Registrar, Dean (College), Accounting/Cashier, Program Chair / Dean's office staff (interview), Super Admin.

### Trigger

Opening of the college application period, release of entrance exam results, or start of the enrollment window for the incoming term (1st Semester, 2nd Semester, optional Summer).

### Inputs

- Online program application (M4): program choice, SHS strand, prior records
- Entrance exam result and/or interview sheet
- Requirements: PSA birth certificate, Form 137/SF10 or Honorable Dismissal, transcript for transferees/shiftees, good moral certificate
- Curriculum checklist of the chosen program (M5) with prerequisites; add/drop rules and window dates per term
- Fee schedule per program and year level (M9), including per-unit rates

### Outputs

- Admission decision record; enrolled student in M3
- **COR** issued (PDF and portal copy) showing program, subjects, units, schedule, and assessment
- Posted billing account in M9 (per-unit tuition + fees)
- Officially enrolled subject load with prerequisite-validated schedule, structured for the CHED semester enrollment report (M13)

### System Modules Touched

M4 Admissions & Registrar (primary), M5 Academic Management (curriculum, offerings, prerequisites), M9 Finance & Billing, M3 SIS, M13 Compliance & Government Reporting (CHED), M12 Communication & Portals, M14 Analytics.

### Flow

```mermaid
flowchart TD
    A[Student files program application<br/>online M4] --> B[Entrance exam and/or<br/>program interview]
    B --> C[Admission decision by Dean/<br/>Registrar in M4]
    C -->|Accepted| D[Student confirms slot<br/>and pays confirmation fee M9]
    C -->|Rejected or waitlisted| C1[Notify applicant M12<br/>log decision rationale]
    D --> E[Program enrollment:<br/>system proposes subjects from<br/>curriculum checklist M5]
    E --> F[Assessment computed:<br/>per-unit tuition + misc fees<br/>+ previous balance M9]
    F --> G[Payment: cashier OR online<br/>GCash/Maya/Dragonpay M9]
    G --> H{Assessment settled<br/>per policy?}
    H -->|No| H1[Hold enrollment;<br/>reminders via M12]
    H -->|Yes or plan approved| I[Registrar validates load<br/>and issues official COR]
    I --> J[Student status = Officially Enrolled<br/>M3; CHED data captured M13]
    J --> K[Add/drop window opens<br/>with prerequisite check M5]
    K --> L[Add/drop transactions<br/>auto-reassess fees M9]
    L --> M[Window closes;<br/>final load locked and COR revised]
```

### Exceptions & Edge Cases

- **Prerequisite failure at add/drop:** M5 blocks adding a subject whose prerequisites are unmet; Dean may grant an override with reason (audit-trailed, e.g., co-requisite concurrent enrollment).
- **INC (Incomplete) completion:** outstanding work completed in the following term; grade replacement flows through Process 7 before degree-audit impact.
- **Retake/re-enrollment of failed subjects:** schedule conflicts detected automatically; maximum load enforced (e.g., 18–24 units; overload requires Dean approval).
- **Shiftee between programs:** curriculum checklist re-mapped with subject-equivalence mapping in M5; gaps produce a deficiency plan.
- **Dropping below minimum load:** flags full-time status loss, affecting scholarships (M9) and CHED reporting classification; **total withdrawal** triggers the Process 8 refund workflow with CHED data correction.
- **Payment-plan enrollees:** COR issued upon approved plan and down payment per campus policy; later delinquency feeds Process 8 holds.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Application | Paper forms queued at registrar window | Online application with tracked status |
| Assessment | Hand-computed per-unit charges on assessment slips | Automated per-unit + fee computation with scholarships applied |
| COR | Typewritten or spreadsheet-based, reprinted on every change | System-generated COR, versioned, portal-downloadable |
| Add/drop | Paper add/drop slips, manual prerequisite checking | Guided add/drop with automatic prerequisite and conflict checks |
| CHED data | Recomputed manually each semester for reports | Captured at source; report generation is an export, not a project |
| Payment | Counter-only, long queues during enrollment | Counter plus GCash/Maya/Dragonpay online posting |

### Phase Availability

P1 (application, admission decision, COR issuance, assessment, payment), P2 (add/drop with full prerequisite engine refinement), P3 (CHED semester enrollment report and graduate tracer capture completion).

---

## Process 3 — Curriculum & Sectioning

### Purpose

Establish the authoritative curriculum per level/program, plan section offerings, and populate balanced sections from pre-enrolled students — using AI-assisted sectioning with human override — so that scheduling (Process 4) and grading (Processes 6–7) operate on a sound structural base.

### Actors

Campus Admin, Registrar, Principal (Basic Ed), Dean (College), Academic Coordinator, Super Admin (curriculum templates at network level).

### Trigger

Curriculum review period (annually or upon DepEd/CHED curriculum change), or the pre-enrollment milestone in the Academic Year calendar.

### Inputs

- Curriculum definitions: subjects per grade level (JHS), strand subjects per SHS track (STEM, ABM, HUMSS, GAS, TVL), program checklists with units (College), per DepEd SHS curriculum guides and CHED CMO-based requirements
- Section offering plan: number of sections, capacity limits, strand/program allocation, room inventory (M5)
- Pre-enrollment data: confirmed students from Processes 1–2 with demographics and prior academic records (M3)
- Sectioning policy weights (gender balance, academic spread, behavior/guidance notes where permitted)

### Outputs

- Approved curriculum versions per Academic Year (versioned, immutable once term starts)
- Section offerings with capacity, adviser (Basic Ed) and strand/program tags
- Populated, balanced sections with locked membership
- Sectioning variance report for Principal/Dean review

### System Modules Touched

M5 Academic Management (primary), M14 Analytics & AI (sectioning optimizer), M3 SIS (student attributes), M10 HR & Faculty (adviser availability), M12 Communication & Portals (section announcements).

### Flow

```mermaid
flowchart TD
    A[Super Admin / Campus Admin<br/>creates or revises curriculum<br/>per level and program M5] --> B[Principal / Dean reviews<br/>and approves curriculum version]
    B --> C[Plan section offerings:<br/>count, capacity, strands,<br/>programs, adviser assignment]
    C --> D[Pre-enrolled student pool<br/>pulled from M3]
    D --> E[AI-assisted sectioning run M14<br/>balances gender, academic spread,<br/>capacity, strand fit]
    E --> F[Draft section memberships<br/>generated]
    F --> G[Registrar / Coordinator manual<br/>review and override<br/>peer, sibling, guidance requests]
    G --> H{Section lock<br/>deadline reached?}
    H -->|No| G
    H -->|Yes| I[Sections locked;<br/>changes require Registrar<br/>override with reason]
    I --> J[Advisers and students notified<br/>via M12; sections feed Process 4]
```

### Exceptions & Edge Cases

- **Curriculum mid-year change (DepEd memo):** new curriculum version created; the in-flight term remains on the locked version.
- **Strand/program under- or over-subscription (SHS):** capacity exceeded → waitlist or approved strand transfer with credits review; under-subscribed section → merge or cancellation with automatic re-sectioning proposal.
- **Late enrollees after section lock:** Registrar override with a balancing recommendation (system suggests the least-impacted section).
- **Transferee equivalence:** subjects credited from the previous school mapped to curriculum items; gaps produce a deficiency plan.
- **Unsatisfiable sectioning constraints:** optimizer reports violated constraints ranked by configured priority; humans decide.
- **Balanced multisection grade levels (e.g., 8 sections G7):** lock-step membership rules keep advisory, Values Education, and homeroom rosters consistent.
- **College block sections vs free-elective mixing:** block enrollment for lower years; free mixing for GE/electives in upper years.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Curriculum | Photocopied checklists; versions unknown | Versioned digital curriculum per AY with approval trail |
| Section planning | Whiteboard counts and guesswork on enrollee mix | Data-driven offering plan from pre-enrollment numbers |
| Sectioning | Manual sorting of paper cards, often by enrollment order | AI-optimized balancing with constraint report and one-click apply |
| Overrides | Silent pencil swaps, no trace | Audited override with reason codes |
| Strand fit (SHS) | Manual checking of strand capacity | Capacity-aware strand allocation with waitlists |
| Communication | Bulletin board posting of section lists | Portal + SMS/push release with section adviser named |

### Phase Availability

P2 (curriculum management, offerings, manual sectioning), P3 (AI-assisted sectioning optimizer in M14 full scope).

---

## Process 4 — Scheduling & Teacher Loading

### Purpose

Produce conflict-free timetables — teacher load, section schedule, room allocation — that respect faculty qualifications and load limits, DepEd contact-time rules (especially SHS), and room inventory, then manage changes through a controlled substitution workflow published to all portals.

### Actors

Campus Admin / Academic Coordinator (scheduler), Principal (Basic Ed), Dean (College), HR Officer (faculty qualifications), Faculty (load and preferences), Registrar (SHS contact-time compliance), Super Admin.

### Trigger

Completion of section lock (Process 3) or curriculum approval; mid-term faculty changes (resignation, leave, new hire).

### Inputs

- Faculty profiles with qualifications, eligible subjects, max load, availability constraints (M10)
- Curriculum subject requirements per section (M5) and DepEd rules: SHS specialization contact time, JHS weekly time allotment per subject
- Room inventory with capacity and type (lab, workshop for TVL, computer lab, court/gym)
- Faculty preferences, prior-term overload history, and the campus bell schedule / period structure

### Outputs

- Master timetable per section; individual schedules for Faculty, Student, and room usage
- Teaching load distribution records in M10 (context for overload pay)
- Conflict-free schedule certification; substitution and swap logs
- Published schedules in student/faculty/parent portals (M12)

### System Modules Touched

M5 Academic Management (primary), M10 HR & Faculty (qualification and load data), M12 Communication & Portals (publication), M14 Analytics & AI (schedule optimizer, P4 maturity), M6 Attendance (consumes schedule for subject attendance).

### Flow

```mermaid
flowchart TD
    A[HR maintains faculty qualifications<br/>and eligible subjects M10] --> B[Coordinator assigns subjects<br/>to sections per curriculum M5]
    B --> C[System validates: qualification match,<br/>max load, certification for SHS specializations]
    C -->|Violation| C1[Flag assignment;<br/>require HR/Principal resolution]
    C -->|Valid| D[Timetable generation:<br/>periods, rooms, days M5]
    D --> E[Conflict detection engine:<br/>double-booked teacher, double-booked room,<br/>capacity, DepEd contact-time rules]
    E -->|Conflicts found| D
    E -->|Clean| F[Draft master timetable<br/>reviewed by Principal / Dean]
    F --> G[Schedule published to<br/>faculty, student, parent portals M12]
    G --> H[Change requests:<br/>swap, room move, substitution]
    H --> I{Approved by<br/>Principal / Dean?}
    I -->|Yes| J[Timetable versioned and republished;<br/>Faculty and students notified M12]
    I -->|No| H
    J --> K[Substitution log feeds<br/>attendance coverage and payroll context M10]
```

### Exceptions & Edge Cases

- **Faculty on extended leave:** substitution workflow assigns a qualified replacement; original load marked on-leave; records annotated for payroll.
- **SHS specialization not covered in-house:** flagged early; options are hiring (M10 requisition), network-shared faculty across campuses (M1), or an accredited part-timer.
- **Room shortage (esp. TVL workshops, labs):** room-sharing windows or off-site venue tagging; conflicts surfaced in the certification report.
- **Teacher absences day-of:** quick substitution call flow — Coordinator assigns an available teacher; the affected section's attendance taker is re-routed; log retained.
- **Mid-semester schedule change:** versioned timetable with effective date; attendance and grading histories keep the old schedule reference for the affected period.
- **Part-time faculty (college) and shifting:** availability windows enforced, unit load capped per contract type; morning/afternoon shift definitions supported as campus configuration.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Timetable construction | Manila paper grids and Excel, weeks of work | Rule-driven generation with instant conflict detection |
| Conflict checking | Discovered on the first day of classes | Prevented before publication |
| Teacher loading | Verbal agreements; load disputes common | Recorded assignments with qualification validation |
| SHS compliance | Manual checking of specialization hours | Automated DepEd contact-time validation |
| Changes | Handwritten substitution notes lost in shuffle | Workflow-managed swap/substitution with full audit trail |
| Publication | Bulletin boards; students learn changes by rumor | Instant portal + push/SMS publication (M12) |

### Phase Availability

P2 (manual scheduling with conflict detection, publication, substitution workflow), P4 (AI scheduling optimizer as flagship M14 capability).

---

## Process 5 — Attendance

### Purpose

Capture daily homeroom attendance (Basic Ed) and per-subject attendance (College) at source, trigger same-day absence notifications to parents, manage tardiness/absence thresholds through guidance escalation, and consolidate into SF2 with optional RFID/biometric gateway integration at scale.

### Actors

Faculty (attendance taker), Adviser (Basic Ed homeroom), Principal, Dean (College), Parent/Guardian (notification recipient), Guidance staff (escalation), Registrar (SF2), Student.

### Trigger

Start of each school day (homeroom period) or each class session (College, per subject meeting); student arrival/departure events (RFID/biometric, P4).

### Inputs

- Section rosters from locked sections (M5) and the class schedule (Process 4) for per-subject sessions
- Attendance markings: present, absent, tardy, half-day, excused (with reason), cutting
- Excuse letters / medical certificates uploaded via the parent portal (M12)
- Threshold configuration per campus (e.g., 3 tardies = notice; 20% absence = guidance referral; DepEd 75% attendance rule context)

### Outputs

- Daily and per-subject attendance records in M6
- Same-day parent notifications (push/SMS/email) for unexcused absences (M12)
- Escalation cases to Guidance with threshold triggers; chronic-absenteeism watchlist (M14)
- SF2 (Daily Attendance Report) per section per month (M13); attendance history on the student record (M3)

### System Modules Touched

M6 Attendance (primary), M12 Communication & Portals, M13 Compliance (SF2), M14 Analytics (at-risk early warning), M3 SIS (attendance history), M5 (schedule context), M7 Grading (attendance-dependent policies, e.g., exam permission).

### Flow

```mermaid
flowchart TD
    A[Faculty opens attendance<br/>for homeroom or class session M6] --> B[Mark students: present, absent,<br/>tardy, excused]
    B --> C[Submission before cutoff;<br/>unsubmitted rosters auto-flagged<br/>to Adviser / Coordinator]
    C --> D[Absence event published M6]
    D --> E{Excuse on file<br/>or portal excuse submitted?}
    E -->|Yes| F[Marked excused with reason<br/>and attachment]
    E -->|No| G[Automated parent notification<br/>push/SMS same day M12]
    F --> H[Threshold engine M6:<br/>tardiness count, absence rate,<br/>consecutive absences]
    G --> H
    H -->|Threshold breached| I[Case created for Guidance;<br/>adviser and parent engaged]
    H -->|Within limits| J[Normal monitoring]
    I --> K[Intervention logged;<br/>follow-up tasks]
    J --> L[SF2 monthly consolidation<br/>per section M13]
    K --> L
    L --> M[Attendance history posted to<br/>student record M3; analytics M14]
    N[Optional RFID / biometric gateway<br/>events P4] -.-> B
```

### Exceptions & Edge Cases

- **Faculty fails to submit:** cutoff auto-flag; Coordinator dashboard shows unsubmitted rosters; system can default unmarked to present per campus policy (configurable, default off). **Campus network outage:** offline marking queued and synced.
- **Whole-class absence (field trip, activity):** mass excuse event created by Faculty/Campus Admin so notifications are suppressed.
- **Excuse letter disputes:** parent-submitted excuses enter an approval queue for Adviser/Guidance; status visible to parents.
- **Late enrollees/transferees:** attendance history begins at enrollment; SF2 shows partial coverage with enrollment date.
- **Student leaves campus early:** gate-out event (P4 RFID) reconciled against dismissal records; unexplained early exits notify parents.
- **College per-subject cutting pattern:** homeroom-present-but-subject-absent detection feeds disciplinary workflow and cutting counts.
- **Attendance-dependent policy:** campus rule may bar exam-taking below an attendance percentage; M7 enforces with Registrar override.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Recording | Paper attendance sheets per section, transcribed monthly | One-tap digital marking at source, per homeroom or subject |
| Parent notification | None or delayed; parents learn of absences days later | Same-day automated push/SMS on unexcused absence |
| Threshold monitoring | Manual spotting of chronic absentees | Automatic thresholds, guidance case creation, watchlists |
| SF2 | Handwritten monthly, error-prone transcription | Auto-consolidated SF2 export per section per month |
| Excuse handling | Paper letters in a folder | Portal submission with approval workflow and attachments |
| College attendance | Often skipped entirely | Per-subject capture feeding cutting detection and exam rules |
| Gate events | Guard logbook | RFID/biometric sync (P4) reconciled with homeroom records |

### Phase Availability

P2 (digital attendance, notifications, thresholds, SF2), P4 (RFID/biometric gateway integration and device marketplace).

---

## Process 6 — Grading & Academic Cycle, Basic Education

### Purpose

Execute the DepEd-aligned quarterly grading cycle end to end: weighted component setup (Written Works, Performance Tasks, Quarterly Assessment), grade capture, transmutation, quarter lock, faculty deliberation, promotion decisions, and generation of SF9 report cards and SF10 permanent records.

### Actors

Faculty (subject grades), Adviser (consolidation), Principal (deliberation chair, approval), Registrar (records, SF10), Parent/Guardian, Student, Campus Admin (weights configuration).

### Trigger

Start of each quarter (assessment setup), end of each quarter (grade submission deadline), and end of the school year (promotion cycle).

### Inputs

- DepEd grading component weights per learning area and grade level (JHS: WW/PT/QA; SHS strand subjects same structure)
- Assessment records: scores from quizzes, assignments, performance tasks, quarterly exams captured in M7
- Transmutation table (DepEd initial grade → quarterly grade) and attendance summary (Process 5) affecting promotion rules
- Faculty deliberation outcomes: retention, promotion, remediation, intervention notes; previous-grade records from SF10

### Outputs

- Quarterly grades per subject per student in M7
- SF9 (Report Card) per student per quarter, printable and portal-visible (M13)
- SF10 (Permanent Record) updated cumulatively per grade level (M13/M3)
- SF5 (Promotion Report) per section per grade level with promotion/retention decisions and deliberation references; parent-portal grade release after lock (M12)

### System Modules Touched

M7 Grading & Assessment (primary), M13 Compliance (SF5/SF9/SF10), M5 Academic Management (learning areas, sections), M6 Attendance (promotion inputs), M12 Communication & Portals (grade release), M14 Analytics (grade trend and at-risk flags), M3 SIS (permanent record).

### Flow

```mermaid
flowchart TD
    A[Campus Admin configures component<br/>weights per learning area and<br/>grade level per DepEd M7] --> B[Faculty records assessments<br/>scores per component M7]
    B --> C[System computes weighted<br/>initial grade and transmutes<br/>to quarterly grade]
    C --> D[Grade submission before<br/>quarter deadline]
    D --> E{All subjects<br/>submitted?}
    E -->|No| E1[Reminders to Faculty;<br/>escalation to Principal M12]
    E -->|Yes| F[Quarter grade lock M7]
    F --> G[Faculty deliberation:<br/>per-student review, incomplete work,<br/>remediation and intervention notes]
    G --> H[Promotion decision per student<br/>Principal approval; SF5 generated M13]
    H --> I[SF9 report card generated<br/>per student, per quarter M13]
    I --> J[Grade release to parent and<br/>student portals M12]
    J --> K[SF10 permanent record<br/>updated cumulatively M13 / M3]
    K --> L[Year-end archive:<br/>grades immutable, next quarter opens]
```

### Exceptions & Edge Cases

- **Incomplete (INC) quarterly grades:** allowed with a remediation plan and completion deadline; auto-converts per campus policy if unresolved.
- **Transferee mid-quarter:** partial grades pro-rated; minimum assessment count enforced or overridden by Principal.
- **Grade change after lock:** requires Principal authorization with reason; both values and the change are audit-logged; SF9/SF10 regenerate with change history.
- **Failed learning areas at year-end:** summer class enrollment (M4/M5) or remediation per DepEd rules; SF5 reflects conditional promotion where applicable.
- **Attendance-based non-promotion:** the DepEd 75% attendance rule is surfaced in the deliberation view from M6 data.
- **Parent grade disputes:** the portal shows the component breakdown from locked data; deliberation records and the audit trail support resolution. Honor computation uses only locked grades per DepEd guidelines.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Class records | Teachers' notebooks/Excel class records, varied formats | Standardized digital class record with enforced DepEd weights |
| Transmutation | Manual lookup, arithmetic errors common | Automatic DepEd transmutation, deterministic |
| Submission | Photocopied class records to registrar at quarter end | Deadline-driven digital submission with escalation |
| Deliberation | From loose printouts and memory | Deliberation workbench with grades, attendance, and notes together |
| SF9 / SF10 | Handwritten report cards; SF10 reconstructed by hand at move-up/transfer | Auto-generated report cards; continuously maintained digital permanent record |
| Parent access | Quarterly card distribution day (queues at school) | Portal release upon lock, component-level transparency |

### Phase Availability

P2 (full cycle: weights, capture, transmutation, lock, deliberation, SF5/SF9/SF10).

---

## Process 7 — Grading & Academic Cycle, College

### Purpose

Run the term-based college grading cycle — preliminary, midterm, final — through class card/grade sheet submission deadlines, registrar validation, GWA computation with units, INC/retake handling, academic standing decisions (probation, dismissal), and dean's list/honors computation.

### Actors

Faculty (grade encoding), Registrar (validation and posting), Dean (College) (approval, standing decisions), Student, Accounting/Cashier (holds context), Super Admin.

### Trigger

Each grading milestone deadline in the term calendar (prelim, midterm, final exam week end), and end-of-term academic council review.

### Inputs

- Term grading scale per program (e.g., 1.00–5.00 or percentage-based) configured per campus
- Component scores per subject (quizzes, exams, papers, practicals) in M7; enrollment data with units per subject (Process 2)
- Completion (INC) records and deadlines from prior terms; retake histories and repeated-subject policies
- Scholarship and honors policies (GWA cut-offs, load minimums, no-failing rules)

### Outputs

- Posted term grades per subject per student; class cards signed off
- GWA per term and cumulative GWA with unit weighting
- Academic standing classification: regular, probation, dismissed (with appeal path)
- Dean's list and honors eligibility lists; INC turn-around tracking; data for CHED graduate tracer and academic analytics (M13/M14)

### System Modules Touched

M7 Grading & Assessment (primary), M4 Admissions & Registrar (validation, posting), M5 Academic Management (subjects, units, curriculum), M9 Finance (holds affecting grade release per policy), M12 Communication & Portals, M14 Analytics (standing trends, honors computation), M3 SIS.

### Flow

```mermaid
flowchart TD
    A[Term opens; Faculty records<br/>component scores M7] --> B[Prelim deadline:<br/>class card submission M7]
    B --> C[Registrar monitors submission<br/>compliance; Dean notified of laggards]
    C --> D[Midterm deadline cycle<br/>repeats submission and monitoring]
    D --> E[Final grades submitted<br/>before registrar cut-off]
    E --> F{Registrar validation:<br/>completeness, range,<br/>policy consistency}
    F -->|Errors| F1[Return to Faculty<br/>with annotations]
    F1 --> E
    F -->|Valid| G[Dean approves;<br/>grades posted M7]
    G --> H[GWA computed with<br/>unit weighting; INC and retake<br/>rules applied]
    H --> I[Academic standing evaluated:<br/>regular / probation / dismissed]
    I --> J[Dean's list and honors<br/>computed per policy M14]
    I --> K[Standing notices issued;<br/>probation contracts tracked;<br/>appeals to Dean logged]
    G --> L[Grades visible in student portal;<br/>grade release holds respected M9]
    H --> M[INC completion workflow:<br/>deadline tracked, grade replacement]
    M --> H
```

### Exceptions & Edge Cases

- **INC resolution:** completion work done within the set deadline (typically the following term); Faculty submits the replacement grade; post-deadline INC converts per policy (e.g., to 5.00/F).
- **Dropped vs failing:** withdrawal before the drop deadline (Process 2) marked "Dropped"; after the deadline, "Dropped/Failing" per policy.
- **Retake counting:** repeated subjects included in GWA per policy variant (best grade, latest grade, or both counted) — campus-configurable.
- **Grade disputes:** student files within the dispute window; Dean adjudicates; post-posting corrections require Dean authorization and full audit trail and re-run honors computation.
- **Financial hold:** campus policy may withhold the portal grade view or official documents (never the internal record) when accounts are delinquent (M9), respecting DepEd/CHED constraints.
- **Probation to dismissal path:** automatic flags after consecutive failing terms; dismissal requires Dean and academic council action with appeal.
- **Faculty deadline misses (esp. part-timers):** escalated to Program Chair; system can auto-finalize from computed standing per campus policy (configurable, default off).

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Class cards | Paper sheets hand-collected from faculty, chased for weeks | Deadline-tracked digital submission with automatic escalation |
| Validation | Manual scanning for out-of-range or missing grades | Rule-based validation at submission |
| GWA | Calculator and spreadsheet per student | Automatic unit-weighted computation |
| Standing decisions | Reconstructed each term from folders | Continuous standing engine with probation tracking |
| Dean's list | Hand-tallied, disputed | Policy-driven computation from posted grades |
| INC tracking | Sticky notes and memory | Deadline-tracked workflow with auto-conversion |
| Student access | Grades posted on bulletin boards or released at registration | Portal release with breakdown per policy |

### Phase Availability

P2 (class cards, submission deadlines, registrar validation, GWA), P3 (academic standing engine, dean's list/honors, CHED graduate tracer data).

---

## Process 8 — Finance & Billing

### Purpose

Operate the complete tuition and fees lifecycle: fee structures per level/program, assessment at enrollment, payment plans, scheduled billing, multi-channel collections (cashier and online), automatic official receipt (OR) issuance, reconciliation, delinquency management, refunds and withdrawals under DepEd refund rules, scholarships and discounts, and financial reporting.

### Actors

Accounting/Cashier (primary), Parent/Guardian, Student, Registrar (assessment context), Campus Admin (fee setup, holds policy), Super Admin (network pricing), Principal/Dean (scholarship endorsements).

### Trigger

Enrollment confirmation (Processes 1–2), scheduled billing dates per payment plan, payment events, withdrawal requests, and month-end close.

### Inputs

- Fee structure per level/program: tuition, registration, itemized miscellaneous fees (lab, library, sports, insurance), per-unit rates (College)
- Enrollment data (grade level, strand/program, units) from M3/M4/M5; previous balance and prior credit memos
- Payment plan selection: annual, semi-annual, quarterly, monthly; plan surcharge rules
- Scholarships/discounts: academic, sibling, employee-dependent, government voucher programs, faith-based grants
- Payment events: cashier transactions, GCash/Maya/Dragonpay/Xendit webhooks, bank transfer postings; withdrawal dates (for DepEd refund computation)

### Outputs

- Statement of account per student (portal + printable); Official Receipts auto-issued with BIR-aligned sequential numbering
- Reconciled cash, online settlement, and bank reconciliation reports
- Delinquency workflow artifacts: reminders, hold policies applied (records, exam permit, portal), collection notes
- Refund computations and credit memos; financial reports: collections per channel, aging, scholarship utilization, revenue per campus (M14/Metabase)

### System Modules Touched

M9 Finance & Billing (primary), M12 Communication & Portals (statements, reminders, payment links), M3 SIS (student-finance linkage), M4 (enrollment holds interplay), M14 Analytics (financial BI), M13 (report exports), M1 (per-organization financial configuration).

### Flow

```mermaid
flowchart TD
    A[Campus Admin / Super Admin maintains<br/>fee structure per level and program M9] --> B[Enrollment confirmed<br/>Processes 1-2]
    B --> C[System assessment:<br/>tuition + itemized misc fees<br/>+ previous balance M9]
    C --> D[Scholarships and discounts<br/>applied per eligibility M9]
    D --> E[Parent selects payment plan<br/>annual / semi-annual / quarterly / monthly]
    E --> F[Billing schedules generated<br/>with due dates]
    F --> G{Collection channel}
    G -->|Over-the-counter| H[Cashier collects<br/>and posts payment; OR auto-issued]
    G -->|Online| I[Parent pays via GCash / Maya /<br/>Dragonpay / Xendit or bank transfer;<br/>webhook confirms]
    I --> J[Auto OR issuance on<br/>settled payment]
    H --> K[Reconciliation job:<br/>cash vs posted vs bank vs gateway]
    J --> K
    K --> L[Aging and delinquency engine:<br/>reminders escalate via M12]
    L --> M{Delinquent beyond<br/>policy threshold?}
    M -->|Yes| N[Hold policies applied:<br/>exam permit, records, portal view<br/>per campus policy]
    M -->|No| O[Normal monitoring]
    P[Withdrawal request filed] --> Q[Refund computed per<br/>DepEd refund rules; credit memo<br/>or refund disbursement]
    N --> O
    K --> R[Financial reports and<br/>dashboard BI M14]
```

### Exceptions & Edge Cases

- **Partial payments and overpayments:** automatic allocation across oldest due items per policy; overpayment becomes a credit memo applied to the next billing or refundable per policy.
- **Gateway settlement delay/failure or returned bank transfer:** payment marked pending until webhook confirmation; reconciliation isolates orphans; no OR until settlement; reversals notify the parent and reset the delinquency clock to the original due date.
- **Duplicate/voided OR:** sequential voiding with reason and supervisor approval; records never deleted.
- **Scholarship applied late:** retroactive credit memo recomputes the plan; remaining schedule rebalanced.
- **Mid-year fee changes (approved by Super Admin):** apply to new enrollments; enrolled students keep locked rates unless the memo states otherwise.
- **Sibling/multi-campus families (network tenant):** consolidated billing view across campuses for the parent (M1 organization-level linkage).
- **Refund disputes (withdrawal timing):** the timestamped withdrawal request drives the DepEd-rule computation; disputes resolve against that record.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Assessment | Hand-computed on paper assessment slips | Automatic from fee structures and enrollment data |
| Payment channels | Cash only at a single cashier window, long enrollment queues | Cashier plus GCash, Maya, Dragonpay/Xendit, bank transfer |
| OR issuance | Handwritten receipts; numbering errors and fraud risk | Sequential auto-issued ORs, void-with-approval only |
| Reconciliation | Endless notebook and spreadsheet matching | Scheduled reconciliation job with variance report |
| Reminders and holds | Text blasts from personal phones; informal record holds | Policy-driven reminders and threshold-based holds applied consistently (M12) |
| Refunds | Negotiated case by case | DepEd-rule-driven computation with timestamped withdrawal |
| Scholarships | Register in a notebook; often misapplied | Eligibility-tagged auto-application with utilization reports |
| Reporting | Month-end manual tally for the owner/director | Continuous BI dashboards (M14/Metabase) |

### Phase Availability

P1 (minimal fee assessment support for enrollment confirmation), P2 (full billing, collections, OR, reconciliation, delinquency, refunds, discounts), P3 (advanced scholarship workflows, cross-campus consolidated parent billing, financial BI maturity).

---

## Process 9 — Faith Formation Cycle (Catholic Campuses Only, M11)

> **Toggle rule:** this entire process exists only on campuses where the Catholic Faith Formation module (M11) is enabled. Non-Catholic campuses (and non-sectarian tenants) see no trace of M11 — no menu items, no data capture, no reports, no API surface. Faith data is partitioned at the module level so enabling/disabling does not orphan records (see [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) and [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

### Purpose

Run the complete spiritual formation program of a Catholic campus: Religion/Christian Living Education grades, annual retreats and recollections, Christian service hours with approval workflow, Mass/liturgical attendance, sacramental records lifecycle (baptism, first communion, confirmation), and the annual Spiritual Formation Report per student — with highly sensitive sacramental data under restricted access.

### Actors

Faith Formation Coordinator (FFC, process owner), Faculty (Religion/Christian Living subject teachers), Chaplain/Parish priest (retreats, Masses, sacramental verification), Campus Admin (toggle and configuration), Student, Parent/Guardian, Principal (integration with the academic cycle), Registrar (restricted sacramental data requests).

### Trigger

Academic year start (Religion subjects and formation calendar), scheduled retreat/recollection dates, student service-hour submissions, Mass events, and the annual report period.

### Inputs

- Religion/Christian Living Education grades from M7 (same grading engine, separate formation view)
- Formation calendar: retreats, recollections, Mass schedules, penitential services
- Christian service hour submissions: activity, date, hours, supervisor sign-off; Mass attendance captures via event QR check-in/out
- Sacramental records: baptism, first communion, confirmation (dates, church, minister, certificate images)
- Formation rubrics and spiritual goals per grade/year level

### Outputs

- Formation view per student combining religion grades, retreat attendance, service hours, and Mass attendance
- Approved Christian service hours tally (with completion thresholds per level)
- Updated, access-controlled sacramental records
- Annual Spiritual Formation Report per student — auto-composed from formation data with FFC narrative; parent formation summaries via portal (M12); FFC/clergy dashboards (M11/M14)

### System Modules Touched

M11 Faith Formation (primary), M7 Grading & Assessment (religion grades source), M12 Communication & Portals, M3 SIS (student linkage), M14 Analytics (formation dashboards), M5 (formation activity scheduling), M13 (report assembly context).

### Flow

```mermaid
flowchart TD
    A[Campus Admin enables M11<br/>toggle per campus] --> B[FFC plans formation calendar:<br/>retreats, recollections, Masses M11]
    A2[Faculty encode Religion / Christian Living<br/>grades via standard grading engine M7] --> C[Grades flow into formation view M11]
    B --> C
    C --> D[Student logs Christian service hours<br/>with supervisor sign-off M11]
    D --> E{FFC approval<br/>workflow}
    E -->|Approved| F[Hours credited to<br/>level threshold tally]
    E -->|Rejected| D
    B --> G[Retreat / recollection held;<br/>attendance recorded M11]
    B --> H[Mass / liturgical event:<br/>attendance via event QR M11]
    F --> I[Formation data consolidated<br/>per student]
    G --> I
    H --> I
    J[Sacramental records lifecycle:<br/>verify, update, annotate M11<br/>restricted access role-gated] --> I
    I --> K[Annual Spiritual Formation Report<br/>auto-composed; FFC adds narrative]
    K --> L[Parent visibility via portal M12;<br/>clergy / FFC dashboards M14]
```

### Exceptions & Edge Cases

- **Non-Catholic student enrolled in a Catholic campus:** religion class participation handled per school policy (opt-out or parallel Values Education); the formation report notes the arrangement; sacramental records are simply absent.
- **Sacramental record missing (e.g., unconfirmed student):** FFC tracks pending sacraments as pastoral follow-ups; certificates requested from families; restricted-access upload when provided.
- **Service hour authenticity concerns:** approval workflow includes supervisor verification and FFC review; disputed hours logged as pending with notes.
- **Mass QR capture failures (dead phone, lost QR):** manual attendance roster by FFC with reconciliation.
- **Retreat absence (illness, family emergency):** mandatory retreat rescheduled to a make-up batch or alternative formation activity per campus policy; documented in the formation report.
- **Toggle disabled mid-year (campus converts to non-Catholic operation):** M11 data sealed read-only and excluded from all views; re-enabling restores; deletion only via the Data Privacy retention policy ([05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).
- **Sacramental data requests (parish verification letters) and clergy access:** generated only by FFC/Chaplain roles with purpose-scoped accounts; every access audit-logged given the high sensitivity classification; no access to academic or financial data beyond formation context.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Religion grades | Kept in the same class record but rarely surfaced in formation context | Integrated formation view combining grades and activities |
| Retreats/recollections | Paper attendance lists, lost after the event | Calendar-managed events with recorded attendance and narratives |
| Service hours | Students self-report on paper; approval informal | Logged submissions with supervisor sign-off and FFC approval workflow |
| Mass attendance | Headcounts or guesswork | Event QR capture with per-student history |
| Sacramental records | Filing cabinets in the campus ministry office; access uncontrolled | Digitized, role-gated, audit-logged restricted records |
| Formation report | Written by hand per student at year end | Auto-composed draft with FFC narrative, per student |
| Parent visibility | None until year-end | Ongoing formation summary in the parent portal |

### Phase Availability

P3 (full M11 delivery: grades integration, retreat/service/Mass capture, sacramental records, formation reports, dashboards).

---

## Process 10 — Compliance & Government Reporting (M13)

### Purpose

Capture DepEd/CHED-reportable data at the source (never re-encoded), generate official school forms and government reports on schedule, route them through registrar review and sign-off, and assemble accreditation evidence (PAASCU) with minimal manual gathering.

### Actors

Registrar (primary owner), Campus Admin, Principal (Basic Ed forms sign-off), Dean (College CHED reports), Super Admin, IT/Admin support (LIS/EBEIS interoperation), Accounting (tuition data where applicable).

### Trigger

Ongoing: every enrollment, attendance, and grading transaction writes report-ready data. Periodic: DepEd LIS/EBEIS update windows, quarter/term ends, school year close, CHED semester deadlines, PAASCU survey visits.

### Inputs

- Enrollment masterlist data (M3/M4): learner reference numbers (LRN), demographics
- Attendance records (M6) for SF2; section enrollment and grade/promotion data (M5/M7) for SF5/SF6; grades and permanent-record data (M7) for SF9/SF10
- College enrollment with units, programs, and completion data for CHED semester enrollment reports and graduate tracer
- Accreditation instrument requirements (PAASCU): faculty credentials (M10), student services records, facilities, community involvement

### Outputs

- Official forms: SF1 (Enrollment List), SF2 (Daily Attendance), SF5 (Promotion), SF6 (Summarized Promotion), SF9 (Report Card), SF10 (Permanent Record) — generated, reviewed, exportable/signable
- LIS/EBEIS-compatible exports and interoperation datasets (learner profiles, enrollment, section data)
- CHED semester enrollment report and graduate tracer dataset (college campuses)
- PAASCU evidence pack: indexed evidence per instrument area, versioned per survey cycle; compliance calendar with deadline tracking and completeness audits

### System Modules Touched

M13 Compliance & Government Reporting (primary), M3 SIS, M4 Admissions & Registrar, M5, M6, M7, M10 (faculty credentials for accreditation), M9 (financial disclosures where applicable), M14 (completeness analytics).

### Flow

```mermaid
flowchart TD
    A[Data captured at source:<br/>enrollment M4/M3, attendance M6,<br/>grades M7, load M5] --> B[M13 continuous report-ready<br/>data layer]
    B --> C{Reporting period<br/>reached?}
    C -->|Quarter / month| D[Generate SF1, SF2<br/>per section]
    C -->|Quarter / year-end| E[Generate SF5, SF6,<br/>SF9, SF10]
    C -->|Semester college| F[Generate CHED semester<br/>enrollment report; graduate tracer data]
    C -->|Accreditation cycle| G[Assemble PAASCU<br/>evidence pack M13]
    D --> H[Registrar review:<br/>completeness and accuracy checks]
    E --> H
    F --> H
    G --> H
    H -->|Discrepancies| H1[Exception list routed to<br/>owning module for correction<br/>at source, then regenerate]
    H1 --> D
    H -->|Approved| I[Registrar / Principal / Dean<br/>sign-off; export and print M13]
    I --> J[Submit to DepEd LIS / EBEIS<br/>or CHED; submission logged]
    I --> K[Archive signed versions;<br/>compliance calendar updated]
```

### Exceptions & Edge Cases

- **LRN missing or invalid:** onboarding validation in M4 flags it; a temporary learner ID is used locally with a tracked conversion task to the official LRN.
- **Source data corrected after form generation:** forms regenerate with version history; only the signed version is official; corrections after sign-off require re-approval.
- **LIS/EBEIS connectivity or format changes (DepEd memo):** export templates versioned per DepEd format release; M13 validates against the current schema.
- **Mid-year transfers in/out:** SF1 and SF10 reflect movement with dates; transferee-in records integrate from Process 1.
- **College campus with no DepEd forms:** DepEd form generation disabled per level type; CHED flows only; mixed campuses (JHS+College) produce both sets.
- **PAASCU readiness:** the evidence pack is continuously assembled rather than crammed; gap reports highlight missing evidence per instrument area ahead of survey visits.
- **Data privacy on reportable data:** minimum-necessary fields per report; sacramental data is never included in any government export; SF10 release for transferring students follows records-release policy with hold checks (M9) per campus rules (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md)).

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Data capture | Forms filled from other forms, transcribed repeatedly | Captured once at source; forms are outputs |
| SF generation | Handwritten or retyped in Word/Excel at deadline pressure | Auto-generated continuously, reviewed before sign-off |
| LIS/EBEIS updates | Teachers' weekend encoding sessions in LIS | Interoperation exports from report-ready data |
| Error handling | Discovered by DepEd checker after submission | Pre-submission completeness and consistency audits |
| CHED reports | Manual tally per program per semester | Structured capture and report generation |
| PAASCU preparation | Months of gathering documents from cabinets | Continuously assembled evidence pack with gap reports |
| Sign-off | Wet signatures on multiple copies | In-system review and sign-off with archived versions |

### Phase Availability

P1 (SF1, LIS-ready learner data capture), P2 (SF9/SF10/SF2/SF5/SF6), P3 (CHED semester enrollment report, graduate tracer support, PAASCU evidence pack assembly).

---

## Process 11 — Communication & Engagement (M12)

### Purpose

Provide governed, targeted, multi-channel communication between the school and its community: announcement lifecycle with approval and audience targeting, emergency broadcast, parent-teacher conference scheduling, and moderated two-way parent messaging that replaces personal-phone group chats.

### Actors

Campus Admin (communication governance), Principal/Dean (approvals), Faculty (conferences, messages), Parent/Guardian, Student (portal notices), Registrar/Accounting (transactional notices), Super Admin (network-wide communication policy).

### Trigger

Content creation by authorized staff; emergencies; conference period scheduling; parent-initiated messages; transactional events from other modules (absence alerts, billing reminders, grade releases).

### Inputs

- Announcement content (title, body, attachments, validity window)
- Audience definitions by role, campus, grade level, section, strand/program, enrollment status; channel configuration: portal push, email, SMS (and in-app for mobile, P4)
- Emergency broadcast templates and pre-authorized senders
- Conference schedules: teacher availability slots, section rosters; moderation policy and message templates

### Outputs

- Published announcements with delivery/read analytics
- Emergency broadcasts with delivery confirmation
- Scheduled parent-teacher conferences with confirmed slots
- Moderated message threads with audit history; communication logs (who was told what, when, via which channel) usable for dispute resolution

### System Modules Touched

M12 Communication & Portals (primary), M2 Identity & RBAC (audience authorization), M3/M5 (audience resolution: sections, rosters), M6 (absence notifications), M9 (billing notices), M14 (engagement analytics), M1 (organization-level communication policy).

### Flow

```mermaid
flowchart TD
    A[Staff drafts announcement<br/>with target audience and channels M12] --> B{Approval required<br/>per policy?}
    B -->|Yes| C[Principal / Dean / Campus Admin<br/>approves or returns draft]
    B -->|No, pre-authorized| D[Approved queue]
    C -->|Approved| D
    D --> E[Audience resolved from roles,<br/>campus, grade level, section M2/M3/M5]
    E --> F[Channels dispatched:<br/>portal push, email, SMS]
    F --> G[Delivery and read<br/>tracking M12]
    H[Emergency event declared<br/>by authorized roles] --> I[Emergency broadcast:<br/>all channels simultaneously,<br/>pre-approved templates]
    I --> G
    J[Faculty opens conference<br/>booking window] --> K[Parent books slot in portal;<br/>confirmations and reminders sent]
    L[Parent sends message to<br/>Faculty or school office M12] --> M[Moderation and routing:<br/>template FAQs, escalation to<br/>proper office]
    M --> N[Threaded two-way conversation<br/>with audit trail]
    G --> O[Communication analytics:<br/>reach, reads, engagement M14]
```

### Exceptions & Edge Cases

- **Emergency during off-hours:** broadcast bypasses quiet hours with explicit authorization level; SMS used as the most-reachable channel; delivery report available within minutes.
- **Wrong audience targeted:** recall/amendment capability — a corrected announcement supersedes with notification; the original is preserved in audit.
- **Parent without smartphone/email:** SMS fallback and printed bulletins flagged for homeroom distribution; contact-channel preferences managed in the portal profile.
- **Message overload / fatigue:** digest modes (daily summary) per parent preference; transactional messages (absence, billing) always delivered regardless of digest settings; templates support Filipino/English variants per campus policy.
- **Abusive or inappropriate parent messages:** moderation queue flags by rules; escalation to Campus Admin; the thread may be restricted to official channels.
- **Teacher boundary management:** all teacher-parent messaging stays in-platform (no personal numbers); template-driven responses to common questions.
- **Failed SMS delivery (invalid number):** bounce handling flags the contact record for registrar update; retry via alternate channel.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Announcements | Photocopied letters in students' bags (often lost) | Targeted digital announcements with delivery confirmation |
| Group chats | Personal WhatsApp/Messenger groups mixing official and informal talk | Governed channels with roles, moderation, and audit trail |
| Emergencies | Chain of phone calls, inconsistent reach | One-tap multi-channel broadcast with delivery tracking |
| PTC scheduling | First-come paper sign-up sheets at the gate | Portal slot booking with reminders |
| Parent questions | Personal texts to teachers at all hours | Moderated in-platform messaging with FAQ handling |
| Record of communication | None | Complete auditable history per student and thread |

### Phase Availability

P1 (portal skeletons, basic announcements, transactional notifications), P2 (full comms: approval workflow, targeting, SMS at scale, emergency broadcast, conference scheduling, two-way messaging).

---

## Process 12 — Employee Lifecycle, Light (M10)

> Kept deliberately minimal: a full HRIS is out of scope until P3/P4. This process covers only what academic and payroll-adjacent operations need (see [03-feature-catalog-and-modules.md](03-feature-catalog-and-modules.md) for the M10 scope boundary).

### Purpose

Maintain the employee base required to operate the academic engine: hiring and onboarding, credential and LET/PRC license tracking, teaching load linkage, a light performance evaluation cycle, and clean separation — without deep payroll or full HRIS functionality.

### Actors

HR Officer (primary), Campus Admin, Principal/Dean (hiring approval, evaluation input), Super Admin (network staffing), Faculty/Staff (self-service profile updates).

### Trigger

Approved hiring requisition, expiring credentials, evaluation period, resignation/retirement notice, end of contract.

### Inputs

- Requisition with position, level type, subject eligibility (Basic Ed) or program (College)
- Applicant documents: PRC license/LET rating (Basic Ed teaching), transcript, clearances (NBI), medical
- Contract terms: full-time/part-time, load caps, rank (College: Instructor/Professorial)
- Evaluation inputs: student evaluations (college), head observations, deliberation results; separation notice and clearance checklist (library, finance, property)

### Outputs

- Active employee profile in M10 with qualifications feeding Process 4 (eligible subjects, load caps)
- Credential expiry watchlist (PRC license renewals) with alerts
- Light evaluation cycle records with ratings and development notes
- Separation records with clearance completion; account deprovisioning signal to M2

### System Modules Touched

M10 HR & Faculty (primary), M2 Identity & RBAC (provisioning/deprovisioning), M5 (load assignment linkage), M14 (headcount and credential analytics), M12 (onboarding notices).

### Flow

```mermaid
flowchart TD
    A[Requisition approved by<br/>Principal / Dean and HR M10] --> B[Applicant records and<br/>credentials captured M10]
    B --> C{Credentials valid?<br/>LET / PRC for Basic Ed,<br/>masters program rules for College}
    C -->|No| C1[Blocked or flagged<br/>per campus policy]
    C -->|Yes| D[Hired: onboarding, contract,<br/>account provisioning M2/M10]
    D --> E[Qualifications feed teacher<br/>loading eligibility Process 4]
    E --> F[Credential expiry watchlist;<br/>renewal alerts to HR and employee]
    F --> G[Evaluation cycle: observations,<br/>student feedback, deliberation]
    G --> H[Rating recorded; development<br/>and renewal decisions noted]
    H --> I{Separation event<br/>resignation, retirement, end of contract}
    I -->|No| E
    I -->|Yes| J[Clearance checklist: finance,<br/>library, property M10]
    J --> K[Account deprovisioned M2;<br/>records archived; substitute<br/>loading triggered Process 4]
```

### Exceptions & Edge Cases

- **Expiring PRC license during the school year:** watchlist alerts at 90/30 days; policy handles teaching-while-expired per campus rules.
- **Mid-year resignation:** substitution workflow (Process 4) and clearance run in parallel; clearance completion is a hard gate before the M2 account-disable override expires; final pay coordination noted (not processed — payroll is out of scope).
- **Part-timer converting to full-time:** contract type change updates load caps and eligibility.
- **Rehired retirees/adjuncts:** prior profile reactivated with a new contract rather than duplicated.

### AS-IS vs TO-BE

| Aspect | AS-IS | TO-BE |
|---|---|---|
| Credentials | Photocopies in folders; expiry discovered too late | Tracked with automated expiry alerts |
| Load linkage | Verbal, disconnected from HR records | Qualification-driven loading eligibility (Process 4) |
| Evaluation | Annual paper forms, rarely revisited | Lightweight cycle with recorded ratings and notes |
| Separation | Informal turnover; accounts linger for months | Clearance-gated, immediate deprovisioning |

### Phase Availability

P3 (employee profiles, credential tracking, light evaluation), P4 (expanded HR capabilities toward full HRIS consideration; M15 ecosystem integration).

---

## Process Ownership Matrix

| # | Process | Primary Owner | Approving Authority | System of Record |
|---|---|---|---|---|
| 1 | Admissions & Enrollment — Basic Education | Registrar | Campus Admin | M4 Admissions & Registrar (feeds M3 SIS) |
| 2 | Admissions & Enrollment — College | Registrar | Dean (College) | M4 Admissions & Registrar (COR; feeds M3 SIS) |
| 3 | Curriculum & Sectioning | Campus Admin / Academic Coordinator | Principal (Basic Ed) / Dean (College) | M5 Academic Management |
| 4 | Scheduling & Teacher Loading | Campus Admin / Academic Coordinator | Principal (Basic Ed) / Dean (College) | M5 Academic Management (faculty data from M10) |
| 5 | Attendance | Faculty / Adviser (execution); Guidance (escalation) | Principal (Basic Ed) / Dean (College) | M6 Attendance |
| 6 | Grading & Academic Cycle — Basic Education | Faculty (capture); Adviser (consolidation) | Principal (deliberation chair) | M7 Grading & Assessment (forms in M13) |
| 7 | Grading & Academic Cycle — College | Faculty (encoding) | Registrar (validation) + Dean (College) (posting) | M7 Grading & Assessment |
| 8 | Finance & Billing | Accounting/Cashier | Campus Admin (policy); Super Admin (pricing) | M9 Finance & Billing |
| 9 | Faith Formation Cycle (Catholic campuses only) | Faith Formation Coordinator (FFC) | Chaplain / Campus Admin | M11 Faith Formation |
| 10 | Compliance & Government Reporting | Registrar | Principal (Basic Ed forms) / Dean (CHED reports) | M13 Compliance & Government Reporting |
| 11 | Communication & Engagement | Campus Admin (governance); Faculty (conferences) | Principal / Dean (approvals, emergency authorization) | M12 Communication & Portals |
| 12 | Employee Lifecycle, Light | HR Officer | Principal / Dean (hiring and evaluation) | M10 HR & Faculty (accounts in M2) |

**Notes on ownership:**

- Where a campus mixes Basic Ed and College levels, the approving authority follows the **level type of the record**, not the campus as a whole (e.g., Principal sign-off for SF5, Dean sign-off for class card posting).
- The **Super Admin** holds network-level override authority across all processes within the tenant organization, with every override audit-logged (see [05-security-compliance-and-integrations.md](05-security-compliance-and-integrations.md) for the audit and RBAC model).
- For Catholic campuses, the **Faith Formation Coordinator** owns Process 9 exclusively; on non-Catholic campuses the process and its system of record (M11) do not exist in the operational surface. Ownership phase alignment (e.g., M10 ownership becomes active in P3) follows [06-roadmap-phases-and-delivery-plan.md](06-roadmap-phases-and-delivery-plan.md).
