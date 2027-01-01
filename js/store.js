// Données de l'utilisateur, gardées dans ce navigateur (localStorage).
// Tout passe par ce module : le jour où l'app aura un compte en ligne, seul ce fichier changera.

const KEY = 'md-road-trip-v1';

const DEFAULTS = {
  settings: {
    orsKey: '',
    labels: { pbv: true, pcc: true, pbd: true, gsf: true, 'gsf-projet': true, ccbfc: true, cprb: true, vah: true, gso: true, vpf: true, vpfc: true, ve: false },
    avoid: { highways: true, tollways: false, ferries: false },
    slowFactor: 1.1,      // vieille voiture : durées ORS × 1,1
    detourKm: 20,         // écart max. entre la route et un arrêt
    home: null,           // { name, lat, lon }
    // Position de l'utilisateur : simulée (en France, pour tester depuis l'étranger) ou GPS de l'appareil.
    position: { mode: 'sim', sim: { name: 'Paris', lat: 48.8566, lon: 2.3522 } },
    // Découpage par défaut des itinéraires (bouton « Y aller ») : un seul critère actif.
    split: { mode: 'h', value: { n: 3, km: 150, h: 2 } },
    // Catégories affichées (puces sous la barre de recherche)
    cats: { village: true, site: true }
  },
  trips: [],              // itinéraires enregistrés
  visited: {},            // id du lieu -> date ISO de visite
  ratings: {},            // id du lieu -> note 1..5
  lastRoute: null,        // dernier formulaire d'itinéraire
  recents: [],            // dernières recherches
  seeds: []               // ajouts automatiques déjà faits une fois (ex. villages test)
};

let data = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return structuredClone(DEFAULTS);
    return {
      ...structuredClone(DEFAULTS), ...s,
      settings: { ...DEFAULTS.settings, ...s.settings,
        labels: { ...DEFAULTS.settings.labels, ...(s.settings?.labels || {}) },
        avoid: { ...DEFAULTS.settings.avoid, ...(s.settings?.avoid || {}) } }
    };
  } catch { return structuredClone(DEFAULTS); }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* stockage plein ou refusé */ }
  listeners.forEach(fn => fn());
}

const listeners = new Set();
export const onChange = fn => listeners.add(fn);

export const settings = () => data.settings;
export function setSettings(patch) { data.settings = { ...data.settings, ...patch }; save(); }

export const isVisited = id => !!data.visited[id];
export const visitedAt = id => data.visited[id] || null;
export function setVisited(id, on = true) { if (on) data.visited[id] = new Date().toISOString(); else delete data.visited[id]; save(); }
export const visitedIds = () => Object.keys(data.visited);

export const rating = id => data.ratings[id] || 0;
/** « Envie d'y aller » : lieux à favoriser dans les itinéraires. */
/** Envies, les plus récentes d'abord. */
export const wishedIds = () => Object.entries(data.wishes || {}).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).map(([id]) => id);
export const isWished = id => !!(data.wishes || {})[id];
export function setWished(id, on = true) { data.wishes = { ...(data.wishes || {}) }; if (on) data.wishes[id] = new Date().toISOString(); else delete data.wishes[id]; save(); }
/** Ajoute une seule fois des lieux aux visités (marque tag). Renvoie true si c'est fait maintenant. */
export function seedVisited(tag, ids) {
  if ((data.seeds || []).includes(tag)) return false;
  const now = new Date().toISOString();
  ids.forEach(id => { if (!data.visited[id]) data.visited[id] = now; });
  data.seeds = [...(data.seeds || []), tag]; save(); return true;
}
export function setRating(id, n) { if (n) data.ratings[id] = n; else delete data.ratings[id]; save(); }

export const trips = () => data.trips;
export function saveTrip(trip) {
  const t = { ...trip, id: trip.id || crypto.randomUUID(), savedAt: new Date().toISOString() };
  data.trips = [t, ...data.trips.filter(x => x.id !== t.id)];
  save(); return t;
}
export function deleteTrip(id) { data.trips = data.trips.filter(t => t.id !== id); save(); }
export function markTripDone(id) {
  const t = data.trips.find(x => x.id === id); if (!t) return;
  t.doneAt = new Date().toISOString();
  (t.stops || []).forEach(s => { if (s.placeId) data.visited[s.placeId] = t.doneAt; });
  save();
}

/** Dernières recherches de la barre, la plus récente d'abord. */
export const recents = () => data.recents || [];
export function addRecent(r) { data.recents = [r, ...recents().filter(x => x.name !== r.name || Math.abs(x.lat - r.lat) > 0.05)].slice(0, 6); save(); }
export function clearRecents() { data.recents = []; save(); }
export const lastRoute = () => data.lastRoute;
export function setLastRoute(r) { data.lastRoute = r; save(); }

export function exportAll() { return JSON.stringify(data, null, 2); }
export function importAll(text) {
  const s = JSON.parse(text);
  if (!s || typeof s !== 'object' || !s.settings) throw new Error('Fichier non reconnu');
  localStorage.setItem(KEY, JSON.stringify(s)); data = load(); save();
}
