'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, ErrorNote, Field, Input, Modal, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { OneTimePasswordPanel } from './one-time-password';
import type { UserRow } from './shared';

/**
 * Reset another account's password — PATCH /users/:id/password.
 *
 * Two ways to issue one: generate (the default — the API mints a strong
 * 12-character password and returns it exactly once, presented in the
 * shown-once panel) or set a specific password (hashed, never echoed back —
 * the response is `{}` and the modal shows a quiet success state). The client
 * mirrors the API's light checks so the obvious mistakes fail instantly.
 */

type Mode = 'generate' | 'custom';

/** Same refusals the API applies — repeated here so the error is instant. */
function customPasswordProblem(value: string): string | null {
  if (value.length < 10) return 'Use at least 10 characters.';
  if (value === 'ChangeMe_123') return 'That is the well-known default — pick a different one.';
  return null;
}

export function ResetPasswordModal({
  open,
  onClose,
  target,
}: {
  open: boolean;
  onClose: () => void;
  target: UserRow | null;
}) {
  const [mode, setMode] = useState<Mode>('generate');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('generate');
    setPassword('');
    setShowPassword(false);
    setBusy(false);
    setError(null);
    setIssued(null);
    setUpdated(false);
  }, [open, target]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    if (mode === 'custom') {
      const problem = customPasswordProblem(password);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ generatedPassword?: string }>(
        `/users/${target.id}/password`,
        {
          method: 'PATCH',
          body: JSON.stringify(mode === 'custom' ? { newPassword: password } : {}),
        },
      );
      // A generated password is shown once, in this modal; closing discards it.
      if (result.generatedPassword) setIssued(result.generatedPassword);
      else setUpdated(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const done = issued !== null || updated;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={done ? (issued ? 'Password issued' : 'Password updated') : 'Reset password'}
      sub={target?.email}
      footer={
        done ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="reset-password-form" loading={busy}>
              Reset password
            </Button>
          </>
        )
      }
    >
      {issued !== null ? (
        <OneTimePasswordPanel value={issued} name={target?.name} />
      ) : updated ? (
        <div className="flex items-start gap-3 rounded-xl border border-hairline bg-surface/60 px-4 py-3.5">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <div>
            <p className="text-[14px] font-medium text-ink">{target?.name} can sign in</p>
            <p className="mt-0.5 text-[13px] text-ink-2">
              The next sign-in will use the new password. Their current session stays valid
              until its token expires.
            </p>
          </div>
        </div>
      ) : (
        target && (
          <form id="reset-password-form" onSubmit={onSubmit} className="space-y-4">
            <p className="text-[14px] text-ink-2">
              Set a new sign-in password for {target.name}.
            </p>
            <Tabs<Mode>
              tabs={[
                { value: 'generate', label: 'Generate one' },
                { value: 'custom', label: 'Set a specific password' },
              ]}
              value={mode}
              onChange={(next) => {
                setMode(next);
                setError(null);
              }}
            />
            {mode === 'generate' ? (
              <p className="text-[13px] text-ink-3">
                A strong 12-character password is generated for you and shown once, right
                after saving.
              </p>
            ) : (
              <Field label="New password" hint="At least 10 characters.">
                <div className="relative">
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-ink-3 transition-colors hover:text-ink"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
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
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
          </form>
        )
      )}
    </Modal>
  );
}
