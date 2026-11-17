'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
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
import { useSession } from '@/lib/session';
import { CreateCampusModal } from '@/components/admin/campus-form';
import {
  LEVEL_LABELS,
  type CampusRow,
  type LevelType,
  type OrganizationRow,
} from '@/components/admin/shared';

/** /admin/campuses — campus list + create. */
export default function CampusesPage() {
  const { user } = useSession();
  const router = useRouter();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [campuses, setCampuses] = useState<CampusRow[]>([]);
  const [organizations, setOrganizations] = useState<OrganizationRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [campusRows, orgRows] = await Promise.all([
          api<CampusRow[]>('/tenancy/campuses'),
          isSuperAdmin ? api<OrganizationRow[]>('/tenancy/organizations') : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setCampuses(campusRows);
        setOrganizations(orgRows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return campuses;
    return campuses.filter(
      (c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q),
    );
  }, [campuses, query]);

  return (
    <>
      <PageHeader
        title="Campuses"
        sub={`${campuses.length} ${campuses.length === 1 ? 'campus' : 'campuses'} in the network`}
        actions={
          isSuperAdmin ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Icon name="plus" className="h-4 w-4" />
              Create campus
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-6">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="mb-4 flex items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or slug"
            className="pl-9"
          />
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon="building"
            title={query ? 'No matching campuses' : 'No campuses yet'}
            body={
              query
                ? 'Try a different name or slug.'
                : 'Add a campus to the school network to get started.'
            }
            action={
              query ? (
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              ) : isSuperAdmin ? (
                <Button onClick={() => setCreateOpen(true)}>
                  <Icon name="plus" className="h-4 w-4" />
                  Create campus
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Campus</TH>
                <TH>Level types</TH>
                <TH>Faith Formation</TH>
                <TH>Created</TH>
                <TH>
                  <span className="sr-only">Open</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {filtered.map((campus) => (
                <TR key={campus.id} onClick={() => router.push(`/admin/campuses/${campus.id}`)}>
                  <TD>
                    <span className="font-medium text-ink">{campus.name}</span>
                    <span className="mt-0.5 block text-[12px] text-ink-3">{campus.slug}</span>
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
                  <TD>
                    <Badge tone={campus.faithFormationEnabled ? 'green' : 'gray'}>
                      {campus.faithFormationEnabled ? 'On' : 'Off'}
                    </Badge>
                  </TD>
                  <TD className="whitespace-nowrap text-ink-2">{formatDate(campus.createdAt)}</TD>
                  <TD align="right">
                    <Icon name="chevronRight" className="ml-auto h-4 w-4 text-ink-3" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      {isSuperAdmin && (
        <CreateCampusModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onCreated={(campus) => setCampuses((prev) => [...prev, campus])}
          organizations={organizations}
        />
      )}
    </>
  );
}
