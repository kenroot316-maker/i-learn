'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, Card } from '@/components/ui';
import { copyText } from '@/lib/vote-receipt';

/**
 * The shown-once presentation for a password the API generated.
 *
 * Same shape as the product's other one-time secrets — the admissions tracking
 * code (`(apply)/apply/submitted`) and the ballot receipt (`/vote/[id]/receipt`):
 * the value sits in a mono block with a Copy button, and the copy says plainly
 * that it will not be shown again, because the API stores only the bcrypt hash
 * and genuinely cannot produce it a second time.
 *
 * The caller owns the lifetime: the value lives only in the caller's state and
 * disappears when the modal holding it closes — it is never written to session
 * or local storage.
 */
export function OneTimePasswordPanel({ value, name }: { value: string; name?: string }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copy() {
    const ok = await copyText(value);
    setCopied(ok);
    setCopyFailed(!ok);
  }

  return (
    <Card className="p-5">
      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">
        One-time password
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-surface/60 px-4 py-3.5">
        <code className="min-w-0 flex-1 font-mono text-[15px] break-all text-ink select-all">
          {value}
        </code>
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          <Icon name={copied ? 'check' : 'clipboard'} className="h-3.5 w-3.5" />
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {copyFailed && (
        <p className="mt-2 text-[12px] text-ink-3">
          Your browser blocked the clipboard — select the password above and copy it manually.
        </p>
      )}
      <p className="mt-3 text-[13px] text-ink-2">
        Shown once — it will not be displayed again. Copy it now and share it with{' '}
        {name ?? 'the account holder'} through a channel you trust.
      </p>
    </Card>
  );
}
