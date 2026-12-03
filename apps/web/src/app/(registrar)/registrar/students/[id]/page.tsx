'use client';

'use client';

import { useParams } from 'next/navigation';
import { Spinner } from '@/components/ui';
import { StudentProfile } from '@/components/registrar/StudentProfile';
import { useRequireRole } from '@/lib/session';

const STUDENT_PROFILE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'] as const;

export default function RegistrarStudentProfilePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  const { ready } = useRequireRole(STUDENT_PROFILE_ROLES);

  if (!ready) {
    return (
      <div className="flex min-h-64 items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return <StudentProfile studentId={id} />;
}
