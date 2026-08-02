const CACHE = 'pcn-shell-v1'
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

// ponytail: single cache-first strategy for the shell. Tile files are immutable so
// they're safe to cache for offline re-view; all other /api is network-only to
// avoid stale annotation data. Upgrade to granular runtime strategies if offline
// editing (IndexedDB outbox) is added in M6.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return

  const isTileFile = /^\/api\/images\/.+\/file$/.test(url.pathname)
  if (url.pathname.startsWith('/api/') && !isTileFile) return

  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((resp) => {
          if (resp.ok) {
            const clone = resp.clone()
            caches.open(CACHE).then((c) => c.put(e.request, clone))
          }
          return resp
        }),
    ),
  )
})
