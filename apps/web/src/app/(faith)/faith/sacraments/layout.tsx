'use client';

import type { ReactNode } from 'react';
import { useRequireRole } from '@/lib/session';

/**
 * Sacramental records are an FFC-only disclosure surface. The parent Faith
 * portal allows campus/network administrators to manage non-sacramental
 * operations, so this nested gate prevents direct-URL navigation to the
 * restricted register. The API remains the actual authorization boundary.
 */
function SacramentRecordGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(['FFC']);
  return ready ? children : null;
}

export default function SacramentRecordsLayout({ children }: { children: ReactNode }) {
  return <SacramentRecordGate>{children}</SacramentRecordGate>;
}
