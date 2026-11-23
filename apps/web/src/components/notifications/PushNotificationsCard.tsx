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
const INITIALIZATION_TIMEOUT_MS = 20_000;

export function PushNotificationsCard() {
  const [state, setState] = useState<PushState>('loading');
  const [message, setMessage] = useState('Checking this browser…');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let lastObservedState: PushState = 'loading';
    let initializationTimer: number | undefined;

    const stopInitializationWatchdog = () => {
      if (initializationTimer !== undefined) {
        window.clearTimeout(initializationTimer);
        initializationTimer = undefined;
      }
    };

    const failInitialization = (reason: string) => {
      stopInitializationWatchdog();
      setState('error');
      setMessage('Browser push setup did not finish. Reload this page to retry.');
      setError(reason);
    };

    const startInitializationWatchdog = () => {
      stopInitializationWatchdog();
      initializationTimer = window.setTimeout(() => {
        if (lastObservedState !== 'loading' && lastObservedState !== 'registering') return;
        failInitialization(
          window.iLearnPush
            ? 'Firebase loaded, but browser registration did not finish. Check that this site can reach www.gstatic.com, then reload.'
            : 'The Firebase browser module did not finish loading. A blocked network request or an earlier failed script may be preventing startup. Reload this page and check the browser console if it continues.',
        );
      }, INITIALIZATION_TIMEOUT_MS);
    };

    const onState = (event: Event) => {
      const detail = (event as CustomEvent<PushStateDetail>).detail;
      if (!detail) return;
      lastObservedState = detail.state;
      if (detail.state !== 'loading' && detail.state !== 'registering') {
        stopInitializationWatchdog();
      }
      setState(detail.state);
      setMessage(detail.message ?? '');
      setError(detail.state === 'error' ? detail.message ?? 'Push setup failed.' : null);
    };
    const onMessage = () => {
      setMessage('A new notification arrived while this page was open. It is also saved in your inbox.');
    };
    const onScriptLoad = () => {
      if (!window.iLearnPush) {
        failInitialization('The Firebase script loaded but did not expose the I-LEARN push interface.');
        return;
      }
      void window.iLearnPush.refresh().catch((cause) => {
        failInitialization(cause instanceof Error ? cause.message : 'Firebase initialization failed.');
      });
    };
    const onScriptError = () => {
      failInitialization('The Firebase browser module could not be loaded from this site.');
    };

    window.addEventListener('i-learn:push-state', onState);
    window.addEventListener('i-learn:push-message', onMessage);

    if (window.iLearnPush) {
      startInitializationWatchdog();
      void window.iLearnPush.refresh().catch((cause) => {
        failInitialization(cause instanceof Error ? cause.message : 'Firebase initialization failed.');
      });
    } else {
      const existingScript = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      const script = existingScript ?? document.createElement('script');
      script.addEventListener('load', onScriptLoad, { once: true });
      script.addEventListener('error', onScriptError, { once: true });
      startInitializationWatchdog();

      if (!existingScript) {
        script.id = SCRIPT_ID;
        script.type = 'module';
        script.src = '/firebase-messaging-client.js';
        document.head.appendChild(script);
      }
      // An existing script may have failed before this component mounted. The
      // watchdog turns that stale-tag case into a visible error instead of an
      // endless disabled loading state.
    }

    return () => {
      stopInitializationWatchdog();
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
        {state === 'error' ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => window.location.reload()}
          >
            Reload and retry
          </Button>
        ) : (
          <Button
            variant={state === 'enabled' ? 'secondary' : 'primary'}
            size="sm"
            disabled={buttonDisabled}
            loading={busy}
            onClick={() => void toggle()}
          >
            {state === 'enabled' ? 'Turn off on this browser' : state === 'registering' || state === 'loading' ? 'Setting up…' : 'Enable push'}
          </Button>
        )}
      </div>
    </Card>
  );
}
