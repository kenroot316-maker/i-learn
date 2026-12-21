'use client';

import { FormEvent, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal } from '@/components/ui';
import { api } from '@/lib/api';
import type { OrganizationRow } from '@/components/admin/shared';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Create an organization (SUPER_ADMIN) — POST /tenancy/organizations.
 *
 * The DTO is { name, slug } — the slug is REQUIRED (Organization.slug is
 * @unique), so the form follows the campus form's pattern: it auto-fills from
 * the name until the user edits it by hand. The API refuses duplicate names
 * and slugs with a friendly 409 since item #10's create hardening; the
 * shape-based translation below stays as the backstop for the
 * find-then-create race the 409 checks cannot fully close.
 */
export function CreateOrganizationModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (org: OrganizationRow) => void;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName('');
    setSlug('');
    setSlugEdited(false);
    setError(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await api<OrganizationRow>('/tenancy/organizations', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), slug: slug.trim() }),
      });
      onCreated(created);
      reset();
      onClose();
    } catch (err) {
      const message = (err as Error).message;
      // The unique slug violation can still surface as a raw Prisma P2002
      // (find-then-create race) — catch it by shape and say what went wrong.
      if (/unique|duplicate|p2002|constraint/i.test(message)) {
        setError(
          'That slug is already used by another organization — pick a different one.',
        );
      } else {
        setError(message);
      }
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
      title="Add organization"
      sub="An organization groups campuses under one school network."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="create-organization-form" loading={saving}>
            Create organization
          </Button>
        </>
      }
    >
      <form id="create-organization-form" onSubmit={onSubmit} className="space-y-4">
        <Field
          label="Name"
          required
          hint="The legal or operating name, e.g. “AASS Education Network”."
        >
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
            placeholder="AASS Education Network"
            autoComplete="off"
            required
          />
        </Field>
        <Field
          label="Slug"
          required
          error={slug && !slug.trim() ? 'The slug cannot be blank.' : undefined}
        >
          <Input
            value={slug}
            onChange={(e) => {
              setSlugEdited(true);
              setSlug(e.target.value);
            }}
            placeholder="aass-network"
            autoComplete="off"
            required
          />
        </Field>
        <p className="text-[12px] text-ink-3">
          The slug must be unique across the network — campuses attach to it by organization, not
          by name.
        </p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}
