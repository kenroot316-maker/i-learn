'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { api, setSession, setTenantId } from '@/lib/api';
import { homeForRole } from '@/lib/portals';
import { DEMO_MODE } from '@/lib/demo';
import { Button, ErrorNote, Field, Input } from '@/components/ui';

interface LoginResponse {
  accessToken: string;
  user: { id: string; email: string; role: string; campusId?: string | null; name?: string };
}

// Seeded demo accounts — rendered only when DEMO_MODE is on (see lib/demo.ts).
const DEMO_ACCOUNTS: Array<{ label: string; email: string }> = [
  { label: 'Super Admin · Network', email: 'superadmin@aass.local' },
  { label: 'HR Officer · Network', email: 'hr@aass.local' },
  { label: 'Campus Admin', email: 'campusadmin@aass.local' },
  { label: 'North Campus Admin', email: 'northadmin@aass.local' },
  { label: 'Registrar', email: 'registrar@aass.local' },
  { label: 'Principal', email: 'principal@aass.local' },
  { label: 'Dean', email: 'dean@aass.local' },
  { label: 'Faculty', email: 'faculty@aass.local' },
  { label: 'Faculty 2', email: 'faculty2@aass.local' },
  { label: 'Accounting', email: 'accounting@aass.local' },
  { label: 'Faith Formation Coordinator', email: 'ffc@aass.local' },
  { label: 'Student · Maria', email: 'maria@aass.local' },
  { label: 'Student · Juan', email: 'juan@aass.local' },
  { label: 'Student · Angel', email: 'angel@aass.local' },
  { label: 'Student · Pedro', email: 'pedro@aass.local' },
  { label: 'Parent · Luz', email: 'parent@aass.local' },
  { label: 'Parent · Nenita', email: 'parent2@aass.local' },
];

export default function SignInPage() {
  const router = useRouter();
  // Prefilled demo credentials exist only behind DEMO_MODE; production starts empty.
  const [email, setEmail] = useState(DEMO_MODE ? 'superadmin@aass.local' : '');
  const [password, setPassword] = useState(DEMO_MODE ? 'ChangeMe_123' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  useEffect(() => {
    setPasswordUpdated(new URLSearchParams(window.location.search).get('passwordChanged') === '1');
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    // Normalize before the wire: mobile keyboards auto-capitalize emails and
    // autofill can append whitespace. (The API also normalizes — this keeps
    // the request canonical and avoids a pointless round-trip.)
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const res = await api<LoginResponse>(
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email: normalizedEmail, password }),
        },
        // A failed sign-in is not a dead session: throw so the message renders
        // instead of the api() default, which bounces to /sign-in (this page)
        // with a full reload and the error never seen.
        { on401: 'throw' },
      );
      setSession(res.accessToken);
      if (res.user.campusId) setTenantId(res.user.campusId);
      router.push(homeForRole(res.user.role));
    } catch (err) {
      const raw = (err as Error).message || '';
      const message = /^\(?401\)?|unauthorized/i.test(raw) || raw === 'Request failed (401)'
        ? 'Incorrect email or password. Please try again.'
        : raw || 'Sign-in failed. Check your connection and try again.';
      setError(message);
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="border-b border-hairline bg-white">
        <nav className="mx-auto flex h-11 max-w-[1024px] items-center px-6">
          <Link href="/" className="text-[17px] font-bold tracking-tight text-brand">
            I-LEARN
          </Link>
        </nav>
      </header>

      <div className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="text-center">
            <h1 className="text-[28px] font-bold tracking-tight text-brand">Sign in to I-LEARN</h1>
            <p className="mt-1.5 text-[15px] text-ink-2">
              I-LEARN School Management System
            </p>
          </div>

          {passwordUpdated && (
            <div role="status" className="mt-6 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
              Your password has been updated. Sign in again using your new password.
            </div>
          )}

          <div className="mt-8 rounded-2xl border border-hairline bg-white p-6 shadow-panel sm:p-7">
            <form onSubmit={onSubmit} className="space-y-4">
              <Field label="Email" required>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                  placeholder="you@school.edu.ph"
                  required
                />
              </Field>
              <Field label="Password" required>
                <div className="relative">
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-ink-3 transition-colors hover:text-ink"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                      {showPassword ? (
                        <>
                          <path d="M2 2l20 20" />
                          <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a17.5 17.5 0 0 1-3.2 4.1M6.1 6.3A16.9 16.9 0 0 0 2.5 12S6 19 12 19a9.7 9.7 0 0 0 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                        </>
                      ) : (
                        <>
                          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
                          <circle cx="12" cy="12" r="3" />
                        </>
                      )}
                    </svg>
                  </button>
                </div>
              </Field>
              {error && <ErrorNote>{error}</ErrorNote>}
              <Button type="submit" loading={loading} className="w-full" size="lg">
                {loading ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </div>

          {DEMO_MODE && (
          <div className="mt-6">
            <p className="text-center text-[12px] text-ink-3">
              Demo accounts — password <code className="rounded bg-white px-1 py-0.5">ChangeMe_123</code>{' '}
              (case-sensitive)
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  type="button"
                  onClick={() => {
                    setEmail(a.email);
                    setPassword('ChangeMe_123');
                    setError(null);
                  }}
                  className="rounded-lg border border-hairline bg-field px-3 py-2.5 text-[12px] font-semibold text-ink-2 transition-colors hover:bg-surface hover:text-brand"
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          )}

          <p className="mt-8 text-center text-[12px] text-ink-3">
            <Link href="/" className="text-accent hover:opacity-75">
              ← Back to overview
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
