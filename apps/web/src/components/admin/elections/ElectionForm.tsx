'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Button,
  Card,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { AdminElectionDetail, ElectionKind } from '@/components/vote/types';
import {
  EligibilityPicker,
  EMPTY_ELIGIBILITY,
  type EligibilityDraft,
} from './EligibilityPicker';
import { ImagePicker } from './ImagePicker';
import { useEligibilityOptions, localInputToIso, toLocalInput } from './helpers';

const KINDS: Array<{ value: ElectionKind; label: string }> = [
  { value: 'SSG', label: 'Supreme Student Government' },
  { value: 'FACULTY', label: 'Faculty' },
  { value: 'PARENT', label: 'Parents' },
  { value: 'OTHER', label: 'Campus / other' },
];

interface Draft {
  title: string;
  description: string;
  kind: ElectionKind;
  startsAt: string;
  endsAt: string;
  resultsVisibility: 'LIVE' | 'AFTER_CLOSE';
  bannerAssetId: string | null;
  eligibility: EligibilityDraft;
}

function draftsFrom(election: AdminElectionDetail | null): Draft {
  if (!election) {
    return {
      title: '',
      description: '',
      kind: 'SSG',
      startsAt: '',
      endsAt: '',
      resultsVisibility: 'AFTER_CLOSE',
      bannerAssetId: null,
      eligibility: { ...EMPTY_ELIGIBILITY, roles: ['STUDENT'] },
    };
  }
  return {
    title: election.title,
    description: election.description ?? '',
    kind: election.kind,
    startsAt: toLocalInput(election.startsAt),
    endsAt: toLocalInput(election.endsAt),
    resultsVisibility: election.resultsVisibility === 'LIVE' ? 'LIVE' : 'AFTER_CLOSE',
    bannerAssetId: election.bannerAssetId,
    eligibility: {
      roles: election.eligibility.roles,
      levelTypes: election.eligibility.levelTypes,
      gradeLevels: election.eligibility.gradeLevels,
      programs: election.eligibility.programs,
    },
  };
}

/**
 * Create or edit an election.
 *
 * One form for both: the API's create and update DTOs are the same shape, and
 * the only field that behaves differently is eligibility — frozen once the roll
 * is sealed, which `rollSealedAt` on the detail tells us without a second call.
 */
export function ElectionFormModal({
  open,
  onClose,
  onSaved,
  election,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (saved: AdminElectionDetail) => void;
  /** Null creates; a detail edits it. */
  election: AdminElectionDetail | null;
}) {
  const { activeCampus, hasFeature } = useSession();
  const advanced = hasFeature('elections.advanced');
  const levelTypes = useMemo(() => activeCampus?.levelTypes ?? [], [activeCampus]);
  const options = useEligibilityOptions(open, levelTypes);

  const [draft, setDraft] = useState<Draft>(() => draftsFrom(election));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Re-seed whenever the modal opens or the target changes — a stale draft from
  // a previously edited election is the classic way to overwrite the wrong record.
  useEffect(() => {
    if (open) {
      setDraft(draftsFrom(election));
      setError(null);
    }
  }, [open, election]);

  const eligibilityFrozen = !!election?.lifecycle.rollSealedAt;
  const startsAtIso = localInputToIso(draft.startsAt);
  const endsAtIso = localInputToIso(draft.endsAt);
  const windowValid =
    !!startsAtIso && !!endsAtIso && new Date(endsAtIso) > new Date(startsAtIso);
  const canSave =
    draft.title.trim().length > 0 && draft.eligibility.roles.length > 0 && windowValid && !saving;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        title: draft.title.trim(),
        description: draft.description.trim(),
        kind: draft.kind,
      };
      // The election contract (eligibility, voting window, and result
      // visibility) is sealed once voting opens. Omit those fields so a
      // harmless title/description edit remains possible after the seal.
      if (!eligibilityFrozen) {
        payload.startsAt = startsAtIso;
        payload.endsAt = endsAtIso;
        payload.resultsVisibility = draft.resultsVisibility;
        payload.eligibleRoles = draft.eligibility.roles;
        payload.eligibleLevelTypes = draft.eligibility.levelTypes;
        payload.eligibleGradeLevels = draft.eligibility.gradeLevels;
        payload.eligiblePrograms = draft.eligibility.programs;
      }
      if (advanced || draft.bannerAssetId) payload.bannerAssetId = draft.bannerAssetId;

      const saved = await api<AdminElectionDetail>(
        election ? `/elections/${election.id}` : '/elections',
        { method: election ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      );
      onSaved(saved);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={election ? 'Edit election' : 'New election'}
      sub={
        election
          ? 'Changes are audited. Positions and candidates are edited on the election page.'
          : 'A new election starts as a draft — nothing is visible to voters until you open it.'
      }
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button loading={saving} disabled={!canSave} onClick={save}>
            {election ? 'Save changes' : 'Create draft'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <ErrorNote>{error}</ErrorNote>}

        <Field label="Title" required>
          <Input
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            placeholder="SSG General Elections 2026"
            autoFocus
          />
        </Field>

        <Field
          label="Description"
          hint="Shown on the branded election page, above the positions. Blank lines are kept."
        >
          <Textarea
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            rows={4}
            placeholder="Who is running, what the council decides, and when results are announced."
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind">
            <Select
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value as ElectionKind })}
            >
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Results"
            hint={
              eligibilityFrozen
                ? 'Locked after the election opens.'
                : draft.resultsVisibility === 'LIVE'
                  ? 'A running count, visible while people can still vote.'
                  : 'The tally is published only after the election is closed.'
            }
          >
            <Select
              disabled={eligibilityFrozen}
              value={draft.resultsVisibility}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  resultsVisibility: event.target.value as 'LIVE' | 'AFTER_CLOSE',
                })
              }
            >
              <option value="AFTER_CLOSE">Publish after close</option>
              <option value="LIVE">Live running count</option>
            </Select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Voting opens" required>
            <Input
              type="datetime-local"
              value={draft.startsAt}
              onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })}
            />
          </Field>
          <Field
            label="Voting closes"
            required
            error={draft.startsAt && draft.endsAt && !windowValid ? 'Must be after the opening time.' : null}
          >
            <Input
              type="datetime-local"
              value={draft.endsAt}
              onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })}
            />
          </Field>
        </div>
        <p className="-mt-2 text-[12px] leading-relaxed text-ink-3">
          These are entered in your local time. The server enforces the window — a ballot is
          refused outside it regardless of what a device's clock says.
        </p>

        <Card className="p-4">
          <EligibilityPicker
            value={draft.eligibility}
            onChange={(eligibility) => setDraft({ ...draft, eligibility })}
            options={options}
            disabled={eligibilityFrozen}
            disabledReason="The roll was sealed when this election opened, so eligibility can no longer change. Everything else on this form is still editable."
          />
        </Card>

        {advanced ? (
          <ImagePicker
            kind="ELECTION_BANNER"
            assetId={draft.bannerAssetId}
            onChange={(bannerAssetId) => setDraft({ ...draft, bannerAssetId })}
            label="Election banner"
            hint="A wide image shown at the top of the election page. JPEG, PNG or WebP, up to 5 MB. 16:6 crops best."
            empty="16:6 banner"
          />
        ) : (
          <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
            <Icon name="sparkle" className="mt-px h-4 w-4 shrink-0" />
            <span>
              A branded banner, candidate photo galleries, live turnout, and CSV export are part
              of Advanced Elections. The election itself works identically without them.
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}
