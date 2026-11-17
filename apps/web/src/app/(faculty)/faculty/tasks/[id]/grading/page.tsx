'use client';

import { useParams } from 'next/navigation';
import { TaskGrading } from '@/components/faculty/TaskGrading';

export default function FacultyTaskGradingPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <TaskGrading taskId={id} />;
}
