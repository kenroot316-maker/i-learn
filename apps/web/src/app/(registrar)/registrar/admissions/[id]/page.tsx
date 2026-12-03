'use client';

import { useParams } from 'next/navigation';
import { Spinner } from '@/components/ui';
import { ApplicationReview } from '@/components/registrar/admissions/ApplicationReview';
import { useRequireRole } from '@/lib/session';

const APPLICATION_DETAIL_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'] as const;

export default function RegistrarAdmissionReviewPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  const { ready } = useRequireRole(APPLICATION_DETAIL_ROLES);

  if (!ready) {
    return (
      <div className="flex min-h-64 items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return <ApplicationReview applicationId={id} />;
}
