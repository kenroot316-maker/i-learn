'use client';

import { useParams } from 'next/navigation';
import { ElectionPageView } from '@/components/vote/ElectionPageView';

export default function VoteElectionPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <ElectionPageView electionId={id} />;
}
