const prefix = 'krikbuzz-shell-'
const cacheName = prefix + version
const shellPaths = new Set(shellFiles)

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    // Add all files as one batch so an incomplete shell never goes live.
    await cache.addAll(shellFiles.map(path => new Request(path, { cache: 'reload', redirect: 'error' })))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  // The public navigation fallback never intercepts identity or account pages.
  if (request.mode === 'navigate' && (url.pathname === '/' || /^\/match\/[^/]+\/?$/.test(url.pathname))) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(cacheName)
      return (await cache.match('/index.html')) ?? Response.error()
    }))
  } else if (!url.search && shellPaths.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName)
      // Build files are public and identical for all clients. Express can add
      // Vary headers that differ between installation and module/CSS requests.
      return (await cache.match(url.pathname, { ignoreVary: true })) ?? fetch(request)
    })())
  }
})
