// Petits outils partagés : texte, nombres, distances, géométrie.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const km = n => `${Math.round(n).toLocaleString('fr-FR')} km`;

export function hm(hours) {
  const m = Math.round(hours * 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

const R = 6371, rad = Math.PI / 180;

/** Distance à vol d'oiseau en km entre deux points {lat, lon}. */
export function hav(a, b) {
  const dl = (b.lat - a.lat) * rad, dn = (b.lon - a.lon) * rad;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/**
 * Prépare une polyligne [[lon,lat],...] pour les projections :
 * cumul des distances (km) à chaque sommet.
 */
export function prepLine(coords) {
  const pts = coords.map(([lon, lat]) => ({ lon, lat }));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
  return { pts, cum, total: cum[cum.length - 1] };
}

/** Point situé à `d` km le long de la polyligne. */
export function pointAt(line, d) {
  const { pts, cum } = line;
  if (d <= 0) return pts[0];
  if (d >= line.total) return pts[pts.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m; else hi = m; }
  const f = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return { lon: pts[lo].lon + (pts[hi].lon - pts[lo].lon) * f, lat: pts[lo].lat + (pts[hi].lat - pts[lo].lat) * f };
}

/**
 * Projette un point sur la polyligne : renvoie { along, off } en km
 * (position le long du trajet et écart à la route). Calcul en plan local, suffisant à l'échelle d'un pays.
 */
export function project(line, p) {
  const { pts, cum } = line;
  const cl = Math.cos(p.lat * rad);
  let best = { along: 0, off: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ax = (a.lon - p.lon) * 111.32 * cl, ay = (a.lat - p.lat) * 110.57;
    const bx = (b.lon - p.lon) * 111.32 * cl, by = (b.lat - p.lat) * 110.57;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? -(ax * dx + ay * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx, y = ay + t * dy, off = Math.hypot(x, y);
    if (off < best.off) best = { along: cum[i] + t * (cum[i + 1] - cum[i]), off };
  }
  return best;
}

/** Réduit une polyligne à environ un point tous les `step` km (accélère les projections). */
export function thin(coords, step = 0.5) {
  if (coords.length < 3) return coords;
  const out = [coords[0]];
  let last = { lon: coords[0][0], lat: coords[0][1] };
  for (let i = 1; i < coords.length - 1; i++) {
    const p = { lon: coords[i][0], lat: coords[i][1] };
    if (hav(last, p) >= step) { out.push(coords[i]); last = p; }
  }
  out.push(coords[coords.length - 1]);
  return out;
}

/** Point à `dist` km de `p` dans la direction `bearing` (degrés, 0 = nord). */
export function offsetPoint(p, dist, bearing) {
  const b = bearing * rad, d = dist / R, la = p.lat * rad, lo = p.lon * rad;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return { lat: la2 / rad, lon: lo2 / rad };
}

export function debounce(fn, ms = 200) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function toast(msg, ms = 3500) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, ms);
}
