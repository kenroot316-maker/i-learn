'use client';

import { PageHeader } from '@/components/portal/shell';
import { ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { GradesView } from '@/components/grading/GradesView';
import { useSubjectGroups } from '@/components/grading/useSubjectGroups';
import type { GradesPayload } from '@/components/student/portal-types';

export default function StudentGradesPage() {
  const grades = useApi<GradesPayload>('/portal/me/grades');
  // MAPEH grouping map (best-effort) — without it the term renders as flat
  // subject rows; with it MAPEH shows one line + its four components.
  const groups = useSubjectGroups();

  return (
    <div>
      <PageHeader
        title="Grades"
        sub="Written works, performance tasks and quarterly assessments by term"
      />

      {grades.error && (
        <div className="mb-6">
          <ErrorNote>{grades.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={grades.reload} loading={grades.loading} />
          </div>
        </div>
      )}

      {grades.loading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : grades.error ? null : grades.data ? (
        <GradesView payload={grades.data} groups={groups} />
      ) : null}
    </div>
  );
}
