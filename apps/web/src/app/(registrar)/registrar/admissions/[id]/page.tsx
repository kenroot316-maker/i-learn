'use client';

import { useParams } from 'next/navigation';
import { ApplicationReview } from '@/components/registrar/admissions/ApplicationReview';

export default function RegistrarAdmissionReviewPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <ApplicationReview applicationId={id} />;
}
