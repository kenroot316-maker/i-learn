'use client';

import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/portal/shell';
import {
  Card,
  EmptyState,
  ErrorNote,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
} from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { levelTypeLabel } from '@/components/student/status';
import type { ChildrenPayload } from '@/components/student/portal-types';

export default function ParentChildrenPage() {
  const children = useApi<ChildrenPayload>('/portal/children');
  const router = useRouter();

  return (
    <div>
      <PageHeader title="My children" sub="Grades, attendance and balances per child" />

      {children.error && (
        <div className="mb-6">
          <ErrorNote>{children.error}</ErrorNote>
          <div className="mt-3">
            <RetryButton onClick={children.reload} loading={children.loading} />
          </div>
        </div>
      )}

      {children.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : children.data && children.data.children.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Student</TH>
                <TH>LRN</TH>
                <TH>Section</TH>
                <TH>Level</TH>
                <TH align="right">General weighted average (GWA)</TH>
                <TH align="right">Attendance</TH>
                <TH align="right">Balance</TH>
              </TR>
            </THead>
            <TBody>
              {children.data.children.map((c) => (
                <TR key={c.id} onClick={() => router.push(`/parent/children/${c.id}`)}>
                  <TD>
                    <span className="font-medium text-ink">
                      {c.firstName} {c.lastName}
                    </span>
                    {c.relationship && (
                      <span className="ml-2 text-[12px] text-ink-3">{c.relationship}</span>
                    )}
                  </TD>
                  <TD className="tabular-nums text-ink-2">{c.lrn ?? '—'}</TD>
                  <TD className="text-ink-2">{c.section ?? '—'}</TD>
                  <TD className="text-ink-2">{levelTypeLabel(c.levelType)}</TD>
                  <TD align="right">{c.gwa != null ? c.gwa.toFixed(2) : '—'}</TD>
                  <TD align="right">{c.attendanceRate != null ? `${c.attendanceRate}%` : '—'}</TD>
                  <TD align="right">{formatPeso(c.balance)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      ) : (
        <Card>
          <EmptyState
            icon="users"
            title="No children linked"
            body="No student records are linked to your guardian account. Contact the Registrar to link your children."
          />
        </Card>
      )}
    </div>
  );
}
