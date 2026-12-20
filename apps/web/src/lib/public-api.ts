/**
 * The applicant-facing fetch layer.
 *
 * Deliberately **not** `api()` from `./api`, and that is a hard constraint
 * rather than a preference: `api()` redirects *every* 401 to `/sign-in`. An
 * applicant has no account, so a 401 on this half is never a session problem —
 * it is an inline answer about a code, and sending a family to a staff login
 * page would be a dead end they cannot get out of.
 *
 * So this module is modelled on `apiUpload` in `./api`: same shape, but
 *   - no `Authorization` header (there is no token to send),
 *   - no `x-tenant-id` header (the tenant is resolved server-side from the
 *     campus code — an anonymous request must never choose its own campus),
 *   - no redirect: a 401/403/404 comes back as a `PublicApiError` the caller
 *     renders where it happened.
 *
 * Credentials ride in headers for the two things an applicant can hold:
 *   - `x-draft-token`  — the browser-local token for an unfinished draft,
 *   - `x-tracking-code` — the one-time code shown after submitting, which is
 *     the only thing that can read an application back.
 * Neither is ever put in a URL, so neither can reach an access log.
 */

/**
 * Base of every applicant-facing call, joined directly in front of the path.
 *
 * Default `/v1` — RELATIVE on purpose, mirroring `./api`: `fetch('/v1/…')`
 * stays same-origin and `next.config.mjs` rewrites it to the API
 * (`API_PROXY_TARGET`, default `http://localhost:4000` locally). An absolute
 * localhost default would bake the developer's machine into a production
 * bundle the moment this env var is forgotten.
 */
const API = process.env.NEXT_PUBLIC_API_URL ?? '/v1';

/** Where the applicant half lives. Kept in one place so a route rename is one edit. */
export const PUBLIC_BASE = '/admissions/public';

export interface PublicContact {
  office?: string | null;
  phone?: string | null;
  email?: string | null;
  hours?: string | null;
}

export interface PublicRequestOptions {
  method?: string;
  /** JSON body. Serialised here so callers never hand-build one. */
  body?: unknown;
  draftToken?: string | null;
  trackingCode?: string | null;
  signal?: AbortSignal;
}

export class PublicApiError extends Error {
  readonly status: number;
  /** The way out, when the endpoint that failed knows it (the lookup does). */
  readonly contact: PublicContact | null;

  constructor(message: string, status: number, contact: PublicContact | null = null) {
    super(message);
    this.name = 'PublicApiError';
    this.status = status;
    this.contact = contact;
  }
}

export function isPublicApiError(e: unknown): e is PublicApiError {
  return e instanceof PublicApiError;
}

interface ErrorBody {
  message?: string | string[];
  contact?: PublicContact;
}

function messageOf(body: ErrorBody, fallback: string): string {
  const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
  return message?.trim() || fallback;
}

async function readError(res: Response, fallback: string): Promise<PublicApiError> {
  const body = (await res.json().catch(() => ({}))) as ErrorBody;
  return new PublicApiError(messageOf(body, fallback), res.status, body.contact ?? null);
}

/** Absolute URL for a path the API returned (banner/marketing art, never a document). */
export function publicAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  const origin = API.replace(/\/v1$/, '');
  return path.startsWith('/v1/') ? `${origin}${path}` : `${API}${path}`;
}

function headers(opts: PublicRequestOptions, json: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (json) out['Content-Type'] = 'application/json';
  if (opts.draftToken) out['x-draft-token'] = opts.draftToken;
  if (opts.trackingCode) out['x-tracking-code'] = opts.trackingCode;
  return out;
}

export async function publicApi<T>(path: string, opts: PublicRequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: headers(opts, opts.body !== undefined),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    // A dropped connection is the normal case on prepaid data, so it gets the
    // same shape as a server answer rather than an unhandled rejection.
    throw new PublicApiError(
      'We could not reach the school. Check your connection and try again.',
      0,
    );
  }
  if (!res.ok) throw await readError(res, `Request failed (${res.status})`);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Multipart upload. Separate from `publicApi` for the reason `apiUpload` is
 * separate from `api`: a multipart request must let the browser set its own
 * `Content-Type` so it can append the boundary. Setting the JSON type here makes
 * the server see a body it cannot parse.
 */
export async function publicApiForm<T>(
  path: string,
  form: FormData,
  opts: PublicRequestOptions = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: headers(opts, false),
      body: form,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new PublicApiError(
      'The upload could not reach the school. Check your connection and try again.',
      0,
    );
  }
  if (!res.ok) throw await readError(res, `Upload failed (${res.status})`);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/* ------------------------------------------------------------------ *
 * The endpoints, in one place so the whole applicant surface can be
 * read as a list rather than assembled from six page files.
 * ------------------------------------------------------------------ */

import type {
  ApplicationView,
  CreateDraftResponse,
  DraftInput,
  PublicCampusPayload,
  StatusClaim,
  StatusPayload,
  SubmitResponse,
  DocumentView,
} from '@/app/(apply)/_lib/types';

export function fetchCampus(code: string, signal?: AbortSignal) {
  return publicApi<PublicCampusPayload>(
    `${PUBLIC_BASE}/campuses/${encodeURIComponent(code)}`,
    { signal },
  );
}

export function createDraft(campusCode: string) {
  return publicApi<CreateDraftResponse>(`${PUBLIC_BASE}/applications`, {
    body: { campusCode },
  });
}

export function fetchDraft(reference: string, draftToken: string, signal?: AbortSignal) {
  return publicApi<ApplicationView>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}`,
    { draftToken, signal },
  );
}

export function saveDraft(reference: string, draftToken: string, values: DraftInput) {
  return publicApi<ApplicationView>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}`,
    { method: 'PATCH', body: { values }, draftToken },
  );
}

export function uploadDocument(
  reference: string,
  requirementCode: string,
  file: File,
  creds: { draftToken?: string | null; trackingCode?: string | null },
) {
  const form = new FormData();
  form.append('file', file);
  return publicApiForm<{ document: DocumentView }>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}` +
      `/documents/${encodeURIComponent(requirementCode)}`,
    form,
    creds,
  );
}

export function deferDocument(
  reference: string,
  requirementCode: string,
  creds: { draftToken?: string | null; trackingCode?: string | null },
) {
  return publicApi<{ document: DocumentView }>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}` +
      `/documents/${encodeURIComponent(requirementCode)}/defer`,
    { method: 'POST', ...creds },
  );
}

export function declareDocument(
  reference: string,
  requirementCode: string,
  creds: { draftToken?: string | null; trackingCode?: string | null },
) {
  return publicApi<{ document: DocumentView }>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}` +
      `/documents/${encodeURIComponent(requirementCode)}/declare`,
    { method: 'POST', ...creds },
  );
}

export function submitApplication(reference: string, draftToken: string, consent: {
  consentName: string;
  consentVersion: string;
}) {
  return publicApi<SubmitResponse>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}/submit`,
    { body: consent, draftToken },
  );
}

/** Reference + tracking code in, one application out. Failure is a 404, never a hint. */
export function lookupApplication(claim: StatusClaim) {
  return publicApi<{ reference: string }>(`${PUBLIC_BASE}/lookup`, { body: claim });
}

export function fetchStatus(reference: string, code: string, signal?: AbortSignal) {
  return publicApi<StatusPayload>(
    `${PUBLIC_BASE}/applications/${encodeURIComponent(reference)}/status`,
    { trackingCode: code, signal },
  );
}

/* --------------------------- public enrollment funnel --------------------------- */

/**
 * The /enroll half (Wave 6): the two no-auth reads behind the network landing
 * and the per-campus enroll page. Marketing facts only — campus identity, the
 * OPEN enrollment season, open admission windows, requirement LABELS and fee
 * AMOUNTS; no applicant PII ever crosses these endpoints, and an unknown slug
 * is the same shared 404 the admissions surface throws.
 */
export const ENROLLMENT_PUBLIC_BASE = '/enrollment/public';

/** The network's campuses, in API order — the /enroll landing's card grid. */
export function fetchEnrollCampuses(signal?: AbortSignal) {
  return publicApi<unknown[]>(`${ENROLLMENT_PUBLIC_BASE}/campuses`, { signal });
}

/** One campus's full enroll payload; 404 for a slug that is not published. */
export function fetchEnrollCampus(slug: string, signal?: AbortSignal) {
  return publicApi<unknown>(
    `${ENROLLMENT_PUBLIC_BASE}/campuses/${encodeURIComponent(slug)}`,
    { signal },
  );
}
