'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken } from '@/lib/api';
import { homeForRole } from '@/lib/portals';
import { Spinner } from '@/components/ui';

/**
 * Legacy entry point — resolves the signed-in user's role and forwards to
 * their portal home (see lib/portals.ts PORTAL_HOME).
 */
export default function DashboardResolverPage() {
  const router = useRouter();

  useEffect(() => {
    if (!getToken()) {
      router.replace('/sign-in');
      return;
    }
    api<{ role: string }>('/auth/me')
      .then((me) => router.replace(homeForRole(me.role)))
      .catch(() => router.replace('/sign-in'));
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center text-ink-3">
      <Spinner className="h-6 w-6" />
    </div>
  );
}
