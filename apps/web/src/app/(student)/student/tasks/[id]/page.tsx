'use client';

import { useParams } from 'next/navigation';
import { TaskRunner } from '@/components/student/TaskRunner';

export default function StudentTaskPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <TaskRunner taskId={id} />;
}
