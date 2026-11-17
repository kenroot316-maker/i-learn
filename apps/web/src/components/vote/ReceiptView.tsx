'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, CardHeader, EmptyState } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { copyText, takeReceipt, type CastReceipt } from '@/lib/vote-receipt';
import { BackLink, LinkButton, Notice } from './bits';

/**
 * `/vote/[id]/receipt` — the receipt, shown once.
 *
 * The code is read out of session storage by `takeReceipt()`, which removes it
 * on first read and keeps it only in memory from then on. A reload therefore
 * lands on the "already shown" state, which is the correct behaviour: the API
 * stores only the receipt's hash, so there is genuinely no way to display it a
 * second time. Pretending otherwise would be the bug.
 */
export function ReceiptView({ electionId }: { electionId: string }) {
  // Read exactly once, during the first render of this page view.
  const [receipt] = useState<CastReceipt | null>(() => takeReceipt(electionId));
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  async function copy() {
    if (!receipt) return;
    const ok = await copyText(receipt.receipt);
    setCopied(ok);
    setCopyFailed(!ok);
  }

  /**
   * The save-somewhere-else path: a plain text file via the download attribute.
   * Written for the phone-in-hand moment the receipt appears in — typing a
   * 22-character code by hand is where receipts get lost, and a download
   * survives even when the clipboard is blocked.
   */
  function download() {
    if (!receipt) return;
    const text = [
      'I-LEARN campus elections — ballot receipt',
      '======================================',
      `Election:       ${receipt.electionTitle}`,
      `Ballot number:  #${receipt.seq}`,
      `Recorded on:    ${receipt.castDay}`,
      ``,
      `Receipt code:   ${receipt.receipt}`,
      ``,
      `This code was shown once and cannot be shown again. It confirms your`,
      `ballot is in the count. It is not a login and cannot cast or change a vote.`,
    ].join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ballot-receipt-${receipt.seq}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setDownloaded(true);
  }

  if (!receipt) {
    return (
      <>
        <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>
        <div className="mt-4">
          <Card>
            <EmptyState
              icon="shield"
              title="This receipt has already been shown"
              body="The receipt code is displayed once, at the moment you vote, and is never stored anywhere it could be shown again. If you saved it, you can still confirm your ballot with it. If you lost it, contact the election committee — the ballot itself is unaffected."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <LinkButton href={`/vote/${electionId}/verify`}>Verify a receipt</LinkButton>
                  <LinkButton href={`/vote/${electionId}`} variant="secondary">
                    Back to the election
                  </LinkButton>
                </div>
              }
            />
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <BackLink href={`/vote/${electionId}`}>Back to the election</BackLink>

      <div className="mt-4">
        <PageHeader
          title="Your vote is recorded"
          sub={`${receipt.electionTitle} · ballot number ${receipt.seq}`}
          actions={<Badge tone="green">In the count</Badge>}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader
              title="Your receipt code"
              sub="Shown once. This is the only way to confirm your ballot later."
            />
            <div className="px-5 pb-5">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-surface/60 px-4 py-3.5">
                <code className="min-w-0 flex-1 font-mono text-[15px] break-all text-ink select-all">
                  {receipt.receipt}
                </code>
                <Button variant="secondary" size="sm" onClick={() => void copy()}>
                  <Icon name={copied ? 'check' : 'clipboard'} className="h-3.5 w-3.5" />
                  {copied ? 'Copied' : 'Copy'}
                </Button>
                <Button variant="secondary" size="sm" onClick={download}>
                  <Icon name={downloaded ? 'check' : 'download'} className="h-3.5 w-3.5" />
                  {downloaded ? 'Saved' : 'Download'}
                </Button>
              </div>

              {copyFailed && (
                <p className="mt-2 text-[12px] text-ink-3">
                  Your browser blocked the clipboard — use Download above, or select the code
                  and copy it manually.
                </p>
              )}

              <div className="mt-5 grid gap-4 sm:grid-cols-3">
                <Detail label="Ballot number" value={`#${receipt.seq}`} />
                <Detail label="Recorded on" value={formatDate(receipt.castDay)} />
                <Detail label="Election" value={receipt.electionTitle} />
              </div>
            </div>
          </Card>

          <Notice tone="warning">
            Write this code down now, or paste it somewhere you will still have it next
            term. It cannot be shown again — not by you, and not by the election
            committee, because only a hash of it is stored.
          </Notice>

          <Card>
            <CardHeader
              title="What this code does and does not prove"
              sub="Worth thirty seconds of reading"
            />
            <ul className="divide-y divide-hairline border-t border-hairline text-[13px]">
              <li className="px-5 py-4 text-ink-2">
                <span className="font-medium text-ink">It proves your ballot is in the count.</span>{' '}
                Entering it confirms a ballot exists at number {receipt.seq} and shows the
                choices that ballot carries.
              </li>
              <li className="px-5 py-4 text-ink-2">
                <span className="font-medium text-ink">It is not a login.</span> Anyone holding
                the code can check that ballot, so treat it like a claim stub rather than a
                password — but note it identifies a ballot, not a voter.
              </li>
              <li className="px-5 py-4 text-ink-2">
                <span className="font-medium text-ink">Nobody can vote with it.</span> The code
                confirms a ballot that already exists. It cannot cast, change, or withdraw one.
              </li>
            </ul>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Next" />
            <div className="flex flex-col gap-2 px-5 pb-5">
              <LinkButton href={`/vote/${electionId}/verify`} variant="secondary">
                <Icon name="shield" className="h-4 w-4" />
                Verify this receipt
              </LinkButton>
              <LinkButton href={`/vote/${electionId}`} variant="ghost">
                Back to the election
              </LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <p className="mt-1 truncate text-[14px] text-ink" title={value}>
        {value}
      </p>
    </div>
  );
}
