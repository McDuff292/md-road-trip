// Carte Leaflet + fond OpenStreetMap.
/* global L */
import { LABELS } from './data.js';
import * as store from './store.js';
import { esc } from './util.js';

export const GREEN = '#0f4d2f';
export const TRIP_COLORS = ['#16833f', '#1d5fd1', '#d9480f', '#8e2fa0'];   // vert, bleu, orange, violet : une couleur fixe par route ou par boucle

let padB = 0, onBg = null, map, dotsRenderer, popupOpen = false, placesLayer, routeLayer, meLayer, hiLayer, altLayer, hoverLayer, foundLayer, onPlaceHover = null, onPlaceClick = () => {}, onMapPick = null;

export function initMap(el) {
  map = L.map(el, { zoomControl: true, attributionControl: true, zoomSnap: 0.5 }).setView([46.6, 2.4], 5.6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  dotsRenderer = L.canvas({ tolerance: 12, padding: 0.5 });   // ronds faciles à toucher au doigt
  placesLayer = L.layerGroup().addTo(map);
  altLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  hoverLayer = L.layerGroup().addTo(map);
  meLayer = L.layerGroup().addTo(map);
  hiLayer = L.layerGroup().addTo(map);
  foundLayer = L.layerGroup().addTo(map);
  map.on('zoomend', () => placeLabels?.());
  map.on('mousemove', e => tripHover?.(e)); el.addEventListener('mouseleave', () => tripHover?.(null));
  if (location.search.includes('debug')) window.__map = map;   // pour les tests
  map.on('click', e => { if (onMapPick) { const f = onMapPick; onMapPick = null; el.classList.remove('picking'); f({ lat: e.latlng.lat, lon: e.latlng.lng }); } else onBg?.(); });
  return map;
}

export const setPlaceClick = fn => { onPlaceClick = fn; };
/** Souris sur un lieu : fn(lieu), puis fn(null) quand elle s'en va. */
export const setPlaceHover = fn => { onPlaceHover = fn; };
/** Toucher la carte hors d'un lieu (pour fermer l'aperçu). */
export const setBackgroundClick = fn => { onBg = fn; };
export function pickOnMap(fn) { onMapPick = fn; map.getContainer().classList.add('picking'); }
/** La carte vient de changer de taille : mesure immédiate, avant un cadrage. */
export const resized = () => map.invalidateSize({ pan: false, animate: false });
export const invalidate = () => setTimeout(() => map.invalidateSize(), 50);
/** Hauteur cachée en bas par un volet (téléphone) : les cadrages en tiennent compte. */
export const setPadBottom = px => { padB = px || 0; };
const pad = (n = 20) => ({ paddingTopLeft: [n, topInset() + n], paddingBottomRight: [n, padB + n] });

function dot(p) {
  const l = p.labels.find(x => x !== 'vpf') || p.labels[0];
  const c = LABELS[l]?.color || '#555';
  const visited = store.isVisited(p.id);
  const hollow = l === 'gsf-projet';
  const win = p.labels.includes('vpf');   // lauréat du Village préféré : anneau doré
  const wish = store.isWished(p.id);       // « Envie d'y aller » : gros rond cerclé de bordeaux
  return L.circleMarker([p.lat, p.lon], {
    renderer: dotsRenderer, bubblingMouseEvents: false,
    radius: wish ? 8 : win ? 7 : p.labels.length > 1 ? 5.5 : 4.5,
    color: wish ? '#8c1f2b' : win ? '#d4a52a' : hollow ? c : '#fffaf0', weight: wish || win ? 3 : hollow ? 2 : 1,
    fillColor: visited ? '#9b9a92' : hollow ? '#fffaf0' : c, fillOpacity: 0.9
  });
}

let lastShow = null, tripHover = null;   // tripHover : survol des propositions de boucles
export const zoom = () => map.getZoom();
/** Redessine les ronds (après « Envie d'y aller »). */
export const refreshDots = () => { if (lastShow) showPlaces(...lastShow); };
export function showPlaces(list, faded = false) {
  lastShow = [list, faded];
  placesLayer.clearLayers();
  list.forEach(p => {
    const m = dot(p).addTo(placesLayer);
    if (faded) m.setStyle({ fillOpacity: 0.35, opacity: 0.45 });
    if (matchMedia('(hover: hover)').matches) {
      m.bindTooltip(p.name, { direction: 'top', offset: [0, -4] });
      m.on('mouseover', () => onPlaceHover?.(p)); m.on('mouseout', () => onPlaceHover?.(null));
    }
    m.on('click', () => onPlaceClick(p));
  });
}

function numIcon(label, kind, color) {
  return L.divIcon({ className: '', html: `<div class="pin pin-${kind}" style="${color && kind === 'stop' ? `background:${color}` : ''}">${label}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}

function tripLine(trip) {
  const pts = [trip.A, ...trip.stops, trip.B];
  return trip.coords?.length ? trip.coords.map(([lon, lat]) => [lat, lon]) : smooth(pts.map(p => [p.lat, p.lon]));
}

/** Sans tracé réel : courbe douce passant par les points (Catmull-Rom), plutôt qu'un polygone. */
function smooth(pts) {
  if (pts.length < 3) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let t = 0; t < 1; t += 0.1) {
      const t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function drawTrip(trip, { color = GREEN, weight = 5, opacity = 0.9, markers = true, onStopClick } = {}) {
  const line = tripLine(trip);
  L.polyline(line, { color: '#fffaf0', weight: weight + 3, opacity: opacity * 0.9, interactive: false }).addTo(routeLayer);
  L.polyline(line, { color, weight, opacity, dashArray: trip.coords?.length ? null : '2 9', lineCap: 'round', interactive: false }).addTo(routeLayer);
  if (!markers) return line;
  const pts = [trip.A, ...trip.stops, trip.B];
  const same = trip.A.lat === trip.B.lat && trip.A.lon === trip.B.lon;
  pts.forEach((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    if (same && i === pts.length - 1) return;
    const lab = i === 0 ? (same ? '⌂' : 'D') : end ? 'A' : String(i);
    const kind = end ? 'end' : p.night ? 'night' : p.free ? 'free' : 'stop';
    const m = L.marker([p.lat, p.lon], { icon: numIcon(lab, kind, color), zIndexOffset: 1000 }).addTo(routeLayer);
    m.bindTooltip(p.name, { direction: 'top', offset: [0, -12] });
    if (onStopClick) m.on('click', () => onStopClick(p, i));
  });
  return line;
}

/** Trace un itinéraire avec ses arrêts numérotés. */
export function showTrip(trip, { fit = true, onStopClick, color, weight } = {}) {
  routeLayer.clearLayers(); tripHover = null; hiLayer.clearLayers(); altLayer.clearLayers();
  if (!trip) return;
  const line = drawTrip(trip, { onStopClick, color, weight });
  if (fit) fitTo(L.latLngBounds(line), pad(30));
}

/** Plusieurs propositions à la fois, une couleur chacune ; celle choisie passe au premier plan. */
export function showTrips(trips, { selected = -1, fit = true, onPick, onStopClick, onHover } = {}) {
  routeLayer.clearLayers(); tripHover = null; hiLayer.clearLayers(); altLayer.clearLayers();
  const bounds = [];
  trips.forEach((t, i) => { if (i !== selected) bounds.push(...drawTrip(t, { color: TRIP_COLORS[i % 4], weight: selected < 0 ? 4 : 3, opacity: selected < 0 ? 0.85 : 0.35, markers: false })); });
  if (selected >= 0) bounds.push(...drawTrip(trips[selected], { color: TRIP_COLORS[selected % 4], weight: 5, onStopClick }));
  // Bandes larges et invisibles, faciles à toucher au doigt. Là où elles se chevauchent, le tracé le plus proche du doigt gagne.
  const lines = trips.map(t => { const l = tripLine(t), n = Math.max(1, Math.floor(l.length / 300)); return l.filter((_, k) => k % n === 0 || k === l.length - 1); });
  const nearest = (e, max = Infinity) => {
    const p = e.layerPoint; let best = -1, bd = max;
    lines.forEach((l, i) => { const P = l.map(q => map.latLngToLayerPoint(q)); for (let k = 1; k < P.length; k++) { const d = L.LineUtil.pointToSegmentDistance(p, P[k - 1], P[k]); if (d < bd) { bd = d; best = i; } } });
    return best;
  };
  lines.forEach(l => L.polyline(l, { weight: 28, opacity: 0 }).on('click', e => { L.DomEvent.stopPropagation(e); onPick?.(nearest(e)); }).addTo(routeLayer));
  // Souris seulement : au doigt, redessiner au survol ferait perdre le toucher.
  tripHover = onHover && trips.length && matchMedia('(hover: hover)').matches ? e => onHover(e ? nearest(e, 14) : -1) : null;
  if (fit && bounds.length) fitTo(L.latLngBounds(bounds), pad(24));
}

export function showMe(pos, radiusKm, { fit = true, keepHighlight = false, onResize, label } = {}) {
  meLayer.clearLayers(); if (!keepHighlight) hiLayer.clearLayers();
  if (!pos) return;
  L.circleMarker([pos.lat, pos.lon], { radius: 8, color: '#fffaf0', weight: 3, fillColor: GREEN, fillOpacity: 1, interactive: false }).addTo(meLayer);
  if (radiusKm) {
    const c = L.circle([pos.lat, pos.lon], { radius: radiusKm * 1000, color: GREEN, weight: 1.5, dashArray: '4 6', fillColor: GREEN, fillOpacity: 0.05, interactive: false }).addTo(meLayer);
    // Poignée sur le bord du cercle (à l'est) : on la tire pour agrandir ou réduire la zone ; elle affiche la durée.
    const edge = km => { const d = km / (111.32 * Math.cos(pos.lat * Math.PI / 180)); return [pos.lat, pos.lon + d]; };
    const h = L.marker(edge(radiusKm), {
      draggable: !!onResize, keyboard: false, zIndexOffset: 1000, autoPan: false,
      icon: L.divIcon({ className: 'zone-h', html: `<span class="zh-dot">⇔</span><span class="zh-lbl">${label ? label(radiusKm, false) : ''}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] })
    }).addTo(meLayer);
    if (onResize) {
      let km = radiusKm;
      h.on('drag', e => {
        km = Math.max(5, map.distance([pos.lat, pos.lon], e.target.getLatLng()) / 1000);
        c.setRadius(km * 1000);
        const el = h.getElement()?.querySelector('.zh-lbl'); if (el && label) el.textContent = label(km, true);
      });
      h.on('dragend', () => onResize(km));
    }
    if (fit) fitTo(circleBounds(c), pad(10));
  } else if (fit) map.setView([pos.lat, pos.lon], 9);
}

/** Cadre la carte. Leaflet ignore sans rien dire un cadrage demandé pendant un zoom animé : on attend alors la fin du zoom. */
let fitWait = null;
function fitTo(b, opts) {
  if (fitWait) { map.off('zoomend', fitWait); fitWait = null; }
  if (!map._animatingZoom) { map.fitBounds(b, opts); return; }
  fitWait = () => { fitWait = null; setTimeout(() => fitTo(b, opts)); };
  map.once('zoomend', fitWait);
}

/** Cadre d'un cercle calculé en mètres : celui de Leaflet est faux tant que la carte est en train de zoomer. */
const circleBounds = c => c.getLatLng().toBounds(c.getRadius() * 2);

/** Cadre ce qui est dessiné : 'route' (itinéraire ou boucles) ou 'zone' (cercle d'Autour de moi). Renvoie false s'il n'y a rien. */
export function fitWhat(what) {
  const b = L.latLngBounds([]);
  (what === 'route' ? [routeLayer, altLayer] : [meLayer]).forEach(g => g.eachLayer(l => { if (l instanceof L.Circle) b.extend(circleBounds(l)); else if (l.getBounds) b.extend(l.getBounds()); else if (l.getLatLng) b.extend(l.getLatLng()); }));
  if (!b.isValid()) return false;
  fitTo(b, pad(16)); return true;
}

/** Cadre la route du lieu mis en évidence. */
export function fitHighlight() {
  const b = L.latLngBounds([]);
  hiLayer.eachLayer(l => { if (l instanceof L.Polyline) b.extend(l.getBounds()); });
  if (b.isValid()) fitTo(b, pad(34));
}
/** Cadre environ `km` autour d'un point, sans rien dessiner. */
export const fitRadius = (p, km) => fitTo(L.latLng(p.lat, p.lon).toBounds(km * 2000), { ...pad(4), animate: false });
export const fitFrance = () => fitTo([[42.2, -4.9], [51.1, 8.3]], { ...pad(0), animate: false });
export function fitPlaces(list) { if (list.length) fitTo(L.latLngBounds(list.map(p => [p.lat, p.lon])), { ...pad(30), maxZoom: 10 }); }

/** Centre un lieu dans la partie visible de la carte (sous la barre de recherche, au-dessus du volet). */
export function centerOn(p, zoom = map.getZoom(), animate = true) {
  const top = topInset();
  const pt = map.project([p.lat, p.lon], zoom).add([0, (padB - top) / 2]);
  map.setView(map.unproject(pt, zoom), zoom, { animate });
}
const topInset = () => { const el = map.getContainer().querySelector('.msearch'), c = el?.querySelector('.cats'); return c ? el.offsetTop + c.offsetTop + c.offsetHeight + 46 : 0; };   // + 46 : ligne météo

/**
 * Met un lieu en évidence sans bouger la carte : trait depuis le départ (ou vrai tracé s'il est fourni).
 * onClick : appelé quand on touche le lieu mis en évidence (ouvre la fiche).
 */
export function highlight(p, from, { coords, onClick, label = true } = {}) {
  hiLayer.clearLayers();
  if (!p) return;
  if (coords?.length) {
    const line = coords.map(([lon, lat]) => [lat, lon]);
    L.polyline(line, { color: '#fffaf0', weight: 7, opacity: 0.9, interactive: false }).addTo(hiLayer);
    L.polyline(line, { color: GREEN, weight: 4, opacity: 0.95, interactive: false }).addTo(hiLayer);
  } else if (from) L.polyline([[from.lat, from.lon], [p.lat, p.lon]], { color: GREEN, weight: 2.5, dashArray: '6 6', opacity: 0.9, interactive: false }).addTo(hiLayer);
  const m = L.circleMarker([p.lat, p.lon], { radius: 13, color: GREEN, weight: 3, fillColor: '#f2b632', fillOpacity: 0.9, interactive: !!onClick && label }).addTo(hiLayer);
  if (label) m.bindTooltip(p.name + (onClick ? ' ›' : ''), { permanent: true, direction: 'top', offset: [0, -12], className: 'hi-tip', interactive: !!onClick });
  if (onClick && label) { m.on('click', onClick); m.getTooltip().on('click', onClick); }
  reveal(p);
}

/** Ajoute un élément HTML par-dessus la carte (les touchers ne traversent pas jusqu'à la carte). */
export function addOverlay(el) {
  L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el);
  map.getContainer().appendChild(el);
}

/** Centre doucement un lieu au-dessus de l'aperçu (qui cache le bas de l'écran). */
export function reveal(p) {
  const pt = map.latLngToContainerPoint([p.lat, p.lon]), sz = map.getSize();
  const bottom = sz.y - padB - 40, top = 90;
  if (pt.y > bottom || pt.y < top || pt.x < 30 || pt.x > sz.x - 30) {
    const ty = top + (bottom - top) / 2;
    map.panBy([pt.x - sz.x / 2, pt.y - ty], { animate: true });
  }
}

/** Résultat de la recherche : centre la carte, épingle le lieu et ouvre une bulle (contenu HTML fourni). */
export function showFound(p, html, onOpen) {
  foundLayer.clearLayers();
  if (!p) return;
  const m = L.marker([p.lat, p.lon], { interactive: true, icon: L.divIcon({ className: 'found-pin', html: '<span></span>', iconSize: [26, 34], iconAnchor: [13, 32], popupAnchor: [0, -30] }) }).addTo(foundLayer);
  const el = document.createElement('div'); el.className = 'found-pop'; el.innerHTML = html;
  m.bindPopup(el, { closeButton: true, autoPan: true, maxWidth: 260, autoPanPaddingTopLeft: [10, 70] });
  map.flyTo([p.lat, p.lon], Math.max(map.getZoom(), p.placeId ? 12 : 11), { duration: 0.8 });
  map.once('moveend', () => { m.openPopup(); onOpen?.(el); });
}
export const clearFound = () => foundLayer.clearLayers();

export function focus(p, z = 11) { map.setView([p.lat, p.lon], Math.max(map.getZoom(), z), { animate: false }); reveal(p); }
export function clearTrip() { placeLabels = null; routeLayer.clearLayers(); tripHover = null; hiLayer.clearLayers(); altLayer.clearLayers(); hoverLayer.clearLayers(); }

/**
 * Autres routes possibles, sous la route choisie, chacune avec sa durée posée dessus.
 * routes : [{ coords, label, selected, color }] ; la route choisie (déjà tracée) ne reçoit que son étiquette.
 */
export function showAlts(routes, { fit = false, onPick, pins = [] } = {}) {
  altLayer.clearLayers(); placeLabels = null;
  const all = L.latLngBounds([]), lines = routes.map(r => r.coords.map(([lon, lat]) => [lat, lon]));
  lines.forEach(l => all.extend(l));
  const labels = routes.map((r, i) => {
    const pick = () => onPick?.(i);
    if (!r.selected) {
      L.polyline(lines[i], { color: r.color, weight: 26, opacity: 0 }).on('click', pick).addTo(altLayer).bringToBack();   // facile à toucher au doigt
      L.polyline(lines[i], { color: r.color, weight: 4.5, opacity: 0.9, interactive: false }).addTo(altLayer).bringToBack();
      L.polyline(lines[i], { color: '#fffaf0', weight: 7.5, opacity: 0.9, interactive: false }).addTo(altLayer).bringToBack();
      // La visite qui justifie cette route : un rond à sa couleur, avec son nom sous la durée.
      if (r.stop) L.circleMarker([r.stop.lat, r.stop.lon], { radius: 8, color: '#fffaf0', weight: 3, fillColor: r.color, fillOpacity: 1, bubblingMouseEvents: false }).on('click', pick).addTo(altLayer);
    }
    return L.marker(lines[i][lines[i].length >> 1], { zIndexOffset: 1500, keyboard: false, icon: L.divIcon({ className: 'alt-w', iconSize: [0, 0], html: `<span class="alt-lbl${r.selected ? ' on' : ''}" style="--c:${r.color}">${r.label}${r.stop && !r.selected ? `<small>${esc(r.stop.name)}</small>` : ''}</span>` }) }).on('click', pick).addTo(altLayer);
  });
  if (!routes.length) return;
  const thinned = lines.map(l => l.filter((_, i) => i % Math.max(1, Math.floor(l.length / 200)) === 0));
  placeLabels = () => spotLabels(labels, thinned, pins);
  if (fit && all.isValid()) { map.once('moveend', () => placeLabels?.()); fitTo(all, pad(30)); }
  placeLabels();
}
/**
 * Pose chaque durée sur son tracé, au zoom affiché : jamais sur une étape (pins) ni sur une autre durée,
 * dans la partie visible de la carte, et loin des autres routes. Refait à chaque changement de zoom.
 */
let placeLabels = null;
function spotLabels(labels, lines, pins) {
  const px = l => l.map(p => map.latLngToContainerPoint(p)), P = lines.map(px), stops = px(pins.map(p => [p.lat, p.lon]));
  const sz = map.getSize(), top = topInset(), placed = [];
  labels.forEach((m, k) => {
    const el = m.getElement()?.firstElementChild, w = (el?.offsetWidth || 90) / 2, h = (el?.offsetHeight || 30) / 2;
    const others = P.filter((_, j) => j !== k).flat();
    // D'abord sur le tracé ; s'il n'y a pas la place entre deux étapes, juste à côté.
    const side = [[0, 0], [w + 22, 0], [-w - 22, 0], [0, h + 22], [0, -h - 22]];
    let best = P[k][0], bs = -Infinity;
    P[k].forEach((c, i) => side.forEach(([dx, dy], s) => {
      const p = { x: c.x + dx, y: c.y + dy };
      let d = 80; for (const q of others) d = Math.min(d, Math.hypot(p.x - q.x, p.y - q.y));
      const onStop = stops.filter(q => Math.abs(p.x - q.x) < w + 17 && Math.abs(p.y - q.y) < h + 17).length;
      const onLabel = placed.filter(q => Math.abs(p.x - q.x) < w + q.w + 4 && Math.abs(p.y - q.y) < h + q.h + 4).length;
      const out = p.x < w || p.x > sz.x - w || p.y < top + h || p.y > sz.y - padB - h;
      const sc = d - Math.abs(i / P[k].length - 0.5) * 30 - (onStop + onLabel) * 1e4 - out * 1e3 - (s ? 200 : 0);
      if (sc > bs) { bs = sc; best = p; }
    }));
    placed.push({ ...best, w, h });
    m.setLatLng(map.containerPointToLatLng([best.x, best.y]));
  });
}

/** Tracé montré au survol d'un lieu (null pour l'enlever). */
export function showHover(coords) {
  hoverLayer.clearLayers();
  if (!coords?.length) return;
  const line = coords.map(([lon, lat]) => [lat, lon]);
  L.polyline(line, { color: '#fffaf0', weight: 6, opacity: 0.9, interactive: false }).addTo(hoverLayer);
  L.polyline(line, { color: TRIP_COLORS[0], weight: 3.5, opacity: 1, interactive: false }).addTo(hoverLayer);
}
