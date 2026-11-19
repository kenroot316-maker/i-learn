'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { OneTimePasswordPanel } from '@/components/admin/one-time-password';
import {
  isNetworkRole,
  NETWORK_ROLES,
  ROLE_OPTIONS,
  type UserRow,
} from '@/components/admin/shared';

export interface CampusOption {
  id: string;
  name: string;
}

/** The create response may carry the one-time generated password. */
interface CreatedUserRow extends UserRow {
  generatedPassword?: string;
}

/**
 * Create / edit an account — POST /users · PATCH /users/:id.
 * Network roles (SUPER_ADMIN, HR_OFFICER) carry no campus; campus admins may
 * not assign network roles (the API enforces this too — here we just hide them).
 */
export function UserFormModal({
  open,
  onClose,
  onSaved,
  campuses,
  callerRole,
  editing,
  defaultCampusId,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (user: UserRow) => void;
  campuses: CampusOption[];
  callerRole: string;
  editing?: UserRow | null;
  defaultCampusId?: string | null;
}) {
  const isEdit = !!editing;
  const isCampusAdmin = callerRole === 'CAMPUS_ADMIN';

  const roleOptions = isCampusAdmin
    ? ROLE_OPTIONS.filter((o) => !(NETWORK_ROLES as readonly string[]).includes(o.value))
    : ROLE_OPTIONS;

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>('FACULTY');
  const [campusId, setCampusId] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizations, setOrganizations] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [organizationsLoading, setOrganizationsLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setIssued(null);
    if (editing) {
      setEmail(editing.email);
      setName(editing.name);
      setRole(editing.role);
      setCampusId(editing.campusId ?? '');
      setOrganizationId(editing.organizationId ?? '');
      setActive(editing.active);
      setPassword('');
    } else {
      setEmail('');
      setName('');
      setRole(isCampusAdmin ? 'FACULTY' : 'CAMPUS_ADMIN');
      setCampusId(defaultCampusId ?? '');
      setOrganizationId('');
      setPassword('');
      setActive(true);
    }
  }, [open, editing, defaultCampusId, isCampusAdmin]);

  useEffect(() => {
    if (!open || isCampusAdmin || !isNetworkRole(role)) return;
    let cancelled = false;
    setOrganizationsLoading(true);
    api<Array<{ id: string; name: string; slug: string }>>('/tenancy/organizations')
      .then((rows) => {
        if (cancelled) return;
        setOrganizations(rows);
        setOrganizationId((current) =>
          current && rows.some((organization) => organization.id === current)
            ? current
            : rows.length === 1
              ? rows[0].id
              : '',
        );
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setOrganizationsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isCampusAdmin, role]);

  const networkRole = isNetworkRole(role);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!networkRole && !campusId) {
      setError('Campus-scoped roles need a campus.');
      return;
    }
    if (networkRole && !organizationId) {
      setError('Select the organization this network-level account will manage.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payloadCampusId = networkRole ? null : campusId || null;
      let saved: UserRow;
      if (isEdit && editing) {
        saved = await api<UserRow>(`/users/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            role,
            campusId: payloadCampusId,
            ...(networkRole ? { organizationId } : {}),
            active,
          }),
        });
      } else {
        const created = await api<CreatedUserRow>('/users', {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            name: name.trim(),
            role,
            campusId: payloadCampusId,
            ...(networkRole ? { organizationId } : {}),
            ...(password ? { password } : {}),
          }),
        });
        if (!password && created.generatedPassword) {
          // The generated password is shown once, in this modal — the row is
          // saved first, so closing keeps the table in sync.
          onSaved(created);
          setIssued(created.generatedPassword);
          return;
        }
        saved = created;
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={issued !== null ? 'Password issued' : isEdit ? 'Edit account' : 'New account'}
      sub={
        issued !== null
          ? email.trim()
          : isEdit
            ? editing?.email
            : 'Create a sign-in for a staff member. A temporary password is issued on save.'
      }
      footer={
        issued !== null ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="user-form" loading={saving}>
              {isEdit ? 'Save changes' : 'Create account'}
            </Button>
          </>
        )
      }
    >
      {issued !== null ? (
        <OneTimePasswordPanel value={issued} name={name.trim() || undefined} />
      ) : (
        <form id="user-form" onSubmit={onSubmit} className="space-y-4">
          {!isEdit && (
            <Field label="Email" required>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={DEMO_MODE ? 'juan.delacruz@aass.local' : 'name@school.edu.ph'}
                autoComplete="off"
                required
              />
            </Field>
          )}
          <Field label="Full name" required>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Maria Santos"
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Role" required>
            <Select value={role} onChange={(e) => setRole(e.target.value)} required>
              {roleOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {networkRole && !isCampusAdmin && (
            <Field
              label="Organization"
              hint="This sets the HR or Super Admin account's organization boundary. It is required even though the account is not assigned to a campus."
            >
              <Select
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
                disabled={organizationsLoading}
                required
              >
                <option value="" disabled>
                  {organizationsLoading ? 'Loading organizations…' : 'Select organization'}
                </option>
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.name} ({organization.slug})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label="Campus"
            hint={
              networkRole
                ? 'Network-level roles are not tied to a campus.'
                : isCampusAdmin
                  ? 'Campus admins can only manage users on their own campus.'
                  : 'Required for campus-scoped roles.'
            }
          >
            <Select
              value={networkRole ? '' : campusId}
              onChange={(e) => setCampusId(e.target.value)}
              disabled={networkRole || isCampusAdmin}
            >
              <option value="" disabled>
                {networkRole ? 'Network-wide' : 'Select campus'}
              </option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          {!isEdit && (
            <Field
              label="Temporary password"
              hint="Leave blank to generate a strong password — it is shown once, right after saving."
            >
              <Input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="off"
              />
            </Field>
          )}
          {isEdit && (
            <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
              <div>
                <p className="text-[14px] font-medium text-ink">Account active</p>
                <p className="mt-0.5 text-[12px] text-ink-3">
                  Inactive accounts cannot sign in.
                </p>
              </div>
              <Toggle checked={active} onChange={setActive} label="Account active" />
            </div>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
        </form>
      )}
    </Modal>
  );
}
