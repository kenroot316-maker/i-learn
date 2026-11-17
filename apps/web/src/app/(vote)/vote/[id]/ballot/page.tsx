'use client';

import { useParams } from 'next/navigation';
import { BallotView } from '@/components/vote/BallotView';

export default function VoteBallotPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <BallotView electionId={id} />;
}
