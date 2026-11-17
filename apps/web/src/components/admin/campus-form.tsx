'use client';

import { FormEvent, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import {
  LEVEL_LABELS,
  LEVEL_TYPES,
  type CampusRow,
  type LevelType,
  type OrganizationRow,
} from '@/components/admin/shared';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Create a campus (SUPER_ADMIN) — POST /tenancy/campuses. */
export function CreateCampusModal({
  open,
  onClose,
  onCreated,
  organizations,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (campus: CampusRow) => void;
  organizations: OrganizationRow[];
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [organizationId, setOrganizationId] = useState('');
  const [levelTypes, setLevelTypes] = useState<LevelType[]>(['JHS', 'SHS']);
  const [faithFormationEnabled, setFaithFormationEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName('');
    setSlug('');
    setSlugEdited(false);
    setOrganizationId('');
    setLevelTypes(['JHS', 'SHS']);
    setFaithFormationEnabled(false);
    setError(null);
  }

  function toggleLevel(level: LevelType) {
    setLevelTypes((prev) =>
      prev.includes(level) ? prev.filter((l) => l !== level) : [...prev, level],
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await api<CampusRow>('/tenancy/campuses', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          name: name.trim(),
          slug: slug.trim(),
          levelTypes,
          faithFormationEnabled,
        }),
      });
      onCreated(created);
      reset();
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
        if (!saving) {
          reset();
          onClose();
        }
      }}
      title="Create campus"
      sub="Add a campus to the school network."
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              reset();
              onClose();
            }}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" form="create-campus-form" loading={saving}>
            Create campus
          </Button>
        </>
      }
    >
      <form id="create-campus-form" onSubmit={onSubmit} className="space-y-4">
        <Field label="Campus name" required>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
            placeholder="HR South Campus"
            required
          />
        </Field>
        <Field label="Slug" required hint="Unique, URL-safe identifier (e.g. hr-south).">
          <Input
            value={slug}
            onChange={(e) => {
              setSlugEdited(true);
              setSlug(slugify(e.target.value));
            }}
            placeholder="hr-south"
            required
          />
        </Field>
        <Field label="Organization" required>
          <Select
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
            required
          >
            <option value="" disabled>
              Select organization
            </option>
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Level types" hint="Any mix — drives the level-type engine.">
          <div className="space-y-2">
            {LEVEL_TYPES.map((level) => (
              <label key={level} className="flex items-center gap-2.5 text-[14px] text-ink">
                <input
                  type="checkbox"
                  checked={levelTypes.includes(level)}
                  onChange={() => toggleLevel(level)}
                  className="h-4 w-4 rounded border-hairline text-accent focus:ring-accent"
                />
                {LEVEL_LABELS[level]}
              </label>
            ))}
          </div>
        </Field>
        <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
          <div>
            <p className="text-[14px] font-medium text-ink">Faith Formation</p>
            <p className="mt-0.5 text-[12px] text-ink-3">Enable for Catholic campuses.</p>
          </div>
          <Toggle
            checked={faithFormationEnabled}
            onChange={setFaithFormationEnabled}
            label="Faith Formation"
          />
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}
