import { getApps, initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getMessaging,
  isWindowSupported,
  onMessage,
  onRegistered,
  onUnregistered,
  register,
  unregister,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging.js';

const firebaseConfig = {
  apiKey: 'AIzaSyAbi1qfw3hWdu7UznjoOL6OWgIGTQRxmtg',
  authDomain: 'aass-push.firebaseapp.com',
  projectId: 'aass-push',
  storageBucket: 'aass-push.firebasestorage.app',
  messagingSenderId: '1074232644071',
  appId: '1:1074232644071:web:99fa37b40487fd85f8ad42',
};

const VAPID_KEY = 'BJ61v3yIH2p2DEU-RnEa42ubcdanBja1YgT7bXebUBtfp7Rtvd8FFtuVXENNTjgVk5A1Gf-2kGljzUqNk6WhclE';
const INSTALLATION_ENDPOINT = '/v1/notifications/push-installation';
const FIREBASE_APP_NAME = 'i-learn-push';

function getFirebaseApp() {
  const existingApp = getApps().find((candidate) => candidate.name === FIREBASE_APP_NAME);
  return existingApp ?? initializeApp(firebaseConfig, FIREBASE_APP_NAME);
}

let messaging = null;
let initialization = null;
let lastState = null;

function emit(state, extra = {}) {
  lastState = { state, ...extra };
  window.dispatchEvent(new CustomEvent('i-learn:push-state', {
    detail: lastState,
  }));
}

function requestHeaders() {
  const token = localStorage.getItem('aass.token');
  const tenantId = localStorage.getItem('aass.tenant');
  if (!token || !tenantId) {
    throw new Error('Sign in to I-LEARN and select your campus before enabling push notifications.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token,
    'x-tenant-id': tenantId,
  };
}

async function saveInstallation(fid) {
  const response = await fetch(INSTALLATION_ENDPOINT, {
    method: 'POST',
    headers: requestHeaders(),
    body: JSON.stringify({ fid }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.message || 'I-LEARN could not save this browser registration.');
  }

  localStorage.setItem('aass.pushFid', fid);
  localStorage.removeItem('aass.pushDisabled');
  emit('enabled', {
    pushReady: body.pushReady === true,
    message: body.pushReady === true
      ? 'This browser is linked to your account and ready for push alerts.'
      : 'This browser is linked. Server-side Firebase sending credentials still need to be configured.',
  });
}

async function registerBrowser() {
  if (!messaging) return;
  emit('registering', { message: 'Registering this browser with Firebase…' });
  const serviceWorkerRegistration = await navigator.serviceWorker.register(
    '/firebase-messaging-sw.js',
    { scope: '/' },
  );
  await register(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration,
  });
}

async function initialize() {
  if (initialization) return initialization;

  initialization = (async () => {
    const supported = await isWindowSupported();
    if (!supported) {
      emit('unsupported', { message: 'This browser does not support web push notifications.' });
      return false;
    }

    messaging = getMessaging(getFirebaseApp());
    onRegistered(messaging, (fid) => {
      saveInstallation(fid).catch((error) => {
        emit('error', { message: error instanceof Error ? error.message : 'Browser registration failed.' });
      });
    });
    onUnregistered(messaging, (fid) => {
      if (localStorage.getItem('aass.pushFid') === fid) {
        localStorage.removeItem('aass.pushFid');
      }
      // Keep the server-side installation list in sync when Firebase rotates
      // or removes an installation outside the explicit user "Turn off" action.
      fetch(INSTALLATION_ENDPOINT, {
        method: 'DELETE',
        headers: requestHeaders(),
        body: JSON.stringify({ fid }),
      }).catch(() => undefined);
    });
    onMessage(messaging, (payload) => {
      const data = payload.data || {};
      window.dispatchEvent(new CustomEvent('i-learn:push-message', {
        detail: {
          title: data.title || 'I-LEARN',
          body: data.body || 'You have a new notification.',
          link: data.link || '/notifications',
        },
      }));
    });

    if (Notification.permission === 'granted' && localStorage.getItem('aass.pushDisabled') !== '1') {
      emit('registering', { message: 'Refreshing this browser registration…' });
      await registerBrowser();
    } else if (Notification.permission === 'denied') {
      emit('denied', { message: 'Notifications are blocked by this browser. Change the site permission in browser settings to enable them.' });
    } else if (localStorage.getItem('aass.pushDisabled') === '1') {
      emit('disabled', { message: 'Push notifications are turned off on this browser.' });
    } else {
      emit('prompt', { message: 'Enable browser notifications to receive alerts when I-LEARN is not open.' });
    }

    return true;
  })().catch((error) => {
    emit('error', { message: error instanceof Error ? error.message : 'Firebase could not be initialized.' });
    return false;
  });

  return initialization;
}

async function enable() {
  if (typeof Notification === 'undefined') {
    emit('unsupported', { message: 'This browser does not support web push notifications.' });
    return;
  }

  if (Notification.permission === 'denied') {
    emit('denied', { message: 'Notifications are blocked by this browser. Change the site permission in browser settings to enable them.' });
    return;
  }

  // Call requestPermission() before the first await so browser user-gesture
  // requirements are satisfied by the Enable push button click.
  const permissionRequest = Notification.permission === 'granted'
    ? Promise.resolve('granted')
    : Notification.requestPermission();
  const permission = await permissionRequest;

  if (permission !== 'granted') {
    emit('prompt', { message: 'Notification permission was not granted. You can enable it in browser settings.' });
    return;
  }

  localStorage.removeItem('aass.pushDisabled');
  if (!(await initialize()) || !messaging) return;
  await registerBrowser();
}

async function disable() {
  const fid = localStorage.getItem('aass.pushFid');
  if (fid) {
    const response = await fetch(INSTALLATION_ENDPOINT, {
      method: 'DELETE',
      headers: requestHeaders(),
      body: JSON.stringify({ fid }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message || 'I-LEARN could not remove this browser registration.');
    }
  }

  if (!messaging) await initialize();
  if (messaging) await unregister(messaging);
  localStorage.removeItem('aass.pushFid');
  localStorage.setItem('aass.pushDisabled', '1');
  emit('disabled', { message: 'Push notifications are turned off on this browser.' });
}

async function refresh() {
  const ready = await initialize();
  // A remounted account page may subscribe after initialization has finished.
  // Replay the latest state so the control does not hang on its loading label.
  if (lastState) {
    window.dispatchEvent(new CustomEvent('i-learn:push-state', { detail: lastState }));
  }
  return ready;
}

export { enable, disable, refresh };

// Initialize the Firebase capability as soon as this module is imported.
// The page awaits the module import, so any startup exception is reported there.
void initialize();
