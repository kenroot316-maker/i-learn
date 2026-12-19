'use client';

import { Icon } from '@/components/icons';
import { Card, CardHeader, ErrorNote, Skeleton } from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { formatDateTime } from '@/lib/format';

/**
 * The learner's course pages (S22, M8-lite) — materials every teacher of the
 * learner's classes has published, grouped per class. The server applies the
 * honesty rules (archived never arrives, scheduled waits for its date); this
 * component is the plain reader and says so when a class has nothing up.
 *
 * Mounted on the student Tasks page, below the to-do list — the course page is
 * where a learner goes for "what is my class working on", so the materials
 * belong beside the tasks, not hidden on a separate route.
 */

interface MaterialItem {
  id: string;
  title: string;
  body: string | null;
  linkUrl: string | null;
  availableFrom: string | null;
  createdAt: string;
}

interface StudentMaterialsPayload {
  student: { id: string; name: string; sectionName: string | null };
  loads: Array<{
    loadId: string;
    subjectCode: string;
    subjectName: string;
    sectionName: string;
    termCode: string;
    materials: MaterialItem[];
  }>;
}

export function ClassMaterials() {
  const payload = useApi<StudentMaterialsPayload>('/student/materials');
  const loads = payload.data?.loads ?? [];

  if (payload.loading) return <Skeleton className="mt-5 h-48 rounded-2xl" />;
  if (payload.error) {
    return (
      <div className="mt-5">
        <ErrorNote>{payload.error}</ErrorNote>
        <div className="mt-2">
          <RetryButton onClick={payload.reload} />
        </div>
      </div>
    );
  }
  if (loads.length === 0) {
    // Quiet honesty: a class with nothing posted is normal, not an error.
    return null;
  }

  return (
    <div className="mt-5 grid gap-4 md:grid-cols-2">
      {loads.map((load) => (
        <Card key={load.loadId}>
          <CardHeader
            title={`${load.subjectCode} — Materials`}
            sub={`${load.subjectName} · ${load.sectionName} · ${load.termCode}`}
          />
          <ul className="grid gap-3 px-4 pb-4">
            {load.materials.map((row) => (
              <li key={row.id} className="rounded-xl border border-hairline px-4 py-3">
                <p className="text-[14px] font-medium text-ink">{row.title}</p>
                {row.body && (
                  <p className="mt-1 whitespace-pre-wrap text-[14px] text-ink-2">{row.body}</p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-3">
                  {row.linkUrl && (
                    <a
                      href={row.linkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[14px] text-accent underline underline-offset-2"
                    >
                      <Icon name="externalLink" className="h-3.5 w-3.5" />
                      Open link
                    </a>
                  )}
                  <span className="text-[12px] text-ink-3">Posted {formatDateTime(row.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
