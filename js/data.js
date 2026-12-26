// Lieux labellisés, communes de France et score d'intérêt.
import { norm, hav } from './util.js';
import * as store from './store.js';

export const LABELS = {
  pbv: { name: 'Plus Beaux Villages de France', short: 'Plus Beaux Villages', color: '#2a5d9f', w: 10, url: 'https://www.les-plus-beaux-villages-de-france.org/', page: p => `https://www.les-plus-beaux-villages-de-france.org/fr/nos-villages/${slug(p.name)}/` },
  pcc: { name: 'Petites Cités de Caractère', short: 'Petites Cités de Caractère', color: '#c4622d', w: 10, url: 'https://www.petitescitesdecaractere.com/', site: 'petitescitesdecaractere.com' },
  pbd: { name: 'Plus Beaux Détours de France', short: 'Plus Beaux Détours', color: '#2e8b7a', w: 9, url: 'https://www.plusbeauxdetours.com/', site: 'plusbeauxdetours.com' },
  gsf: { name: 'Grand Site de France', short: 'Grand Site de France', color: '#6b4fa0', w: 9, url: 'https://www.grandsitedefrance.com/', site: 'grandsitedefrance.com' },
  'gsf-projet': { name: 'Grand Site (en projet)', short: 'Grand Site en projet', color: '#9b86c4', w: 6, url: 'https://www.grandsitedefrance.com/', site: 'grandsitedefrance.com' },
  ccbfc: { name: 'Cités de caractère de Bourgogne-Franche-Comté', short: 'Cité de caractère BFC', color: '#a8482a', w: 9, url: 'https://cites-de-caractere.fr/', site: 'cites-de-caractere.fr' },
  cprb: { name: 'Communes du patrimoine rural de Bretagne', short: 'Patrimoine rural de Bretagne', color: '#5d7a3a', w: 8, url: 'https://fr.wikipedia.org/wiki/Communes_du_patrimoine_rural_de_Bretagne', q: 'commune du patrimoine rural de Bretagne' },
  vah: { name: "Villes d'art et d'histoire", short: "Ville d'art et d'histoire", color: '#7a2e4a', w: 7, url: 'https://www.culture.gouv.fr/Thematiques/Architecture/Villes-et-pays-d-art-et-d-histoire', q: "ville d'art et d'histoire" },
  gso: { name: 'Grands Sites Occitanie', short: 'Grand Site Occitanie', color: '#b8462e', w: 7, url: 'https://www.tourisme-occitanie.com/', site: 'tourisme-occitanie.com', q: 'Grand Site Occitanie' },
  vpf: { name: 'Village préféré des Français (émission)', short: 'Village préféré', color: '#c08a1e', w: 4, url: 'https://fr.wikipedia.org/wiki/Le_Village_pr%C3%A9f%C3%A9r%C3%A9_des_Fran%C3%A7ais', page: () => 'https://fr.wikipedia.org/wiki/Le_Village_pr%C3%A9f%C3%A9r%C3%A9_des_Fran%C3%A7ais' },
  ve: { name: 'Villages étapes (pause près des grands axes)', short: 'Village étape', color: '#4b6b84', w: 4, url: 'https://village-etape.fr/', page: p => `https://village-etape.fr/village-etape/${slug(p.name)}/`, off: true }
};

const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Page du lieu sur le site du réseau ; à défaut, une recherche ciblée sur ce site. */
export function labelLink(p, l) {
  const L = LABELS[l];
  if (L.page) return L.page(p);
  const q = L.site ? `site:${L.site} ${p.name}` : `"${p.name}" ${L.q || L.name}`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

/** Texte de l'étiquette dans la fiche : précise l'année pour l'émission, le nom du Grand Site. */
export function labelText(p, l) {
  if (l === 'vpf' && p.vpf) return p.vpf.win ? `Village préféré des Français ${p.vpf.win}` : `Village préféré · en lice ${p.vpf.year}`;
  if (l === 'gso' && p.site && p.site !== p.name) return `Grand Site Occitanie · ${p.site}`;
  return LABELS[l].short;
}

let places = [], byId = new Map(), communes = [];

export async function loadPlaces() {
  const r = await fetch('data/lieux.json');
  places = await r.json();
  places.forEach(p => byId.set(p.id, p));
  return places;
}

/** Charge les 35 000 communes (1,3 Mo) en arrière-plan, pour la recherche hors clé ORS et les arrêts libres. */
export async function loadCommunes() {
  if (communes.length) return communes;
  const r = await fetch('data/communes.json');
  const raw = await r.json();
  communes = raw.map(([name, dep, lon, lat, pop]) => ({ name, dep, lon, lat, pop, n: norm(name) }));
  return communes;
}

let descs = {};
/** Nos propres descriptifs (data/descriptions.json), prioritaires sur Wikipédia. */
export async function loadDescriptions() {
  try { const r = await fetch('data/descriptions.json'); descs = await r.json(); } catch { descs = {}; }
  return descs;
}
export const ownDesc = id => (id && id[0] !== '_' && descs[id]) || null;
export const testIds = () => Object.entries(descs).filter(([k, v]) => k[0] !== '_' && v.test).map(([k]) => k);

export const allPlaces = () => places;
export const placeById = id => byId.get(id);

/** Lieux dont au moins un label est coché dans les réglages. */
export function activePlaces() {
  const on = store.settings().labels;
  return places.filter(p => p.labels.some(l => on[l]));
}

/**
 * Intérêt d'un lieu : plusieurs labels = plus intéressant, la note de l'utilisateur compte,
 * un lieu déjà visité descend (d'autant plus que la visite est récente).
 */
export function interest(p) {
  let s = 0;
  for (const l of p.labels) s += LABELS[l]?.w ?? 8;
  if (p.vpf?.win) s += 4;
  if (p.labels.length > 1) s += 5 * (p.labels.length - 1);
  const r = store.rating(p.id);
  if (r) s += (r - 3) * 5;
  const v = store.visitedAt(p.id);
  if (v) {
    const months = (Date.now() - new Date(v).getTime()) / 2.6e9;
    s -= Math.max(10, 40 - months * 2);   // -40 juste après la visite, puis remonte doucement
  }
  return s;
}

export function searchCommunes(q, limit = 8) {
  const k = norm(q); if (k.length < 2) return [];
  const a = [], b = [];
  for (const c of communes) {
    if (c.n.startsWith(k)) { a.push(c); if (a.length >= limit) break; }
    else if (b.length < limit && c.n.includes(' ' + k)) b.push(c);
  }
  return a.concat(b).slice(0, limit);
}

export function nearestCommune(pt) {
  let best = null, bd = Infinity;
  const cl = Math.cos(pt.lat * Math.PI / 180);
  for (const c of communes) {
    const d = (c.lat - pt.lat) ** 2 + ((c.lon - pt.lon) * cl) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

export const DEPS = {"01":"Ain","02":"Aisne","03":"Allier","04":"Alpes-de-Haute-Provence","05":"Hautes-Alpes","06":"Alpes-Maritimes","07":"Ardèche","08":"Ardennes","09":"Ariège","10":"Aube","11":"Aude","12":"Aveyron","13":"Bouches-du-Rhône","14":"Calvados","15":"Cantal","16":"Charente","17":"Charente-Maritime","18":"Cher","19":"Corrèze","21":"Côte-d'Or","22":"Côtes-d'Armor","23":"Creuse","24":"Dordogne","25":"Doubs","26":"Drôme","27":"Eure","28":"Eure-et-Loir","29":"Finistère","2A":"Corse-du-Sud","2B":"Haute-Corse","30":"Gard","31":"Haute-Garonne","32":"Gers","33":"Gironde","34":"Hérault","35":"Ille-et-Vilaine","36":"Indre","37":"Indre-et-Loire","38":"Isère","39":"Jura","40":"Landes","41":"Loir-et-Cher","42":"Loire","43":"Haute-Loire","44":"Loire-Atlantique","45":"Loiret","46":"Lot","47":"Lot-et-Garonne","48":"Lozère","49":"Maine-et-Loire","50":"Manche","51":"Marne","52":"Haute-Marne","53":"Mayenne","54":"Meurthe-et-Moselle","55":"Meuse","56":"Morbihan","57":"Moselle","58":"Nièvre","59":"Nord","60":"Oise","61":"Orne","62":"Pas-de-Calais","63":"Puy-de-Dôme","64":"Pyrénées-Atlantiques","65":"Hautes-Pyrénées","66":"Pyrénées-Orientales","67":"Bas-Rhin","68":"Haut-Rhin","69":"Rhône","70":"Haute-Saône","71":"Saône-et-Loire","72":"Sarthe","73":"Savoie","74":"Haute-Savoie","75":"Paris","76":"Seine-Maritime","77":"Seine-et-Marne","78":"Yvelines","79":"Deux-Sèvres","80":"Somme","81":"Tarn","82":"Tarn-et-Garonne","83":"Var","84":"Vaucluse","85":"Vendée","86":"Vienne","87":"Haute-Vienne","88":"Vosges","89":"Yonne","90":"Territoire de Belfort","91":"Essonne","92":"Hauts-de-Seine","93":"Seine-Saint-Denis","94":"Val-de-Marne","95":"Val-d'Oise"};

/** Nom lisible d'un point (lieu labellisé, commune ou adresse). */
export function placeLabel(p) {
  const d = p.dep && DEPS[p.dep] ? DEPS[p.dep] : (p.dep || '');
  return d && d !== p.name ? `${p.name}, ${d}` : p.name;
}

export { hav };
