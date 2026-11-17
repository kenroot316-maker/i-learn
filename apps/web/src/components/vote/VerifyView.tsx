'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { BackLink, Notice } from './bits';
import type { VerifyPayload } from './types';

/**
 * `/vote/[id]/verify` — confirm a ballot is in the count, from the receipt alone.
 *
 * The receipt is the credential here, deliberately: the ballot carries no voter
 * column, so the server cannot know who cast it and does not pretend to. The
 * route is authenticated and rate-limited, and a 128-bit code is not guessable.
 */
export function VerifyView({ electionId }: { electionId: string }) {
  const [receipt, setReceipt] = useState('');
  const [result, setResult] = useState<VerifyPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify() {
    const code = receipt.trim();
    if (!code) {
      setError('Enter the receipt code you were given when you voted.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const payload = await api<VerifyPayload>(`/elections/${electionId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ receipt: code }),
      });
      setResult(payload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>

      <div className="mt-4">
        <PageHeader
          title="Verify a ballot"
          sub="Enter the receipt code you were given when you voted"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Receipt code" />
            <div className="px-5 pb-5">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void verify();
                }}
              >
                <Field
                  label="Your code"
                  hint="Case-sensitive. It was shown once, right after you voted."
                  error={error}
                >
                  <Input
                    value={receipt}
                    onChange={(event) => setReceipt(event.target.value)}
                    placeholder="Paste or type your receipt code"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                  />
                </Field>
                <div className="mt-4 flex items-center gap-3">
                  <Button type="submit" loading={busy}>
                    <Icon name="shield" className="h-4 w-4" />
                    Verify
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || (!receipt && !result && !error)}
                    onClick={() => {
                      setReceipt('');
                      setResult(null);
                      setError(null);
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </form>
            </div>
          </Card>

          {result && (
            <Card>
              <CardHeader
                title="This ballot is in the count"
                sub={`Ballot #${result.seq} · recorded ${formatDate(result.castDay)}`}
                action={<Badge tone="green">Confirmed</Badge>}
              />
              <ul className="divide-y divide-hairline border-t border-hairline">
                {result.selections.map((selection) => (
                  <li key={selection.positionId} className="flex items-start gap-4 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-ink">{selection.position}</p>
                      <p className="mt-0.5 text-[13px] text-ink-2">
                        {selection.abstained
                          ? 'Abstained — this position was left blank'
                          : selection.candidates.map((c) => c.name).join(', ')}
                      </p>
                    </div>
                    {selection.abstained && <Badge tone="gray">Blank</Badge>}
                  </li>
                ))}
              </ul>
              <p className="border-t border-hairline px-5 py-3.5 text-[12px] leading-relaxed text-ink-3">
                These are the choices your ballot carries. This page shows them to whoever
                holds the code, which is why it is worth keeping it to yourself.
              </p>
            </Card>
          )}

          {error && !result && (
            <Notice tone="info">
              A code that does not match any ballot in this election looks exactly like a
              typo. Check for a missing character, and make sure the code belongs to this
              election rather than another one on the same campus.
            </Notice>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Where the code comes from" />
            <p className="px-5 pb-5 text-[13px] leading-relaxed text-ink-2">
              When you cast a ballot the server generates a random code and stores only its
              hash. The code itself is shown to you once and is never stored in a form that
              can be read back — not by the election committee, and not by the database
              administrator. If you have lost it, the ballot is still counted; it simply
              cannot be confirmed by you.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
