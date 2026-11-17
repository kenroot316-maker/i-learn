'use client';

import { PageHeader } from '@/components/portal/shell';
import { AnnouncementFeed } from '@/components/student/AnnouncementFeed';

export default function StudentAnnouncementsPage() {
  return (
    <div>
      <PageHeader title="Announcements" sub="Campus and network notices for your account" />
      <AnnouncementFeed />
    </div>
  );
}
