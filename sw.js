// Service worker : l'app s'ouvre tout de suite, même sans réseau ou avec un réseau très lent
// (les calculs d'itinéraires, eux, demandent une connexion).
// - Fichiers de l'app : toujours ceux de la version installée, d'un seul bloc (jamais un mélange de deux versions).
//   Une nouvelle version s'installe en arrière-plan ; js/main.js recharge alors la page (voir watchUpdates).
// - Données (data/) : la copie gardée tout de suite, puis mise à jour en arrière-plan pour la fois suivante.
const VERSION = 'mdrt-v19.2';
const DATA = 'mdrt-data', EXT = 'mdrt-ext';   // gardés d'une version à l'autre
const CORE = [
  'index.html', 'css/app.css', 'manifest.webmanifest', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'js/main.js', 'js/util.js', 'js/store.js', 'js/data.js', 'js/ors.js', 'js/planner.js', 'js/map.js', 'js/wiki.js', 'js/export.js', 'js/drawer.js', 'js/weather.js',
  'js/account.js', 'js/compte.js', 'js/invitation.js', 'js/firebase-config.js', 'vendor/firebase/firebase.js',
  'icons/icon-192.png', 'icons/icon-512.png'
];
const CORE_DATA = ['data/lieux.json', 'data/descriptions.json'];

/** Télécharge un fichier sans passer par les copies intermédiaires (navigateur, hébergeur). */
async function fresh(cache, path) {
  const r = await fetch(`${path}?v=${VERSION}-${Date.now()}`, { cache: 'reload' });
  if (!r.ok) throw new Error(`${path} : ${r.status}`);
  await cache.put(path, r);
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const [app, data] = await Promise.all([caches.open(VERSION), caches.open(DATA)]);
    // Les données peuvent manquer (réseau coupé au mauvais moment) : elles seront gardées au prochain chargement.
    await Promise.all([...CORE.map(p => fresh(app, p)), ...CORE_DATA.map(p => fresh(data, p).catch(() => {}))]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('mdrt-') && ![VERSION, DATA, EXT].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin === location.origin) {
    const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);
    if (path.startsWith('data/')) { e.respondWith(dataFile(e, req, path)); return; }
    e.respondWith((async () => {
      const app = await caches.open(VERSION);
      return (await app.match(req.mode === 'navigate' ? 'index.html' : path, { ignoreSearch: true })) || fetch(req);
    })());
    return;
  }
  // Tuiles de carte et polices : cache d'abord. Le reste (itinéraires, météo, Wikipédia) passe toujours par le réseau.
  if (/tile\.openstreetmap|fonts\.g/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
      if (r.ok || r.type === 'opaque') { const copy = r.clone(); e.waitUntil(keepExt(req, copy)); }
      return r;
    })));
  }
});

/** Garde les dernières tuiles vues, sans remplir l'appareil : on retire les plus anciennes au-delà de 600. */
async function keepExt(req, r) {
  try {
    const c = await caches.open(EXT);
    await c.put(req, r);
    if (Math.random() < 0.03) { const k = await c.keys(); await Promise.all(k.slice(0, Math.max(0, k.length - 600)).map(x => c.delete(x))); }
  } catch { /* stockage plein : tant pis */ }
}

async function dataFile(e, req, path) {
  const cache = await caches.open(DATA), hit = await cache.match(path);
  const net = fetch(req, { cache: 'no-cache' }).then(async r => { if (r.ok) await cache.put(path, r.clone()); return r; });
  if (!hit) return net;
  e.waitUntil(net.catch(() => {}));
  return hit;
}
