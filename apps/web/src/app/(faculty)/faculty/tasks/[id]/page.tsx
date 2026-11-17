'use client';

import { useParams } from 'next/navigation';
import { TaskBoard } from '@/components/faculty/TaskBoard';

export default function FacultyTaskBoardPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <TaskBoard taskId={id} />;
}
