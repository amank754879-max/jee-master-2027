const CACHE_VERSION = 'v2.0.0';
const SHELL_CACHE = `jee-master-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `jee-master-runtime-${CACHE_VERSION}`;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

const CDN_ASSETS = [
  'https://cdn.tailwindcss.com/3.4.17',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(APP_SHELL_ASSETS);
    const runtime = await caches.open(RUNTIME_CACHE);
    // Cache CDN assets best-effort so a flaky CDN never aborts SW installation
    await Promise.allSettled(
      CDN_ASSETS.map(async (url) => {
        const res = await fetch(url, { mode: 'cors' });
        if (res && (res.ok || res.type === 'opaque')) {
          await runtime.put(url, res);
        }
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Always bypass cache for Supabase Auth / PostgREST cloud endpoints
  if (url.hostname.endsWith('.supabase.co') || url.pathname.includes('/rest/v1/') || url.pathname.includes('/auth/v1/')) {
    return;
  }

  // Network-First for HTML navigation so app updates propagate cleanly
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const shell = await caches.open(SHELL_CACHE);
          shell.put('./index.html', fresh.clone());
        }
        return fresh;
      } catch (_) {
        const cached = await caches.match(req) || await caches.match('./index.html');
        return cached || Response.error();
      }
    })());
    return;
  }

  // Stale-While-Revalidate for local assets & CDN scripts
  event.respondWith((async () => {
    const cached = await caches.match(req);
    const networkPromise = fetch(req).then(async (res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        const runtime = await caches.open(RUNTIME_CACHE);
        runtime.put(req, res.clone());
      }
      return res;
    }).catch(() => cached);
    return cached || networkPromise;
  })());
});
