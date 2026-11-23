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
  IconButton,
  Input,
  Menu,
  MenuItem,
  Modal,
  Select,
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
import { UserFormModal } from '@/components/admin/user-form';
import { ResetPasswordModal } from '@/components/admin/reset-password';
import {
  isNetworkRole,
  ROLE_OPTIONS,
  roleTone,
  shortRole,
  useDebounced,
  type UserRow,
} from '@/components/admin/shared';

/** /admin/users — account CRUD, roles, campus assignment, activate/deactivate. */
export default function UsersPage() {
  const { user, campuses } = useSession();
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'CAMPUS_ADMIN';
  // HR_OFFICER manages no accounts, but the API lets them issue a password —
  // the one account action their role carries.
  const showActions = canManage || user?.role === 'HR_OFFICER';

  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query);
  const [roleFilter, setRoleFilter] = useState('');
  const [campusFilter, setCampusFilter] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
        if (roleFilter) params.set('role', roleFilter);
        if (campusFilter) params.set('campusId', campusFilter);
        if (activeFilter !== 'all')
          params.set('active', activeFilter === 'active' ? 'true' : 'false');
        const qs = params.toString();
        const rows = await api<UserRow[]>(`/users${qs ? `?${qs}` : ''}`);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery, roleFilter, campusFilter, activeFilter, reloadKey]);

  const hasFilters =
    !!query.trim() || !!roleFilter || !!campusFilter || activeFilter !== 'all';

  const campusOptions = useMemo(
    () => campuses.map((c) => ({ id: c.id, name: c.name })),
    [campuses],
  );

  function upsert(row: UserRow) {
    setUsers((prev) => {
      const exists = prev.some((u) => u.id === row.id);
      return exists ? prev.map((u) => (u.id === row.id ? row : u)) : [row, ...prev];
    });
  }

  async function setActive(row: UserRow, active: boolean) {
    setBusyId(row.id);
    setActionError(null);
    try {
      const updated = await api<UserRow>(`/users/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active }),
      });
      upsert(updated);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Users"
        sub="Accounts, roles, and campus assignments across the network."
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Icon name="plus" className="h-4 w-4" />
              New account
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={() => setReloadKey((key) => key + 1)} loading={loading} />
        </div>
      )}
      {actionError && (
        <div className="mb-6">
          <ErrorNote>{actionError}</ErrorNote>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">All roles</option>
            {ROLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-48">
          <Select value={campusFilter} onChange={(e) => setCampusFilter(e.target.value)}>
            <option value="">All campuses</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-36">
          <Select
            value={activeFilter}
            onChange={(e) => setActiveFilter(e.target.value as 'all' | 'active' | 'inactive')}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : error ? null : users.length === 0 ? (
        <Card>
          <EmptyState
            icon="users"
            title={hasFilters ? 'No matching accounts' : 'No accounts yet'}
            body={
              hasFilters
                ? 'Try a different search or filter.'
                : 'Create the first account to give someone access.'
            }
            action={
              hasFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setRoleFilter('');
                    setCampusFilter('');
                    setActiveFilter('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button
                  onClick={() => {
                    setEditing(null);
                    setFormOpen(true);
                  }}
                >
                  <Icon name="plus" className="h-4 w-4" />
                  New account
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
                <TH>Account</TH>
                <TH>Role</TH>
                <TH>Campus / Organization</TH>
                <TH>Status</TH>
                <TH>Created</TH>
                {showActions && (
                  <TH>
                    <span className="sr-only">Actions</span>
                  </TH>
                )}
              </TR>
            </THead>
            <TBody>
              {users.map((row) => {
                // Row actions in one place: edit + activate/deactivate are the
                // managers'; password reset is also the HR_OFFICER's, and is
                // never offered on the caller's own row (the API refuses it).
                const items: MenuItem[] = [];
                if (canManage) {
                  items.push({
                    label: 'Edit account',
                    icon: 'pencil',
                    onSelect: () => {
                      setEditing(row);
                      setFormOpen(true);
                    },
                  });
                }
                if (row.id !== user?.id) {
                  items.push({
                    label: 'Reset password',
                    icon: 'key',
                    onSelect: () => setResetTarget(row),
                  });
                }
                if (canManage && row.id !== user?.id) {
                  items.push(
                    row.active
                      ? {
                          label: 'Deactivate',
                          icon: 'lock',
                          danger: true,
                          onSelect: () => setConfirmTarget(row),
                        }
                      : {
                          label: 'Activate',
                          icon: 'unlock',
                          onSelect: () => setActive(row, true),
                        },
                  );
                }
                return (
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
                    <TD className="text-ink-2">
                      {isNetworkRole(row.role) ? (
                        <span className="text-ink-2">
                          {row.organizationName ?? 'Network organization not assigned'}
                        </span>
                      ) : (
                        row.campusName ?? '—'
                      )}
                    </TD>
                    <TD>
                      <Badge tone={row.active ? 'green' : 'gray'}>
                        {row.active ? 'Active' : 'Inactive'}
                      </Badge>
                    </TD>
                    <TD className="whitespace-nowrap text-ink-2">{formatDate(row.createdAt)}</TD>
                    {showActions && (
                      <TD align="right">
                        {items.length > 0 ? (
                          <div className="flex justify-end">
                            <Menu items={items}>
                              <IconButton
                                icon="ellipsis"
                                label="Account actions"
                                disabled={busyId === row.id}
                              />
                            </Menu>
                          </div>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                      </TD>
                    )}
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </TableWrap>
      )}

      <UserFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={upsert}
        campuses={campusOptions}
        callerRole={user?.role ?? ''}
        editing={editing}
        defaultCampusId={user?.campusId ?? null}
      />

      <ResetPasswordModal
        open={!!resetTarget}
        onClose={() => setResetTarget(null)}
        target={resetTarget}
      />

      <Modal
        open={!!confirmTarget}
        onClose={() => setConfirmTarget(null)}
        title="Deactivate account?"
        sub={confirmTarget?.email}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busyId === confirmTarget?.id}
              onClick={async () => {
                if (confirmTarget) {
                  await setActive(confirmTarget, false);
                  setConfirmTarget(null);
                }
              }}
            >
              Deactivate
            </Button>
          </>
        }
      >
        <p className="text-[14px] text-ink-2">
          {confirmTarget?.name} will no longer be able to sign in. Their records and history are
          kept, and the account can be reactivated at any time.
        </p>
      </Modal>
    </>
  );
}
