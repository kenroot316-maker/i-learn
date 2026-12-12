'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { campusHasFeature, type FeatureKey } from '@aass/shared';
import { api, clearSession, getToken, setTenantId } from '@/lib/api';
import { homeForRole } from '@/lib/portals';

export interface SessionUser {
  id: string;
  email: string;
  role: string;
  campusId?: string | null;
  name?: string;
}

export interface Campus {
  id: string;
  name: string;
  slug: string;
  levelTypes: string[];
  faithFormationEnabled: boolean;
  /** Raw `Campus.featureFlags` Json — narrowed by campusHasFeature(). */
  featureFlags?: unknown;
}

interface SessionState {
  user: SessionUser | null;
  campuses: Campus[];
  activeCampus: Campus | null;
  setActiveCampus: (campusId: string) => void;
  /** M11 Faith Formation visibility for the active campus. */
  faithEnabled: boolean;
  /**
   * Optional-module visibility for the active campus. Resolved by the same
   * helper the API gate uses, so a hidden nav item and a 403 can never disagree.
   */
  hasFeature: (key: FeatureKey) => boolean;
  loading: boolean;
  error: string | null;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [activeCampus, setActiveCampusState] = useState<Campus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/sign-in');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const me = await api<SessionUser>('/auth/me');
        // Only network-scoped roles can enumerate the network campus directory.
        // Campus-bound roles fetch the single campus selected by their verified
        // tenant context, keeping the UI session aligned with API authorization.
        const networkScoped = me.role === 'SUPER_ADMIN' || me.role === 'HR_OFFICER';
        const list = networkScoped
          ? await api<Campus[]>('/tenancy/campuses')
          : [await api<Campus>('/tenancy/my-campus')];
        if (cancelled) return;
        setUser(me);
        setCampuses(list);
        // SUPER_ADMIN (and unpinned network roles) may switch campuses via the
        // stored tenant; everyone else is pinned to their own campus.
        const pinned = me.campusId ? list.find((c) => c.id === me.campusId) : undefined;
        const stored = list.find((c) => c.id === localStorage.getItem('aass.tenant'));
        const resolved = pinned ?? stored ?? list[0] ?? null;
        setActiveCampusState(resolved);
        // Persist whatever campus we resolved to, not just a pinned one: a
        // network admin signing in on a fresh device has no campusId and no
        // stored tenant, so without this the first tenant-scoped request (e.g.
        // GET /elections on /admin/elections) goes out with no x-tenant-id and
        // fails with "Missing tenant context" (found on the 2026-10-14 walk).
        if (resolved) setTenantId(resolved.id);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const setActiveCampus = useCallback(
    (campusId: string) => {
      setTenantId(campusId);
      setActiveCampusState(campuses.find((c) => c.id === campusId) ?? null);
    },
    [campuses],
  );

  const hasFeature = useCallback(
    (key: FeatureKey) => campusHasFeature(activeCampus, key),
    [activeCampus],
  );

  const value = useMemo<SessionState>(
    () => ({
      user,
      campuses,
      activeCampus,
      setActiveCampus,
      faithEnabled: activeCampus?.faithFormationEnabled ?? false,
      hasFeature,
      loading,
      error,
    }),
    [user, campuses, activeCampus, setActiveCampus, hasFeature, loading, error],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

/**
 * Portal role gate. Renders nothing while resolving; redirects signed-in users
 * with the wrong role to their own portal home.
 */
export function useRequireRole(allowed: ReadonlyArray<string>): { ready: boolean } {
  const { user, loading } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/sign-in');
    } else if (!allowed.includes(user.role)) {
      router.replace(homeForRole(user.role));
    }
  }, [loading, user, allowed, router]);

  return { ready: !loading && !!user && allowed.includes(user.role) };
}

export function signOut(router: ReturnType<typeof useRouter>) {
  clearSession();
  router.push('/sign-in');
}
