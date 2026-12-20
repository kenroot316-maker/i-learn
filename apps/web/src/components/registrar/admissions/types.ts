'use client';

import type { BadgeTone } from '@/components/ui';

/**
 * Registrar-side admissions vocabulary, tones and the shapes this half reads.
 *
 * Scope: docs/agents/SHARED-MEMORY.md. The registrar half owns
 * `(registrar)/registrar/admissions/**` and `components/registrar/admissions/**`
 * only. It consumes the FROZEN contract published with the build brief; the API
 * is built concurrently by another agent.
 *
 * ── Revisions made against the concurrent API (2026-10-14) ────────────────────
 * Two things the first draft guessed at turned out to be settled on disk, and
 * this file follows the disk:
 *
 *   1. `ListApplicationsDto.status` is `@IsIn(APPLICATION_STATUSES)` — ONE
 *      status per call. The comma-joined group query the first draft anticipated
 *      (`status=SUBMITTED,UNDER_REVIEW,…`) would be a 400. The tab-bar grouping
 *      it assumed therefore becomes native `<optgroup>`s on a single Select
 *      (`STATUS_FILTER_GROUPS`), which needs no server support and loses nothing
 *      a user can act on.
 *   2. The document checklist's canonical shape is `ChecklistItem` in
 *      `admissions.public.service.ts` — `code`, `filename`, `byteSize`,
 *      `documentUrl`, `reviewerNote`, `deferredUntil` — not the flatter guesses
 *      of the first draft. `toChecklistItem` reads that shape and tolerates the
 *      aliases the registrar controller might emit instead.
 *
 * Everything the API has NOT fixed yet is read defensively in a `to*` normaliser
 * below; nothing here invents a value, so an absent field stays absent rather
 * than becoming a placeholder row.
 */

/* ----------------------------------- enums --------------------------------- */

export const ADMISSION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_DOCUMENTS',
  'EXAM_SCHEDULED',
  'WAITLISTED',
  'APPROVED',
  'REJECTED',
  'ENROLLED',
  'WITHDRAWN',
  'EXPIRED',
] as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[number];

export const APPLICANT_TYPES = ['NEW_STUDENT', 'TRANSFEREE', 'RETURNING'] as const;
export type ApplicantType = (typeof APPLICANT_TYPES)[number];

export const REQUIREMENT_MODES = ['UPLOAD', 'DECLARE', 'SCHOOL_REQUESTS'] as const;
export type AdmissionRequirementMode = (typeof REQUIREMENT_MODES)[number];

/**
 * `DECLARED` is the pre-submit display status of a DECLARE item (see
 * `preMaterialStatus` in the API's public service). It is not in the
 * `ApplicantDocumentStatus` enum and never survives submit — a DECLARE item is
 * materialised as `UPLOADED`. It is carried here only so a checklist read
 * before materialisation cannot render a raw enum.
 */
export const DOCUMENT_STATUSES = [
  'EXPECTED',
  'DECLARED',
  'UPLOADED',
  'REJECTED',
  'DEFERRED',
  'REQUESTED',
  'WAIVED',
] as const;
export type ApplicantDocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DECISION_ACTIONS = ['ACCEPT', 'WAITLIST', 'REJECT', 'REQUEST_DOCS'] as const;
export type DecisionAction = (typeof DECISION_ACTIONS)[number];

/** Document states that mean the applicant has done what they can. */
export const SATISFIED_DOCUMENT_STATUSES = ['UPLOADED', 'DECLARED', 'DEFERRED', 'WAIVED'];

export const WAITING_STATUSES: AdmissionStatus[] = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_DOCUMENTS',
  'EXAM_SCHEDULED',
];
export const DECIDED_STATUSES: AdmissionStatus[] = [
  'APPROVED',
  'WAITLISTED',
  'REJECTED',
  'ENROLLED',
  'WITHDRAWN',
  'EXPIRED',
];

/**
 * The status filter, grouped the way a queue tab bar would have grouped it —
 * but as `<optgroup>`s, because the API takes one status per call. "Waiting on
 * us" is the group a registrar lives in; "Decided" is the record.
 */
export const STATUS_FILTER_GROUPS: ReadonlyArray<{
  label: string;
  statuses: AdmissionStatus[];
}> = [
  { label: 'Waiting on us', statuses: WAITING_STATUSES },
  { label: 'Decided', statuses: DECIDED_STATUSES },
  { label: 'Other', statuses: ['DRAFT'] },
];

/* ---------------------------------- labels --------------------------------- */

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  NEEDS_DOCUMENTS: 'Needs documents',
  EXAM_SCHEDULED: 'Exam scheduled',
  WAITLISTED: 'Waitlisted',
  APPROVED: 'Accepted',
  REJECTED: 'Rejected',
  ENROLLED: 'Enrolled',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
};

export function statusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return STATUS_LABELS[status] ?? status;
}

/** Colour is data: only live and finished states carry a tone. */
export function statusTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case 'APPROVED':
    case 'ENROLLED':
      return 'green';
    case 'REJECTED':
      return 'red';
    case 'NEEDS_DOCUMENTS':
    case 'WAITLISTED':
      return 'amber';
    case 'SUBMITTED':
    case 'UNDER_REVIEW':
    case 'EXAM_SCHEDULED':
      return 'blue';
    default:
      return 'gray';
  }
}

/** A decided application is read-only on the desk until it is reopened. */
export function isDecided(status: string | null | undefined): boolean {
  return !!status && (DECIDED_STATUSES as string[]).includes(status);
}

export const APPLICANT_TYPE_OPTIONS: ReadonlyArray<{ value: ApplicantType; label: string }> = [
  { value: 'NEW_STUDENT', label: 'New student' },
  { value: 'TRANSFEREE', label: 'Transferee' },
  { value: 'RETURNING', label: 'Returning' },
];

export function applicantTypeLabel(type: string | null | undefined): string {
  return APPLICANT_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type ?? '—';
}

export function levelTypeLabel(levelType: string | null | undefined): string {
  switch (levelType) {
    case 'JHS':
      return 'Junior High School';
    case 'SHS':
      return 'Senior High School';
    case 'COLLEGE':
      return 'College';
    default:
      return levelType ?? '—';
  }
}

export function modeLabel(mode: string | null | undefined): string {
  switch (mode) {
    case 'UPLOAD':
      return 'Upload';
    case 'DECLARE':
      return 'Declare';
    case 'SCHOOL_REQUESTS':
      return 'School requests';
    default:
      return mode ?? '—';
  }
}

/**
 * The one thing an operator must know before adding a SCHOOL_REQUESTS item.
 * DepEd DO 54 s. 2016 forbids the family hand-carrying the permanent record, so
 * the school asks the previous school for it and the applicant gets no upload
 * slot — it is not an oversight in the form.
 */
export const SCHOOL_REQUESTS_HINT =
  'This item gets no upload slot. Under DepEd DO 54 s. 2016 the school requests the permanent record directly from the previous school — the family must not hand-carry it.';

const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  EXPECTED: 'Not received',
  DECLARED: 'Declared',
  UPLOADED: 'Received',
  REJECTED: 'Rejected',
  DEFERRED: 'Deferred',
  REQUESTED: 'Requested',
  WAIVED: 'Waived',
};

export function documentStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return DOCUMENT_STATUS_LABELS[status] ?? status;
}

export function documentStatusTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case 'UPLOADED':
    case 'DECLARED':
      return 'green';
    case 'REJECTED':
      return 'red';
    case 'REQUESTED':
      return 'amber';
    case 'WAIVED':
    case 'DEFERRED':
      return 'blue';
    default:
      return 'gray';
  }
}

const EVENT_LABELS: Record<string, string> = {
  SUBMITTED: 'Application submitted',
  VIEWED: 'Opened by the registrar',
  CODE_FAILED: 'A tracking code was refused',
  RATE_LIMITED: 'A source was rate-limited',
  UPLOADED: 'Document uploaded',
  DECIDED: 'Decision recorded',
  DOC_REJECTED: 'Document rejected',
  ROTATED: 'Admission code rotated',
  PURGED: 'Files purged',
};

export function eventLabel(kind: string | null | undefined): string {
  if (!kind) return 'Event';
  return EVENT_LABELS[kind] ?? kind;
}

/* --------------------------------- windows --------------------------------- */

export interface AdmissionWindow {
  id: string;
  name: string;
  opensAt: string;
  closesAt: string;
  levelTypes: string[];
  status?: string | null;
  academicYearId?: string | null;
  academicYearCode?: string | null;
  blurb?: string | null;
  /** Ceiling on submissions for the whole window; null = uncapped. */
  submissionCap?: number | null;
  /** How many have come in so far — the pair is what a registrar watches. */
  submissions?: number | null;
  privacyNoticeVersion?: string | null;
  documentsDeleteAfterDays?: number | null;
  /** Set once the window is closed — closing is what stops families applying. */
  closedAt?: string | null;
  /** Explicit switch if the API carries one; else derived (see `isAccepting`). */
  accepting?: boolean | null;
  /**
   * The campus admission code. The contract exposes only the *rotate* route, so
   * the current code is expected to ride on the window; when it is absent the
   * reveal stays honest and offers to rotate instead of inventing a value.
   */
  campusCode?: string | null;
}

export function toWindow(raw: unknown): AdmissionWindow {
  const w = asRecord(raw) ?? {};
  const year = asRecord(w.academicYear) ?? {};
  return {
    id: str(w.id) ?? '',
    name: str(w.name) ?? 'Admission window',
    opensAt: str(w.opensAt) ?? '',
    closesAt: str(w.closesAt) ?? '',
    // An empty array means "all levels the window accepts" — never a sentinel.
    levelTypes: strArray(w.levelTypes),
    status: str(w.status),
    academicYearId: str(w.academicYearId),
    academicYearCode: str(year.code) ?? str(w.academicYearCode),
    blurb: str(w.blurb),
    submissionCap: num(w.submissionCap),
    submissions: num(w.submissions),
    privacyNoticeVersion: str(w.privacyNoticeVersion),
    documentsDeleteAfterDays: num(w.documentsDeleteAfterDays),
    closedAt: str(w.closedAt),
    accepting: bool(w.accepting),
    campusCode: str(w.campusCode) ?? str(w.admissionCode),
  };
}

export function toWindows(raw: unknown): AdmissionWindow[] {
  const body = asRecord(raw);
  const list = Array.isArray(raw)
    ? raw
    : (body?.windows ?? body?.items ?? body?.rows);
  return Array.isArray(list) ? list.map(toWindow) : [];
}

/**
 * Is this window taking applications right now? Prefers the server's own
 * `accepting` flag, then an explicit `status`, then a recorded close, then the
 * open/close dates against the clock. The server is always the authority — this
 * is only ever a display derivation, and the derived branch says so in the copy
 * rather than pretending to be a second opinion.
 */
export function isAccepting(window: AdmissionWindow): boolean {
  if (window.accepting !== undefined && window.accepting !== null) return Boolean(window.accepting);
  if (window.closedAt) return false;
  if (window.status) return window.status === 'OPEN';
  const now = Date.now();
  const opens = window.opensAt ? Date.parse(window.opensAt) : NaN;
  const closes = window.closesAt ? Date.parse(window.closesAt) : NaN;
  if (!Number.isNaN(opens) && now < opens) return false;
  if (!Number.isNaN(closes) && now > closes) return false;
  return true;
}

export function windowStatusLabel(window: AdmissionWindow | null): string {
  if (!window) return 'Not configured';
  if (window.status === 'CLOSED' || window.closedAt) return 'Closed';
  if (window.status === 'DRAFT') return 'Draft';
  return isAccepting(window) ? 'Open' : 'Closed';
}

export function windowStatusTone(window: AdmissionWindow | null): BadgeTone {
  if (!window) return 'gray';
  if (window.status === 'DRAFT') return 'amber';
  return isAccepting(window) ? 'green' : 'gray';
}

/** The window the queue reports against: the accepting one, else the newest. */
export function currentWindow(windows: AdmissionWindow[]): AdmissionWindow | null {
  if (windows.length === 0) return null;
  return windows.find(isAccepting) ?? windows[0];
}

/* --------------------------------- payloads -------------------------------- */

export interface AdmissionRequirement {
  id: string;
  windowId: string;
  code: string;
  label: string;
  description?: string | null;
  mode: AdmissionRequirementMode;
  required: boolean;
  levelTypes: string[];
  applicantTypes: string[];
  guidance?: string | null;
  order?: number | null;
}

export interface ApplicationRow {
  id: string;
  applicationNo: string;
  firstName: string;
  lastName: string;
  levelType: string;
  gradeLevel: string | null;
  program: string | null;
  applicantType: string;
  status: string;
  submittedAt: string | null;
  docsReceived: number;
  docsTotal: number;
}

export interface ApplicationListPayload {
  total: number;
  items: ApplicationRow[];
}

/** One checklist line — the canonical shape the API renders (see file header). */
export interface ChecklistItem {
  id: string | null;
  requirementId: string | null;
  code: string;
  label: string;
  description: string | null;
  mode: AdmissionRequirementMode;
  required: boolean;
  guidance: string | null;
  order: number;
  status: string;
  deferredUntil: string | null;
  receivedAt: string | null;
  reviewerNote: string | null;
  filename: string | null;
  byteSize: number | null;
  /** A short-lived signed URL, or null whenever there is no file. */
  documentUrl: string | null;
}

export interface ApplicationEvent {
  id: string;
  kind: string;
  at: string;
  label: string;
  actorName: string | null;
  note: string | null;
}

/** The student an ACCEPT provisions. The whole point of the approval step. */
export interface ProvisionedStudent {
  id: string;
  lrn: string | null;
  name: string | null;
}

export interface ApplicationDetail {
  id: string;
  applicationNo: string;
  status: string;
  applicantType: string;

  /* Applying for */
  levelType: string;
  gradeLevel: string | null;
  program: string | null;
  track: string | null;
  alternateProgram: string | null;
  department: string | null;
  priorStrand: string | null;
  schoolYear: string | null;

  /* Learner (unverified; becomes a Person only on approval) */
  firstName: string;
  middleName: string | null;
  lastName: string;
  lrn: string | null;
  sex: string | null;
  birthDate: string | null;
  birthPlace: string | null;
  nationality: string | null;
  /** Sensitive personal information under RA 10173 §3(l). Never used to screen. */
  religion: string | null;
  addressStreet: string | null;
  addressBarangay: string | null;
  addressCity: string | null;
  addressProvince: string | null;

  /* Family */
  guardianName: string | null;
  guardianRelation: string | null;
  guardianPhone: string | null;
  guardianEmail: string | null;

  /* Prior school */
  previousSchool: string | null;
  previousSchoolAddress: string | null;
  lastGradeCompleted: string | null;

  /* Consent (RA 10173) — what was agreed to, and by whom */
  consentName: string | null;
  consentVersion: string | null;
  consentAt: string | null;

  /* Review */
  submittedAt: string | null;
  reviewedAt: string | null;
  decisionReason: string | null;
  decisionNote: string | null;
  reviewedByName: string | null;

  /** Set once, on approval. */
  provisionedStudentId: string | null;
  provisionedStudent: ProvisionedStudent | null;

  window: { id: string; name: string; schoolYearCode: string | null } | null;

  documents: ChecklistItem[];
  events: ApplicationEvent[];
}

/**
 * The decision endpoint's own answer. `ACCEPT` provisions a Student, and the
 * registrar desk has to be able to say WHICH one without a second round-trip —
 * so this reads `provisionedStudentId` from the response, and the student object
 * too when the API sends one.
 */
export interface DecisionResult {
  status: string | null;
  provisionedStudentId: string | null;
  student: ProvisionedStudent | null;
  /** Wave 6 — the accept-time placement, when the registrar named a section. */
  sectionId: string | null;
  sectionName: string | null;
  /** Wave 6 — the fee assessment built on accept, when one was created. */
  assessmentId: string | null;
}

/* --------------------------------- readers --------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}
function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function toRow(raw: unknown): ApplicationRow {
  const r = asRecord(raw) ?? {};
  const person = asRecord(r.person) ?? {};
  const learner = asRecord(r.learner) ?? {};
  const documents = asRecord(r.documents) ?? {};
  return {
    id: str(r.id) ?? '',
    applicationNo: str(r.applicationNo) ?? str(r.reference) ?? '',
    firstName: str(r.firstName) ?? str(learner.firstName) ?? str(person.firstName) ?? '',
    lastName: str(r.lastName) ?? str(learner.lastName) ?? str(person.lastName) ?? '',
    levelType: str(r.levelType) ?? '',
    gradeLevel: str(r.gradeLevel),
    program: str(r.program) ?? str(r.strand),
    applicantType: str(r.applicantType) ?? '',
    status: str(r.status) ?? 'SUBMITTED',
    submittedAt: str(r.submittedAt) ?? str(r.createdAt),
    docsReceived: num(r.docsReceived) ?? num(r.documentsReceived) ?? num(documents.received) ?? 0,
    docsTotal: num(r.docsTotal) ?? num(r.documentsTotal) ?? num(documents.total) ?? 0,
  };
}

export function toListPayload(raw: unknown): ApplicationListPayload {
  const body = asRecord(raw);
  const list = Array.isArray(raw) ? raw : (body?.items ?? body?.rows ?? body?.applications);
  const items = Array.isArray(list) ? list.map(toRow) : [];
  return { total: num(body?.total) ?? items.length, items };
}

export function toChecklistItem(raw: unknown): ChecklistItem {
  const r = asRecord(raw) ?? {};
  const requirement = asRecord(r.requirement) ?? {};
  const asset = asRecord(r.asset) ?? {};
  const code = str(r.code) ?? str(requirement.code) ?? str(r.requirementCode) ?? '';
  return {
    id: str(r.id),
    requirementId: str(r.requirementId) ?? str(requirement.id),
    code,
    label: str(r.label) ?? str(requirement.label) ?? (code || 'Document'),
    description: str(r.description) ?? str(requirement.description),
    mode: (str(r.mode) ?? str(requirement.mode) ?? 'UPLOAD') as AdmissionRequirementMode,
    required: bool(r.required) ?? bool(requirement.required) ?? true,
    guidance: str(r.guidance) ?? str(requirement.guidance),
    order: num(r.order) ?? num(requirement.order) ?? 0,
    // The row's own status wins; a missing row is "still expected".
    status: str(r.status) ?? 'EXPECTED',
    deferredUntil: str(r.deferredUntil),
    receivedAt: str(r.receivedAt),
    reviewerNote: str(r.reviewerNote) ?? str(r.note),
    filename: str(r.filename) ?? str(r.fileName) ?? str(asset.filename),
    byteSize: num(r.byteSize) ?? num(r.fileSize) ?? num(asset.byteSize),
    documentUrl: str(r.documentUrl) ?? str(r.url),
  };
}

export function toEvent(raw: unknown): ApplicationEvent {
  const e = asRecord(raw) ?? {};
  const meta = asRecord(e.meta) ?? {};
  const kind = str(e.kind) ?? str(e.action) ?? 'EVENT';
  return {
    id: str(e.id) ?? `${kind}-${str(e.createdAt) ?? str(e.at) ?? ''}`,
    kind,
    at: str(e.createdAt) ?? str(e.at) ?? '',
    label: str(e.label) ?? eventLabel(kind),
    actorName: str(e.actorName) ?? str(e.actor),
    note: str(meta.note) ?? str(e.note),
  };
}

export function toProvisionedStudent(raw: unknown): ProvisionedStudent | null {
  const s = asRecord(raw);
  if (!s) return null;
  const person = asRecord(s.person) ?? {};
  const id = str(s.id) ?? str(s.studentId);
  if (!id) return null;
  const name =
    str(s.name) ??
    [str(person.firstName) ?? str(s.firstName), str(person.lastName) ?? str(s.lastName)]
      .filter(Boolean)
      .join(' ')
      .trim();
  return { id, lrn: str(s.lrn) ?? str(person.lrn), name: name || null };
}

export function toDecisionResult(raw: unknown): DecisionResult {
  const body = asRecord(raw) ?? {};
  const application = asRecord(body.application) ?? body;
  const student =
    toProvisionedStudent(body.provisionedStudent) ??
    toProvisionedStudent(body.student) ??
    toProvisionedStudent(application.provisionedStudent);
  return {
    status: str(application.status) ?? str(body.status),
    provisionedStudentId:
      str(application.provisionedStudentId) ??
      str(body.provisionedStudentId) ??
      student?.id ??
      null,
    student,
    sectionId: str(body.sectionId),
    sectionName: str(body.sectionName),
    assessmentId: str(body.assessmentId),
  };
}

export function toDetail(raw: unknown): ApplicationDetail {
  const body = asRecord(raw) ?? {};
  const d = asRecord(body.application) ?? body;
  const window_ = asRecord(d.window) ?? {};
  const year = asRecord(window_.academicYear) ?? {};
  const reviewer = asRecord(d.reviewedBy) ?? {};
  const documents = Array.isArray(d.documents) ? d.documents : [];
  const events = Array.isArray(d.events) ? d.events : [];

  return {
    id: str(d.id) ?? '',
    applicationNo: str(d.applicationNo) ?? '',
    status: str(d.status) ?? 'SUBMITTED',
    applicantType: str(d.applicantType) ?? '',

    levelType: str(d.levelType) ?? '',
    gradeLevel: str(d.gradeLevel),
    program: str(d.program),
    track: str(d.track),
    alternateProgram: str(d.alternateProgram),
    department: str(d.department),
    priorStrand: str(d.priorStrand),
    schoolYear: str(d.schoolYear) ?? str(year.code) ?? str(window_.academicYearCode),

    firstName: str(d.firstName) ?? '',
    middleName: str(d.middleName),
    lastName: str(d.lastName) ?? '',
    lrn: str(d.lrn),
    sex: str(d.sex),
    birthDate: str(d.birthDate),
    birthPlace: str(d.birthPlace),
    nationality: str(d.nationality),
    religion: str(d.religion),
    addressStreet: str(d.addressStreet) ?? str(d.address),
    addressBarangay: str(d.addressBarangay),
    addressCity: str(d.addressCity),
    addressProvince: str(d.addressProvince),

    guardianName: str(d.guardianName),
    guardianRelation: str(d.guardianRelation) ?? str(d.guardianRelationship),
    guardianPhone: str(d.guardianPhone),
    guardianEmail: str(d.guardianEmail),

    previousSchool: str(d.previousSchool) ?? str(d.lastSchool),
    previousSchoolAddress: str(d.previousSchoolAddress) ?? str(d.lastSchoolAddress),
    lastGradeCompleted: str(d.lastGradeCompleted),

    consentName: str(d.consentName),
    consentVersion: str(d.consentVersion),
    consentAt: str(d.consentAt),

    submittedAt: str(d.submittedAt),
    reviewedAt: str(d.reviewedAt),
    decisionReason: str(d.decisionReason),
    decisionNote: str(d.decisionNote),
    reviewedByName: str(d.reviewedByName) ?? str(reviewer.name),

    provisionedStudentId: str(d.provisionedStudentId),
    provisionedStudent: toProvisionedStudent(d.provisionedStudent),

    window: str(window_.id)
      ? {
          id: str(window_.id) as string,
          name: str(window_.name) ?? 'Admission window',
          schoolYearCode: str(year.code) ?? str(window_.academicYearCode),
        }
      : null,

    documents: documents.map(toChecklistItem).sort((a, b) => a.order - b.order),
    events: events.map(toEvent),
  };
}

/* --------------------------------- helpers --------------------------------- */

/** "Grade 11 · STEM" — the sub-line the brief asks for, minus absent parts. */
export function applicationLine(row: {
  gradeLevel?: string | null;
  program?: string | null;
  levelType?: string | null;
}): string {
  const parts = [row.gradeLevel, row.program].filter(
    (part): part is string => !!part && part.trim().length > 0,
  );
  if (parts.length) return parts.join(' · ');
  return row.levelType ?? '—';
}

/** "5 of 5" / "3 of 5" / "Nothing yet" — the Documents column. */
export function docsLabel(received: number, total: number): string {
  if (!total || received <= 0) return 'Nothing yet';
  return `${received} of ${total}`;
}

export function docsTone(received: number, total: number): BadgeTone {
  if (!total || received <= 0) return 'gray';
  return received >= total ? 'green' : 'amber';
}

export function docsComplete(received: number, total: number): boolean {
  return total > 0 && received >= total;
}

/** 1.2 MB / 640 KB — for a credential's size line. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The documents the registrar can still ask for: everything not already in
 * hand. A request re-states an EXPECTED row, chases a DEFERRED one, or replaces
 * a REJECTED upload. UPLOADED and WAIVED are done and are not offered.
 */
export function requestableDocuments(documents: ChecklistItem[]): ChecklistItem[] {
  return documents.filter((doc) =>
    ['EXPECTED', 'REQUESTED', 'DEFERRED', 'REJECTED'].includes(doc.status),
  );
}

/**
 * The submit blockers, mirrored from the API's `isSubmitBlocker` so the desk
 * can say "this is why they cannot be enrolled yet" without a second call. Only
 * a required UPLOAD item that is neither uploaded, deferred nor waived gates.
 */
export function outstandingDocuments(documents: ChecklistItem[]): ChecklistItem[] {
  return documents.filter(
    (doc) => doc.required && doc.mode === 'UPLOAD' && !SATISFIED_DOCUMENT_STATUSES.includes(doc.status),
  );
}

/** Counts for the desk's checklist header, from the checklist itself. */
export function documentCounts(documents: ChecklistItem[]): {
  received: number;
  total: number;
  outstanding: number;
} {
  const received = documents.filter(
    (doc) => doc.status === 'UPLOADED' || doc.status === 'WAIVED',
  ).length;
  return {
    received,
    total: documents.length,
    outstanding: outstandingDocuments(documents).length,
  };
}

export function fullNameOf(person: {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
}): string {
  const name = [person.firstName, person.middleName, person.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return name || 'Applicant';
}

/** "Dela Cruz, Juan" — the roster form used on DepEd forms. */
export function rosterNameOf(person: { firstName?: string | null; lastName?: string | null }): string {
  const last = (person.lastName ?? '').trim();
  const first = (person.firstName ?? '').trim();
  if (!last && !first) return 'Applicant';
  return last ? `${last}, ${first}` : first;
}
