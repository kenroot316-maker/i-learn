'use client';

import { useParams } from 'next/navigation';
import { QuestionBuilder } from '@/components/faculty/QuestionBuilder';

export default function FacultyTaskQuestionsPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <QuestionBuilder taskId={id} />;
}
