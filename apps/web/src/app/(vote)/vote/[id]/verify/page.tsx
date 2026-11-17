'use client';

import { useParams } from 'next/navigation';
import { VerifyView } from '@/components/vote/VerifyView';

export default function VoteVerifyPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <VerifyView electionId={id} />;
}
