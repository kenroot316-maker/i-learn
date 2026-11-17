# Terminology — canonical glossary (Wave 11+)

Plain-language sweep contract. **Rule: change USER-VISIBLE STRINGS ONLY** — JSX text, labels,
buttons, headings, empty states, error copy, aria-labels, placeholders, page titles/subtitles.
Never rename identifiers, component names, route paths, API fields, localStorage keys, or
filenames already exported. Sentence case everywhere (DESIGN-SYSTEM §9.4). When unsure, choose
the words a Filipino teacher/parent uses, not the words the database uses.

## The glossary

| Jargon term | Plain-language label | Where used | Notes |
|---|---|---|---|
| Gradebook | **Class record** | Faculty surfaces | The term teachers know from DepEd's E-Class Record. Route `/faculty/gradebook`, `Gradebook` component and all identifiers STAY. |
| Roster (general) | **Class list** | Faculty/parent views, visible text | |
| Roster (attendance context) | **Attendance sheet** | Attendance taker, live session board | |
| WW | **Written work (WW)** | Grading surfaces, student & faculty | Short forms "WW/PT/QA" only where width-constrained AND a full-word explainer is nearby. |
| PT | **Performance task (PT)** | same | |
| QA | **Quarterly assessment (QA)** | same | "Quarterly exam" only if width genuinely breaks, never silently. |
| Transmuted (faculty) | **Transmuted (DepEd scale)** at first mention | Faculty class record | The column header may stay "Transmuted" only with the "(DepEd scale)" explainer sentence adjacent. Student views say "the DepEd scale" in prose. |
| GWA | **General weighted average (GWA)** | Student/parent grade cards, tables | |
| (M11) / module codes | **(drop the code)** — say **Faith Formation** | All visible UI | `M11Off` component name and comments stay. |
| SF1 | **Student masterlist (SF1)** | Registrar/admin (wave 11-b) | |
| SF2 | **Daily attendance record (SF2)** | Attendance surfaces | |
| SF5 | **Promotion report (SF5)** | Registrar reports (11-c) | |
| SF6 | **Promotion summary (SF6)** | Registrar reports (11-c) | |
| SF9 | **Report card (SF9)** (Form 138) | Registrar reports (11-c) | |
| SF10 | **Permanent record (SF10)** (Form 137) | Registrar reports (11-c) | |
| Arrears / Aging | **Outstanding balances** | Finance views (11-b) | |
| Enrollment console | **Enrollment desk** | Registrar (11-b) | |
| "load" (teaching context) | **Teaching load** | Faculty overview, cards | "The registrar assigns your subjects", not "loads". |
| "assessment" (fee context) | **Fee / Fees** | Student & parent fee views | `assessmentId` and other API fields stay. |
| AY (academic year) | **SY (school year)** — DepEd vocabulary | Student/parent fee cards | |

## DepEd terms schools expect to see (do NOT plain-language these)

Advisory / Adviser, Homeroom, LRN (Learner Reference Number), SY (school year), Quarter (Q1–Q4),
Section, Learner, DepEd DO 8, s. 2015 (the grading basis — fine to cite once, with the plain
explanation next to it). "Transmuted" itself is DepEd vocabulary — keep the word, add the scale.

## Implementation notes

- Shared label maps: `COMPONENT_LABELS` in `components/faculty/types.ts` (faculty) and the local
  map in `components/student/TaskRunner.tsx`; student grade-table headers in
  `components/student/GradesTable.tsx` (`COMPONENT_HEADERS`).
- The "Weights — written work x% · performance task y% · quarterly assessment z%" line and the
  DepEd caption under the faculty class-record table are the designated full-word explainers;
  keep them adjacent to any surviving short form.
- Found jargon in a file you don't own? Log it in `worklog.md` for the owner — do not edit.
