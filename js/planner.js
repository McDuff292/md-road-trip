// Les trois calculs de l'app : itinéraire A → B, autour de moi, boucle de plusieurs jours.
import { hav, prepLine, project, pointAt, thin, offsetPoint } from './util.js';
import { activePlaces, interest, nearestCommune, loadCommunes } from './data.js';
import * as ors from './ors.js';
import * as store from './store.js';

const baseCache = new Map();

function stopFromPlace(p, extra = {}) {
  return { placeId: p.id, name: p.name, dep: p.dep, lat: p.lat, lon: p.lon, labels: p.labels, ...extra };
}
async function freeStop(pt, extra = {}) {
  await loadCommunes();
  const c = nearestCommune(pt);
  return { placeId: null, name: c ? c.name : 'Arrêt libre', dep: c ? c.dep : '', lat: c ? c.lat : pt.lat, lon: c ? c.lon : pt.lon, labels: [], free: true, ...extra };
}

/**
 * Itinéraire A → B découpé en étapes.
 * opts: { A, B, mode: 'n'|'km'|'h', value, tol (1.3 = dernière étape jusqu'à 130 %) }
 * overrides: { indexArrêt: placeId } choisis par l'utilisateur.
 */
export async function planRoute(opts, overrides = {}) {
  const { A, B } = opts;
  const avoidKey = JSON.stringify(store.settings().avoid);
  const ck = [A.lat, A.lon, B.lat, B.lon, avoidKey].join('|');
  let base = baseCache.get(ck);
  if (!base) { base = await ors.route([A, B]); baseCache.set(ck, base); }

  const line = prepLine(thin(base.coords, 0.4));
  const ratio = base.km / (line.total || 1);          // km de route par km de géométrie
  let stageKm;
  if (opts.mode === 'n') stageKm = base.km / (Math.max(0, Math.round(opts.value)) + 1);
  else if (opts.mode === 'h') stageKm = opts.value / base.hours * base.km;
  else stageKm = opts.value;
  stageKm = Math.max(5, stageKm);
  const S = stageKm / ratio, tol = opts.tol || 1.3;
  const detour = store.settings().detourKm || 20;

  // Projection de chaque lieu labellisé proche du trajet.
  const lats = line.pts.map(p => p.lat), lons = line.pts.map(p => p.lon);
  const pad = detour / 80 + 0.1;
  const box = [Math.min(...lats) - pad, Math.max(...lats) + pad, Math.min(...lons) - pad * 1.4, Math.max(...lons) + pad * 1.4];
  const cands = activePlaces()
    .filter(p => p.lat > box[0] && p.lat < box[1] && p.lon > box[2] && p.lon < box[3])
    .map(p => ({ p, ...project(line, p) }))
    .filter(x => x.off <= detour * 1.6);

  const stops = [], used = new Set();
  let cur = 0, guard = 0;
  if (opts.mode === 'n' && Math.round(opts.value) === 0) cur = line.total;
  while (line.total - cur > S * tol && guard++ < 80) {
    const t = cur + S, i = stops.length;
    const pool = cands
      .filter(x => !used.has(x.p.id) && x.along > cur + 0.5 * S && x.along < cur + 1.25 * S)
      .map(x => ({ ...x, score: Math.abs(x.along - t) / S * 30 + x.off * 1.2 - interest(x.p) }))
      .sort((a, b) => a.score - b.score);
    const ok = pool.filter(x => x.off <= detour && x.along >= cur + 0.6 * S && x.along <= cur + 1.2 * S);
    let pick = null;
    if (overrides[i]) pick = pool.find(x => x.p.id === overrides[i]) || cands.find(x => x.p.id === overrides[i]);
    if (!pick) pick = ok[0] || null;
    const alts = pool.filter(x => x !== pick).slice(0, 5).map(x => ({ placeId: x.p.id, name: x.p.name, dep: x.p.dep, labels: x.p.labels, off: x.off, shift: (x.along - t) * ratio }));
    let stop;
    if (pick) { stop = stopFromPlace(pick.p, { off: pick.off, alts }); used.add(pick.p.id); cur = pick.along; }
    else { stop = await freeStop(pointAt(line, t), { off: 0, alts }); cur = t; }
    stops.push(stop);
  }

  const pts = [A, ...stops, B];
  let final;
  try { final = await ors.route(pts); }
  catch (e) {
    if (e instanceof ors.OrsError && /50 points/.test(e.message)) throw new ors.OrsError('Trop d\'étapes : 48 arrêts au maximum. Allongez les étapes.');
    throw e;
  }
  return { kind: 'route', A, B, stops, legs: final.legs, coords: final.coords, km: final.km, hours: final.hours, stageKm, opts };
}

/**
 * Lieux à faire dans la journée autour d'un point.
 * Durées réelles via la matrice ORS ; sans clé, estimation à vol d'oiseau.
 */
export async function aroundMe(pos, maxHours) {
  const reach = maxHours * 80; // km à vol d'oiseau, large
  const near = activePlaces().map(p => ({ p, d: hav(pos, p) })).filter(x => x.d <= reach).sort((a, b) => a.d - b.d).slice(0, 80);
  let estimated = false, res;
  if (store.settings().orsKey) {
    try { res = await ors.matrix(pos, near.map(x => x.p)); }
    catch (e) { if (!(e instanceof ors.OrsError)) throw e; estimated = e.message; }
  } else estimated = true;
  if (!res) res = near.map(x => ({ km: x.d * 1.3, hours: x.d * 1.3 / 55 * (store.settings().slowFactor || 1) }));
  const items = near.map((x, i) => ({ place: x.p, km: res[i].km, hours: res[i].hours, interest: interest(x.p) }))
    .filter(x => x.hours != null && x.hours <= maxHours);
  return { items, estimated };
}

/**
 * Boucles de plusieurs jours au départ de `home`.
 * Renvoie plusieurs propositions (une par direction), avec des distances estimées ;
 * le calcul exact se fait ensuite avec exactLoop().
 */
export async function proposeLoops({ home, days, dailyKm, spacingKm }) {
  await loadCommunes();
  const detour = (store.settings().detourKm || 20) * 1.5;
  const total = days * dailyKm, roadFactor = 1.3;
  const r = total / roadFactor / (2 * Math.PI);
  const perDay = Math.max(1, Math.round(dailyKm / spacingKm));
  const N = Math.max(2, days * perDay);
  const pool = activePlaces();
  const dirs = ['au nord', 'au nord-est', "à l'est", 'au sud-est', 'au sud', 'au sud-ouest', "à l'ouest", 'au nord-ouest'];
  const proposals = [];
  for (let k = 0; k < 8; k++) {
    const th = k * 45;
    const c = offsetPoint(home, r, th);
    const back = (th + 180) % 360;
    const stops = [], used = new Set();
    let free = 0;
    for (let i = 1; i < N; i++) {
      const ang = back + 360 * i / N;                         // tour dans le sens horaire
      const target = offsetPoint(c, r, ang);
      const cand = pool.filter(p => !used.has(p.id)).map(p => ({ p, d: hav(target, p) }))
        .filter(x => x.d <= detour).map(x => ({ ...x, s: x.d * 1.2 - interest(x.p) })).sort((a, b) => a.s - b.s);
      const night = i % perDay === 0;
      if (cand[0]) { used.add(cand[0].p.id); stops.push(stopFromPlace(cand[0].p, { night, alts: cand.slice(1, 6).map(x => ({ placeId: x.p.id, name: x.p.name, dep: x.p.dep, labels: x.p.labels, off: x.d })) })); }
      else { free++; const nc = nearestCommune(target); stops.push({ placeId: null, name: nc?.name || 'Arrêt libre', dep: nc?.dep || '', lat: nc?.lat ?? target.lat, lon: nc?.lon ?? target.lon, labels: [], free: true, night, alts: [] }); }
    }
    const pts = [home, ...stops, home];
    let est = 0; for (let i = 0; i < pts.length - 1; i++) est += hav(pts[i], pts[i + 1]) * roadFactor;
    const score = stops.reduce((s, x) => s + (x.placeId ? 10 + x.labels.length * 4 : -12), 0);
    if (free / stops.length > 0.45) continue;   // trop d'arrêts sans rien (mer, montagne…)
    proposals.push({ kind: 'loop', dir: dirs[k], home, days, dailyKm, spacingKm, stops, estKm: est, score, free });
  }
  return proposals.sort((a, b) => b.score - a.score).slice(0, 4);
}

export async function exactLoop(p) {
  const r = await ors.route([p.home, ...p.stops, p.home]);
  return { ...p, A: p.home, B: p.home, legs: r.legs, coords: r.coords, km: r.km, hours: r.hours, exact: true };
}

/** Recalcule un itinéraire déjà découpé (après changement manuel d'un arrêt d'une boucle). */
export async function reroute(trip) {
  const r = await ors.route([trip.A, ...trip.stops, trip.B]);
  return { ...trip, legs: r.legs, coords: r.coords, km: r.km, hours: r.hours, exact: true };
}
