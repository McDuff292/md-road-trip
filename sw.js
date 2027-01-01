// Service worker : l'app s'ouvre même sans réseau (les calculs ORS, eux, demandent une connexion).
const VERSION = 'mdrt-v18.7';
const CORE = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/main.js', 'js/util.js', 'js/store.js', 'js/data.js', 'js/ors.js', 'js/planner.js', 'js/map.js', 'js/wiki.js', 'js/export.js', 'js/drawer.js', 'js/weather.js',
  'data/lieux.json', 'data/descriptions.json', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Jamais de cache pour les API (itinéraires, Wikipédia).
  if (/openrouteservice|heigit|wikipedia|open-meteo/.test(url.hostname)) return;
  // Fichiers de l'app : réseau d'abord (pour avoir la dernière version), cache si hors ligne.
  if (url.origin === location.origin) {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
      const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  // Tuiles de carte et bibliothèques : cache d'abord.
  if (/tile\.openstreetmap|unpkg|fonts\.g/.test(url.hostname)) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(VERSION + '-ext').then(c => c.put(e.request, copy)); }
      return r;
    })));
  }
});
