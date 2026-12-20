/**
 * The public enrollment fetch calls, on top of `publicApi()` from
 * `@/lib/public-api` (the no-auth layer — no Bearer, no tenant header, errors
 * come back as `PublicApiError`). The paths ride that module's `/v1` base and
 * match the Wave 6 contract routes exactly:
 *
 *   GET /v1/enrollment/public/campuses
 *   GET /v1/enrollment/public/campuses/:slug
 *
 * Responses are normalised here once so the pages never see a raw payload.
 */

import {
  fetchEnrollCampuses as fetchEnrollCampusesRaw,
  fetchEnrollCampus as fetchEnrollCampusRaw,
  isPublicApiError,
} from '@/lib/public-api';
import {
  toCampusDetail,
  toCampusSummary,
  type PublicCampusDetail,
  type PublicCampusSummary,
} from './types';

export { isPublicApiError };

/** The network's campuses, in API order. A row without a slug/name is dropped. */
export async function fetchEnrollCampuses(signal?: AbortSignal): Promise<PublicCampusSummary[]> {
  const raw = await fetchEnrollCampusesRaw(signal);
  if (!Array.isArray(raw)) return [];
  return raw
    .map(toCampusSummary)
    .filter((campus): campus is PublicCampusSummary => campus !== null);
}

/** One campus's full public page payload; null means "not found" (or an unusable body). */
export async function fetchEnrollCampus(
  slug: string,
  signal?: AbortSignal,
): Promise<PublicCampusDetail | null> {
  const raw = await fetchEnrollCampusRaw(slug, signal).catch((e: unknown) => {
    // A 404 IS the answer here (shared-404 contract) — the caller renders the
    // not-found state; anything else keeps its error shape.
    if (isPublicApiError(e) && e.status === 404) return null;
    throw e;
  });
  return toCampusDetail(raw);
}
