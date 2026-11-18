'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorNote,
  Field,
  Input,
  Spinner,
} from '@/components/ui';
import { api, apiUpload, clearSession, mediaUrl } from '@/lib/api';
import { signOut, useSession } from '@/lib/session';
import { roleLabel } from '@/lib/portals';
import { MyAttendance } from '@/components/attendance/MyAttendance';

/** Learners and guardians have no staff record to show. */
const NON_STAFF_ROLES = ['STUDENT', 'PARENT'];

/** Mirrors ProfilesService.ProfileView on the API. */
interface ProfileView {
  userId: string | null;
  personId: string | null;
  role: string;
  displayName: string;
  photoAssetId: string | null;
  photoUrl: string | null;
  contact: { email: string | null; phone: string | null; address: string | null };
  official: {
    firstName: string | null;
    middleName: string | null;
    lastName: string | null;
    sex: string | null;
    birthDate: string | null;
    lrn: string | null;
  };
  officialEditable: boolean;
  isSelf: boolean;
  status?: string | null;
}

interface UploadedAsset {
  id: string;
}

const MAX_MB = 5;

/**
 * /account — one page for every role.
 *
 * The API decides what is editable and says so via `officialEditable`, so this
 * page never has to reason about roles. Students and parents see a
 * registrar-owned identity block they cannot change; staff have no Person row,
 * so their identity block is simply absent.
 */
export default function AccountPage() {
  const { user, hasFeature, activeCampus } = useSession();
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [contact, setContact] = useState({ email: '', phone: '', address: '' });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      const me = await api<ProfileView>('/profiles/me');
      setProfile(me);
      setContact({
        email: me.contact.email ?? '',
        phone: me.contact.phone ?? '',
        address: me.contact.address ?? '',
      });
      setError(null);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSecurityError(null);
    setSecurityNotice(null);

    if (newPassword !== confirmPassword) {
      setSecurityError('The new password and confirmation do not match.');
      return;
    }

    setChangingPassword(true);
    try {
      await api<{ success: boolean }>('/auth/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      // The API invalidates this token as soon as the password hash changes.
      // End the current browser session immediately and explain the next step
      // on the sign-in screen instead of leaving a stale profile page open.
      clearSession();
      router.replace('/sign-in?passwordChanged=1');
      return;
    } catch (e) {
      setSecurityError((e as Error).message);
    } finally {
      setChangingPassword(false);
    }
  }

  async function saveContact() {
    if (!profile) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      // Only send what actually changed — keeps the audit entry honest.
      const patch: Record<string, string> = {};
      if (contact.email !== (profile.contact.email ?? '')) patch.email = contact.email;
      if (contact.phone !== (profile.contact.phone ?? '')) patch.phone = contact.phone;
      if (contact.address !== (profile.contact.address ?? '')) patch.address = contact.address;
      if (Object.keys(patch).length === 0) {
        setNotice('Nothing to save.');
        return;
      }
      const updated = await api<ProfileView>('/profiles/me', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setProfile(updated);
      setNotice('Contact details saved.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function uploadPhoto(file: File) {
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      if (file.size > MAX_MB * 1024 * 1024) {
        throw new Error(`Images must be ${MAX_MB} MB or smaller.`);
      }
      const form = new FormData();
      form.append('file', file);
      const asset = await apiUpload<UploadedAsset>('/media?kind=AVATAR', form);
      const updated = await api<ProfileView>('/profiles/me', {
        method: 'PATCH',
        body: JSON.stringify({ photoAssetId: asset.id }),
      });
      setProfile(updated);
      setNotice('Photo updated.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function removePhoto() {
    setUploading(true);
    setError(null);
    try {
      const updated = await api<ProfileView>('/profiles/me', {
        method: 'PATCH',
        body: JSON.stringify({ photoAssetId: null }),
      });
      setProfile(updated);
      setNotice('Photo removed.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  const photo = mediaUrl(profile?.photoUrl);
  const initials = (profile?.displayName ?? user?.name ?? user?.email ?? '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const hasOfficial = !!profile?.official.firstName;

  return (
    <div>
      <PageHeader title="Profile" sub="Your details, photo, and contact information" />

      <div className="mb-6 space-y-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex min-h-[240px] items-center justify-center text-ink-3">
          <Spinner className="h-6 w-6" />
        </div>
      ) : !profile ? (
        /* The profile read failed (or the session expired mid-flight). Give the
           read its retry instead of a blank column — the page is the only
           surface most roles have for their own details. */
        <div className="space-y-3">
          <ErrorNote>{loadError ?? 'Your profile could not be loaded.'}</ErrorNote>
          <div>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* ---------------------------- Photo card --------------------------- */}
          <Card className="p-6">
            <div className="flex flex-col items-center text-center">
              <div className="relative">
                {photo ? (
                  // The API serves this from a signed, 15-minute URL, so it is a
                  // plain <img> rather than next/image (no remote-pattern config,
                  // and the URL is per-request anyway).
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo}
                    alt={profile.displayName}
                    className="h-28 w-28 rounded-full border border-hairline object-cover"
                  />
                ) : (
                  <div className="flex h-28 w-28 items-center justify-center rounded-full bg-surface text-[32px] font-medium text-ink-2">
                    {initials}
                  </div>
                )}
                {uploading && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-full bg-white">
                    <Spinner className="h-5 w-5" />
                  </div>
                )}
              </div>

              <h2 className="mt-4 text-[17px] font-semibold tracking-tight">
                {profile.displayName}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                <Badge tone="blue">{roleLabel(profile.role)}</Badge>
                {profile.status && <Badge tone="green">{profile.status}</Badge>}
              </div>

              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadPhoto(file);
                }}
              />

              <div className="mt-5 flex w-full flex-col gap-2">
                <Button
                  variant="secondary"
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  <Icon name="upload" className="h-4 w-4" />
                  {photo ? 'Replace photo' : 'Upload photo'}
                </Button>
                {photo && (
                  <Button variant="ghost" disabled={uploading} onClick={() => void removePhoto()}>
                    Remove
                  </Button>
                )}
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-ink-3">
                JPEG, PNG or WebP · up to {MAX_MB} MB. This is the picture shown on
                your profile and, for candidates, on election ballots.
              </p>
            </div>
          </Card>

          <div className="min-w-0 space-y-6">
            {/* ------------------------- Official records ------------------------ */}
            {hasOfficial && (
              <Card>
                <CardHeader
                  title="Official record"
                  sub={
                    profile.officialEditable
                      ? 'Registrar-managed — editable here because of your role'
                      : 'Registrar-managed — contact the registrar to change these'
                  }
                  action={
                    <Badge tone={profile.officialEditable ? 'amber' : 'gray'}>
                      <Icon name="lock" className="mr-1 h-3 w-3" />
                      {profile.officialEditable ? 'Registrar' : 'Read-only'}
                    </Badge>
                  }
                />
                <div className="grid gap-x-6 gap-y-4 px-5 pb-5 sm:grid-cols-2">
                  <ReadOnly label="First name" value={profile.official.firstName} />
                  <ReadOnly label="Last name" value={profile.official.lastName} />
                  <ReadOnly label="Middle name" value={profile.official.middleName} />
                  <ReadOnly label="Sex" value={profile.official.sex} />
                  <ReadOnly
                    label="Date of birth"
                    value={profile.official.birthDate}
                    hint="Stored as recorded at admission"
                  />
                  <ReadOnly
                    label="LRN (Learner Reference Number)"
                    value={profile.official.lrn}
                    hint="DepEd LRN — fixed at admission"
                  />
                </div>
              </Card>
            )}

            {/* ---------------------------- Contact ----------------------------- */}
            <Card>
              <CardHeader
                title="Contact details"
                sub={
                  profile.personId
                    ? 'You can keep these up to date yourself'
                    : 'Your account email is managed by the school administrator'
                }
              />
              <div className="grid gap-x-6 gap-y-4 px-5 pb-5 sm:grid-cols-2">
                <Field
                  label="Email"
                  hint={profile.personId ? undefined : 'Ask the school administrator to change it'}
                >
                  <Input
                    type="email"
                    value={contact.email}
                    disabled={!profile.personId}
                    onChange={(e) => setContact({ ...contact, email: e.target.value })}
                  />
                </Field>
                <Field label="Phone">
                  <Input
                    value={contact.phone}
                    disabled={!profile.personId}
                    placeholder="+63 9XX XXX XXXX"
                    onChange={(e) => setContact({ ...contact, phone: e.target.value })}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Address">
                    <Input
                      value={contact.address}
                      disabled={!profile.personId}
                      placeholder="House, street, barangay, city"
                      onChange={(e) => setContact({ ...contact, address: e.target.value })}
                    />
                  </Field>
                </div>
              </div>
              {profile.personId && (
                <div className="flex items-center justify-end gap-2 border-t border-hairline px-5 py-4">
                  <Button variant="primary" disabled={saving} onClick={() => void saveContact()}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </Card>

            {/* --------------------------- My attendance -------------------------- */}
            {/*
              Only when the campus runs scan stations, and only for staff: a
              learner's attendance lives on their class sheets, not on a staff
              record. Gated on the same flag the API gates the route with, so a
              hidden section and a 403 can never disagree.
            */}
            {hasFeature('attendance.idScan') &&
              user &&
              !NON_STAFF_ROLES.includes(user.role) && <MyAttendance />}

            {/* ------------------------ Sign-in & security ----------------------- */}
            <Card>
              <CardHeader title="Sign-in & security" sub="Manage your password and this device's session" />
              <div className="space-y-4 px-5 pb-5">
                <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  <ReadOnly label="Signed in as" value={user?.email ?? profile.contact.email} />
                  <ReadOnly label="Role" value={roleLabel(profile.role)} />
                  <ReadOnly label="Campus" value={activeCampus?.name ?? null} />
                  <ReadOnly label="Account status" value={profile.status ?? null} />
                </div>

                <div className="border-t border-hairline pt-4">
                  <div className="mb-3">
                    <h3 className="text-[14px] font-semibold text-ink">Change password</h3>
                    <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
                      Confirm your current password. Use a new password with at least 10 characters.
                    </p>
                  </div>
                  {securityError && <div className="mb-3"><ErrorNote>{securityError}</ErrorNote></div>}
                  {securityNotice && (
                    <div role="status" className="mb-3 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
                      {securityNotice}
                    </div>
                  )}
                  <form onSubmit={changePassword} className="space-y-3">
                    <Field label="Current password" required>
                      <Input
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(event) => setCurrentPassword(event.target.value)}
                        required
                      />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="New password" required>
                        <Input
                          type="password"
                          autoComplete="new-password"
                          minLength={10}
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                          required
                        />
                      </Field>
                      <Field label="Confirm new password" required>
                        <Input
                          type="password"
                          autoComplete="new-password"
                          minLength={10}
                          value={confirmPassword}
                          onChange={(event) => setConfirmPassword(event.target.value)}
                          required
                        />
                      </Field>
                    </div>
                    <div className="flex justify-end">
                      <Button type="submit" loading={changingPassword} disabled={!currentPassword || !newPassword || !confirmPassword}>
                        Update password
                      </Button>
                    </div>
                  </form>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
                  <p className="text-[12px] text-ink-3">
                    Signing out removes the session from this device.
                  </p>
                  <Button variant="secondary" onClick={() => signOut(router)}>
                    <Icon name="logout" className="h-4 w-4" />
                    Sign out
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function ReadOnly({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | null;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <p className="mt-1 truncate text-[14px] text-ink">{value || '—'}</p>
      {hint && <p className="mt-0.5 text-[11px] text-ink-3">{hint}</p>}
    </div>
  );
}
