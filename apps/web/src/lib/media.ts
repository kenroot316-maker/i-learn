'use client';

import { useEffect, useState } from 'react';
import { api, mediaUrl } from '@/lib/api';

/**
 * Resolving a `MediaAsset` id to something an `<img src>` can use.
 *
 * The API never hands out a bare storage path: `GET /media/:id/url` checks that
 * the caller may see that asset, then mints a 15-minute HMAC-signed URL. Only
 * that endpoint decides visibility, so this module deliberately does not try to
 * reason about roles or kinds — it asks, or it renders nothing.
 *
 * Two caches, because the same handful of assets is requested over and over:
 *  - `cache` holds a resolved URL until shortly before the signature expires.
 *  - `inflight` collapses concurrent requests for the same id into one call, so
 *    a ballot with twelve candidates makes twelve requests and not thirty-six
 *    when React re-renders.
 *
 * A rejection resolves to `null` and is cached as a miss, so a page can never
 * loop on an asset the caller is not allowed to see.
 */

interface Resolved {
  url: string | null;
  expiresAt: number;
}

/** Signed URLs are valid for 15 minutes; refresh with a margin to spare. */
const TTL_MS = 13 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;

const cache = new Map<string, Resolved>();
const inflight = new Map<string, Promise<string | null>>();

function resolve(assetId: string): Promise<string | null> {
  const hit = cache.get(assetId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.url);
  const pending = inflight.get(assetId);
  if (pending) return pending;

  const request = api<{ url: string }>(`/media/${assetId}/url`)
    .then((asset) => {
      const url = mediaUrl(asset.url);
      cache.set(assetId, { url, expiresAt: Date.now() + TTL_MS });
      return url;
    })
    .catch(() => {
      cache.set(assetId, { url: null, expiresAt: Date.now() + MISS_TTL_MS });
      return null;
    })
    .finally(() => {
      inflight.delete(assetId);
    });

  inflight.set(assetId, request);
  return request;
}

/** Every id in `ids`, resolved. The map only ever holds keys that were asked for. */
export function useAssetUrls(ids: ReadonlyArray<string | null | undefined>): Record<string, string> {
  // A stable key so the effect does not re-fire on every render for a new array
  // of the same ids.
  const wanted = Array.from(new Set(ids.filter((id): id is string => !!id))).sort();
  const key = wanted.join(',');

  const [urls, setUrls] = useState<Record<string, string>>(() => {
    const seeded: Record<string, string> = {};
    for (const id of wanted) {
      const hit = cache.get(id);
      if (hit?.url) seeded[id] = hit.url;
    }
    return seeded;
  });

  useEffect(() => {
    if (wanted.length === 0) return;
    let cancelled = false;
    void Promise.all(
      wanted.map(async (id) => [id, await resolve(id)] as const),
    ).then((entries) => {
      if (cancelled) return;
      setUrls((current) => {
        const next = { ...current };
        for (const [id, url] of entries) if (url) next[id] = url;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urls;
}

/** One asset — the common case. */
export function useAssetUrl(assetId: string | null | undefined): string | null {
  const urls = useAssetUrls(assetId ? [assetId] : []);
  return assetId ? (urls[assetId] ?? null) : null;
}
