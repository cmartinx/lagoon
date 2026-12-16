const CACHE_NAME = 'lagoon-shell-v2';
const SHELL_ASSETS = ['/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => Promise.resolve()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const isSameOrigin = url.origin === self.location.origin;

  // Never cache-broker Next build chunks or API data; stale JS can deadlock the app shell.
  if (isSameOrigin && (url.pathname.startsWith('/_next/') || url.pathname.startsWith('/api/'))) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (isSameOrigin) {
          const copy = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});
