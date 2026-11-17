'use client';

import { useParams } from 'next/navigation';
import { ReceiptView } from '@/components/vote/ReceiptView';

export default function VoteReceiptPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <ReceiptView electionId={id} />;
}
