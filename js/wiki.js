// Photo et courte description d'un lieu, depuis Wikipédia en français.
import { hav } from './util.js';
import { DEPS } from './data.js';

const cache = new Map();

async function summary(title) {
  const r = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  if (!r.ok) return null;
  const j = await r.json();
  if (j.type === 'disambiguation') return null;
  return j;
}

function near(j, p) {
  if (!j?.coordinates) return true;
  return hav({ lat: j.coordinates.lat, lon: j.coordinates.lon }, p) < 25;
}

export async function describe(p) {
  const k = p.placeId || p.id || `${p.name}|${p.lat}|${p.lon}`;
  if (cache.has(k)) return cache.get(k);
  const job = (async () => {
    const dep = DEPS[p.dep] || p.dep || '';
    const titles = [p.name, dep && `${p.name} (${dep})`].filter(Boolean);
    for (const t of titles) {
      try { const j = await summary(t); if (j && near(j, p)) return pack(j); } catch {}
    }
    try {
      const u = `https://fr.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${p.lat}|${p.lon}&gsradius=10000&gslimit=8&format=json&origin=*`;
      const g = await (await fetch(u)).json();
      const hit = (g.query?.geosearch || []).find(x => x.title.toLowerCase().startsWith(p.name.toLowerCase().split(' (')[0]));
      if (hit) { const j = await summary(hit.title); if (j) return pack(j); }
    } catch {}
    return null;
  })();
  cache.set(k, job);
  return job;
}

function pack(j) {
  return {
    title: j.title,
    text: j.extract || '',
    img: j.thumbnail?.source || null,
    url: j.content_urls?.mobile?.page || j.content_urls?.desktop?.page || null
  };
}
