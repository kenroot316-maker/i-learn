'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Card, ErrorNote } from '@/components/ui';

type PushState =
  | 'loading'
  | 'unsupported'
  | 'prompt'
  | 'denied'
  | 'registering'
  | 'enabled'
  | 'disabled'
  | 'error';

interface PushStateDetail {
  state: PushState;
  message?: string;
  pushReady?: boolean;
}

interface PushBridge {
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  refresh: () => Promise<boolean>;
}

declare global {
  interface Window {
    iLearnPush?: PushBridge;
  }
}

const SCRIPT_ID = 'i-learn-firebase-messaging-client';

export function PushNotificationsCard() {
  const [state, setState] = useState<PushState>('loading');
  const [message, setMessage] = useState('Checking this browser…');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onState = (event: Event) => {
      const detail = (event as CustomEvent<PushStateDetail>).detail;
      if (!detail) return;
      setState(detail.state);
      setMessage(detail.message ?? '');
      setError(detail.state === 'error' ? detail.message ?? 'Push setup failed.' : null);
    };
    const onMessage = () => {
      setMessage('A new notification arrived while this page was open. It is also saved in your inbox.');
    };

    window.addEventListener('i-learn:push-state', onState);
    window.addEventListener('i-learn:push-message', onMessage);

    if (window.iLearnPush) {
      void window.iLearnPush.refresh();
    } else if (!document.getElementById(SCRIPT_ID)) {
      const script = document.createElement('script');
      script.id = SCRIPT_ID;
      script.type = 'module';
      script.src = '/firebase-messaging-client.js';
      script.onerror = () => {
        setState('error');
        setError('The Firebase browser module could not be loaded.');
      };
      document.head.appendChild(script);
    }

    return () => {
      window.removeEventListener('i-learn:push-state', onState);
      window.removeEventListener('i-learn:push-message', onMessage);
    };
  }, []);

  async function toggle() {
    const bridge = window.iLearnPush;
    if (!bridge) {
      setError('Firebase is still loading. Refresh this page and try again.');
      setState('error');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (state === 'enabled') {
        await bridge.disable();
      } else {
        await bridge.enable();
      }
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : 'Push setup failed.';
      setState('error');
      setError(text);
    } finally {
      setBusy(false);
    }
  }

  const label =
    state === 'enabled' ? 'Enabled on this browser' :
    state === 'disabled' ? 'Off on this browser' :
    state === 'denied' ? 'Blocked by browser' :
    state === 'unsupported' ? 'Not supported' :
    state === 'registering' || state === 'loading' ? 'Setting up' :
    state === 'error' ? 'Needs attention' : 'Not enabled';

  const tone = state === 'enabled' ? 'green' : state === 'error' || state === 'denied' ? 'amber' : 'gray';
  const buttonDisabled = busy || state === 'loading' || state === 'registering' || state === 'unsupported' || state === 'denied';

  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold text-ink">Browser push notifications</h2>
            <Badge tone={tone}>{label}</Badge>
          </div>
          {message && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{message}</p>}
          {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
        </div>
        <Button
          variant={state === 'enabled' ? 'secondary' : 'primary'}
          size="sm"
          disabled={buttonDisabled}
          loading={busy}
          onClick={() => void toggle()}
        >
          {state === 'enabled' ? 'Turn off on this browser' : state === 'registering' ? 'Setting up…' : 'Enable push'}
        </Button>
      </div>
    </Card>
  );
}
