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
// Tout ce qui n'est pas une vraie photo du lieu : plans, cadastres, cartes, blasons, documents, gravures, panneaux…
const BAD = /cadastr|\bplans?\b|plan (de|du|des|d')|\bcartes?\b|\bmaps?\b|karte|blason|armoiries|coat.of.arms|\blogo|drapeau|\bflag|locator|localisation|location|sch[ée]ma|diagram|graphi|chart|d[ée]mograph|signature|\bicon|pictogram|panneau|\bsigns?\b|signpost|plaque|affiche|poster|document|archive|manuscri|\bscan|gravure|engraving|lithograph|dessin|drawing|postale|postcard|\bcpa\b|timbre|stamp|sceau|\bseal|monnaie|\bcoins?\b|m[ée]daille|medal|portrait|tableau|painting|peinture|tombe|\btomb|s[ée]pulture|inscription|[ée]pitaphe|insee|élection|mairie de .* logo|screenshot|capture/i;
const isPhoto = name => /\.jpe?g$/i.test(name) && !BAD.test(name.replace(/_/g, ' '));
/** Identifiant d'une image Wikimedia, quelle que soit sa taille (vignette 320 px ou original). */
const fileKey = url => {
  const m = String(url).match(/\/wikipedia\/[a-z]+\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/);
  const n = m ? m[1] : String(url).split('/').pop().replace(/^\d+px-/, '');
  try { return decodeURIComponent(n).replace(/ /g, '_').toLowerCase(); } catch { return n.toLowerCase(); }
};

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

/** Photos de l'article Wikipédia, dans l'ordre de l'article (hors plans, blasons, cartes…). */
async function articlePhotos(title) {
  try {
    const j = await json(`https://fr.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    return (j?.items || []).filter(i => i.type === 'image' && isPhoto(i.title || '') && !BAD.test(i.caption?.text || '') && i.srcset?.length)
      .map(i => ({ src: 'https:' + (i.srcset.find(s => s.scale === '2x') || i.srcset[i.srcset.length - 1]).src, caption: i.caption?.text || '' }));
  } catch { return []; }
}

const strip = h => (h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Photos libres prises à moins de 1,5 km du lieu (Wikimedia Commons), triées : images de qualité d'abord. */
async function nearbyPhotos(p, limit = 8) {
  try {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${p.lat}|${p.lon}&ggsradius=1500&ggsnamespace=6&ggslimit=50&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=960&format=json&origin=*`;
    const j = await json(u);
    const pages = Object.values(j?.query?.pages || {});
    return pages.map(pg => {
      const ii = pg.imageinfo?.[0]; if (!ii?.thumburl) return null;
      const md = ii.extmetadata || {};
      const desc = strip(md.ImageDescription?.value), cats = strip(md.Categories?.value), date = strip(md.DateTimeOriginal?.value);
      const w = ii.width || 0, h = ii.height || 0, ratio = w / (h || 1);
      if (ii.mime !== 'image/jpeg' || !isPhoto(pg.title)) return null;
      if (Math.min(w, h) < 700 || Math.max(w, h) < 1100 || ratio < 0.55 || ratio > 2.6) return null;
      if (BAD.test(desc) || BAD.test(cats.replace(/\|/g, ' '))) return null;
      if (/^(1[0-8]\d\d|19[0-5]\d)/.test(date) || /cartes? postales?|old photographs|photographies anciennes|historical images/i.test(cats)) return null;
      const quality = /quality images|featured pictures|valued images|images de qualit/i.test(cats) ? 1 : 0;
      return { src: ii.thumburl, caption: desc.slice(0, 140), score: quality * 1000 + Math.min(w * h / 1e5, 200) - (pg.index || 0) * 3 };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit).map(({ src, caption }) => ({ src, caption }));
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
    // Image principale en grande taille (et pas la vignette, qui doublait la même photo en basse qualité).
    const leadSrc = art?.originalimage?.source;
    const lead = leadSrc && isPhoto(fileKey(leadSrc)) ? [{ src: art.originalimage.width > 1600 && art.thumbnail?.source ? art.thumbnail.source.replace(/\/\d+px-/, '/1280px-') : leadSrc, caption: '' }] : [];
    for (const ph of [...lead, ...fromArticle, ...fromNear]) {
      const key = fileKey(ph.src);
      if (seen.has(key)) continue; seen.add(key); photos.push(ph);
      if (photos.length >= 8) break;
    }
    if (!art && !photos.length) return null;
    return { title: art?.title || p.name, text: art?.extract || '', url: art?.content_urls?.mobile?.page || art?.content_urls?.desktop?.page || null, photos };
  })();
  cache.set(k, job);
  return job;
}
