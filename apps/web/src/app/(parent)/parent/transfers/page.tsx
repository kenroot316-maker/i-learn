'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Modal,
  Skeleton,
} from '@/components/ui';
import { useApi } from '@/components/student/use-api';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface PendingTransferConsent {
  id: string;
  childName: string;
  sourceCampusName: string;
  destinationCampusName: string;
  reason: string;
  effectiveDate: string;
  status: 'DESTINATION_ACCEPTED';
  guardianConsentRequired: true;
  canAcknowledge: true;
}

/** Parent-only consent inbox. The API rechecks each guardian-child relationship. */
export default function ParentTransferRequestsPage() {
  const pending = useApi<PendingTransferConsent[]>('/student-transfers/guardian-pending');
  const [selected, setSelected] = useState<PendingTransferConsent | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function review(transfer: PendingTransferConsent) {
    setFormError(null);
    setSelected(transfer);
  }

  async function acknowledge() {
    if (!selected || submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api(`/student-transfers/${selected.id}/guardian-acknowledge`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setSelected(null);
      setNotice('Your acknowledgement was recorded. The school can now continue its review.');
      pending.reload();
    } catch (error) {
      setFormError((error as Error).message || 'Could not record your acknowledgement. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Transfer requests"
        sub="Review proposed campus transfers for your children"
      />

      {notice && (
        <div className="mb-5 flex items-start gap-2 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {pending.error && (
        <div className="mb-5">
          <ErrorNote>{pending.error}</ErrorNote>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={pending.reload} loading={pending.loading}>
              Retry
            </Button>
          </div>
        </div>
      )}

      {pending.loading ? (
        <div className="space-y-4">
          <Skeleton className="h-48 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      ) : pending.data?.length ? (
        <div className="space-y-4">
          {pending.data.map((transfer) => (
            <Card key={transfer.id}>
              <CardHeader
                title={transfer.childName}
                sub={`${transfer.sourceCampusName} → ${transfer.destinationCampusName}`}
                action={<Badge tone="amber">Consent required</Badge>}
              />
              <div className="px-5 pb-5">
                <dl className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-[12px] text-ink-3">Proposed effective date</dt>
                    <dd className="mt-0.5 text-[14px] font-medium text-ink">{formatDate(transfer.effectiveDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-ink-3">Destination campus</dt>
                    <dd className="mt-0.5 text-[14px] font-medium text-ink">{transfer.destinationCampusName}</dd>
                  </div>
                </dl>
                <div className="mt-3 rounded-xl border border-hairline bg-surface/50 px-4 py-3">
                  <p className="text-[12px] font-medium text-ink-2">Reason provided by the school</p>
                  <p className="mt-1 whitespace-pre-wrap text-[14px] leading-6 text-ink">{transfer.reason}</p>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button onClick={() => review(transfer)} disabled={!transfer.canAcknowledge}>
                    Review and acknowledge
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon="clipboardCheck"
            title="No pending transfer requests"
            body="When a campus transfer needs your acknowledgement, it will appear here after the destination school accepts the request."
          />
        </Card>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => { if (!submitting) setSelected(null); }}
        title="Acknowledge proposed transfer"
        sub="Please review the details before recording your acknowledgement."
        footer={
          <>
            <Button variant="ghost" onClick={() => setSelected(null)} disabled={submitting}>Cancel</Button>
            <Button loading={submitting} disabled={!selected?.canAcknowledge} onClick={() => void acknowledge()}>
              I acknowledge this proposal
            </Button>
          </>
        }
      >
        {selected && (
          <div className="space-y-3 text-[14px] text-ink-2">
            <p>
              You are acknowledging the proposed transfer of <strong className="text-ink">{selected.childName}</strong>
              {' '}from <strong className="text-ink">{selected.sourceCampusName}</strong> to{' '}
              <strong className="text-ink">{selected.destinationCampusName}</strong>.
            </p>
            <p><span className="font-medium text-ink">Reason:</span> {selected.reason}</p>
            <p><span className="font-medium text-ink">Proposed effective date:</span> {formatDate(selected.effectiveDate)}</p>
            <p className="rounded-xl border border-hairline bg-surface/50 px-3 py-3 text-[13px]">
              This acknowledgement records your response. It does not itself move your child or change their current enrollment.
            </p>
            {formError && <ErrorNote>{formError}</ErrorNote>}
          </div>
        )}
      </Modal>
    </div>
  );
}
