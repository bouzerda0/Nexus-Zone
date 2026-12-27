function resolveSafeTargetUrl(rawUrl) {
  try {
    const target = new URL(typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl : '/hub', self.location.origin);
    if (target.origin !== self.location.origin) {
      return new URL('/hub', self.location.origin).href;
    }
    return target.href;
  } catch {
    return new URL('/hub', self.location.origin).href;
  }
}

self.addEventListener('push', function (event) {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json() || {};
  } catch {
    data = { body: event.data.text() };
  }

  const title = data.title || 'Nexus-Zone';
  const options = {
    body: data.body || '',
    icon: '/vite.svg',
    badge: '/vite.svg',
    data: {
      url: resolveSafeTargetUrl(data.url),
    },
    vibrate: [200, 100, 200],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();

  const rawUrl = event.notification && event.notification.data ? event.notification.data.url : '/hub';
  const urlToOpen = resolveSafeTargetUrl(rawUrl);

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // Prefer focusing an existing same-origin tab and navigating it to the notification URL.
      for (let i = 0; i < windowClients.length; i++) {
        const client = windowClients[i];
        try {
          if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
            if (client.url !== urlToOpen && 'navigate' in client) {
              return client.navigate(urlToOpen).then(() => client.focus()).catch(() => client.focus());
            }
            return client.focus();
          }
        } catch {
          // Ignore malformed client URLs
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
