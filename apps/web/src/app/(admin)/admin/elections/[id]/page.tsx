'use client';

import { useParams } from 'next/navigation';
import { ElectionConsole } from '@/components/admin/elections/ElectionConsole';

export default function AdminElectionConsolePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <ElectionConsole electionId={id} />;
}
