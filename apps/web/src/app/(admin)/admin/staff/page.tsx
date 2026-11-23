'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Skeleton,
  Tabs,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import {
  roleTone,
  shortRole,
  STAFF_GROUP,
  type UserRow,
} from '@/components/admin/shared';

type StaffTab = 'all' | 'faculty' | 'leadership' | 'administration';

const TABS: ReadonlyArray<{ value: StaffTab; label: string }> = [
  { value: 'all', label: 'All staff' },
  { value: 'faculty', label: 'Faculty' },
  { value: 'leadership', label: 'Leadership' },
  { value: 'administration', label: 'Administration' },
];

/** /admin/staff — Faculty & Staff directory, role-filtered. */
export default function StaffDirectoryPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<StaffTab>('all');
  const [query, setQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(null);
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<UserRow[]>('/users');
        if (!cancelled) setUsers(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const staff = useMemo(
    () => users.filter((u) => (STAFF_GROUP.all as readonly string[]).includes(u.role)),
    [users],
  );

  const filtered = useMemo(() => {
    const roleSet = STAFF_GROUP[tab] as readonly string[];
    const q = query.trim().toLowerCase();
    return staff
      .filter((u) => roleSet.includes(u.role))
      .filter(
        (u) =>
          !q ||
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          shortRole(u.role).toLowerCase().includes(q),
      );
  }, [staff, tab, query]);

  const facultyCount = staff.filter((u) => u.role === 'FACULTY').length;

  return (
    <>
      <PageHeader
        title="Faculty & Staff"
        sub={error ? 'Staff directory unavailable' : `${staff.length} staff · ${facultyCount} faculty across the network`}
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={() => setReloadKey((key) => key + 1)} loading={loading} />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, or role"
            className="pl-9"
          />
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : error ? null : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon="idCard"
            title={query ? 'No matching staff' : 'No staff in this group'}
            body={
              query
                ? 'Try a different name, email, or role.'
                : 'Staff accounts in this group will appear here once created.'
            }
            action={
              query ? (
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Clear search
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
                <TH>Staff member</TH>
                <TH>Role</TH>
                <TH>Campus</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {filtered.map((row) => (
                <TR key={row.id}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Avatar name={row.name} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{row.name}</p>
                        <p className="truncate text-[12px] text-ink-3">{row.email}</p>
                      </div>
                    </div>
                  </TD>
                  <TD>
                    <Badge tone={roleTone(row.role)}>{shortRole(row.role)}</Badge>
                  </TD>
                  <TD className="text-ink-2">{row.campusName ?? '—'}</TD>
                  <TD>
                    <Badge tone={row.active ? 'green' : 'gray'}>
                      {row.active ? 'Active' : 'Inactive'}
                    </Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </>
  );
}
