// Les trois calculs de l'app : itinéraire A → B, autour de moi, boucles de plusieurs jours.
import { hav, prepLine, project, pointAt, thin, offsetPoint } from './util.js';
import { activePlaces, interest, nearestCommune, loadCommunes } from './data.js';
import * as ors from './ors.js';
import * as store from './store.js';

const baseCache = new Map();
const ROAD = 1.3;          // km de route par km à vol d'oiseau, sans autoroute (estimation)
const DETOUR_ROAD = 1.3;   // un arrêt à x km de la route rallonge chaque étape voisine d'environ x × 1,3

/** Vitesse moyenne estimée sans autoroute (km/h), corrigée pour une voiture ancienne. */
export const estSpeed = () => 58 / (store.settings().slowFactor || 1);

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

/**
 * Itinéraire A → B découpé en étapes.
 * opts: { A, B, mode: 'n'|'km'|'h', value }
 * overrides: { indexArrêt: placeId } choisis par l'utilisateur.
 */
export async function planRoute(opts, overrides = {}) {
  const { A, B } = opts;
  const base = await baseRoute(A, B);
  const line = prepLine(thin(base.coords, 0.3));
  const ratio = base.km / (line.total || 1);            // km de route par km de géométrie
  const kmh = base.km / base.hours;                       // vitesse moyenne réelle de ce trajet
  const detour = store.settings().detourKm || 20;

  // Lieux labellisés proches du trajet, projetés sur la route.
  const lats = line.pts.map(p => p.lat), lons = line.pts.map(p => p.lon);
  const pad = detour / 70 + 0.1;
  const box = [Math.min(...lats) - pad, Math.max(...lats) + pad, Math.min(...lons) - pad * 1.5, Math.max(...lons) + pad * 1.5];
  const cands = activePlaces()
    .filter(p => p.lat > box[0] && p.lat < box[1] && p.lon > box[2] && p.lon < box[3])
    .map(p => ({ p, ...project(line, p) }))
    .filter(x => x.off <= detour * 1.8);

  // Longueur de route estimée entre deux points du trajet (avec les détours pour rejoindre les arrêts).
  const legKm = (a, b) => (b.along - a.along) * ratio + DETOUR_ROAD * ((a.off || 0) + (b.off || 0));
  const end = { along: line.total, off: 0 };
  const stops = [], used = new Set();

  if (opts.mode === 'n') {
    // Nombre d'arrêts imposé : exactement n arrêts, répartis régulièrement.
    const n = Math.max(0, Math.min(48, Math.round(opts.value)));
    const step = line.total / (n + 1);
    let prev = { along: 0, off: 0 };
    for (let i = 0; i < n; i++) {
      const t = step * (i + 1);
      const pool = cands.filter(x => !used.has(x.p.id) && x.along > prev.along + step * 0.3 && x.along > t - step * 0.45 && x.along < t + step * 0.45)
        .map(x => ({ ...x, score: Math.abs(x.along - t) / step * 40 + x.off * 1.2 - interest(x.p) }))
        .sort((a, b) => a.score - b.score);
      let pick = overrides[i] ? (pool.find(x => x.p.id === overrides[i]) || cands.find(x => x.p.id === overrides[i])) : null;
      if (!pick) pick = pool.find(x => x.off <= detour) || null;
      const alts = pool.filter(x => x !== pick).slice(0, 5).map(x => altOf(x));
      if (pick) { used.add(pick.p.id); stops.push(stopFromPlace(pick.p, { off: pick.off, alts })); prev = pick; }
      else { stops.push(await freeStop(pointAt(line, t), { off: 0, alts })); prev = { along: t, off: 0 }; }
    }
  } else {
    // Distance ou durée cible : à chaque arrêt, on rééquilibre la cible sur ce qui reste à parcourir.
    const target = opts.mode === 'h' ? opts.value * kmh : opts.value;
    if (!(target >= 5)) throw new ors.OrsError('Étape trop courte.');
    let cur = { along: 0, off: 0 }, guard = 0;
    while (guard++ < 60) {
      const rest = legKm(cur, end);
      const k = Math.round(rest / target);
      if (k <= 1) break;                                   // il reste environ une étape : on file à l'arrivée
      const T = rest / k, i = stops.length;
      const scored = cands.filter(x => !used.has(x.p.id) && x.along > cur.along)
        .map(x => ({ ...x, leg: legKm(cur, x) }))
        .filter(x => x.leg > T * 0.55 && x.leg < T * 1.35)
        .map(x => ({ ...x, score: Math.abs(x.leg - T) / T * 60 + x.off * 0.8 - interest(x.p) }))
        .sort((a, b) => a.score - b.score);
      let pick = overrides[i] ? (scored.find(x => x.p.id === overrides[i]) || cands.find(x => x.p.id === overrides[i])) : null;
      if (!pick) pick = scored.find(x => x.off <= detour && x.leg >= T * 0.82 && x.leg <= T * 1.15) || null;
      const alts = scored.filter(x => x !== pick).slice(0, 5).map(x => altOf(x, { legKm: x.leg }));
      if (pick) { used.add(pick.p.id); stops.push(stopFromPlace(pick.p, { off: pick.off, alts })); cur = pick; }
      else {
        const along = cur.along + (T - DETOUR_ROAD * (cur.off || 0)) / ratio;
        stops.push(await freeStop(pointAt(line, along), { off: 0, alts }));
        cur = { along, off: 0 };
      }
    }
  }

  const final = await ors.route([A, ...stops, B]);
  return { kind: 'route', A, B, stops, legs: final.legs, coords: final.coords, km: final.km, hours: final.hours, kmh, opts };
}

/** Lieux à faire dans la journée autour d'un point : durée et distance maximales. */
export async function aroundMe(pos, maxHours, maxKm) {
  const reach = Math.min(maxHours * 80, maxKm || Infinity);
  const near = activePlaces().map(p => ({ p, d: hav(pos, p) })).filter(x => x.d <= reach).sort((a, b) => a.d - b.d).slice(0, 90);
  let estimated = false, res;
  if (store.settings().orsKey && near.length) {
    try { res = await ors.matrix(pos, near.map(x => x.p)); }
    catch (e) { if (!(e instanceof ors.OrsError)) throw e; estimated = e.message; }
  } else if (!store.settings().orsKey) estimated = true;
  if (!res) res = near.map(x => ({ km: x.d * ROAD, hours: x.d * ROAD / estSpeed() }));
  const items = near.map((x, i) => ({ place: x.p, km: res[i].km, hours: res[i].hours, interest: interest(x.p) }))
    .filter(x => x.hours != null && x.hours <= maxHours && (!maxKm || x.km <= maxKm));
  return { items, estimated };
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
export async function proposeLoops({ home, dayKm, spacingKm, dayNames }) {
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
          .filter(x => x.d <= detour).map(x => ({ ...x, s: x.d * 1.2 - interest(x.p) })).sort((a, b) => a.s - b.s);
        const extra = { night: mk.night, day: mk.day, nightName: mk.night ? dayNames?.[mk.day] : null };
        if (cand[0]) {
          used.add(cand[0].p.id);
          stops.push(stopFromPlace(cand[0].p, { ...extra, off: cand[0].d, alts: cand.slice(1, 6).map(x => ({ placeId: x.p.id, name: x.p.name, dep: x.p.dep, labels: x.p.labels, lat: x.p.lat, lon: x.p.lon, off: x.d })) }));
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
      all.push({ kind: 'loop', shape, bearing, dir: DIRS[k], title: shape === 'boucle' ? `Boucle vers ${DIRS[k]}` : `Aller-retour vers ${DIRS[k]}`, home, dayKm, dayNames, spacingKm, days: dayKm.length, stops, estKm: est, score, free });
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
