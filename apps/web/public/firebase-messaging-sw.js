importScripts('https://www.gstatic.com/firebasejs/13.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.0.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyAbi1qfw3hWdu7UznjoOL6OWgIGTQRxmtg',
  authDomain: 'aass-push.firebaseapp.com',
  projectId: 'aass-push',
  storageBucket: 'aass-push.firebasestorage.app',
  messagingSenderId: '1074232644071',
  appId: '1:1074232644071:web:99fa37b40487fd85f8ad42',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const data = payload.data || {};
  const title = data.title || 'I-LEARN';
  const body = data.body || 'You have a new notification. Sign in to view it.';
  const rawLink = data.link || '/notifications';
  const link = typeof rawLink === 'string' &&
    rawLink.startsWith('/') &&
    !rawLink.startsWith('//') &&
    !rawLink.includes('\\')
      ? rawLink
      : '/notifications';

  return self.registration.showNotification(title, {
    body,
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    data: { link },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawLink = event.notification.data && event.notification.data.link;
  const link = typeof rawLink === 'string' &&
    rawLink.startsWith('/') &&
    !rawLink.startsWith('//') &&
    !rawLink.includes('\\')
      ? rawLink
      : '/notifications';
  const target = new URL(link, self.location.origin).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        if ('navigate' in client) await client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
