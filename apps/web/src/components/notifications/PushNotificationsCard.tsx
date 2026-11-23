'use client';

import { useEffect, useRef, useState } from 'react';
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

const INITIALIZATION_TIMEOUT_MS = 20_000;

export function PushNotificationsCard() {
  const [state, setState] = useState<PushState>('loading');
  const [message, setMessage] = useState('Checking this browser…');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bridgeRef = useRef<PushBridge | null>(null);

  useEffect(() => {
    let active = true;
    let lastObservedState: PushState = 'loading';
    let initializationTimer: number | undefined;

    const stopInitializationWatchdog = () => {
      if (initializationTimer !== undefined) {
        window.clearTimeout(initializationTimer);
        initializationTimer = undefined;
      }
    };

    const failInitialization = (reason: string) => {
      if (!active) return;
      stopInitializationWatchdog();
      setState('error');
      setMessage('Browser push setup could not initialize. See the diagnostic below.');
      setError(reason);
    };

    initializationTimer = window.setTimeout(() => {
      if (lastObservedState === 'loading' || lastObservedState === 'registering') {
        failInitialization(
          'Firebase initialization timed out. Check whether this browser or network blocks https://www.gstatic.com/firebasejs/.'
        );
      }
    }, INITIALIZATION_TIMEOUT_MS);

    const onState = (event: Event) => {
      const detail = (event as CustomEvent<PushStateDetail>).detail;
      if (!detail || !active) return;
      lastObservedState = detail.state;
      if (detail.state !== 'loading' && detail.state !== 'registering') {
        stopInitializationWatchdog();
      }
      setState(detail.state);
      setMessage(detail.message ?? '');
      setError(detail.state === 'error' ? detail.message ?? 'Push setup failed.' : null);
    };
    const onMessage = () => {
      if (!active) return;
      setMessage('A new notification arrived while this page was open. It is also saved in your inbox.');
    };

    window.addEventListener('i-learn:push-state', onState);
    window.addEventListener('i-learn:push-message', onMessage);

    const loadFirebaseModule = async () => {
      try {
        // Dynamic import lets the browser report module-graph errors (including
        // blocked Firebase CDN imports) directly to this component. A script
        // element's load event was not precise enough to diagnose this failure.
        const moduleUrl = new URL('/firebase-messaging-client.js', window.location.origin).href;
        const loaded = await import(/* webpackIgnore: true */ moduleUrl) as PushBridge;
        if (!active) return;
        if (
          !loaded ||
          typeof loaded.enable !== 'function' ||
          typeof loaded.disable !== 'function' ||
          typeof loaded.refresh !== 'function'
        ) {
          throw new Error('The Firebase module loaded, but its enable/disable/refresh exports were missing.');
        }
        bridgeRef.current = loaded;
        await loaded.refresh();
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        failInitialization('Firebase module import failed: ' + detail);
      }
    };

    void loadFirebaseModule();

    return () => {
      active = false;
      stopInitializationWatchdog();
      bridgeRef.current = null;
      window.removeEventListener('i-learn:push-state', onState);
      window.removeEventListener('i-learn:push-message', onMessage);
    };
  }, []);

  async function toggle() {
    const bridge = bridgeRef.current;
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
