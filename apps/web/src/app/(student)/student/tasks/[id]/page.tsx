'use client';

import { useParams } from 'next/navigation';
import { TaskRunner } from '@/components/student/TaskRunner';

export default function StudentTaskPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  // A task switch must start a fresh draft/hydration lifecycle; never carry the
  // previous task's local answers, autosave state, or submit confirmation forward.
  return <TaskRunner key={id} taskId={id} />;
}
