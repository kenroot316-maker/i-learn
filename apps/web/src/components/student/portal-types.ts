/**
 * Response shapes for the M9/M11/M12 portal payloads, mirroring the build
 * outputs of `apps/api/src/modules/portal/portal-data.ts` and the finance/faith
 * controllers. Read-only contract — do not diverge from the API.
 */

/* --------------------------------- comms ---------------------------------- */

export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: string[];
  pinned: boolean;
  publishedAt: string;
  authorName: string;
  scope: 'network' | 'campus';
}

/* ------------------------------ /portal/me -------------------------------- */

export interface StudentProfile {
  student: {
    id: string;
    lrn: string | null;
    firstName: string;
    lastName: string;
    campus: { id: string; name: string } | null;
    enrollment: {
      id: string;
      status: string;
      section: {
        name: string;
        gradeLevel: string;
        levelType: string;
        program: string | null;
      };
      academicYear: { id: string; code: string };
    } | null;
  };
}

/* ---------------------------- /portal/me/schedule -------------------------- */

export interface ScheduleSlot {
  day: string;
  start: string;
  end: string;
  room: string;
}

export interface ScheduleRow {
  id: string;
  code: string;
  subject: string;
  facultyName: string | null;
  schedule: ScheduleSlot[];
}

export interface SchedulePayload {
  term: { id: string; code: string; type: string } | null;
  section: { name: string; gradeLevel: string } | null;
  rows: ScheduleRow[];
}

/* ----------------------------- /portal/me/grades --------------------------- */

export interface GradeComponentRow {
  component: string;
  rawScore: number | null;
  baseScore: number | null;
  transmuted: number | null;
  remarks: string | null;
}

export interface GradeSubject {
  subjectId: string;
  code: string;
  name: string;
  units: number | null;
  levelType: string;
  components: GradeComponentRow[];
  final: number | null;
}

export interface GradeTerm {
  id: string;
  code: string;
  type: string;
  academicYearCode: string;
  startsAt: string;
  endsAt: string;
  subjects: GradeSubject[];
  gwa: number | null;
}

export interface GradesPayload {
  terms: GradeTerm[];
}

/* --------------------------- /portal/me/attendance ------------------------- */

export type AttendanceStatusCode = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';

export interface AttendanceSummary {
  PRESENT: number;
  LATE: number;
  ABSENT: number;
  EXCUSED: number;
  total: number;
  rate: number | null;
  month: string;
}

export interface AttendanceRecent {
  id: string;
  date: string;
  subjectCode: string | null;
  subjectName: string | null;
  status: AttendanceStatusCode;
  note: string | null;
}

export interface AttendancePayload {
  summary: AttendanceSummary;
  recent: AttendanceRecent[];
}

/* ---------------------------- /portal/me/finance --------------------------- */

export interface FinanceAssessment {
  id: string;
  academicYear: { id: string; code: string };
  total: number;
  paid: number;
  balance: number;
  items: Array<{ id: string; name: string; amount: number }>;
}

export type PaymentStatusCode = 'PENDING' | 'CONFIRMED' | 'REFUNDED';

export interface FinancePayment {
  id: string;
  orNumber: string;
  amount: number;
  method: string;
  status: PaymentStatusCode;
  reference: string | null;
  note: string | null;
  paidAt: string;
}

export interface FinancePayload {
  assessmentTotal: number;
  paid: number;
  balance: number;
  assessments: FinanceAssessment[];
  payments: FinancePayment[];
}

/* ----------------------------- /portal/me/faith ---------------------------- */

export interface StudentFaithLog {
  id: string;
  date: string;
  hours: number;
  description: string;
  status: string;
  reviewNote: string | null;
  reviewedByName: string | null;
}

export interface StudentFaithSacrament {
  id: string;
  type: string;
  churchName: string | null;
  date: string | null;
  officiant: string | null;
  notes: string | null;
}

export interface StudentFaithEvent {
  id: string;
  title: string;
  kind: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  description: string | null;
  upcoming: boolean;
  attended: boolean | null;
}

export interface StudentFaithPayload {
  serviceHours: { approved: number; pending: number };
  logs: StudentFaithLog[];
  sacraments: StudentFaithSacrament[];
  events: StudentFaithEvent[];
}

/* ------------------------------ /portal/children --------------------------- */

export interface ChildSummary {
  id: string;
  firstName: string;
  lastName: string;
  lrn: string | null;
  relationship: string | null;
  section: string | null;
  gradeLevel: string | null;
  levelType: string | null;
  program: string | null;
  academicYearCode: string | null;
  assessmentTotal: number;
  paid: number;
  balance: number;
  attendanceRate: number | null;
  gwa: number | null;
}

export interface ChildrenPayload {
  children: ChildSummary[];
}

export interface ChildDetail {
  student: StudentProfile['student'];
  grades: GradesPayload;
  attendance: AttendancePayload;
  finance: FinancePayload;
}
