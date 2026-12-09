// ============================================================================
// Service Worker — PWA Terreno (Sistema CPF)
// Caché del App Shell para operación 100% offline en terreno
// ============================================================================

const CACHE_VERSION = 'cpf-terreno-v2026-12-09e';
const APP_SHELL_URLS = [
  './terreno.html',
  './index.html',
  './manifest.webmanifest',
  './css/theme.css',
  './assets/logo-cpf.png',
  './assets/login-industrial.jpg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './js/firebase-config.js',
  './js/config-planta.js?v=2026-12-09a',
  './js/auth.js?v=2026-12-09d',
  './js/ui.js?v=2026-12-09d',
  './js/audit.js?v=2026-04-06a',
  './js/terreno-db.js?v=2026-12-09a',
  './js/terreno-media.js?v=2026-12-09a',
  './js/terreno-sync.js?v=2026-12-09a',
  './js/terreno.js?v=2026-12-09c'
];

// Dominios externos seguros para cachear (CDNs de UI y SDK de Firebase)
const CACHEABLE_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'cdnjs.cloudflare.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

// Dominios que NUNCA deben interceptarse/cachearse (datos en vivo, auth y uploads)
const BYPASS_HOSTS = [
  'firebaseio.com',
  'firebasestorage.googleapis.com',
  'firebasestorage.app',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(APP_SHELL_URLS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Nunca interceptar tráfico de APIs de Firebase en vivo
  if (BYPASS_HOSTS.some((h) => url.hostname.endsWith(h))) {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = CACHEABLE_CDN_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));

  if (!isSameOrigin && !isAllowedCdn) return;

  // Navegación HTML: Network-First con fallback a caché offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./terreno.html')))
    );
    return;
  }

  // Assets estáticos y CDNs: Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});

// Background Sync (cuando el navegador lo soporte)
self.addEventListener('sync', (event) => {
  if (event.tag === 'cpf-terreno-sync') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'TRIGGER_TERRENO_SYNC' }));
      })
    );
  }
});

// Permitir activación inmediata desde la UI
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
