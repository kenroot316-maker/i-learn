'use client';

import { useParams } from 'next/navigation';
import { StudentProfile } from '@/components/registrar/StudentProfile';

export default function RegistrarStudentProfilePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  return <StudentProfile studentId={id} />;
}
