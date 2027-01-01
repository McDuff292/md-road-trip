// Les trois calculs de l'app : itinéraire A → B, autour de moi, boucles de plusieurs jours.
import { hav, prepLine, project, pointAt, thin, offsetPoint } from './util.js';
import { activePlaces, interest, nearestCommune, loadCommunes, placeById } from './data.js';
import * as ors from './ors.js';
import * as store from './store.js';

const baseCache = new Map();
const wished = p => store.isWished(p.id);
const WISH = 2;            // un lieu « Envie d'y aller » autorise un détour deux fois plus grand
/** Autres idées d'arrêt : les envies d'abord, puis le meilleur score. */
const wishFirst = l => [...l.filter(x => wished(x.p)), ...l.filter(x => !wished(x.p))];
const ROAD = 1.3;          // km de route par km à vol d'oiseau, sans autoroute (estimation)
const DETOUR_ROAD = 1.3;   // un arrêt à x km de la route rallonge chaque étape voisine d'environ x × 1,3

/** Vitesse moyenne estimée sans autoroute (km/h), corrigée pour une voiture ancienne. */
export const estSpeed = () => 58 / (store.settings().slowFactor || 1);
/** Km de route par km à vol d'oiseau, et vitesse estimée à vol d'oiseau (km/h) : sert au cercle d'Autour de moi. */
export const ROAD_FACTOR = ROAD;
export const crowSpeed = () => estSpeed() / ROAD;

const stopFromPlace = (p, extra = {}) => ({ placeId: p.id, name: p.name, dep: p.dep, lat: p.lat, lon: p.lon, labels: p.labels, ...extra });

async function freeStop(pt, extra = {}) {
  await loadCommunes();
  const c = nearestCommune(pt);
  return { placeId: null, name: c ? c.name : 'Arrêt libre', dep: c ? c.dep : '', lat: c ? c.lat : pt.lat, lon: c ? c.lon : pt.lon, labels: [], free: true, ...extra };
}

const altOf = (x, extra = {}) => ({ placeId: x.p.id, name: x.p.name, dep: x.p.dep, labels: x.p.labels, lat: x.p.lat, lon: x.p.lon, off: x.off, ...extra });

async function baseRoute(A, B) {
  const ck = [A.lat, A.lon, B.lat, B.lon, JSON.stringify(store.settings().avoid)].join('|');
  if (!baseCache.has(ck)) baseCache.set(ck, await ors.route([A, B]));
  return baseCache.get(ck);
}

/** Garde environ un point tous les `step` km, en conservant les indices d'origine. */
function thinIdx(coords, step) {
  const keep = [0];
  let last = { lon: coords[0][0], lat: coords[0][1] };
  for (let i = 1; i < coords.length - 1; i++) {
    const p = { lon: coords[i][0], lat: coords[i][1] };
    if (hav(last, p) >= step) { keep.push(i); last = p; }
  }
  keep.push(coords.length - 1);
  return keep;
}

/** Valeur interpolée d'un tableau `vals` (aligné sur line.cum) à la position `along`. */
function atAlong(line, vals, along) {
  const { cum } = line;
  if (along <= 0) return vals[0];
  if (along >= line.total) return vals[vals.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < along) lo = m; else hi = m; }
  const f = (along - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return vals[lo] + (vals[hi] - vals[lo]) * f;
}

/** Répartit n arrêts entre des tronçons proportionnellement à leur longueur (plus forts restes). */
function share(n, lengths) {
  const tot = lengths.reduce((a, b) => a + b, 0) || 1;
  const raw = lengths.map(l => n * l / tot), out = raw.map(Math.floor);
  let left = n - out.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}

/** Route directe A → étapes imposées → B (gardée en mémoire). */
async function mainBase(A, vias, B) {
  const pts = [A, ...vias, B], s = store.settings();
  const ck = [...pts.map(p => p.lat + ',' + p.lon), JSON.stringify(s.avoid), s.slowFactor].join('|');
  if (!baseCache.has(ck)) baseCache.set(ck, await ors.route(pts, { times: true }));
  return baseCache.get(ck);
}

/** Part du tracé `a` qui suit le tracé `b` (à moins d'1 km), et point de `a` le plus loin de `b`. */
function compare(a, b) {
  const la = prepLine(thin(a.coords, Math.max(0.5, a.km / 150))), lb = prepLine(thin(b.coords, Math.max(0.3, b.km / 300)));
  let near = 0, far = { off: -1 };
  for (const p of la.pts) { const { off } = project(lb, p); if (off < 1) near++; if (off > far.off) far = { off, p }; }
  return { shared: near / la.pts.length, far };
}

/**
 * Enlève d'un tracé les allers-retours sur la même route (on quitte la route, puis on revient par le même chemin).
 * keep : lieux imposés, qu'on ne retire jamais. Renvoie le tracé nettoyé, avec cut = true si on a coupé.
 */
export function dropSpurs(r, keep = []) {
  const STEP = 0.1, TOL = 0.07, RUN = 8;   // échantillons tous les 100 m ; même route reprise sur au moins 800 m
  for (let round = 0; round < 6; round++) {
    const line = prepLine(r.coords), S = [], grid = new Map(), cl = Math.cos(line.pts[0].lat * Math.PI / 180);
    for (let d = 0, k = 0; d <= line.total; d += STEP) {
      while (k < line.cum.length - 2 && line.cum[k + 1] < d) k++;
      const a = line.pts[k], b = line.pts[k + 1], t = (d - line.cum[k]) / ((line.cum[k + 1] - line.cum[k]) || 1);
      S.push({ x: (a.lon + (b.lon - a.lon) * t) * 111.32 * cl, y: (a.lat + (b.lat - a.lat) * t) * 110.57, lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t, k });
    }
    const near = (p, q) => p && q && Math.hypot(p.x - q.x, p.y - q.y) < TOL;
    const cell = (p, dx = 0, dy = 0) => (Math.round(p.x / STEP) + dx) + '|' + (Math.round(p.y / STEP) + dy);
    S.forEach((p, i) => { const c = cell(p); if (!grid.has(c)) grid.set(c, []); grid.get(c).push(i); });
    let hit = null;
    for (let i = 0; i < S.length && !hit; i++) {
      const js = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of grid.get(cell(S[i], dx, dy)) || []) if (j > i + 2 * RUN && near(S[i], S[j])) js.push(j);
      for (const j0 of js.sort((a, b) => b - a)) {
        let j = j0, ok = true;
        for (let s = 1; s <= RUN && ok; s++) { const n = [j - 1, j - 2, j].find(m => near(S[i + s], S[m])); if (n == null) ok = false; else j = n; }
        if (ok && j0 - j >= RUN / 2 && !keep.some(q => S.slice(i, j0).some(p => hav(p, q) < 1.5))) { hit = [i, j0]; break; }
      }
    }
    if (!hit) break;
    const ki = S[hit[0]].k, kj = S[hit[1]].k + 1, ratio = r.km / (line.total || 1);
    const dKm = (line.cum[kj] - line.cum[ki]) * ratio, dH = r.vtime ? r.vtime[kj] - r.vtime[ki] : r.hours * dKm / r.km;
    let acc = 0, li = r.legs.findIndex(l => (acc += l.km) > line.cum[ki] * ratio); if (li < 0) li = r.legs.length - 1;
    r = { ...r, cut: true, km: r.km - dKm, hours: r.hours - dH,
      coords: [...r.coords.slice(0, ki + 1), ...r.coords.slice(kj)],
      vtime: r.vtime && Float64Array.from([...r.vtime.slice(0, ki + 1), ...[...r.vtime.slice(kj)].map(t => t - dH)]),
      legs: r.legs.map((l, i) => i === li ? { km: l.km - dKm, hours: l.hours - dH } : l) };
  }
  return r;
}

/**
 * Routes possibles pour un trajet : la principale, puis jusqu'à deux autres. Un détour n'a d'intérêt que s'il mène à une
 * visite : chaque autre route a donc son propre arrêt, un lieu labellisé que les autres routes n'ont pas, à la place
 * (ou en plus) d'un arrêt de la route principale.
 * trip : itinéraire principal déjà découpé. Renvoie { routes, trips } ; routes[i] = { coords, vtime, km, hours, legs, own },
 * own = { lat, lon, name, placeId, at } (at : rang parmi les étapes imposées) ou null pour la principale.
 */
export async function altRoutes({ A, B, vias = [], trip }) {
  const v = vias.filter(Boolean), pts = [A, ...v, B], main = await mainBase(A, v, B), o = trip.opts;
  const routes = [{ ...main, own: null }], trips = [trip];
  if (o.mode === 'n' && Math.round(o.value) < 1) return { routes, trips, error: null };   // trajet voulu sans arrêt
  const line = prepLine(thin(main.coords, Math.max(0.3, main.km / 400))), ratio = main.km / (line.total || 1);
  // Arrêt à remplacer : le plus proche du milieu du trajet ; sans arrêt, le milieu de l'étape la plus longue.
  const ends = [0]; main.legs.forEach((l, i) => ends.push(i === main.legs.length - 1 ? line.total : Math.min(line.total, (ends[i] + l.km / ratio))));
  const mids = trip.stops.filter(x => !x.forced).map(x => project(line, x).along).sort((a, b) => Math.abs(a - line.total / 2) - Math.abs(b - line.total / 2));
  const long = main.legs.reduce((b, l, i) => l.km > main.legs[b].km ? i : b, 0);
  const goal = mids[0] ?? (ends[long] + ends[long + 1]) / 2;
  const li = Math.max(0, Math.min(main.legs.length - 1, ends.findIndex((e, i) => i > 0 && goal <= e) - 1));
  const P = pts[li], Q = pts[li + 1], d = hav(P, Q);
  if (d < 3) return { routes, trips, error: null };

  const minOff = Math.max(4, Math.min(40, d * 0.1)), taken = new Set(trip.stops.map(x => x.placeId));
  const cands = activePlaces().filter(p => !taken.has(p.id) && !pts.some(q => hav(q, p) < 5) && !trip.stops.some(q => hav(q, p) < 5))
    .map(p => ({ p, ...project(line, p), extra: (hav(P, p) + hav(p, Q)) / d - 1 }))
    .filter(x => x.off >= minOff && x.extra < 0.6 && x.along > ends[li] && x.along < ends[li + 1])
    .map(x => {
      const a = pointAt(line, Math.max(0, x.along - 1)), b = pointAt(line, Math.min(line.total, x.along + 1));
      return { ...x, side: Math.sign((b.lon - a.lon) * (x.p.lat - a.lat) - (b.lat - a.lat) * (x.p.lon - a.lon)) || 1,
        score: interest(x.p) - x.extra * 80 - Math.abs(x.along - goal) / line.total * 90 };
    }).sort((a, b) => b.score - a.score);

  let error = null;
  const tried = [];
  for (let n = 0; n < 6 && routes.length < 3; n++) {
    const free = cands.filter(x => !tried.some(t => hav(t.p, x.p) < Math.max(5, d * 0.08)));
    // Un côté de la route, puis l'autre si possible.
    const c = (routes.length === 2 && free.find(x => x.side !== routes[1].side)) || free[0];
    if (!c) break;
    tried.push(c);
    const own = { placeId: c.p.id, name: c.p.name, dep: c.p.dep, lat: c.p.lat, lon: c.p.lon, at: li, off: c.off };
    try {
      const r = { ...dropSpurs(await ors.route([...pts.slice(0, li + 1), own, ...pts.slice(li + 1)], { times: true }), [...v, own]), own, side: c.side };
      if (r.hours > main.hours * 1.6 + 0.15 || routes.some(x => compare(r, x).shared > 0.75)) continue;
      const t = await planRoute({ A, B, vias: v, mode: o.mode, value: o.value, base: r });
      if (o.mode !== 'n' && t.worst > Math.max(1.2, trip.worst * 1.05)) continue;   // étape trop longue pour la cible choisie
      routes.push(r); trips.push(t); error = null;
    } catch (e) { error = e; if (/Quota|Clé/.test(e.message)) break; }
  }
  return { routes, trips, error };
}

/**
 * Itinéraire A → B découpé en étapes, avec d'éventuelles étapes imposées (vias).
 * opts: { A, B, vias: [], mode: 'n'|'km'|'h', value }
 * Un seul critère compte : le nombre d'arrêts, OU la distance, OU la durée entre deux arrêts.
 * overrides: { indexArrêt: placeId } choisis par l'utilisateur.
 */
export async function planRoute(opts, overrides = {}) {
  const { A, B } = opts;
  const asked = (opts.vias || []).filter(Boolean), own = opts.base?.own, vias = asked.slice();
  if (own) vias.splice(own.at, 0, { ...own, own: true });            // l'arrêt propre à une autre route se place comme une étape imposée
  const base = opts.base || await mainBase(A, vias, B);   // opts.base : route alternative choisie par l'utilisateur

  const keep = thinIdx(base.coords, 0.3);
  const line = prepLine(keep.map(i => base.coords[i]));
  const ratio = base.km / (line.total || 1);                         // km de route par km de tracé
  const times = keep.map(i => base.vtime ? base.vtime[i] : 0);
  if (!base.vtime) for (let i = 0; i < times.length; i++) times[i] = line.cum[i] / line.total * base.hours;
  const kmh = base.km / base.hours;
  const detour = store.settings().detourKm || 20;
  const reach = p => wished(p) ? detour * WISH : detour;
  const slowKmh = 45 / (store.settings().slowFactor || 1);           // vitesse sur les routes qui mènent aux villages

  // Mesure d'une étape entre deux positions du trajet : km ou heures, détours compris.
  const measure = opts.mode === 'h'
    ? (a, b, f) => f * ((atAlong(line, times, b.along) - atAlong(line, times, a.along)) + DETOUR_ROAD * ((a.off || 0) + (b.off || 0)) / slowKmh)
    : (a, b, f) => f * ((b.along - a.along) * ratio + DETOUR_ROAD * ((a.off || 0) + (b.off || 0)));

  // Lieux labellisés proches du trajet, projetés sur la route.
  const lats = line.pts.map(p => p.lat), lons = line.pts.map(p => p.lon);
  const pad = detour * WISH / 70 + 0.1;
  const box = [Math.min(...lats) - pad, Math.max(...lats) + pad, Math.min(...lons) - pad * 1.5, Math.max(...lons) + pad * 1.5];
  const viaIds = new Set(vias.map(v => v.placeId).filter(Boolean));
  const cands = activePlaces()
    .filter(p => !viaIds.has(p.id) && p.lat > box[0] && p.lat < box[1] && p.lon > box[2] && p.lon < box[3])
    .map(p => ({ p, ...project(line, p) }))
    .filter(x => x.off <= reach(x.p) * (wished(x.p) ? 1 : 1.8));

  // Limites des tronçons : départ, chaque étape imposée, arrivée.
  const bounds = [0];
  let accKm = 0;
  base.legs.forEach((l, i) => { accKm += l.km; bounds.push(i === base.legs.length - 1 ? line.total : Math.min(line.total, accKm / ratio)); });

  const T = opts.mode === 'h' ? opts.value : opts.mode === 'km' ? opts.value : null;
  if (T != null && !(opts.mode === 'h' ? T >= 0.25 : T >= 5)) throw new ors.OrsError('Étape trop courte.');

  const plan = async f => {
    const stops = [], used = new Set();
    let idx = 0;
    const nPer = opts.mode === 'n' ? share(Math.max(0, Math.min(48 - vias.length, Math.round(opts.value) - (own ? 1 : 0))), bounds.slice(1).map((b, i) => b - bounds[i])) : null;
    for (let s = 0; s < bounds.length - 1; s++) {
      const s0 = bounds[s], s1 = bounds[s + 1];
      if (opts.mode === 'n') {
        const n = nPer[s], step = (s1 - s0) / (n + 1);
        let prev = { along: s0, off: 0 };
        for (let j = 0; j < n; j++, idx++) {
          const t = s0 + step * (j + 1);
          const pool = cands.filter(x => !used.has(x.p.id) && x.along > prev.along + step * 0.3 && x.along > t - step * 0.45 && x.along < Math.min(s1, t + step * 0.45))
            .map(x => ({ ...x, score: Math.abs(x.along - t) / step * 40 + x.off * (wished(x.p) ? 0.5 : 1.2) - interest(x.p) }))
            .sort((a, b) => a.score - b.score);
          let pick = overrides[idx] ? (pool.find(x => x.p.id === overrides[idx]) || cands.find(x => x.p.id === overrides[idx])) : null;
          if (!pick) pick = pool.find(x => x.off <= reach(x.p)) || null;
          const alts = wishFirst(pool.filter(x => x !== pick)).slice(0, 5).map(x => altOf(x));
          if (pick) { used.add(pick.p.id); stops.push(stopFromPlace(pick.p, { off: pick.off, alts })); prev = pick; }
          else { stops.push(await freeStop(pointAt(line, t), { off: 0, alts })); prev = { along: t, off: 0 }; }
        }
      } else {
        // On ne dépasse pas la cible : il reste k étapes, chacune au plus ≈ cible + 10 %.
        let cur = { along: s0, off: 0 }, guard = 0;
        const end = { along: s1, off: 0 };
        while (guard++ < 60) {
          const rest = measure(cur, end, f);
          const k = Math.ceil(rest / (T * 1.1) - 0.02);
          if (k <= 1) break;
          const Tk = rest / k;
          const scored = cands.filter(x => !used.has(x.p.id) && x.along > cur.along && x.along < s1)
            .map(x => ({ ...x, leg: measure(cur, x, f) }))
            .filter(x => x.leg > Tk * 0.6 && x.leg < Tk * 1.25)
            .map(x => ({ ...x, score: Math.abs(x.leg - Tk) / Tk * 70 + Math.max(0, x.leg - T) / T * 120 + x.off * (wished(x.p) ? 0.3 : 0.8) - interest(x.p) }))
            .sort((a, b) => a.score - b.score);
          let pick = overrides[idx] ? (scored.find(x => x.p.id === overrides[idx]) || cands.find(x => x.p.id === overrides[idx])) : null;
          if (!pick) pick = scored.find(x => x.off <= reach(x.p) && x.leg >= Tk * 0.8 && x.leg <= Math.min(Tk * 1.12, T * 1.12)) || null;
          const alts = wishFirst(scored.filter(x => x !== pick)).slice(0, 5).map(x => altOf(x, opts.mode === 'h' ? { legH: x.leg } : { legKm: x.leg }));
          if (pick) { used.add(pick.p.id); stops.push(stopFromPlace(pick.p, { off: pick.off, alts })); cur = pick; }
          else {
            // Pas de village au bon endroit : arrêt libre au point qui donne exactement la bonne étape.
            let lo = cur.along, hi = s1;
            for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (measure(cur, { along: m, off: 0 }, f) < Tk) lo = m; else hi = m; }
            stops.push(await freeStop(pointAt(line, lo), { off: 0, alts }));
            cur = { along: lo, off: 0 };
          }
          idx++;
        }
      }
      if (s < vias.length) {
        const v = vias[s], pl = v.placeId ? placeById(v.placeId) : null;
        stops.push({ placeId: pl ? pl.id : null, name: v.name, dep: v.dep || pl?.dep || '', lat: v.lat, lon: v.lon, labels: pl ? pl.labels : [], ...(v.own ? { own: true, off: v.off } : { forced: true, off: 0 }), alts: [] });
        idx++;
      }
    }
    return stops;
  };

  // Premier découpage, puis un recalage si les vraies étapes s'écartent trop de la cible.
  let f = 1, best = null;
  for (let pass = 0; pass < (T != null ? 3 : 1); pass++) {
    const stops = await plan(f);
    let final;
    if (opts.base && stops.length === vias.length) final = opts.base;   // rien à ajouter : la route choisie telle quelle
    else final = await ors.route([A, ...stops, B]);
    const vals = final.legs.map(l => opts.mode === 'h' ? l.hours : l.km);
    const worst = T != null ? Math.max(...vals) / T : 1;
    const cand = { kind: 'route', A, B, vias: asked, stops, legs: final.legs, coords: final.coords, km: final.km, hours: final.hours, kmh, worst,
      opts: { ...opts, base: undefined } };
    if (!best || worst < best.worst) best = cand;
    if (T == null || worst <= 1.15) break;
    // Rapport réel / estimé sur l'ensemble du trajet : on corrige les estimations et on recommence.
    let est = 0, prev = { along: 0, off: 0 };
    for (const st of stops) { const pr = project(line, st); est += measure(prev, { along: pr.along, off: st.forced || st.own ? 0 : (st.off || 0) }, 1); prev = { along: pr.along, off: st.forced || st.own ? 0 : (st.off || 0) }; }
    est += measure(prev, { along: line.total, off: 0 }, 1);
    const real = vals.reduce((a, b) => a + b, 0);
    const nf = Math.max(f, real / est) * (worst > 1.3 ? 1.08 : 1.03);
    if (Math.abs(nf - f) < 0.01) break;
    f = nf;
  }
  return best;
}

/** Lieux à faire dans la journée autour d'un point : durée et distance maximales. */
export async function aroundMe(pos, maxHours, maxKm) {
  const reach = Math.min(maxHours * 80, maxKm || Infinity);
  const near = activePlaces().map(p => ({ p, d: hav(pos, p) })).filter(x => x.d <= reach).sort((a, b) => wished(b.p) - wished(a.p) || a.d - b.d).slice(0, 90);
  let estimated = false, res;
  if (store.settings().orsKey && near.length) {
    try { res = await ors.matrix(pos, near.map(x => x.p)); }
    catch (e) { if (!(e instanceof ors.OrsError)) throw e; estimated = e.message; }
  } else if (!store.settings().orsKey) estimated = true;
  if (!res) res = near.map(x => ({ km: x.d * ROAD, hours: x.d * ROAD / estSpeed() }));
  const items = near.map((x, i) => ({ place: x.p, km: res[i].km, hours: res[i].hours, interest: interest(x.p) }))
    .filter(x => x.hours != null && x.hours <= maxHours && (!maxKm || x.km <= maxKm));
  // Rayon du cercle après calcul : jusqu'au lieu gardé le plus éloigné (petite marge pour que son rond reste dedans).
  const far = items.reduce((m, x) => Math.max(m, hav(pos, x.place)), 0);
  return { items, estimated, zoneKm: items.length ? far * 1.06 + 4 : null };
}

/* ---------- boucles ---------- */

const DIRS = ['le nord', 'le nord-est', "l'est", 'le sud-est', 'le sud', 'le sud-ouest', "l'ouest", 'le nord-ouest'];

/**
 * Chemin de référence partant de `home` : boucle (cercle) ou aller-retour (ellipse allongée),
 * vers la direction `bearing`, de longueur totale `L` km à vol d'oiseau.
 */
function shapePath(home, bearing, L, flat) {
  const N = 240, rad = Math.PI / 180;
  const unit = a => {
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const t = Math.PI + 2 * Math.PI * i / N;            // part du point le plus proche de home
      const x = a + a * Math.cos(t), y = a * flat * Math.sin(t);   // x : vers la direction, y : sur le côté
      pts.push([x, y]);
    }
    return pts;
  };
  const len = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  const a = L / len(unit(1));
  return unit(a).map(([x, y]) => {
    const d = Math.hypot(x, y);
    if (d < 1e-6) return { ...home };
    return offsetPoint(home, d, bearing + Math.atan2(y, x) / rad);
  });
}

/**
 * Propositions de boucles et d'aller-retour.
 * dayKm : distance de route prévue pour chaque jour (ex. [80, 220, 220] pour un week-end).
 */
export async function proposeLoops({ home, dayKm, spacingKm, dayNames, weekend = false }) {
  await loadCommunes();
  const detour = (store.settings().detourKm || 20) * 1.5;
  const total = dayKm.reduce((a, b) => a + b, 0);
  const L = total / ROAD;
  const pool = activePlaces();

  // Positions des arrêts le long du chemin (km à vol d'oiseau), avec les nuits.
  const marks = [];
  let acc = 0;
  dayKm.forEach((km, d) => {
    const m = Math.max(1, Math.round(km / spacingKm));
    for (let j = 1; j <= m; j++) marks.push({ at: (acc + km * j / m) / ROAD, night: j === m && d < dayKm.length - 1, day: d });
    acc += km;
  });
  marks.pop();                                             // la fin du dernier jour, c'est la maison

  const all = [];
  for (const [shape, flat] of [['boucle', 1], ['aller-retour', 0.28]]) {
    for (let k = 0; k < 8; k++) {
      const bearing = k * 45;
      const path = shapePath(home, bearing, L, flat);
      const line = prepLine(path.map(p => [p.lon, p.lat]));
      const used = new Set();
      let free = 0;
      const stops = [];
      for (const mk of marks) {
        const target = pointAt(line, mk.at * line.total / L);
        const cand = pool.filter(p => !used.has(p.id)).map(p => ({ p, d: hav(target, p) }))
          .filter(x => x.d <= detour * (wished(x.p) ? WISH : 1)).map(x => ({ ...x, s: x.d * (wished(x.p) ? 0.5 : 1.2) - interest(x.p) })).sort((a, b) => a.s - b.s);
        const extra = { night: mk.night, day: mk.day, nightName: mk.night ? dayNames?.[mk.day] : null };
        if (cand[0]) {
          used.add(cand[0].p.id);
          stops.push(stopFromPlace(cand[0].p, { ...extra, off: cand[0].d, alts: wishFirst(cand.slice(1)).slice(0, 5).map(x => ({ placeId: x.p.id, name: x.p.name, dep: x.p.dep, labels: x.p.labels, lat: x.p.lat, lon: x.p.lon, off: x.d })) }));
        } else {
          free++;
          const nc = nearestCommune(target);
          stops.push({ placeId: null, name: nc?.name || 'Arrêt libre', dep: nc?.dep || '', lat: nc?.lat ?? target.lat, lon: nc?.lon ?? target.lon, labels: [], free: true, alts: [], ...extra });
        }
      }
      if (free / Math.max(1, stops.length) > 0.4) continue;   // mer, frontière, zone vide de labels
      const pts = [home, ...stops, home];
      let est = 0; for (let i = 0; i < pts.length - 1; i++) est += hav(pts[i], pts[i + 1]) * ROAD;
      const score = stops.reduce((s, x) => s + (x.placeId ? 10 + 4 * x.labels.length : -14), 0) - Math.abs(est - total) / total * 30;
      all.push({ kind: 'loop', shape, bearing, dir: DIRS[k], title: `${weekend ? 'Week-end' : `${dayKm.length} jours`} autour de ${home.me ? 'ma position' : home.name} · ${shape === 'boucle' ? 'boucle' : 'aller-retour'} vers ${DIRS[k]}`, short: `${shape === 'boucle' ? 'Boucle' : 'Aller-retour'} vers ${DIRS[k]}`, weekend, home, dayKm, dayNames, spacingKm, days: dayKm.length, stops, estKm: est, score, free });
    }
  }
  // Deux boucles et deux aller-retour, dans des directions bien différentes.
  const pick = [];
  const far = (p, q) => Math.min(Math.abs(p.bearing - q.bearing), 360 - Math.abs(p.bearing - q.bearing)) >= 90;
  for (const shape of ['boucle', 'aller-retour']) {
    all.filter(p => p.shape === shape).sort((a, b) => b.score - a.score)
      .forEach(p => { if (pick.filter(q => q.shape === shape).length < 2 && pick.every(q => q.shape !== shape || far(p, q))) pick.push(p); });
  }
  all.sort((a, b) => b.score - a.score).forEach(p => { if (pick.length < 4 && !pick.includes(p) && pick.every(q => q.bearing !== p.bearing || q.shape !== p.shape)) pick.push(p); });
  return pick.slice(0, 4);
}

/** Trajet exact d'une boucle (ou de tout itinéraire déjà découpé). */
export async function exactTrip(p) {
  const A = p.A || p.home, B = p.B || p.home;
  const r = await ors.route([A, ...p.stops, B]);
  return { ...p, A, B, legs: r.legs, coords: r.coords, km: r.km, hours: r.hours, exact: true };
}
