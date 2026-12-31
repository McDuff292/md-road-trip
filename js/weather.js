// Météo : prévisions Open-Meteo (gratuit et sans clé pour un usage non commercial, données CC BY 4.0).
// Doc : https://open-meteo.com/en/docs
import { esc } from './util.js';

const cache = new Map();   // "lat,lon" -> { t, data }
const TTL = 30 * 60e3;

/** Codes météo de l'OMM -> [icône, mot]. */
const CODES = [
  [[0], '☀️', 'Soleil'], [[1], '🌤️', 'Belles éclaircies'], [[2], '⛅', 'Nuageux'], [[3], '☁️', 'Couvert'],
  [[45, 48], '🌫️', 'Brouillard'], [[51, 53, 55], '🌦️', 'Bruine'], [[56, 57, 66, 67], '🌧️', 'Pluie verglaçante'],
  [[61, 63, 65], '🌧️', 'Pluie'], [[71, 73, 75, 77], '🌨️', 'Neige'], [[80, 81, 82], '🌦️', 'Averses'],
  [[85, 86], '🌨️', 'Averses de neige'], [[95, 96, 99], '⛈️', 'Orage']
];
const look = c => { const x = CODES.find(([l]) => l.includes(c)); return x ? { icon: x[1], word: x[2] } : { icon: '🌡️', word: '' }; };

async function forecast(p) {
  const lat = p.lat.toFixed(2), lon = p.lon.toFixed(2), k = lat + ',' + lon, hit = cache.get(k);
  if (hit && Date.now() - hit.t < TTL) return hit.data;
  const q = new URLSearchParams({
    latitude: lat, longitude: lon, current: 'temperature_2m,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto', forecast_days: '7'
  });
  const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
  if (!r.ok) throw new Error('météo ' + r.status);
  const j = await r.json(), d = j.daily;
  const data = {
    now: Math.round(j.current.temperature_2m),
    days: d.time.map((t, i) => ({ date: t, ...look(d.weather_code[i]), max: Math.round(d.temperature_2m_max[i]), min: Math.round(d.temperature_2m_min[i]), rain: d.precipitation_probability_max?.[i] ?? null }))
  };
  cache.set(k, { t: Date.now(), data });
  return data;
}

const dayName = (iso, i) => i === 0 ? 'Aujourd\'hui' : i === 1 ? 'Demain'
  : new Date(iso + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });

/** Bouton météo (même forme que les catégories) : le temps du jour, et les 7 jours quand on le touche. */
export function makeWeather(root) {
  let where = null, seq = 0, open = false, data = null, failed = false;
  const paint = () => {
    root.hidden = !where;
    if (!where) return;
    const t = data?.days[0], isOpen = open && !!data;
    root.innerHTML = `<button type="button" class="cat wx-b" aria-expanded="${isOpen}" aria-label="Météo à ${esc(where.name)}">${data ? `${t.icon} ${data.now}°` : failed ? '🌡️ Réessayer' : '🌡️ …'}</button>
      ${isOpen ? `<div class="wx-card"><p class="wx-t"><b>${esc(where.name)}</b> <span>${t.word}</span></p>
        <ul class="wx-days">${data.days.map((d, i) => `<li title="${d.word}"><span class="wx-d">${dayName(d.date, i)}</span><span class="wx-i" role="img" aria-label="${d.word}">${d.icon}</span><span class="wx-m">${d.max}° <small>${d.min}°</small></span><span class="wx-r">${d.rain == null ? '' : `💧 ${d.rain} %`}</span></li>`).join('')}</ul>
        <p class="wx-src"><a href="https://open-meteo.com/" target="_blank" rel="noopener">Météo : Open-Meteo</a></p></div>` : ''}`;
  };
  const load = async () => {
    const my = ++seq; data = null; failed = false; paint();
    try { const d = await forecast(where); if (my === seq) data = d; }
    catch { if (my === seq) failed = true; }
    if (my === seq) paint();
  };
  root.addEventListener('click', e => {
    if (!e.target.closest('.wx-b')) return;
    if (failed) { load(); return; }
    open = !open; paint();
  });
  return {
    /** Change le lieu affiché ({ name, lat, lon }). */
    set(p) { if (!p || (where && where.lat === p.lat && where.lon === p.lon)) return; where = { name: p.name, lat: p.lat, lon: p.lon }; load(); },
    close() { if (open) { open = false; paint(); } }
  };
}
