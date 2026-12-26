// Carte Leaflet + fond OpenStreetMap.
/* global L */
import { LABELS } from './data.js';
import * as store from './store.js';

let map, placesLayer, routeLayer, meLayer, onPlaceClick = () => {}, onMapPick = null;

export function initMap(el) {
  map = L.map(el, { zoomControl: true, attributionControl: true }).setView([46.6, 2.4], 5.6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  placesLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  meLayer = L.layerGroup().addTo(map);
  map.on('click', e => { if (onMapPick) { const f = onMapPick; onMapPick = null; el.classList.remove('picking'); f({ lat: e.latlng.lat, lon: e.latlng.lng }); } });
  return map;
}

export const setPlaceClick = fn => { onPlaceClick = fn; };
export function pickOnMap(fn) { onMapPick = fn; map.getContainer().classList.add('picking'); }
export const invalidate = () => setTimeout(() => map.invalidateSize(), 50);

function dot(p, highlight) {
  const l = p.labels[0];
  const c = LABELS[l]?.color || '#555';
  const visited = store.isVisited(p.id);
  const hollow = l === 'gsf-projet';
  return L.circleMarker([p.lat, p.lon], {
    radius: highlight ? 7 : (p.labels.length > 1 ? 5.5 : 4.5),
    color: visited ? '#777' : '#fff', weight: hollow ? 2 : 1,
    fillColor: visited ? '#9aa' : c, fillOpacity: highlight ? 1 : 0.85,
    ...(hollow ? { color: c, fillColor: '#fff' } : {})
  });
}

export function showPlaces(list, faded = false) {
  placesLayer.clearLayers();
  list.forEach(p => {
    const m = dot(p, false).addTo(placesLayer);
    if (faded) m.setStyle({ fillOpacity: 0.35, opacity: 0.5 });
    m.bindTooltip(p.name, { direction: 'top', offset: [0, -4] });
    m.on('click', () => onPlaceClick(p));
  });
}

function numIcon(label, kind) {
  return L.divIcon({ className: '', html: `<div class="pin pin-${kind}">${label}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}

/** Trace un trajet (ligne ORS si dispo, sinon segments droits) avec ses arrêts numérotés. */
export function showTrip(trip, { fit = true, onStopClick } = {}) {
  routeLayer.clearLayers();
  if (!trip) return;
  const pts = [trip.A, ...trip.stops, trip.B];
  const line = trip.coords?.length ? trip.coords.map(([lon, lat]) => [lat, lon]) : pts.map(p => [p.lat, p.lon]);
  L.polyline(line, { color: '#c8321f', weight: 5, opacity: 0.85, dashArray: trip.coords?.length ? null : '6 8' }).addTo(routeLayer);
  pts.forEach((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    const same = trip.A.lat === trip.B.lat && trip.A.lon === trip.B.lon;
    if (same && i === pts.length - 1) return;
    const lab = i === 0 ? (same ? '⌂' : 'D') : end ? 'A' : String(i);
    const m = L.marker([p.lat, p.lon], { icon: numIcon(lab, end ? 'end' : p.night ? 'night' : p.free ? 'free' : 'stop'), zIndexOffset: 1000 }).addTo(routeLayer);
    m.bindTooltip(p.name, { direction: 'top', offset: [0, -12] });
    if (onStopClick) m.on('click', () => onStopClick(p, i));
  });
  if (fit) map.fitBounds(L.latLngBounds(line), { padding: [30, 30] });
}

export function showMe(pos, radiusKm) {
  meLayer.clearLayers();
  if (!pos) return;
  L.circleMarker([pos.lat, pos.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(meLayer);
  if (radiusKm) {
    const c = L.circle([pos.lat, pos.lon], { radius: radiusKm * 1000, color: '#1a73e8', weight: 1, fillOpacity: 0.04 }).addTo(meLayer);
    map.fitBounds(c.getBounds(), { padding: [10, 10] });
  } else map.setView([pos.lat, pos.lon], 9);
}

export function focus(p, z = 11) { map.setView([p.lat, p.lon], Math.max(map.getZoom(), z)); }
export function clearTrip() { routeLayer.clearLayers(); }
