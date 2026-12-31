// Export vers l'app de navigation du téléphone, et road book à imprimer.
import { esc, km, hm } from './util.js';
import { LABELS, placeLabel } from './data.js';
import * as store from './store.js';

const q = p => (p.coordsOnly || p.me) ? `${p.lat.toFixed(5)},${p.lon.toFixed(5)}` : `${placeLabel(p)}, France`;

/** Liens Google Maps : 10 lieux maximum par lien, donc un long trajet est coupé en parties. */
export function googleLinks(points) {
  const a = store.settings().avoid;
  const flg = (a.highways ? 'h' : '') + (a.tollways ? 't' : '');
  const parts = [];
  for (let i = 0; i < points.length - 1; i += 9) {
    const seg = points.slice(i, i + 10);
    const url = 'https://maps.google.com/maps?saddr=' + encodeURIComponent(q(seg[0])) +
      '&daddr=' + seg.slice(1).map(p => encodeURIComponent(q(p))).join('+to:') + (flg ? '&dirflg=' + flg : '');
    parts.push(url);
  }
  return parts;
}

/** Fiche Google Maps du lieu (photos, avis, horaires). */
export const googlePlace = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q(p));

/** Itinéraire depuis la position actuelle de l'appareil. */
export function googleTo(p) {
  const a = store.settings().avoid;
  const av = [a.highways && 'highways', a.tollways && 'tolls', a.ferries && 'ferries'].filter(Boolean).join(',');
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(q(p)) + (av ? '&avoid=' + av : '');
}

const ll = p => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);

/**
 * Liens pour ouvrir l'itinéraire dans l'app de navigation de l'appareil. points : départ, arrêts, arrivée.
 * - iPhone et iPad : adresse geo-navigation: d'Apple, que le système confie à l'app de navigation par défaut
 *   (choix possible dans l'Union européenne depuis iOS 18.4 et au Japon depuis iOS 26.2 ; ailleurs, c'est Plans).
 *   https://developer.apple.com/documentation/mapkit/preparing-your-app-to-be-the-default-navigation-app
 * - Android : adresse geo:, ouverte par l'app par défaut ; elle ne prend qu'une destination, donc Google Maps s'il y a des arrêts.
 * - Ordinateur : Google Maps dans le navigateur.
 * Départ au vrai GPS : on ne l'envoie pas, l'app de navigation part d'où l'on est.
 */
export function navLinks(points) {
  const A = points[0], B = points[points.length - 1], mid = points.slice(1, -1), live = A.me && !A.sim;
  if (isIOS()) {
    const qs = [live ? '' : 'source=' + ll(A), ...mid.map(p => 'waypoint=' + ll(p)), 'destination=' + ll(B)].filter(Boolean).join('&');
    return [{ href: 'geo-navigation:///directions?' + qs, fallback: 'https://maps.apple.com/directions?mode=driving&' + qs }];
  }
  if (isAndroid() && !mid.length) return [{ href: `geo:${ll(B)}?q=${ll(B)}(${encodeURIComponent(B.name || 'Arrivée')})` }];
  return (live && !mid.length ? [googleTo(B)] : googleLinks(points)).map(href => ({ href, web: true }));
}
/** Bouton(s) « Exporter l'itinéraire ». */
export function navButtons(points, { cls = 'btn', text = 'Exporter l\'itinéraire' } = {}) {
  const l = navLinks(points);
  return l.map((x, i) => `<a class="${cls}" href="${esc(x.href)}"${x.web ? ' target="_blank" rel="noopener"' : ''}${x.fallback ? ` data-navfb="${esc(x.fallback)}"` : ''}>${text}${l.length > 1 ? ` ${i + 1}/${l.length}` : ''}</a>`).join('');
}

export function tripText(trip) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const lines = [`${trip.title || `${trip.A.name} → ${trip.B.name}`} · ${km(trip.km)} · ${hm(trip.hours)} de conduite`];
  pts.forEach((p, i) => {
    if (i === 0) { lines.push(`Départ : ${placeLabel(p)}`); return; }
    const l = trip.legs?.[i - 1];
    lines.push(`${i === pts.length - 1 ? 'Arrivée' : `Arrêt ${i}`} : ${placeLabel(p)}${l ? ` (${km(l.km)}, ${hm(l.hours)})` : ''}${p.night ? ' · nuit' : ''}`);
  });
  lines.push('', ...googleLinks(pts));
  return lines.join('\n');
}

// ---------- road book ----------

const CAR = `<svg class="rb-car" viewBox="0 0 220 80" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 56 C14 44 30 40 52 38 L84 36 C96 24 112 20 128 22 L140 36 L176 38 C196 40 208 46 210 56 Z" fill="currentColor" fill-opacity=".12"/>
  <path d="M96 36 L108 24"/><path d="M132 36 L126 24"/><path d="M60 46 L180 46"/>
  <circle cx="56" cy="60" r="13" fill="#fbf6ea"/><circle cx="56" cy="60" r="5"/><circle cx="170" cy="60" r="13" fill="#fbf6ea"/><circle cx="170" cy="60" r="5"/>
  <path d="M8 66 L28 66"/><path d="M196 66 L214 66"/></g></svg>`;

let franceCache = null;
async function france() {
  if (!franceCache) franceCache = fetch('data/france.geojson').then(r => r.json()).catch(() => ({ features: [] }));
  return franceCache;
}

/** Carte SVG du trajet sur fond de départements. */
async function routeMap(trip) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const line = trip.coords?.length ? trip.coords.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 600)) === 0 || i === a.length - 1) : pts.map(p => [p.lon, p.lat]);
  const lons = line.map(c => c[0]).concat(pts.map(p => p.lon)), lats = line.map(c => c[1]).concat(pts.map(p => p.lat));
  let x0 = Math.min(...lons), x1 = Math.max(...lons), y0 = Math.min(...lats), y1 = Math.max(...lats);
  const latm = (y0 + y1) / 2, kx = Math.cos(latm * Math.PI / 180);
  let w = (x1 - x0) * kx, h = y1 - y0;
  const W = 1000, H = Math.round(Math.min(1250, Math.max(600, W * (h / Math.max(w, 0.01)))));   // carte plus haute pour un trajet nord-sud
  const span = Math.max(w / W, h / H, 0.9 / H) * 1.18;           // marge, et zoom minimum
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const P = ([lon, lat]) => [((lon - cx) * kx / span + W / 2).toFixed(1), (H / 2 - (lat - cy) / span).toFixed(1)];
  const fr = await france();
  const deps = fr.features.map(f => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    return polys.map(poly => poly.map(ring => 'M' + ring.map(P).join('L') + 'Z').join('')).join('');
  }).join('');
  const route = 'M' + line.map(P).join('L');
  const same = trip.A.lat === trip.B.lat && trip.A.lon === trip.B.lon;
  const marks = pts.map((p, i) => {
    if (same && i === pts.length - 1) return '';
    const [x, y] = P([p.lon, p.lat]);
    const end = i === 0 || i === pts.length - 1;
    const lab = i === 0 ? (same ? '⌂' : 'D') : end ? 'A' : i;
    const fill = end ? '#1c2a21' : p.forced ? '#b0893b' : p.night ? '#8c1f2b' : '#0f4d2f';
    return `<g><circle cx="${x}" cy="${y}" r="15" fill="${fill}" stroke="#fbf6ea" stroke-width="3"/><text x="${x}" y="${y}" dy="5" text-anchor="middle" font-size="15" font-weight="800" fill="#fbf6ea">${lab}</text>
      <text x="${+x + 20}" y="${+y + 5}" font-size="16" font-weight="700" fill="#1c2a21" stroke="#fbf6ea" stroke-width="4" paint-order="stroke">${esc(p.me ? 'Départ' : p.name)}</text></g>`;
  }).join('');
  return `<svg class="rb-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Carte du trajet"><rect width="${W}" height="${H}" fill="#e9e1cf"/>
    <path d="${deps}" fill="#f4eee2" stroke="#cfc3a8" stroke-width="1.2"/>
    <path d="${route}" fill="none" stroke="#fbf6ea" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${route}" fill="none" stroke="#0f4d2f" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>${marks}</svg>`;
}

/** Enlève la phrase d'ouverture administrative de Wikipédia (« X est une commune… »). */
export function trimIntro(text) {
  const parts = text.split(/(?<=\.)\s+/);
  while (parts.length > 1 && /est une (ancienne )?commune|commune française|située dans le département/i.test(parts[0])) parts.shift();
  const t = parts.join(' ');
  return t.length > 430 ? t.slice(0, 430).replace(/\s+\S*$/, '') + '…' : t;
}

/** Remplit la zone d'impression (A4 portrait) puis ouvre l'impression du navigateur : « Enregistrer en PDF ». */
export async function printRoadbook(trip, descriptions = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const a = store.settings().avoid;
  const avoid = [a.highways && 'autoroutes', a.tollways && 'péages', a.ferries && 'ferries'].filter(Boolean).join(', ');
  const loop = trip.A.lat === trip.B.lat && trip.A.lon === trip.B.lon;
  let day = 1;
  const rows = pts.map((p, i) => {
    if (loop && i === pts.length - 1) return `<div class="rb-leg">${km(trip.legs?.[i - 1]?.km || 0)} · ${hm(trip.legs?.[i - 1]?.hours || 0)} de route</div><section class="rb-stop rb-end"><div class="rb-n">⌂</div><div class="rb-body"><h3>Retour à la maison</h3></div></section>`;
    const l = i > 0 ? trip.legs?.[i - 1] : null;
    const d = descriptions[p.placeId] || null;
    const tags = (p.labels || []).filter(x => LABELS[x]).map(x => x === 'vpf'
      ? `<span class="rb-tag rb-badge">🏆 Village préféré des Français</span>`
      : `<span class="rb-tag" style="--c:${LABELS[x].color}">${esc(LABELS[x].short)}</span>`).join('');
    const end = i === 0 || i === pts.length - 1;
    const head = i === 0 ? 'Départ' : i === pts.length - 1 ? 'Arrivée' : p.forced ? `Étape imposée` : `Arrêt ${i}`;
    const night = p.night ? `<div class="rb-night">Fin du ${esc(p.nightName ? p.nightName : 'jour ' + day)} · nuit à ${esc(p.name)}</div>` : '';
    if (p.night) day++;
    const img = d?.photos?.[0]?.src;
    return `
      ${l ? `<div class="rb-leg">${km(l.km)} · ${hm(l.hours)} de route</div>` : ''}
      <section class="rb-stop${end ? ' rb-end' : ''}">
        <div class="rb-n" style="background:${end ? '#1c2a21' : p.forced ? '#b0893b' : p.night ? '#8c1f2b' : '#0f4d2f'}">${i === 0 ? (loop ? '⌂' : 'D') : i === pts.length - 1 ? 'A' : i}</div>
        <div class="rb-body">
          <p class="rb-kicker">${esc(head)}</p>
          <h3>${esc(p.me ? 'Ma position' : p.name)}</h3>
          <p class="rb-meta">${esc(p.me ? '' : placeLabel(p))}${p.free ? ' · arrêt libre' : ''}</p>
          ${tags ? `<div class="rb-tags">${tags}</div>` : ''}
          ${d?.text ? `<p class="rb-desc">${esc(d.own ? d.text : trimIntro(d.text))}</p>` : ''}
          ${end ? '' : '<p class="rb-check">☐ Visité &nbsp;&nbsp; Ma note : ☆ ☆ ☆ ☆ ☆</p>'}
        </div>
        ${img ? `<img class="rb-img" src="${esc(img)}" alt="">` : ''}
      </section>${night}`;
  }).join('');
  const el = document.getElementById('print');
  el.innerHTML = `
    <header class="rb-cover">
      <div><p class="rb-brand">MD Road Trip · road book</p><h1>${esc(trip.title || `${trip.A.name} → ${trip.B.name}`)}</h1></div>
      ${CAR}
    </header>
    <div class="rb-figs">
      <div><b>${km(trip.km)}</b><span>par la route</span></div>
      <div><b>${hm(trip.hours)}</b><span>de conduite</span></div>
      <div><b>${trip.stops.length}</b><span>arrêts</span></div>
      <div><b>${avoid ? 'Sans ' + avoid : 'Toutes routes'}</b><span>options</span></div>
    </div>
    ${await routeMap(trip)}
    <h2 class="rb-h2">Les étapes</h2>
    ${rows}
    <p class="rb-foot">Durées calculées par OpenRouteService, majorées pour une voiture ancienne. Textes et photos : Wikipédia et Wikimedia Commons. Fond de carte : départements français.</p>`;
  // On attend les photos (4 s maximum) avant d'ouvrir l'impression.
  await Promise.all([...el.querySelectorAll('img')].map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; setTimeout(r, 4000); })));
  document.getElementById('busy').hidden = true;
  window.print();
}
