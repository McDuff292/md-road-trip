// Export vers Google Maps et Waze, et road book à imprimer.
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

/** Waze n'accepte qu'une destination : un lien par étape. */
export const wazeLink = p => `https://waze.com/ul?ll=${p.lat.toFixed(5)},${p.lon.toFixed(5)}&navigate=yes`;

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

/** Remplit la zone d'impression puis ouvre l'impression du navigateur (enregistrer en PDF). */
export function printRoadbook(trip, descriptions = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const a = store.settings().avoid;
  const avoid = [a.highways && 'autoroutes', a.tollways && 'péages', a.ferries && 'ferries'].filter(Boolean).join(', ');
  let day = 1;
  const rows = pts.map((p, i) => {
    const l = i > 0 ? trip.legs?.[i - 1] : null;
    const d = descriptions[p.placeId] || null;
    const tags = (p.labels || []).map(x => LABELS[x]?.short).filter(Boolean).join(' · ');
    const head = i === 0 ? 'Départ' : i === pts.length - 1 ? 'Arrivée' : `Arrêt ${i}`;
    const nightLine = p.night ? `<p class="rb-night">${esc(p.nightName ? 'Nuit du ' + p.nightName : 'Fin du jour ' + day)}</p>` : '';
    if (p.night) day++;
    return `
      ${l ? `<div class="rb-leg">${km(l.km)} · ${hm(l.hours)} de route</div>` : ''}
      <section class="rb-stop">
        <div class="rb-n">${i === 0 ? 'D' : i === pts.length - 1 ? 'A' : i}</div>
        <div>
          <h3>${esc(head)} — ${esc(p.name)}</h3>
          <p class="rb-meta">${esc(placeLabel(p))}${tags ? ' · ' + esc(tags) : ''}${p.free ? ' · arrêt libre' : ''}</p>
          ${d?.text ? `<p>${esc(d.text.slice(0, 420))}${d.text.length > 420 ? '…' : ''}</p>` : ''}
          ${nightLine}
          <p class="rb-notes">Notes : ____________________________________________</p>
        </div>
      </section>`;
  }).join('');
  document.getElementById('print').innerHTML = `
    <header class="rb-head">
      <h1>${esc(trip.title || `${trip.A.name} → ${trip.B.name}`)}</h1>
      <p>${km(trip.km)} · ${hm(trip.hours)} de conduite · ${trip.stops.length} arrêts${avoid ? ` · sans ${avoid}` : ''}</p>
    </header>
    ${rows}
    <p class="rb-foot">Préparé avec MD Road Trip. Durées calculées par OpenRouteService, majorées pour une voiture ancienne.</p>`;
  window.print();
}
