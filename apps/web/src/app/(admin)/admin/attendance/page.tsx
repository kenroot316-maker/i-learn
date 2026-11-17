'use client';

import { PageHeader } from '@/components/portal/shell';
import { AdminAttendance } from '@/components/admin/attendance/AdminAttendance';

/** /admin/attendance — oversight of the campus's scan stations. */
export default function AdminAttendancePage() {
  return (
    <div>
      <PageHeader
        title="Attendance"
        sub="Sessions, staff time-in, and the full scan log across the campus"
      />
      <AdminAttendance />
    </div>
  );
}
