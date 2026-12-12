/** Response shapes for the Faith Formation (M11) endpoints. */

export interface FaithOverview {
  upcomingEvents: number;
  totalEvents: number;
  sacraments?: number;
  sacramentsByType?: Array<{ type: string; count: number }>;
  pendingServiceLogs: number;
  approvedHours: number;
}

export interface SacramentRecord {
  id: string;
  studentId: string;
  type: string;
  churchName: string | null;
  date: string | null;
  officiant: string | null;
  notes: string | null;
  createdAt: string;
  student: { id: string; lrn: string | null; person: { firstName: string; lastName: string } };
}

export interface FormationEvent {
  id: string;
  title: string;
  kind: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  description: string | null;
  upcoming: boolean;
  attendanceCount: number;
}

export interface ServiceLog {
  id: string;
  studentId: string;
  date: string;
  hours: number;
  description: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  student: { id: string; lrn: string | null; person: { firstName: string; lastName: string } };
  reviewedBy: { name: string } | null;
}

export interface EventAttendance {
  event: {
    id: string;
    title: string;
    kind: string;
    startsAt: string;
    endsAt: string | null;
    location: string | null;
    description: string | null;
  };
  roster: Array<{
    studentId: string;
    lrn: string | null;
    name: string;
    attended: boolean;
    note: string | null;
    recorded: boolean;
  }>;
}

export interface FaithReports {
  serviceHours: Array<{
    studentId: string;
    name: string;
    lrn: string | null;
    section: string | null;
    approved: number;
    pending: number;
    rejected: number;
  }>;
  sacramentsByType?: Array<{ type: string; count: number }>;
  events: Array<{ id: string; title: string; kind: string; startsAt: string; attended: number }>;
}
