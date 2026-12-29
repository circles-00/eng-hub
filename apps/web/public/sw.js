/* Service worker for eng-system PWA (SY-3) and Web Push notifications (AG-7).
 * Never caches /api/* requests or WebSocket upgrades so auth and live data are always fresh.
 */

const ASSET_CACHE = 'eng-system-assets-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== ASSET_CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Vite puts a content hash in /assets/* filenames, so they are safe to cache-first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSET_CACHE).then((cache) =>
        cache.match(request).then(
          (cached) =>
            cached ||
            fetch(request).then((response) => {
              if (response.ok) cache.put(request, response.clone());
              return response;
            }),
        ),
      ),
    );
  }
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }

  const title = typeof payload.title === 'string' ? payload.title : 'eng-system';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    tag: typeof payload.tag === 'string' ? payload.tag : undefined,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: {
      url: typeof payload.url === 'string' ? payload.url : '/',
      workspaceId: payload.workspaceId,
      agentId: payload.agentId,
      questionId: payload.questionId,
    },
    actions: Array.isArray(payload.actions) ? payload.actions : undefined,
  };

  event.waitUntil(
    tellOpenPages(payload).then(
      (isTold) => isTold || self.registration.showNotification(title, options),
    ),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = typeof data.url === 'string' ? data.url : '/';

  if (
    typeof event.action === 'string' &&
    event.action.startsWith('answer:') &&
    data.workspaceId &&
    data.agentId &&
    data.questionId
  ) {
    const key = event.action.slice('answer:'.length);
    event.waitUntil(
      fetch(`/api/w/${data.workspaceId}/agents/${data.agentId}/answer`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: data.questionId, key }),
      }).then((response) => {
        if (!response.ok) return openOrFocus(targetUrl);
      }),
    );
    return;
  }

  event.waitUntil(openOrFocus(targetUrl));
});

/** A page that the user sees shows it itself, and then the device does not show it too. */
async function tellOpenPages(notice) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const visible = clients.filter((client) => client.visibilityState === 'visible');
  for (const client of visible) client.postMessage({ notice });
  return visible.length > 0;
}

async function openOrFocus(targetUrl) {
  const fullUrl = new URL(targetUrl, self.location.origin).href;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    if ('focus' in client) {
      await client.focus();
      if ('navigate' in client) await client.navigate(fullUrl);
      return;
    }
  }
  await self.clients.openWindow(fullUrl);
}
