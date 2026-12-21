'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Input,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useRequireRole } from '@/lib/session';
import { CreateOrganizationModal } from '@/components/admin/organization-form';
import {
  LEVEL_LABELS,
  type CampusRow,
  type LevelType,
  type OrganizationRow,
} from '@/components/admin/shared';

/**
 * `Campus.organizationId` comes from the API's full campus rows (findMany
 * returns every scalar), read defensively with optional chaining so grouping
 * degrades to "unfiled" if the row shape ever narrows.
 *
 * PORT NOTE (item #10): legacy's page carries a Status column backed by
 * `Campus.status` (N1 archive) — deliberately not ported: this repo's Campus
 * has no status column, so there is nothing honest to render in it (the same
 * named adaptation items #9 recorded for the transfer surface).
 */
type OrgCampusRow = CampusRow & { organizationId?: string };

/**
 * /admin/organizations — the multi-org view (N3): each organization with its
 * campuses grouped underneath.
 *
 * SUPER_ADMIN only (tenancy CRUD is a network act; the layout above already
 * admits the other admin roles, so this page re-gates with useRequireRole).
 *
 * Renaming is wired to PATCH /tenancy/organizations/:id (item #10): an inline
 * pencil in each org card opens a one-field edit; the slug and its campuses
 * are untouched.
 */
export default function OrganizationsPage() {
  const { ready } = useRequireRole(['SUPER_ADMIN']);

  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [campuses, setCampuses] = useState<OrgCampusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create (POST /tenancy/organizations) — the page is SUPER_ADMIN-only (the
  // useRequireRole gate above), so the button needs no further role check:
  // everyone who can render it can also press it.
  const [createOpen, setCreateOpen] = useState(false);

  // Inline rename (PATCH /tenancy/organizations/:id).
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        // Tenancy GET /organizations embeds campuses, but the directory of
        // truth for campus rows (slug, organizationId) is GET /campuses —
        // grouping client-side keeps this page honest if the embed ever
        // narrows.
        const [orgRows, campusRows] = await Promise.all([
          api<OrganizationRow[]>('/tenancy/organizations'),
          api<OrgCampusRow[]>('/tenancy/campuses'),
        ]);
        if (cancelled) return;
        setOrgs(orgRows);
        setCampuses(campusRows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready]);

  const campusesByOrg = useMemo(() => {
    const map = new Map<string, OrgCampusRow[]>();
    for (const campus of campuses) {
      const key = campus.organizationId ?? '';
      const list = map.get(key) ?? [];
      list.push(campus);
      map.set(key, list);
    }
    return map;
  }, [campuses]);

  function startRename(org: OrganizationRow) {
    setRenamingId(org.id);
    setRenameValue(org.name);
  }

  async function saveRename() {
    if (!renamingId) return;
    const next = renameValue.trim();
    if (!next) return;
    setRenameSaving(true);
    setError(null);
    try {
      const updated = await api<OrganizationRow>(`/tenancy/organizations/${renamingId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: next }),
      });
      setOrgs((prev) => prev.map((o) => (o.id === updated.id ? { ...o, name: updated.name } : o)));
      setRenamingId(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRenameSaving(false);
    }
  }

  if (!ready) return null;

  return (
    <>
      <PageHeader
        title="Organizations"
        sub={`${orgs.length} ${orgs.length === 1 ? 'organization' : 'organizations'} · ${campuses.length} ${campuses.length === 1 ? 'campus' : 'campuses'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setCreateOpen(true)}>
              <Icon name="plus" className="h-4 w-4" />
              Add organization
            </Button>
            {/* The create-campus flow lives on /admin/campuses (ownership
                boundary: this page links, it does not duplicate the form). */}
            <Link
              href="/admin/campuses"
              className="inline-flex h-10 items-center gap-2 rounded-apple bg-ink px-4 text-sm font-medium text-on-ink transition-all duration-apple ease-apple hover:bg-ink-strong active:bg-ink-strong"
            >
              <Icon name="building" className="h-4 w-4" />
              New campus
            </Link>
          </div>
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <CreateOrganizationModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(org) => setOrgs((prev) => [org, ...prev])}
      />

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-48 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      ) : error ? null : orgs.length === 0 ? (
        <Card>
          <EmptyState
            icon="building"
            title="No organizations yet"
            body="Organizations group campuses under one school network. They are created via the tenancy API."
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {orgs.map((org) => {
            const orgCampuses = campusesByOrg.get(org.id) ?? [];
            return (
              <Card key={org.id}>
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-4">
                  <div className="min-w-0 flex-1">
                    {renamingId === org.id ? (
                      <form
                        className="flex max-w-md items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          saveRename();
                        }}
                      >
                        <Input
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          autoFocus
                          aria-label="Organization name"
                          disabled={renameSaving}
                        />
                        <Button type="submit" size="sm" loading={renameSaving} disabled={!renameValue.trim()}>
                          <Icon name="check" className="h-4 w-4" />
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={renameSaving}
                          onClick={() => setRenamingId(null)}
                        >
                          Cancel
                        </Button>
                      </form>
                    ) : (
                      <>
                        <h2 className="text-[17px] font-semibold tracking-tight text-ink">
                          {org.name}
                        </h2>
                        <p className="mt-0.5 text-[13px] text-ink-2">
                          {org.slug} · {orgCampuses.length}{' '}
                          {orgCampuses.length === 1 ? 'campus' : 'campuses'}
                        </p>
                      </>
                    )}
                  </div>
                  {renamingId !== org.id && (
                    <IconButton
                      icon="pencil"
                      label={`Rename ${org.name}`}
                      onClick={() => startRename(org)}
                    />
                  )}
                </div>
                {orgCampuses.length === 0 ? (
                  <div className="border-t border-hairline">
                    <EmptyState
                      icon="mapPin"
                      title="No campuses in this organization yet"
                      body="Create a campus and file it under this organization."
                      action={
                        <Link
                          href="/admin/campuses"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-raised px-3 text-[13px] font-medium text-ink shadow-apple-sm transition-colors duration-apple ease-apple hover:bg-surface"
                        >
                          <Icon name="plus" className="h-4 w-4" />
                          Create campus
                        </Link>
                      }
                    />
                  </div>
                ) : (
                  <div className="border-t border-hairline px-5 py-4">
                    <TableWrap className="border-0">
                      <Table>
                        <THead>
                          <TR>
                            <TH>Campus</TH>
                            <TH>Level types</TH>
                            <TH>Created</TH>
                            <TH>
                              <span className="sr-only">Open</span>
                            </TH>
                          </TR>
                        </THead>
                        <TBody>
                          {orgCampuses.map((campus) => (
                            <TR key={campus.id}>
                              <TD>
                                <Link
                                  href={`/admin/campuses/${campus.id}`}
                                  className="block"
                                >
                                  <span className="font-medium text-ink">{campus.name}</span>
                                  <span className="mt-0.5 block text-[12px] text-ink-3">
                                    {campus.slug}
                                  </span>
                                </Link>
                              </TD>
                              <TD>
                                <div className="flex flex-wrap gap-1.5">
                                  {campus.levelTypes.length === 0 ? (
                                    <span className="text-ink-3">—</span>
                                  ) : (
                                    campus.levelTypes.map((lt) => (
                                      <Badge key={lt} tone="gray">
                                        {LEVEL_LABELS[lt as LevelType] ?? lt}
                                      </Badge>
                                    ))
                                  )}
                                </div>
                              </TD>
                              <TD className="whitespace-nowrap text-ink-2">
                                {formatDate(campus.createdAt)}
                              </TD>
                              <TD align="right">
                                <Link
                                  href={`/admin/campuses/${campus.id}`}
                                  aria-label={`Open ${campus.name}`}
                                >
                                  <Icon
                                    name="chevronRight"
                                    className="ml-auto h-4 w-4 text-ink-3"
                                  />
                                </Link>
                              </TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </TableWrap>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
