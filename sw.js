const CACHE_NAME = 'stoppa-v13';

const LOCAL_ASSETS = [
  './',
  './index.html',
  './app.js',
  './game.js',
  './cards-svg.js',
  './firebase-sync.js',
  './manifest.json'
];

const CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'unpkg.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

const FIREBASE_API_HOSTS = [
  'firestore.googleapis.com',
  'firebase.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseinstallations.googleapis.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(LOCAL_ASSETS).catch((err) => {
        console.warn('[SW] Pre-cache partial error:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Bypass non-http(s) and Firebase/Firestore live API requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (FIREBASE_API_HOSTS.some((h) => url.hostname.endsWith(h))) return;

  const isSameOrigin = url.origin === self.location.origin;
  const isIcon = isSameOrigin && (url.pathname.endsWith('/icon-192.png') || url.pathname.endsWith('/icon-512.png') || url.pathname.endsWith('.png'));
  const isCDN = CDN_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));

  // Cache-first for CDN assets and PNG icons
  if (isCDN || isIcon) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        }).catch(() => cached);
      })
    );
    return;
  }

  // Network-first with cache fallback for local static app files
  if (isSameOrigin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          return caches.match(req).then((cached) => {
            if (cached) return cached;
            if (req.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return new Response('Offline', { status: 503, statusText: 'Offline' });
          });
        })
    );
  }
});
