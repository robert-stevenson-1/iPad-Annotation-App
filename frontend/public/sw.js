const CACHE = 'annotator-shell-v9'
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']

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

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return

  // Never let the SW serve its own (possibly stale) code.
  if (url.pathname === '/sw.js') return

  // Tile files: network-first so same-name re-uploads never serve the old
  // bytes from cache (that was the ghost-image bug); the cache remains the
  // offline fallback. Every other /api call stays network-only to avoid
  // stale annotation data.
  const isTileFile = /^\/api\/projects\/[^/]+\/images\/[^/]+\/file$/.test(url.pathname)
  if (url.pathname.startsWith('/api/')) {
    if (isTileFile) e.respondWith(networkFirst(e.request))
    return
  }

  // Navigation: network-first so new builds always load; cache is the offline
  // fallback. Static assets are content-hashed, so cache-first is safe.
  if (e.request.mode === 'navigate') {
    e.respondWith(networkFirst(e.request))
  } else {
    e.respondWith(cacheFirst(e.request))
  }
})

async function cacheFirst(req) {
  const hit = await caches.match(req)
  if (hit) return hit
  return fetchAndCache(req)
}

async function networkFirst(req) {
  try {
    return await fetchAndCache(req)
  } catch {
    return (await caches.match(req)) || (await caches.match('/index.html'))
  }
}

async function fetchAndCache(req) {
  const resp = await fetch(req)
  if (resp.ok) {
    const clone = resp.clone()
    caches.open(CACHE).then((c) => c.put(req, clone))
  }
  return resp
}
