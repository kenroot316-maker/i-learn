'use client';

import { PageHeader } from '@/components/portal/shell';
import { Card, CardHeader, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { ChildCard } from '@/components/parent/ChildCard';
import { AnnouncementFeed } from '@/components/student/AnnouncementFeed';
import type { ChildrenPayload } from '@/components/student/portal-types';

export default function ParentOverviewPage() {
  const children = useApi<ChildrenPayload>('/portal/children');

  return (
    <div>
      <PageHeader
        title="Overview"
        sub={
          children.data
            ? `${children.data.children.length} ${children.data.children.length === 1 ? 'child' : 'children'} linked to your account`
            : 'Your children at a glance'
        }
      />

      {children.error && (
        <div className="mb-6">
          <ErrorNote>{children.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={children.reload} loading={children.loading} />
          </div>
        </div>
      )}

      {children.loading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-52 rounded-2xl" />
          <Skeleton className="h-52 rounded-2xl" />
        </div>
      ) : children.data && children.data.children.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {children.data.children.map((child) => (
            <ChildCard key={child.id} child={child} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon="users"
            title="No children linked"
            body="No student records are linked to your guardian account. Contact the Registrar to link your children."
          />
        </Card>
      )}

      <div className="mt-8">
        <Card>
          <CardHeader title="Announcements" sub="Campus and network notices" />
          <div className="px-5 pb-5">
            <AnnouncementFeed limit={4} />
          </div>
        </Card>
      </div>
    </div>
  );
}
