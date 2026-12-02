/**
 * Base of every API call, joined directly in front of the path (`${API}${path}`).
 *
 * Default `/v1` — RELATIVE on purpose: `fetch('/v1/…')` stays same-origin and
 * `next.config.mjs` rewrites it to the API (`API_PROXY_TARGET`, default
 * `http://localhost:4000` locally). That kills CORS in dev, in the sandbox and
 * on Vercel with one setting. Set `NEXT_PUBLIC_API_URL=/v1` explicitly in
 * deployment; the absolute `http://localhost:4000/v1` default is gone so a
 * missing env var can never bake localhost into a production bundle.
 */
const API = process.env.NEXT_PUBLIC_API_URL ?? '/v1';

export function getToken(): string | null {
  return typeof window !== 'undefined' ? localStorage.getItem('aass.token') : null;
}

export function setSession(token: string): void {
  localStorage.setItem('aass.token', token);
}

export function clearSession(): void {
  localStorage.removeItem('aass.token');
  localStorage.removeItem('aass.tenant');
}

export function getTenantId(): string | null {
  return typeof window !== 'undefined' ? localStorage.getItem('aass.tenant') : null;
}

export function setTenantId(campusId: string): void {
  localStorage.setItem('aass.tenant', campusId);
}

export function clearTenantId(): void {
  if (typeof window !== 'undefined') localStorage.removeItem('aass.tenant');
}

export interface ApiOptions {
  /**
   * What a 401 does. Default `redirect` (clear session, bounce to /sign-in) is
   * right for portal pages; the sign-in form must pass `throw` instead, or a
   * wrong password silently reloads the very page that is asking for it and
   * the error message never renders.
   */
  on401?: 'redirect' | 'throw';
}

export async function api<T>(
  path: string,
  init: RequestInit = {},
  options: ApiOptions = {},
): Promise<T> {
  const token = getToken();
  const tenantId = getTenantId();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 401) {
    if ((options.on401 ?? 'redirect') === 'throw') {
      const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
      const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
      throw new Error(message ?? 'Request failed (401)');
    }
    clearSession();
    window.location.href = '/sign-in';
    throw new Error('Session expired — please sign in again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(message ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

/**
 * Multipart upload.
 *
 * Deliberately NOT api() with a FormData body: api() always sets
 * `Content-Type: application/json`, and a multipart request must let the browser
 * set its own header so it can append the boundary. Sending the JSON type here
 * makes the server see a body it cannot parse.
 */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const token = getToken();
  const tenantId = getTenantId();
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
    },
    body: form,
  });
  if (res.status === 401) {
    clearSession();
    window.location.href = '/sign-in';
    throw new Error('Session expired — please sign in again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(message ?? `Upload failed (${res.status})`);
  }
  return (await res.json()) as T;
}

/** Absolute URL for a media path the API returned (e.g. `/v1/media/:id?token=`). */
export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const origin = API.replace(/\/v1$/, '');
  return path.startsWith('/v1/') ? `${origin}${path}` : `${API}${path}`;
}

/**
 * A text response that is not JSON — the CSV export routes.
 *
 * Deliberately separate from api(): that one always parses a body as JSON, and
 * a `Content-Disposition: attachment` CSV is not one. The response still needs
 * the bearer token, so a plain `<a href>` cannot be used — the browser would
 * send no Authorization header and the API would answer 401.
 */
export async function apiText(path: string): Promise<string> {
  const token = getToken();
  const tenantId = getTenantId();
  const res = await fetch(`${API}${path}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
    },
  });
  if (res.status === 401) {
    clearSession();
    window.location.href = '/sign-in';
    throw new Error('Session expired — please sign in again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(message ?? `Request failed (${res.status})`);
  }
  return res.text();
}

/** Saves a fetched text body to the user's downloads. */
export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
