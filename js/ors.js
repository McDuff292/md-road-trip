// Appels à OpenRouteService (itinéraires, matrice de temps, recherche d'adresses).
// Doc : https://giscience.github.io/openrouteservice/api-reference/
// Depuis le 24/11/2026, api.openrouteservice.org est fermé : tout passe par api.heigit.org.
import * as store from './store.js';

const BASE = 'https://api.heigit.org/openrouteservice';
const GEOCODE = 'https://api.heigit.org/pelias/v1';

export class OrsError extends Error {}

function key() {
  const k = store.settings().orsKey?.replace(/\s+/g, '').replace(/^["']|["']$/g, '');
  if (!k) throw new OrsError('Ajoutez votre clé OpenRouteService dans les réglages pour calculer de vrais itinéraires.');
  return k;
}

async function call(path, body, method = 'POST') {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { 'Authorization': key(), 'Content-Type': 'application/json', 'Accept': 'application/json, application/geo+json' },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    if (e instanceof OrsError) throw e;
    throw new OrsError(await diagnose());
  }
  if (res.ok) return res.json();
  let msg = '';
  try { const j = await res.json(); msg = j?.error?.message || j?.error || ''; } catch {}
  if (res.status === 401 || res.status === 403) throw new OrsError('Clé OpenRouteService refusée. Vérifiez-la dans les réglages.');
  if (res.status === 429) throw new OrsError('Quota OpenRouteService atteint (40 calculs par minute, 2 000 par jour). Réessayez dans un moment.');
  if (res.status === 404 || /routable point/i.test(msg)) throw new OrsError("Un des points est trop loin d'une route. Choisissez un lieu un peu différent.");
  throw new OrsError(`OpenRouteService a renvoyé une erreur (${res.status}) ${msg ? ': ' + msg : ''}`);
}

/**
 * La requête complète a échoué sans réponse lisible. On refait une requête toute simple
 * (GET avec la clé dans l'adresse) pour savoir si c'est le réseau, la clé ou le navigateur.
 */
async function diagnose() {
  if (!navigator.onLine) return 'Pas de réseau sur cet appareil.';
  let r;
  try {
    r = await fetch(`${BASE}/v2/directions/driving-car?api_key=${encodeURIComponent(key())}&start=2.3522,48.8566&end=2.2945,48.8584`);
  } catch {
    return "OpenRouteService est injoignable depuis ce navigateur. Un bloqueur de pub, un VPN ou le relais privé iCloud peut bloquer api.heigit.org : essayez de le désactiver pour ce site.";
  }
  if (r.ok) return "OpenRouteService répond, mais ce navigateur a bloqué la requête complète. Essayez sans bloqueur de contenu, ou dans un autre navigateur.";
  if (r.status === 401 || r.status === 403) return `Clé refusée par OpenRouteService (erreur ${r.status}). Vérifiez qu'elle est copiée en entier ; une clé toute neuve peut mettre quelques minutes à s'activer.`;
  if (r.status === 429) return 'Quota OpenRouteService atteint. Réessayez dans un moment.';
  return `OpenRouteService a répondu avec l'erreur ${r.status}.`;
}

function avoidList(a = store.settings().avoid) {
  return Object.entries({ highways: a.highways, tollways: a.tollways, ferries: a.ferries }).filter(([, v]) => v).map(([k]) => k);
}

/** Corps de requête commun aux itinéraires. */
function routeBody(points, times, av) {
  const avoid = avoidList(av);
  return {
    coordinates: points.map(p => [+p.lon.toFixed(5), +p.lat.toFixed(5)]),
    instructions: times || points.length > 2,   // sans instructions, ORS ne donne pas le détail des étapes
    radiuses: points.map(() => 5000),
    ...(avoid.length ? { options: { avoid_features: avoid } } : {})
  };
}

/** Réponse ORS -> tracé, durées (corrigées pour une vieille voiture) et étapes. */
function parseRoute(f, points, times) {
  const slow = store.settings().slowFactor || 1;
  const segs = f.properties.segments || [];
  const coords = f.geometry.coordinates;
  // Heure de passage (h, depuis le départ) à chaque point du tracé, d'après la durée de chaque instruction.
  let vtime = null;
  if (times) {
    vtime = new Float64Array(coords.length);
    let t = 0;
    for (const sg of segs) for (const st of sg.steps || []) {
      const [a, b] = st.way_points, d = st.duration / 3600 * slow;
      for (let k = a + 1; k <= b; k++) vtime[k] = t + d * (k - a) / Math.max(1, b - a);
      t += d;
    }
  }
  // Un point de passage (pass) guide le tracé sans être un arrêt : ses deux moitiés ne font qu'une étape.
  const legs = [];
  segs.forEach((s, i) => {
    const l = { km: s.distance / 1000, hours: s.duration / 3600 * slow };
    if (i > 0 && points[i]?.pass) { const p = legs[legs.length - 1]; p.km += l.km; p.hours += l.hours; } else legs.push(l);
  });
  if (!legs.length) legs.push({ km: f.properties.summary.distance / 1000, hours: f.properties.summary.duration / 3600 * slow });   // trajet direct : une seule étape
  return { coords, vtime, km: f.properties.summary.distance / 1000, hours: f.properties.summary.duration / 3600 * slow, legs };
}

/**
 * Itinéraire voiture passant par `points` ({lat, lon}), dans l'ordre.
 * avoid : options d'évitement ; par défaut, celles des réglages.
 * Renvoie { coords: [[lon,lat]...], km, hours, legs: [{km, hours}] }, durées corrigées pour une vieille voiture.
 */
export async function route(points, { times = false, avoid } = {}) {
  if (points.length > 50) throw new OrsError('OpenRouteService accepte 50 points au maximum par itinéraire.');
  const j = await call('/v2/directions/driving-car/geojson', routeBody(points, times, avoid));
  const f = j.features?.[0];
  if (!f) throw new OrsError('Aucun itinéraire trouvé.');
  return parseRoute(f, points, times);
}

/** Jusqu'à 3 routes différentes entre deux points (limite d'ORS : 100 km). La première est la plus rapide. */
export async function alternatives(A, B) {
  const body = { ...routeBody([A, B], true), alternative_routes: { target_count: 3, share_factor: 0.6, weight_factor: 1.7 } };
  const j = await call('/v2/directions/driving-car/geojson', body);
  return (j.features || []).map(f => parseRoute(f, [A, B], true));
}

/** Durées et distances depuis `from` vers chaque point de `to` (max. 3 499). */
export async function matrix(from, to) {
  const locs = [from, ...to].map(p => [+p.lon.toFixed(5), +p.lat.toFixed(5)]);
  const j = await call('/v2/matrix/driving-car', {
    locations: locs, sources: [0], destinations: to.map((_, i) => i + 1), metrics: ['distance', 'duration']
  });
  const slow = store.settings().slowFactor || 1;
  return to.map((_, i) => ({
    km: j.distances?.[0]?.[i] != null ? j.distances[0][i] / 1000 : null,
    hours: j.durations?.[0]?.[i] != null ? j.durations[0][i] / 3600 * slow : null
  }));
}

/** Suggestions d'adresses et de lieux en France. */
export async function geocode(text, focus) {
  const p = new URLSearchParams({ api_key: key(), text, 'boundary.country': 'FR', size: '6', lang: 'fr' });
  if (focus) { p.set('focus.point.lat', focus.lat); p.set('focus.point.lon', focus.lon); }
  let res;
  try { res = await fetch(`${GEOCODE}/autocomplete?${p}`); } catch { throw new OrsError('Recherche impossible sans réseau.'); }
  if (!res.ok) throw new OrsError('Recherche d\'adresse refusée par OpenRouteService.');
  const j = await res.json();
  return (j.features || []).map(f => ({
    name: f.properties.name,
    detail: [f.properties.locality !== f.properties.name ? f.properties.locality : '', f.properties.region].filter(Boolean).join(', '),
    lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]
  }));
}
