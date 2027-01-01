// Données de l'utilisateur, gardées dans ce navigateur (localStorage).
// Tout passe par ce module. Avec un compte, js/account.js copie le carnet (visites, notes, envies, itinéraires) en ligne
// et le fusionne avec celui des autres appareils : voir book(), mergeBook().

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
  seeds: [],              // ajouts automatiques déjà faits une fois (ex. villages test)
  wishes: {},             // id du lieu -> date ISO
  m: { v: {}, r: {}, w: {}, t: {} },   // heure (ms) du dernier changement de chaque élément du carnet, retraits compris
  owner: null,            // compte auquel appartient le carnet de cet appareil
  profile: null           // copie du profil, pour l'afficher sans réseau
};

let data = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return structuredClone(DEFAULTS);
    return {
      ...structuredClone(DEFAULTS), ...s, m: { ...structuredClone(DEFAULTS.m), ...s.m },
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

const listeners = new Set(), bookListeners = new Set();
export const onChange = fn => listeners.add(fn);
/** Le carnet vient de changer sur cet appareil (pas par une fusion). */
export const onBook = fn => bookListeners.add(fn);
function touch(k, ids) { const now = Date.now(); for (const id of [].concat(ids)) data.m[k][id] = now; save(); bookListeners.forEach(fn => fn()); }

export const settings = () => data.settings;
export function setSettings(patch) { data.settings = { ...data.settings, ...patch }; save(); }

export const isVisited = id => !!data.visited[id];
export const visitedAt = id => data.visited[id] || null;
export function setVisited(id, on = true) { if (on) data.visited[id] = new Date().toISOString(); else delete data.visited[id]; touch('v', id); }
export const visitedIds = () => Object.keys(data.visited);

export const rating = id => data.ratings[id] || 0;
/** « Envie d'y aller » : lieux à favoriser dans les itinéraires. */
/** Envies, les plus récentes d'abord. */
export const wishedIds = () => Object.entries(data.wishes || {}).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).map(([id]) => id);
export const isWished = id => !!(data.wishes || {})[id];
export function setWished(id, on = true) { data.wishes = { ...(data.wishes || {}) }; if (on) data.wishes[id] = new Date().toISOString(); else delete data.wishes[id]; touch('w', id); }
/** Ajoute une seule fois des lieux aux visités (marque tag). Renvoie true si c'est fait maintenant. */
export function seedVisited(tag, ids) {
  if ((data.seeds || []).includes(tag)) return false;
  const now = new Date().toISOString();
  ids.forEach(id => { if (!data.visited[id] && !data.m.v[id]) { data.visited[id] = now; data.m.v[id] = 1; } });   // 1 : le moindre choix fait ailleurs l'emporte
  data.seeds = [...(data.seeds || []), tag]; save(); return true;
}
export function setRating(id, n) { if (n) data.ratings[id] = n; else delete data.ratings[id]; touch('r', id); }

export const trips = () => data.trips;
export function saveTrip(trip) {
  const t = { ...trip, id: trip.id || crypto.randomUUID(), savedAt: new Date().toISOString() };
  data.trips = [t, ...data.trips.filter(x => x.id !== t.id)];
  touch('t', t.id); return t;
}
export function deleteTrip(id) { data.trips = data.trips.filter(t => t.id !== id); touch('t', id); }
export function markTripDone(id) {
  const t = data.trips.find(x => x.id === id); if (!t) return;
  t.doneAt = new Date().toISOString();
  const ids = (t.stops || []).map(s => s.placeId).filter(Boolean);
  ids.forEach(i => { data.visited[i] = t.doneAt; });
  touch('v', ids); touch('t', id);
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

/* ---------- compte en ligne ---------- */

export const hasSeeds = () => (data.seeds || []).length > 0;
export const owner = () => data.owner;
export function setOwner(uid) { data.owner = uid; save(); }
export const profile = () => data.profile;
export function setProfile(p) { data.profile = p; save(); }
/** Nombre d'éléments du carnet de cet appareil. */
export const bookSize = () => ({ wishes: Object.keys(data.wishes).length, visited: Object.keys(data.visited).length, trips: data.trips.length, ratings: Object.keys(data.ratings).length });
/** Vide le carnet de cet appareil (déconnexion) ; les réglages restent. */
export function clearBook() {
  Object.assign(data, { visited: {}, ratings: {}, wishes: {}, trips: [], recents: [], lastRoute: null, m: structuredClone(DEFAULTS.m), owner: null, profile: null });
  save();
}

const tripTime = t => Math.max(Date.parse(t.savedAt) || 1, Date.parse(t.doneAt) || 1);
/**
 * Carnet sous sa forme en ligne : { v, r, w, t }, chaque élément { x: valeur ou null si retiré, m: heure du changement }.
 * Pour les itinéraires (t), x vaut 1 : leur contenu est rangé à part.
 */
export function book() {
  const out = { v: {}, r: {}, w: {}, t: {} };
  const put = (k, obj, when) => {
    for (const [id, x] of Object.entries(obj)) out[k][id] = { x, m: data.m[k][id] || when(x, id) };
    for (const [id, m] of Object.entries(data.m[k])) if (!(id in obj)) out[k][id] = { x: null, m };
  };
  const date = x => Date.parse(x) || 1;
  put('v', data.visited, date); put('w', data.wishes, date); put('r', data.ratings, () => 1);
  const T = Object.fromEntries(data.trips.map(t => [t.id, t]));
  put('t', Object.fromEntries(data.trips.map(t => [t.id, 1])), (_, id) => tripTime(T[id]));
  return out;
}
/** Fusion de deux carnets, élément par élément : le changement le plus récent gagne. */
export function mergeBooks(local, remote) {
  const all = { v: {}, r: {}, w: {}, t: {} }, pull = [], push = [];
  let up = false;   // quelque chose à envoyer en ligne
  for (const k of ['v', 'r', 'w', 't']) {
    const a = local[k], b = remote?.[k] || {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const mine = a[id] && (!b[id] || a[id].m > b[id].m);
      all[k][id] = mine ? a[id] : b[id];
      if (mine) { up = true; if (k === 't') push.push(id); }
      else if (k === 't' && b[id].x && b[id].m !== a[id]?.m) pull.push(id);
    }
  }
  return { all, up, pull, push };
}
/** Applique le carnet fusionné sur cet appareil ; bodies : contenu des itinéraires venus d'ailleurs. Renvoie true si l'affichage change. */
export function applyBook(all, bodies = {}) {
  // Un changement fait pendant l'échange avec la base reste prioritaire.
  const now = book(), before = JSON.stringify([data.visited, data.ratings, data.wishes, data.trips.map(t => [t.id, t.doneAt])]);
  all = mergeBooks(now, all).all;
  const live = k => Object.fromEntries(Object.entries(all[k]).filter(([, e]) => e.x != null).map(([id, e]) => [id, e.x]));
  data.visited = live('v'); data.ratings = live('r'); data.wishes = live('w');
  const T = Object.fromEntries(data.trips.map(t => [t.id, t]));
  data.trips = Object.entries(all.t).filter(([, e]) => e.x).map(([id, e]) => (e.m !== now.t[id]?.m && bodies[id]) || T[id] || bodies[id]).filter(Boolean)
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  for (const k of ['v', 'r', 'w', 't']) data.m[k] = Object.fromEntries(Object.entries(all[k]).map(([id, e]) => [id, e.m]));
  save();
  return before !== JSON.stringify([data.visited, data.ratings, data.wishes, data.trips.map(t => [t.id, t.doneAt])]);
}
export const trip = id => data.trips.find(t => t.id === id);
