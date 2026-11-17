'use client';

import { useParams } from 'next/navigation';
import { ResultsView } from '@/components/vote/ResultsView';

export default function VoteResultsPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <ResultsView electionId={id} />;
}
