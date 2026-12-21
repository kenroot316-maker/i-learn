'use client';

import Link from 'next/link';
import { APP_VERSION } from '@/components/version';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { roleLabel } from '@/lib/portals';
import { useSession } from '@/lib/session';
import { Badge, Button, Card, CardHeader } from '@/components/ui';

/**
 * /settings — one page for every role, wearing whichever portal shell the
 * signed-in role belongs to (the (account) group's gate does the wearing, the
 * same contract /account established). Sections are role-filtered:
 *
 *   · Security  — every role: the self-service password change and sign-out
 *                 live on the Profile page. The API ends the session token the
 *                 moment the password hash changes (PATCH /auth/password), so
 *                 the form lives where the session ends — this card states
 *                 that and links there instead of keeping a SECOND copy of the
 *                 form (and its validation) in sync across two pages.
 *   · Campus    — SUPER_ADMIN only: per-campus feature switches, linking to
 *                 the full editor instead of duplicating it (the API 403s
 *                 every other role on that surface, so the courtesy filter
 *                 mirrors the server the way the sidebar nav does)
 *   · Profile   — every role: where photo and contact details live
 *   · About     — every role: version stamp, identity
 *
 * PORT ADAPTATION (named, item #12): legacy's Appearance card (light / dark /
 * follow-system via next-themes) is deliberately not ported — this repo's
 * Lucerne design system ships light-only (no darkMode tokens, no theme
 * provider), so a theme switch here would offer a choice with nothing behind
 * it. It lands with the dark-mode design work, not before.
 *
 * AGENTS: a new section must declare, in one line, WHY a role sees it — the
 * API is the security boundary; this page only decides what is worth showing.
 */

const NON_STAFF_ROLES = ['STUDENT', 'PARENT'];

export default function SettingsPage() {
  const { user, activeCampus, campuses } = useSession();

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader title="Settings" sub="Your account's preferences and pointers." />

      <div className="grid gap-4">
        {/* ------------------------------- Security ------------------------------- */}
        <Card>
          <CardHeader
            title="Security"
            sub={user?.email ? `The sign-in security for ${user.email}.` : 'Your sign-in security.'}
          />
          <div className="px-5 pb-5">
            <p className="text-[13px] leading-relaxed text-ink-2">
              Password change and sign-out live on your Profile page. The API ends the session
              token the moment the password changes, so the form lives where the session ends.
            </p>
            <div className="mt-3">
              <Button variant="secondary" size="sm">
                <Link href="/account" className="flex items-center gap-1.5">
                  Open Profile
                  <Icon name="chevronRight" className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </div>
        </Card>

        {/* --------------------------- Campus (superadmin) ------------------------ */}
        {user?.role === 'SUPER_ADMIN' && (
          <Card>
            <CardHeader
              title="Campus settings"
              sub="Feature switches per campus — Faith Formation, elections, ID scan. Each campus page holds the full editor."
            />
            <div className="grid gap-2 px-5 pb-5">
              {campuses.length === 0 && (
                <p className="px-1 text-[13px] text-ink-3">No campuses visible to your account.</p>
              )}
              {campuses.map((campus) => (
                <Link
                  key={campus.id}
                  href={`/admin/campuses/${campus.id}`}
                  className="flex items-center gap-3 rounded-xl border border-hairline px-4 py-3 transition-colors hover:bg-surface"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{campus.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {campus.faithFormationEnabled && <Badge tone="purple">Faith Formation</Badge>}
                      <Badge tone="gray">
                        {campus.levelTypes.length} level type{campus.levelTypes.length === 1 ? '' : 's'}
                      </Badge>
                    </span>
                  </span>
                  <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-ink-3" />
                </Link>
              ))}
            </div>
          </Card>
        )}

        {/* -------------------------------- Profile ------------------------------- */}
        <Card>
          <CardHeader
            title="Profile & contact"
            sub={
              NON_STAFF_ROLES.includes(user?.role ?? '')
                ? 'Your photo and contact details — identity fields are registrar-owned.'
                : 'Your photo and contact details.'
            }
            action={
              <Button variant="secondary" size="sm">
                <Link href="/account" className="flex items-center gap-1.5">
                  Open Profile
                  <Icon name="chevronRight" className="h-3.5 w-3.5" />
                </Link>
              </Button>
            }
          />
        </Card>

        {/* --------------------------------- About -------------------------------- */}
        <Card>
          <CardHeader title="About" sub="Which build this is, and who is signed in." />
          <dl className="grid gap-x-6 gap-y-3 px-5 pb-5 sm:grid-cols-2">
            <div>
              <dt className="text-[12px] text-ink-3">App version</dt>
              <dd className="text-sm font-medium text-ink">{APP_VERSION}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-ink-3">Signed in as</dt>
              <dd className="truncate text-sm font-medium text-ink">{user?.email ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-ink-3">Role</dt>
              <dd className="text-sm font-medium text-ink">{roleLabel(user?.role)}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-ink-3">Campus</dt>
              <dd className="text-sm font-medium text-ink">{activeCampus?.name ?? 'All campuses'}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
