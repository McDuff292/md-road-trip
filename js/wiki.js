// Photos et courte description d'un lieu : Wikipédia (texte, photos de l'article)
// et Wikimedia Commons (photos prises autour du lieu).
import { hav } from './util.js';
import { DEPS } from './data.js';

const cache = new Map();

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) return null;
  return r.json();
}

async function summary(title) {
  const j = await json(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  if (!j || j.type === 'disambiguation') return null;
  return j;
}

const near = (j, p) => !j?.coordinates || hav({ lat: j.coordinates.lat, lon: j.coordinates.lon }, p) < 25;
const isPhoto = name => /\.(jpe?g|png|webp)$/i.test(name) && !/(logo|blason|armoiries|coat_of_arms|flag|drapeau|carte|map|locator|plan|signature|icon|pictogram|svg)/i.test(name);

async function findArticle(p) {
  const dep = DEPS[p.dep] || p.dep || '';
  for (const t of [p.name, dep && `${p.name} (${dep})`].filter(Boolean)) {
    try { const j = await summary(t); if (j && near(j, p)) return j; } catch {}
  }
  try {
    const g = await json(`https://fr.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${p.lat}|${p.lon}&gsradius=10000&gslimit=8&format=json&origin=*`);
    const base = p.name.toLowerCase().split(' (')[0];
    const hit = (g?.query?.geosearch || []).find(x => x.title.toLowerCase().startsWith(base));
    if (hit) return await summary(hit.title);
  } catch {}
  return null;
}

/** Photos de l'article Wikipédia, dans l'ordre de l'article. */
async function articlePhotos(title) {
  try {
    const j = await json(`https://fr.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    return (j?.items || []).filter(i => i.type === 'image' && isPhoto(i.title || '') && i.srcset?.length)
      .map(i => ({ src: 'https:' + (i.srcset.find(s => s.scale === '2x') || i.srcset[i.srcset.length - 1]).src, caption: i.caption?.text || '' }));
  } catch { return []; }
}

/** Photos libres prises à moins de 1,5 km du lieu (Wikimedia Commons). */
async function nearbyPhotos(p, limit = 14) {
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${p.lat}|${p.lon}&ggsradius=1500&ggsnamespace=6&ggslimit=40&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=900&format=json&origin=*`;
    const j = await json(u);
    const pages = Object.values(j?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
    return pages.filter(pg => isPhoto(pg.title) && pg.imageinfo?.[0]?.thumburl)
      .slice(0, limit)
      .map(pg => ({ src: pg.imageinfo[0].thumburl, caption: (pg.imageinfo[0].extmetadata?.ImageDescription?.value || '').replace(/<[^>]+>/g, '').slice(0, 140) }));
  } catch { return []; }
}

/** { title, text, url, photos: [{src, caption}] } ou null. */
export async function describe(p) {
  const k = p.placeId || p.id || `${p.name}|${p.lat}|${p.lon}`;
  if (cache.has(k)) return cache.get(k);
  const job = (async () => {
    const art = await findArticle(p);
    const [fromArticle, fromNear] = await Promise.all([art ? articlePhotos(art.title) : [], nearbyPhotos(p)]);
    const seen = new Set(), photos = [];
    const lead = art?.originalimage?.source || art?.thumbnail?.source;
    for (const ph of [...(lead ? [{ src: art.thumbnail?.source || lead, caption: '' }] : []), ...fromArticle, ...fromNear]) {
      const key = decodeURIComponent(ph.src.split('/').pop()).replace(/^\d+px-/, '');
      if (seen.has(key)) continue; seen.add(key); photos.push(ph);
      if (photos.length >= 12) break;
    }
    if (!art && !photos.length) return null;
    return { title: art?.title || p.name, text: art?.extract || '', url: art?.content_urls?.mobile?.page || art?.content_urls?.desktop?.page || null, photos };
  })();
  cache.set(k, job);
  return job;
}
