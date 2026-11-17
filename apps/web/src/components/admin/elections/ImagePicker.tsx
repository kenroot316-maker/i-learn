'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { Button, ErrorNote, Spinner, cn } from '@/components/ui';
import { apiUpload } from '@/lib/api';
import { useAssetUrl } from '@/lib/media';

/** Mirrors the API's own ceiling so the friendly message wins before the upload. */
const MAX_MB = 5;

/**
 * Upload one image and report its asset id.
 *
 * The bytes never touch the election record: the upload returns a `MediaAsset`,
 * and the form stores only its id. That keeps the media hardening in one place
 * (magic-byte sniffing, SVG rejection, uuid names, storage outside the web root)
 * and means a candidate photo can be swapped without rewriting a candidate.
 */
export function ImagePicker({
  assetId,
  onChange,
  kind,
  label,
  hint,
  empty,
  className,
}: {
  assetId: string | null;
  onChange: (next: string | null) => void;
  kind: 'ELECTION_BANNER' | 'CANDIDATE_PHOTO';
  label: string;
  hint?: string;
  /** Shown inside the empty frame — a shape hint, e.g. "16:6 banner". */
  empty?: ReactNode;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const preview = useAssetUrl(assetId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      if (file.size > MAX_MB * 1024 * 1024) {
        throw new Error(`Images must be ${MAX_MB} MB or smaller.`);
      }
      const form = new FormData();
      form.append('file', file);
      const asset = await apiUpload<{ id: string }>(`/media?kind=${kind}`, form);
      onChange(asset.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-start gap-4">
        <div
          className={cn(
            'relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-hairline bg-surface text-ink-3',
            kind === 'ELECTION_BANNER' ? 'h-20 w-48' : 'h-20 w-20 rounded-full',
          )}
        >
          {busy ? (
            <Spinner className="h-5 w-5" />
          ) : preview ? (
            // Signed, 15-minute URL — a plain <img> needs no remote-pattern config.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview}
              alt=""
              className={cn(
                'h-full w-full object-cover',
                kind === 'CANDIDATE_PHOTO' && 'rounded-full',
              )}
            />
          ) : (
            <span className="px-3 text-center text-[11px] leading-tight">
              {empty ?? <Icon name="image" className="h-5 w-5" />}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{label}</p>
          {hint && <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">{hint}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={busy}
              onClick={() => input.current?.click()}
            >
              <Icon name="upload" className="h-3.5 w-3.5" />
              {preview ? 'Replace' : 'Upload'}
            </Button>
            {assetId && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => onChange(null)}
              >
                Remove
              </Button>
            )}
          </div>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </div>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </div>
  );
}
