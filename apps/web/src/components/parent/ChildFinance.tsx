'use client';

import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
} from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { PaymentHistoryTable } from '@/components/student/PaymentHistoryTable';
import { PayAssessmentModal, type PayTarget } from '@/components/student/PayAssessmentModal';
import type { ChildDetail, FinancePayload } from '@/components/student/portal-types';

/** Assessment breakdown + mock pay + history for one child. */
export function ChildFinancePanel({
  finance,
  studentName,
  onPaid,
}: {
  finance: FinancePayload;
  studentName: string;
  onPaid: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<PayTarget | null>(null);

  return (
    <div className="space-y-6">
      {finance.assessments.length ? (
        finance.assessments.map((a) => (
          <Card key={a.id}>
            <CardHeader
              title={`Fees · SY ${a.academicYear.code}`}
              sub={`${a.items.length} fee item${a.items.length === 1 ? '' : 's'}`}
              action={
                a.balance > 0 ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setTarget({ id: a.id, label: `SY ${a.academicYear.code}`, balance: a.balance });
                      setOpen(true);
                    }}
                  >
                    Pay (demo)
                  </Button>
                ) : (
                  <Badge tone="green">Fully paid</Badge>
                )
              }
            />
            <div className="px-5 pb-5">
              <Table>
                <TBody>
                  {a.items.map((item) => (
                    <TR key={item.id}>
                      <TD>{item.name}</TD>
                      <TD align="right">{formatPeso(item.amount)}</TD>
                    </TR>
                  ))}
                  <TR>
                    <TD className="font-medium">Balance</TD>
                    <TD align="right" className="font-medium">
                      {formatPeso(a.balance)}
                    </TD>
                  </TR>
                </TBody>
              </Table>
            </div>
          </Card>
        ))
      ) : (
        <Card>
          <EmptyState
            icon="docText"
            title="No fees on file"
            body="The Finance Office creates this from the campus fee structure."
          />
        </Card>
      )}

      <Card>
        <CardHeader title="Payment history" sub="Recorded and simulated payments" />
        <div className="px-5 pb-5">
          <PaymentHistoryTable payments={finance.payments} />
        </div>
      </Card>

      <PayAssessmentModal
        open={open}
        onClose={() => setOpen(false)}
        target={target}
        studentName={studentName}
        onDone={onPaid}
      />
    </div>
  );
}

/** Fetches one child's detail and renders the finance panel (parent payments page). */
export function ChildFinanceSection({ childId, childName }: { childId: string; childName: string }) {
  const detail = useApi<ChildDetail>(`/portal/children/${childId}`);

  return (
    <section>
      <h2 className="mb-3 text-[17px] font-semibold tracking-tight text-ink">{childName}</h2>
      {detail.error ? (
        <div className="space-y-3">
          <ErrorNote>{detail.error}</ErrorNote>
          <RetryButton onClick={detail.reload} loading={detail.loading} />
        </div>
      ) : detail.loading ? (
        <Skeleton className="h-56 rounded-2xl" />
      ) : detail.data ? (
        <ChildFinancePanel
          finance={detail.data.finance}
          studentName={childName}
          onPaid={detail.reload}
        />
      ) : null}
    </section>
  );
}
