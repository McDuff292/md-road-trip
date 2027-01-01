// Interface : navigation entre les modes, formulaires, listes, fiche d'un lieu.
import { $, $$, esc, km, hm, debounce, toast, hav } from './util.js';
import { LABELS, CATS, DEPS, labelLink, labelText, loadDescriptions, ownDesc, testBatches, loadPlaces, loadCommunes, activePlaces, allPlaces, placeById, searchCommunes, placeLabel, interest, nearestCommune } from './data.js';
import * as store from './store.js';
import * as account from './account.js';
import { loginView, profileView } from './compte.js';
import * as ors from './ors.js';
import * as mapx from './map.js';
import { planRoute, altRoutes, aroundMe, proposeLoops, exactTrip, estSpeed, crowSpeed, ROAD_FACTOR } from './planner.js';
import { describe } from './wiki.js';
import { makeDrawer, isPhone } from './drawer.js';
import { makeWeather } from './weather.js';

let weather = null;
let drawer = null, sheet = null;   // volets du téléphone : liste et fiche
import { navButtons, printRoadbook, trimIntro } from './export.js';

export const VERSION = '2027-01-01 · 19.1';

const state = {
  view: 'route',
  route: { A: null, B: null, vias: [], mode: 'h', value: { n: 3, km: 150, h: 2 }, overrides: {}, trip: null, alts: null },
  around: { pos: null, limit: 'h', maxH: 1.5, maxKm: 120, sort: 'interest', res: null, hi: null },
  loop: { home: null, weekend: true, days: 3, fridayH: 1.5, dailyMode: 'h', daily: { h: 4, km: 220 }, spacing: 90, proposals: [], sel: -1 },
  busy: false
};

/* ---------- petits morceaux d'interface ---------- */

/** Badge doré des lauréats du Village préféré des Français. */
const badge = p => `<span class="badge" title="Lauréat de l'émission Le Village préféré des Français">🏆 Village préféré des Français${p?.vpf?.win ? ' ' + p.vpf.win : ''}</span>`;
const labelTags = (labels = [], p) => {
  const pl = p && (placeById(p.placeId || p.id) || p);
  return (labels.includes('vpf') ? badge(pl) : '') + labels.filter(l => l !== 'vpf' && LABELS[l])
    .map(l => `<span class="tag" style="--c:${LABELS[l].color}">${esc(LABELS[l].short)}</span>`).join('');
};

const starsHtml = id => `<span class="stars" role="group" aria-label="Ma note">${[1, 2, 3, 4, 5].map(n =>
  `<button type="button" data-rate="${n}" data-id="${esc(id)}" aria-label="${n} sur 5" aria-pressed="${store.rating(id) >= n}">${store.rating(id) >= n ? '★' : '☆'}</button>`).join('')}</span>`;

/** Note + « visité » modifiables directement sous le nom d'un lieu labellisé. */
/** Pour l'instant, seule la note de l'utilisateur existe (pas de comptes) : on n'invente pas d'avis. */
const nAvis = id => store.rating(id) ? '1 avis (le vôtre)' : 'Aucun avis';
const controls = id => id ? `<div class="ctl"><span class="rate">${starsHtml(id)}<small data-navis="${esc(id)}">${nAvis(id)}</small></span><label class="vis-chk"><input type="checkbox" data-visit="${esc(id)}" ${store.isVisited(id) ? 'checked' : ''}> Visité</label>
  <label class="vis-chk wish"><input type="checkbox" data-wish="${esc(id)}" ${store.isWished(id) ? 'checked' : ''}> Envie d'y aller</label></div>` : '';

function busy(on, msg = 'Calcul en cours…') {
  state.busy = on;
  $('#busy').hidden = !on; $('#busy-msg').textContent = msg;
}

async function guard(fn) {
  try { await fn(); }
  catch (e) {
    console.error(e);
    toast(e instanceof ors.OrsError ? e.message : (e.message || 'Une erreur est survenue.'), 6500);
  } finally { busy(false); }
}

/** Position de l'utilisateur : simulée tant que le réglage n'est pas passé au GPS. */
const simPos = () => { const ps = store.settings().position; return ps?.mode === 'sim' ? ps.sim : null; };
function locate() {
  const sim = simPos();
  if (sim) return Promise.resolve({ name: sim.name, lat: sim.lat, lon: sim.lon, me: true, sim: true });
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Localisation non disponible sur cet appareil.'));
    navigator.geolocation.getCurrentPosition(
      p => res({ name: 'Ma position', lat: p.coords.latitude, lon: p.coords.longitude, me: true }),
      () => rej(new Error('Position refusée ou introuvable. Autorisez la localisation ou tapez une ville.')),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  });
}

/** Suggestions locales : villes exactes, lieux labellisés, puis communes. */
async function localSuggest(q, n = 8) {
  await loadCommunes();
  const nq = q.toLowerCase();
  const labelled = allPlaces().filter(p => p.name.toLowerCase().includes(nq)).slice(0, 3)
    .map(p => ({ name: p.name, dep: '', detail: `${p.dep} · ${LABELS[p.labels.find(l => l !== 'vpf') || p.labels[0]].short}`, lat: p.lat, lon: p.lon, placeId: p.id }));
  const local = searchCommunes(q, 6).map(c => ({ name: c.name, dep: c.dep, detail: DEPS[c.dep] || c.dep, lat: c.lat, lon: c.lon }));
  // « Rennes » = la ville, pas Rennes-le-Château ; un lieu labellisé du même nom passe devant la commune (il a une fiche).
  const same = (a, b) => a.name.toLowerCase() === b.name.toLowerCase() && Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
  const exactL = labelled.filter(l => l.name.toLowerCase() === nq);
  const exact = local.filter(c => c.name.toLowerCase() === nq && !labelled.some(l => same(l, c)));
  return [...exactL, ...exact, ...labelled.filter(l => !exactL.includes(l)), ...local.filter(c => !exact.includes(c) && !labelled.some(l => same(l, c)))].slice(0, n);
}
/** Adresses en plus, via ORS (si une clé est réglée). */
async function remoteSuggest(q, have = []) {
  if (!store.settings().orsKey || q.length < 4) return [];
  try {
    const g = await ors.geocode(q);
    return g.filter(x => !have.some(i => i.name === x.name)).slice(0, 4).map(x => ({ ...x, detail: x.detail || 'Adresse' }));
  } catch { return []; }   // la recherche locale suffit
}

let found = null;   // lieu cherché, mis en évidence sur la carte
let foundRoute = null;   // et sa route, si elle est calculée
let tapped = null;  // village touché pendant qu'une fonction est en cours : il passe devant dans la barre, jusqu'à la croix
let city = null;    // ville de la barre de recherche : elle y reste dans tous les modes, jusqu'à la croix ou une autre recherche
/** Ce que la barre de recherche affiche au repos : le lieu cherché, sinon celui de la fonction en cours. */
function activePlace() {
  const v = state.view;
  if (tapped || city) return tapped || city;
  if (v === 'route' && (state.route.trip || state.route.computing)) return state.route.B;
  if (v === 'around' && !state.around.off) return state.around.pos;
  if (v === 'loop' && state.loop.proposals.length) return state.loop.home;
  return null;
}
const activeName = () => { const p = activePlace(); return p ? (p.me ? 'Ma position' : p.name) : ''; };
let syncBar = () => {};
/** Croix de la barre : retire le lieu cherché et annule la fonction en cours (itinéraire, zone ou boucles) ; tous les lieux reviennent. */
function cancelMode() {
  if (tapped) {   // la croix retire d'abord le village touché ; la zone ou l'itinéraire en cours reste
    tapped = found = null; state.around.hi = null;
    closePlace(); mapx.highlight(null); placeHl = false;
    $$('#out [data-row].hi').forEach(li => li.classList.remove('hi'));
    syncBar(); return;
  }
  const v = state.view, on = p => !!(city && p && hav(city, p) < 0.1);   // ce qui concerne cette ville s'annule aussi dans les autres modes
  const offRoute = v === 'route' || on(state.route.B), offLoop = v === 'loop' || on(state.loop.home);
  found = city = null;
  if (offRoute) Object.assign(state.route, { B: null, vias: [], overrides: {}, trip: null, alts: null, city: null });
  Object.assign(state.around, { res: null, hi: null, off: true, pos: state.around.pos?.me ? state.around.pos : null });
  if (offLoop) Object.assign(state.loop, { proposals: [], sel: -1, home: null, city: null });
  if (v === 'book' || v === 'settings') { closePlace(); syncBar(); return; }
  state.around.off = true; go('around');   // retour à la carte seule, avec tous les lieux
}
/** La ville de la barre, sous la forme attendue par les formulaires. */
const cityPlace = () => ({ name: city.name, dep: city.dep || '', lat: city.lat, lon: city.lon, placeId: city.id || null });
const showFoundPlace = () => { mapx.highlight(found, null, { coords: foundRoute, onClick: () => tapPlace(found) }); placeHl = true; };

/** Barre de recherche en haut de la carte : chercher un lieu, le voir sur la carte, puis fiche / autour d'ici / y aller. */
function mapSearch() {
  const box = document.createElement('div');
  box.className = 'msearch';
  box.innerHTML = `
    <div class="ms-row">
      <div class="ms-bar">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>
        <input type="text" name="mdrt-q" placeholder="Rechercher un lieu…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Rechercher un lieu">
        <button type="button" class="ms-x" aria-label="Effacer" hidden>×</button>
      </div>
      <button type="button" class="ms-round" data-ms="me" aria-label="Recentrer sur ma position"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20.5 3.5 3.5 10.6l7.2 2.7 2.7 7.2z" fill="currentColor"/></svg></button>
      <button type="button" class="ms-round" data-ms="settings" aria-label="Réglages"><svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zm8.3 4.6.1-1.2-.1-1.2 2-1.6-2-3.4-2.4 1a8 8 0 0 0-2.1-1.2L15.4 3h-3.9l-.4 2.6A8 8 0 0 0 9 6.8l-2.4-1-2 3.4 2 1.6-.1 1.2.1 1.2-2 1.6 2 3.4 2.4-1a8 8 0 0 0 2.1 1.2l.4 2.6h3.9l.4-2.6a8 8 0 0 0 2.1-1.2l2.4 1 2-3.4z" fill="currentColor"/></svg></button>
    </div>
    <div class="cats" role="group" aria-label="Ce que je veux voir">${CATS.map(c => `<button type="button" class="cat" data-cat="${c.k}" aria-pressed="${!!(store.settings().cats || {})[c.k]}"${c.labels.length ? '' : ' data-soon'}>${c.icon} ${c.name}</button>`).join('')}</div>
    <ul role="listbox" hidden></ul>
    <div class="wx" hidden></div>`;
  mapx.addOverlay(box);
  weather = makeWeather($('.wx', box));
  const inp = $('input', box), ul = $('ul[role=listbox]', box), x = $('.ms-x', box);
  document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.wx')) weather.close(); }, true);   // toucher ailleurs referme la météo
  let items = [], cur = -1, seq = 0, past = false;   // past : la liste montre les recherches précédentes
  const render = () => { ul.innerHTML = (past && items.length ? '<li class="ms-past" role="presentation"><small>Recherches précédentes</small><button type="button" data-forget>Effacer</button></li>' : '') + items.map((it, i) => `<li role="option" data-i="${i}" aria-selected="${i === cur}"><span>${esc(it.name)}</span><small>${esc(it.detail || '')}</small></li>`).join(''); ul.hidden = !items.length; };
  syncBar = () => {   // pas pendant qu'on tape
    if (document.activeElement === inp) return;
    seq++; items = []; past = false; render();
    inp.value = activeName(); x.hidden = !inp.value;
    x.setAttribute('aria-label', inp.value ? `Annuler ${inp.value}` : 'Effacer');
  };
  const showPast = () => { items = store.recents(); cur = -1; past = true; render(); };
  const lookup = debounce(async () => {
    const q = inp.value.trim(), my = ++seq;
    x.hidden = !inp.value;
    if (!q) { showPast(); return; }
    past = false;
    if (q.length < 2) { items = []; render(); return; }
    items = await localSuggest(q); if (my !== seq) return; cur = items.length ? 0 : -1; render();
    const extra = await remoteSuggest(q, items);
    if (my === seq && extra.length) { items = [...items, ...extra].slice(0, 10); render(); }
  }, 180);
  const choose = it => {
    found = foundRoute = tapped = null; closePlace(); inp.blur();
    const p = (it.placeId && placeById(it.placeId)) || { name: it.name, dep: DEPS[it.dep] || it.dep || '', lat: it.lat, lon: it.lon, labels: [] };
    mapx.clearFound();
    // Le lieu s'affiche sur la carte ; sa fiche ne s'ouvre qu'en touchant son rond (ou son nom).
    store.addRecent({ name: it.name, dep: it.dep || '', detail: it.detail || '', lat: it.lat, lon: it.lon, placeId: it.placeId || null });
    city = p; syncBar();
    // Une fonction est en cours : elle s'applique tout de suite à cette ville.
    if (state.view === 'route' || state.view === 'loop' || (state.view === 'around' && !state.around.off)) { weather?.set(p); go(state.view, { tab: true }); return; }
    found = p;
    if (state.view !== 'around') { state.around.off = true; go('around'); found = p; }   // depuis le carnet ou les réglages : on revient à la carte
    if (isPhone()) drawer.set('mini');
    showFoundPlace();
    mapx.centerOn(p, 10);   // assez large pour situer le lieu dans sa région
    weather?.set(p);
  };
  inp.addEventListener('input', lookup);
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && items.length) { cur = (cur + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && items.length) { cur = (cur - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[cur]) choose(items[cur]); }
    else if (e.key === 'Escape') inp.blur();
  });
  inp.addEventListener('blur', () => setTimeout(() => { ul.hidden = true; if (activeName()) syncBar(); }, 150));
  inp.addEventListener('focus', () => { if (!inp.value || inp.value === activeName()) showPast(); else if (items.length) ul.hidden = false; if (inp.value) inp.select(); });
  let typing = false;   // texte en cours de frappe : la croix l'efface, sans annuler la fonction en cours
  x.addEventListener('pointerdown', e => { typing = document.activeElement === inp && inp.value !== activeName(); if (typing) e.preventDefault(); });
  x.onclick = () => {
    if (typing || !activeName()) { typing = false; seq++; inp.value = ''; x.hidden = true; inp.focus(); showPast(); }
    else { inp.blur(); cancelMode(); }
  };
  $('[data-ms="settings"]', box).onclick = () => go('settings');
  $('[data-ms="me"]', box).onclick = () => locate().then(me => { mapx.centerOn(me, Math.max(mapx.zoom(), 10)); if (state.view !== 'around') mapx.showMe(me, 0, { fit: false }); })
    .catch(e => toast(e.message || 'Position indisponible.'));
  $('.cats', box).onclick = e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    const c = CATS.find(x => x.k === b.dataset.cat);
    if (!c.labels.length) { toast(`${c.name} : bientôt. Pour l'instant l'app connaît les villages et les grands sites.`); return; }
    const cats = { village: true, site: true, ...(store.settings().cats || {}) };
    cats[c.k] = !cats[c.k];
    if (!Object.entries(cats).some(([k, v]) => v && CATS.find(x => x.k === k)?.labels.length)) { toast('Gardez au moins une catégorie.'); return; }
    store.setSettings({ cats }); b.setAttribute('aria-pressed', String(cats[c.k]));
    refreshPlaces();
  };
  // Au clic (et pas dès l'appui) : on peut faire défiler la liste au doigt sans rien choisir.
  ul.addEventListener('pointerdown', e => e.preventDefault());
  ul.addEventListener('click', e => {
    if (e.target.closest('[data-forget]')) { store.clearRecents(); showPast(); return; }
    const li = e.target.closest('li[data-i]'); if (li) choose(items[+li.dataset.i]);
  });
}

/** Actions communes à l'aperçu et au résultat de recherche. */
function placeAction(a, where, p) {
  if (!a) return;
  weather?.close();
  if (a !== 'fiche') {   // ce lieu devient celui de la barre de recherche
    if (!city || hav(city, where) > 0.1) city = p || { ...where, id: where.placeId };
    found = tapped = null;
  }
  if (a === 'fiche') openPlace(p, { from: state.view === 'around' ? state.around.pos : null });
  else if (a === 'around') { mapx.clearFound(); closePlace(); Object.assign(state.around, { pos: { name: where.name, dep: where.dep, lat: where.lat, lon: where.lon }, res: null, hi: null, autoDone: true }); go('around'); runAround(); }
  else if (a === 'go') {
    mapx.clearFound(); closePlace();
    guard(async () => {
      busy(true, 'Recherche de votre position…');
      const me = await locate();
      const r = state.route, sp = store.settings().split;
      Object.assign(r, { A: me, B: where, vias: [], overrides: {}, trip: null, alts: null, city, init: true, mode: sp.mode, value: { ...r.value, ...sp.value } });
      go('route');
      await computeRoute();   // on attend le calcul : l'itinéraire s'affiche tout de suite, avec le sablier pendant ce temps
    });
  }
}

/** Champ de recherche de lieu : lieux labellisés et communes (local), adresses via ORS. */
function placeField(root, { label, get, set, allowMe = true, allowPick = true }) {
  root.innerHTML = `
    <label class="lbl" for="${root.id}-i">${esc(label)}</label>
    <div class="pf">
      <div class="ac">
        <input id="${root.id}-i" type="search" autocomplete="off" placeholder="Ville, village ou adresse" role="combobox" aria-expanded="false" aria-controls="${root.id}-l">
        <ul id="${root.id}-l" role="listbox" hidden></ul>
      </div>
      ${allowMe ? `<button type="button" class="btn icon" data-me title="Où je suis" aria-label="Utiliser ma position">◎</button>` : ''}
      ${allowPick ? `<button type="button" class="btn icon" data-pick title="Choisir sur la carte" aria-label="Choisir sur la carte">⌖</button>` : ''}
    </div>`;
  const inp = $('input', root), ul = $('ul', root);
  let items = [], cur = -1, seq = 0;
  const show = v => { inp.value = v ? (v.me ? (v.sim ? `Ma position (simulée : ${v.name})` : 'Ma position') : v.name) : ''; };
  show(get());
  const close = () => { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  const render = () => {
    ul.innerHTML = items.map((x, i) => `<li role="option" data-i="${i}" aria-selected="${i === cur}"><span>${esc(x.name)}</span><small>${esc(x.detail || '')}</small></li>`).join('');
    ul.hidden = !items.length; inp.setAttribute('aria-expanded', String(!!items.length));
  };
  const choose = x => { set({ name: x.name, dep: x.dep || '', lat: x.lat, lon: x.lon, placeId: x.placeId || null }); show(get()); close(); };
  const lookup = debounce(async () => {
    const q = inp.value.trim(), my = ++seq;
    if (q.length < 2) { items = []; render(); return; }
    items = await localSuggest(q);
    cur = items.length ? 0 : -1; render();
    const extra = await remoteSuggest(q, items);
    if (my === seq && extra.length) { items = [...items, ...extra].slice(0, 10); render(); }
  }, 180);
  inp.addEventListener('input', lookup);
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && items.length) { cur = (cur + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && items.length) { cur = (cur - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[cur]) choose(items[cur]); }
    else if (e.key === 'Escape') close();
  });
  ul.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(items[+li.dataset.i]); } });
  inp.addEventListener('blur', () => setTimeout(() => { close(); show(get()); }, 150));
  root.querySelector('[data-me]')?.addEventListener('click', () => guard(async () => { busy(true, 'Recherche de votre position…'); set(await locate()); show(get()); }));
  root.querySelector('[data-pick]')?.addEventListener('click', () => {
    toast('Touchez la carte à l\'endroit voulu.');
    $('#app').classList.add('map-focus'); mapx.invalidate();
    const before = drawer?.state; if (isPhone()) drawer.set('mini');
    mapx.pickOnMap(async pt => {
      $('#app').classList.remove('map-focus'); mapx.invalidate();
      if (isPhone() && before) drawer.set(before);
      await loadCommunes();
      const c = nearestCommune(pt);
      set({ name: c ? c.name : 'Point choisi', dep: c?.dep || '', lat: pt.lat, lon: pt.lon }); show(get());
    });
  });
}

/** Choix des labels, en tête de chaque mode. */
function labelChips(root, onChange) {
  const s = store.settings();
  root.innerHTML = `<span class="lbl">Je veux voir</span><div class="chips">${Object.entries(LABELS).map(([k, v]) =>
    `<button type="button" class="chip" data-l="${k}" aria-pressed="${!!s.labels[k]}" style="--c:${v.color}"><i></i>${esc(v.short)}</button>`).join('')}</div>`;
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    const labels = { ...store.settings().labels, [b.dataset.l]: !store.settings().labels[b.dataset.l] };
    if (!Object.values(labels).some(Boolean)) { toast('Gardez au moins un label.'); return; }
    store.setSettings({ labels });
    $$('[data-l]').forEach(x => x.setAttribute('aria-pressed', String(!!labels[x.dataset.l])));
    mapx.showPlaces(activePlaces(), state.view !== 'around' && !!currentTrip());
    onChange?.();
  });
}

function avoidChips(root) {
  const a = store.settings().avoid;
  const names = { highways: 'Autoroutes', tollways: 'Péages', ferries: 'Ferries' };
  root.innerHTML = `<span class="lbl">Éviter</span><div class="chips">${Object.entries(names).map(([k, v]) =>
    `<button type="button" class="chip plain" data-av="${k}" aria-pressed="${!!a[k]}">${v}</button>`).join('')}</div>`;
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-av]'); if (!b) return;
    const avoid = { ...store.settings().avoid, [b.dataset.av]: !store.settings().avoid[b.dataset.av] };
    store.setSettings({ avoid });
    $$('[data-av]').forEach(x => x.setAttribute('aria-pressed', String(!!avoid[x.dataset.av])));
  });
}

function segmented(root, opts, value, onPick) {
  root.innerHTML = opts.map(([k, v]) => `<button type="button" class="seg-b" data-k="${k}" aria-pressed="${k === value}">${esc(v)}</button>`).join('');
  root.onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; $$('.seg-b', root).forEach(x => x.setAttribute('aria-pressed', String(x === b))); onPick(b.dataset.k); };
}

const currentTrip = () => state.view === 'route' ? state.route.trip : state.view === 'loop' ? state.loop.proposals[state.loop.sel] : null;

/* ---------- rendu d'un itinéraire (commun aux modes) ---------- */

function tripHtml(trip, { alts = false, saved = false, back = false } = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const loop = trip.kind === 'loop';
  const exact = !!trip.legs;
  let day = 1;
  const legLine = i => {
    const l = trip.legs?.[i];
    const a = pts[i], b = pts[i + 1];
    const estKm = hav(a, b) * 1.3;
    return `<div class="leg"><span>${l ? `<b>${km(l.km)}</b> · <b>${hm(l.hours)}</b>` : `≈ <b>${km(estKm)}</b> · ≈ <b>${hm(estKm / estSpeed())}</b> <small>(estimation)</small>`}</span>
      <span class="leg-go">${navButtons([a, b], { cls: '' })}</span></div>`;
  };
  const totKm = exact ? trip.km : trip.estKm, totH = exact ? trip.hours : trip.estKm / estSpeed();
  const head = `
    ${back ? '<button type="button" class="btn ghost back" data-act="back">← Voir tous les trajets</button>' : ''}
    <div class="sum">
      <div class="fig"><b>${exact ? '' : '≈ '}${km(totKm)}</b><span>${exact ? 'par la route' : 'estimation'}</span></div>
      <div class="fig"><b>${exact ? '' : '≈ '}${hm(totH)}</b><span>de conduite</span></div>
      <div class="fig"><b>${trip.stops.length}</b><span>arrêt${trip.stops.length > 1 ? 's' : ''}${loop ? ` · ${trip.days} j` : ''}</span></div>
    </div>`;
  const list = pts.map((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    if (loop && i === pts.length - 1) return `<li class="end"><span class="pin pin-end">⌂</span><div class="st"><div class="nm">Retour à ${esc(trip.A.me ? 'votre point de départ' : trip.A.name)}</div></div></li>`;
    const num = i === 0 ? (loop ? '⌂' : 'D') : end ? 'A' : i;
    const id = p.placeId && placeById(p.placeId) ? p.placeId : null;
    const nightTag = p.night ? `<span class="tag night">${esc(p.nightName ? 'Nuit du ' + p.nightName : 'Nuit · fin du jour ' + day)}</span>` : '';
    if (p.night) day++;
    const altInfo = a => a.legH ? `étape ≈ ${hm(a.legH)}` : a.legKm ? `étape ≈ ${km(a.legKm)}` : `à ${km(a.off)} de la route`;
    const altHtml = alts && !end && p.alts?.length ? `<details class="alts"><summary>Autres idées (${p.alts.length})</summary><ul>${p.alts.map((a, j) => `<li><button type="button" data-alt="${i - 1}" data-j="${j}"><span class="nm2">${esc(a.name)}</span><small>${esc(a.dep)} · ${a.labels.map(l => LABELS[l].short).join(', ')} · ${altInfo(a)}</small></button></li>`).join('')}</ul></details>` : '';
    const tags = p.forced ? `<span class="tag forced">Étape imposée</span>${labelTags(p.labels, p)}` : p.free ? '<span class="tag free">Arrêt libre : aucun lieu labellisé assez proche</span>' : labelTags(p.labels, p);
    return `<li class="${end ? 'end' : ''}">
      <span class="pin pin-${end ? 'end' : p.forced ? 'forced' : p.night ? 'night' : p.free ? 'free' : 'stop'}">${num}</span>
      <div class="st">
        <button type="button" class="nm link" data-open="${i}">${esc(p.me ? 'Ma position' : p.name)}</button>
        <div class="meta">${esc(p.me ? '' : placeLabel(p))}${p.off > 2 && !end ? ` · ${km(p.off)} de détour` : ''}</div>
        ${end ? '' : `<div class="tags">${tags}${nightTag}</div>`}
        ${end ? '' : controls(id)}
        ${altHtml}
      </div>
      ${i < pts.length - 1 ? legLine(i) : ''}
    </li>`;
  }).join('');
  // Route alternative choisie : on envoie aussi son point de passage, sinon l'app de navigation reprendrait la plus rapide.
  const exp = trip.pass && !trip.stops.length ? [trip.A, trip.pass, trip.B] : pts;   // trip.pass : anciens trajets du carnet
  const actions = `
    <div class="acts">
      ${saved ? '' : '<button type="button" class="btn primary" data-act="save">Enregistrer dans le carnet</button>'}
      ${navButtons(exp)}
      <button type="button" class="btn" data-act="pdf">Road book PDF</button>
      ${Object.keys(state.route.overrides).length && trip.kind === 'route' ? '<button type="button" class="btn" data-act="reset">Arrêts proposés d\'origine</button>' : ''}
    </div>
    <p class="hint">${exact ? '' : 'Distances et durées estimées : le calcul exact a échoué' + (trip.error ? ` (${esc(trip.error)})` : '') + '. '}« Naviguer » ouvre l'app de navigation de votre appareil, qui recalcule sa propre route entre les arrêts.</p>`;
  return head + `<ol class="tl">${list}</ol>` + actions;
}

function bindTrip(root, trip, { onAlt, onSaved, onBack } = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  root.onclick = e => {
    const o = e.target.closest('[data-open]');
    if (o) { const i = +o.dataset.open; openPlace(pts[i], { from: i > 0 ? pts[i - 1] : null }); return; }
    const a = e.target.closest('[data-alt]');
    if (a) {
      const i = +a.dataset.alt, alt = trip.stops[i].alts[+a.dataset.j];
      mapx.highlight(alt, pts[i]);
      openPlace(alt, { from: pts[i], choose: onAlt ? () => onAlt(i, alt.placeId) : null });
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') {
      const name = trip.title || `${trip.A.me ? 'Ma position' : trip.A.name} → ${trip.B.me ? 'Ma position' : trip.B.name}`;
      const t = store.saveTrip({ ...trip, title: name });
      trip.id = t.id; trip.title = name;
      toast(`« ${name} » est dans le carnet.`); onSaved?.();
      e.target.closest('[data-act]').remove();
    } else if (act === 'pdf') {
      guard(async () => {
        busy(true, 'Préparation du road book…');
        const desc = {};
        await Promise.all(trip.stops.filter(s => s.placeId).map(async s => { const d = await describe(s).catch(() => null); const o = ownDesc(s.placeId); desc[s.placeId] = o ? { ...(d || {}), text: o.why, own: true } : d; }));
        await printRoadbook(trip, desc);
      });
    } else if (act === 'reset') { state.route.overrides = {}; runRoute(); }
    else if (act === 'back') onBack?.();
  };
}

/* ---------- mode itinéraire ---------- */

function viewRoute() {
  const r = state.route;
  const last = store.lastRoute();
  if (!r.init) { r.init = true; const sp = store.settings().split; if (sp) Object.assign(r, { mode: sp.mode, value: { ...r.value, ...sp.value } }); }
  // Ville de la barre de recherche : l'itinéraire vers elle se calcule et s'affiche tout de suite.
  const fresh = city && r.city !== city;
  if (fresh) Object.assign(r, { B: cityPlace(), vias: [], overrides: {}, trip: null, alts: null, city });
  if (last && !r.A && !r.B) Object.assign(r, { A: last.A, B: last.B, vias: last.vias || [] });
  $('#panel').innerHTML = `
    <section class="card" id="out" hidden></section>
    <details class="card asearch" id="rform" ${r.trip ? '' : 'open'}>
      <summary><span class="as-t">${r.trip ? 'Modifier l\'itinéraire' : 'Itinéraire'}</span><span class="as-s">${esc(r.A ? (r.A.me ? 'Ma position' : r.A.name) : 'Départ')} → ${esc(r.B ? r.B.name : 'arrivée')}</span></summary>
      <div id="fa" class="fld"></div>
      <div id="vias"></div>
      <button type="button" class="btn ghost" id="addvia">＋ Ajouter une étape imposée</button>
      <div id="fb" class="fld"></div>
      <button type="button" class="btn ghost" id="swap">⇅ Inverser départ et arrivée</button>
      <span class="lbl">Découper par (un seul critère à la fois)</span>
      <div class="seg" id="mode"></div>
      <div class="fld"><label class="lbl" for="val" id="vall"></label><input type="number" id="val" inputmode="decimal" min="0"><p class="hint" id="valh"></p></div>
      <button type="button" class="btn primary wide" id="go">Calculer l'itinéraire</button>
      <p class="hint">Le calcul se lance tout seul dès que le départ et l'arrivée sont choisis. Découpage par défaut : ⚙ Réglages.</p>
    </details>`;
  const auto = () => { if (r.A && r.B && !r.vias.some(v => !v)) { readVal(); runRoute(); } };   // départ + arrivée choisis : on calcule tout de suite
  placeField($('#fa'), { label: 'Départ', get: () => r.A, set: v => { r.A = v; r.overrides = {}; auto(); } });
  placeField($('#fb'), { label: 'Arrivée', get: () => r.B, set: v => { r.B = v; r.overrides = {}; auto(); } });
  const renderVias = () => {
    $('#vias').innerHTML = r.vias.map((_, i) => `<div class="fld via"><div id="via${i}"></div><button type="button" class="btn ghost rm" data-rmvia="${i}" aria-label="Retirer cette étape">✕ Retirer</button></div>`).join('');
    r.vias.forEach((_, i) => placeField($(`#via${i}`), { label: `Étape imposée ${r.vias.length > 1 ? i + 1 : ''} (chez des amis, un rendez-vous…)`, get: () => r.vias[i], set: v => { r.vias[i] = v; r.overrides = {}; auto(); } }));
    $('#addvia').hidden = r.vias.length >= 3;
  };
  renderVias();
  $('#addvia').onclick = () => { r.vias.push(null); renderVias(); $(`#via${r.vias.length - 1}-i`)?.focus(); };
  $('#vias').onclick = e => { const b = e.target.closest('[data-rmvia]'); if (b) { r.vias.splice(+b.dataset.rmvia, 1); r.overrides = {}; renderVias(); } };
  const valLabel = { n: 'Nombre d\'arrêts entre départ et arrivée', km: 'Distance maximum entre deux arrêts (km)', h: 'Durée de conduite maximum entre deux arrêts (heures)' };
  const valHint = { n: 'Exactement ce nombre d\'arrêts, quelle que soit la longueur des étapes.', km: 'Les étapes restent au plus près de cette distance, sans la dépasser de plus de 10 % environ.', h: 'Les étapes restent au plus près de cette durée, sans la dépasser de plus de 10 % environ.' };
  const readVal = () => { const v = parseFloat(String($('#val').value).replace(',', '.')); if (isFinite(v) && v >= 0) r.value[r.mode] = v; };
  const syncVal = () => { $('#vall').textContent = valLabel[r.mode]; $('#valh').textContent = valHint[r.mode]; $('#val').value = r.value[r.mode]; $('#val').step = r.mode === 'h' ? '0.25' : '1'; };
  segmented($('#mode'), [['n', 'Nombre d\'arrêts'], ['km', 'Distance'], ['h', 'Durée']], r.mode, k => { readVal(); r.mode = k; syncVal(); });
  syncVal();
  $('#val').addEventListener('input', readVal);
  $('#swap').onclick = () => { [r.A, r.B] = [r.B, r.A]; r.vias.reverse(); r.overrides = {}; viewRoute(); };
  $('#go').onclick = () => { readVal(); r.overrides = {}; runRoute(); };
  $('#val').addEventListener('keydown', e => { if (e.key === 'Enter') $('#go').click(); });
  if (r.trip) renderRoute(); else mapx.clearTrip();
  if (fresh) {
    if (r.A) runRoute();
    else guard(async () => {
      busy(true, 'Recherche de votre position…');
      const me = await locate();
      if (r.city !== city || state.view !== 'route') return;
      r.A = me; viewRoute(); await computeRoute();
    });
  }
}

function runRoute() {
  const r = state.route;
  if (!r.A || !r.B) { toast('Choisissez un départ et une arrivée.'); return; }
  if (r.vias.some(v => !v)) { toast('Choisissez le lieu de chaque étape imposée, ou retirez-la.'); return; }
  if (r.mode === 'h' && r.value.h < 0.25) { toast('Une étape doit durer au moins 15 minutes.'); return; }
  if (r.mode === 'km' && r.value.km < 5) { toast('Une étape doit faire au moins 5 km.'); return; }
  return guard(computeRoute);
}
async function computeRoute() {
  const r = state.route;
  busy(true, 'Calcul de l\'itinéraire…');
  const out = $('#out'); if (out) { out.hidden = false; out.innerHTML = `<h2>${esc(r.A.me ? 'Ma position' : r.A.name)} → ${esc(r.B.name)}</h2><p class="hint">Calcul de l'itinéraire par les petites routes…</p>`; }
  store.setLastRoute({ A: r.A, B: r.B, vias: r.vias, mode: r.mode, value: r.value });
  r.computing = true; syncBar();
  const key = altKey();
  if (r.alts?.key !== key) r.alts = null;
  const base = r.alts?.sel ? r.alts.routes[r.alts.sel] : undefined;
  try {
    const t = await planRoute({ A: r.A, B: r.B, vias: r.vias, mode: r.mode, value: r.value[r.mode], base }, r.overrides);
    r.computing = false;
    if (!r.B) return;   // annulé entre-temps
    r.trip = t;
  } catch (e) {
    r.computing = false; syncBar();
    if (out) out.innerHTML = `<h2>Itinéraire non calculé</h2><p class="hint warn">${esc(e.message || 'Erreur inconnue')}</p><button type="button" class="btn primary" id="retry">Réessayer</button>`;
    $('#retry')?.addEventListener('click', () => runRoute());
    throw e;
  }
  // L'utilisateur a pris pour arrêt la visite d'une autre route : on en cherche d'autres.
  if (r.alts && !r.alts.sel && r.alts.routes.some(x => x.own && r.trip.stops.some(q => q.placeId === x.own.placeId))) r.alts = null;
  if (r.alts) {   // les autres routes restent valables si le découpage n'a pas changé ; sinon elles sont à redécouper
    const o = r.trip.opts, same = Object.entries(r.alts.trips).filter(([, t]) => t.opts.mode === o.mode && t.opts.value === o.value);
    r.alts.trips = { ...Object.fromEntries(same), [r.alts.sel]: r.trip };
  }
  renderRoute(true);
  if (!r.alts) loadAlts(key);
}

/* Routes alternatives : calculées après l'itinéraire principal, pour que celui-ci s'affiche tout de suite. */
const altKey = () => { const r = state.route, s = store.settings(); return JSON.stringify([r.A, r.B, ...r.vias].map(p => p && [p.lat, p.lon]).concat([s.avoid, s.slowFactor, r.mode === 'n' && r.value.n < 1])); };
async function loadAlts(key) {
  const r = state.route, trip = r.trip;
  r.alts = { key, routes: [], sel: 0, trips: { 0: trip }, loading: true };
  const mine = r.alts;
  renderAlts();
  let res;
  try { res = await altRoutes({ A: r.A, B: r.B, vias: r.vias, trip }); } catch (e) { res = { routes: [], trips: [], error: e }; }
  mine.loading = false; mine.routes = res.routes; res.trips.forEach((t, i) => { mine.trips[i] ??= t; }); mine.error = res.error?.message || null;
  if (r.alts === mine && state.view === 'route') renderAlts(true);
}
/** Durée d'une route : exacte si ses arrêts sont calculés, sinon estimée avec les mêmes détours que la route affichée. */
function altTime(i) {
  const al = state.route.alts, t = al.trips[i];
  if (t) return { hours: t.hours, km: t.km, about: false };
  const cur = al.trips[al.sel], b = al.routes[al.sel], n = cur.stops.length > cur.vias.length;
  return { hours: al.routes[i].hours * (n ? cur.hours / b.hours : 1), km: al.routes[i].km * (n ? cur.km / b.km : 1), about: n };
}
/** Une couleur fixe par route : elle ne change pas quand on en choisit une autre. */
const altColor = i => mapx.TRIP_COLORS[i % 4];
/** Autres routes sur la carte (une couleur chacune, durée posée dessus) et dans le volet. */
function renderAlts(fit = false) {
  const al = state.route.alts, el = $('#alts');
  if (!al || !el) return;
  if (al.loading) { el.innerHTML = '<p class="hint">Recherche de deux autres routes…</p>'; mapx.showAlts([]); return; }
  if (al.routes.length < 2) { el.innerHTML = `<p class="hint">${al.error ? `Autres routes non calculées. ${esc(al.error)}` : 'Pas d\'autre route avec une visite qui vaille le détour.'}</p>`; mapx.showAlts([]); return; }
  const T = al.routes.map((_, i) => altTime(i)), tx = t => (t.about ? '≈ ' : '') + hm(t.hours);
  el.innerHTML = `<span class="lbl">${al.routes.length} routes possibles</span><div class="alt-l">${al.routes.map((x, i) =>
    `<button type="button" class="alt-b" data-ri="${i}" aria-pressed="${i === al.sel}" style="--c:${altColor(i)}"><i></i><b>${tx(T[i])}</b><span>${km(T[i].km)}</span><small>${x.own ? `visite de ${esc(x.own.name)}` : 'la plus directe'}</small></button>`).join('')}</div>`;
  el.onclick = e => { const b = e.target.closest('[data-ri]'); if (b) pickAlt(+b.dataset.ri); };
  mapx.showAlts(al.routes.map((x, i) => ({ coords: al.trips[i]?.coords || x.coords, label: tx(T[i]), stop: x.own, selected: i === al.sel, color: altColor(i) })), { fit, onPick: pickAlt, pins: [state.route.trip.A, ...state.route.trip.stops, state.route.trip.B, ...al.routes.map(x => x.own).filter(Boolean)] });
}
/** Choisit une des routes : ses arrêts sont calculés le long de son tracé. */
function pickAlt(i) {
  const r = state.route, al = r.alts;
  if (!al || i === al.sel || !al.routes[i]) return;
  const show = t => { al.sel = i; al.trips[i] = t; r.trip = t; r.overrides = {}; renderRoute(false); };
  if (al.trips[i]) { show(al.trips[i]); return; }
  guard(async () => {
    busy(true, 'Calcul de cette route…');
    const o = r.trip.opts;
    const t = await planRoute({ A: r.A, B: r.B, vias: r.vias, mode: o.mode, value: o.value, base: i ? al.routes[i] : undefined }, {});
    if (r.alts === al) show(t);
  });
}

function renderRoute(fit = false) {
  const r = state.route, out = $('#out');
  if (!out || !r.trip) return;
  const t = r.trip, o = t.opts;
  const longest = t.legs.reduce((m, l) => Math.max(m, o.mode === 'h' ? l.hours : l.km), 0);
  const target = o.mode === 'km' ? `Cible : ${km(o.value)} maximum entre deux arrêts. Étape la plus longue : ${km(longest)}.`
    : o.mode === 'h' ? `Cible : ${hm(o.value)} de conduite maximum entre deux arrêts. Étape la plus longue : ${hm(longest)}.`
    : `${t.stops.length - t.vias.length} arrêt${t.stops.length - t.vias.length > 1 ? 's' : ''} répartis sur le trajet${t.vias.length ? `, plus ${t.vias.length} étape${t.vias.length > 1 ? 's' : ''} imposée${t.vias.length > 1 ? 's' : ''}` : ''}.`;
  const warn = o.mode !== 'n' && t.worst > 1.18 ? `<p class="hint warn">Une étape dépasse la cible : il n'y a pas de route ni de village qui permette de couper plus juste à cet endroit. Choisissez une autre idée d'arrêt si besoin.</p>` : '';
  out.hidden = false;
  out.innerHTML = `<h2>${esc(r.A.me ? 'Ma position' : r.A.name)} → ${esc(r.B.me ? 'Ma position' : r.B.name)}</h2><p class="hint" style="margin:0 0 6px">${target}</p>${warn}<div id="alts"></div>` + tripHtml(t, { alts: true });
  bindTrip(out, t, { onAlt: (i, pid) => { for (const k of Object.keys(r.overrides)) if (+k > i) delete r.overrides[k]; r.overrides[i] = pid; closePlace(); runRoute(); } });
  syncBar();
  mapx.showPlaces(activePlaces(), true);
  const look = { color: altColor(r.alts?.sel || 0), weight: 7 };
  mapx.showTrip(t, { ...look, fit, onStopClick: (p, i) => openPlace(p, { from: i > 0 ? [t.A, ...t.stops][i - 1] : null }) });
  if (isPhone() && fit) { const f = $('#rform'); if (f) f.open = false; drawer.set('mini'); $('#panel').scrollTop = 0; mapx.showTrip(t, { ...look, fit: true, onStopClick: (p, i) => openPlace(p, { from: i > 0 ? [t.A, ...t.stops][i - 1] : null }) }); }
  renderAlts(fit);
}

/* ---------- mode autour de moi ---------- */

/* Rayon du cercle (km à vol d'oiseau). Pendant qu'on le règle : estimé avec la même vitesse que le calcul sans clé
   (58 km/h sur la route, route = vol d'oiseau × 1,3, réglage « voiture lente » compris). Après le calcul : calé sur
   le lieu gardé le plus éloigné, pour qu'il n'y ait pas de bande vide au bord. */
const kmToH = k => Math.min(3, Math.max(0.25, Math.round(k / crowSpeed() * 4) / 4));
const kmToRoadKm = k => Math.min(250, Math.max(10, Math.round(k * ROAD_FACTOR / 10) * 10));
const estRadius = a => a.limit === 'km' ? a.maxKm / ROAD_FACTOR : a.maxH * crowSpeed();
const aroundRadius = a => {
  const r = a.res, cur = a.limit === 'h' ? a.maxH : a.maxKm;
  return r?.zoneKm && r.limit === a.limit && r.value === cur ? r.zoneKm : estRadius(a);
};
/** Cercle d'Autour de moi : sa poignée montre la durée de route et se tire pour changer la zone. */
function zoneOpts(a) {
  return {
    // Au repos, la poignée affiche la valeur choisie ; pendant qu'on la tire, celle qui correspond au rayon.
    label: (k, dragging) => a.limit === 'km' ? km(dragging ? kmToRoadKm(k) : a.maxKm) : `≈ ${hm(dragging ? kmToH(k) : a.maxH)} de route`,
    onResize: k => {
      if (a.limit === 'km') a.maxKm = kmToRoadKm(k);
      else a.maxH = kmToH(k);
      a.res = null; a.hi = null; a.autoDone = true;
      viewAround(); runAround();
    }
  };
}

function viewAround() {
  const a = state.around;
  $('#panel').innerHTML = `
    <section class="card" id="out" hidden></section>
    <details class="card asearch" id="aform" ${a.res ? '' : 'open'}>
      <summary><span class="as-t">Autour</span><span class="as-s" id="asum"></span></summary>
      <div id="fp" class="fld"></div>
      <span class="lbl">Jusqu'où ? Le dernier curseur touché compte.</span>
      <div class="lim" id="limh"><label class="lbl" for="maxh">Trajet maximum : <b id="maxhv"></b></label><input type="range" id="maxh" min="0.25" max="3" step="0.25"></div>
      <div class="lim" id="limkm"><label class="lbl" for="maxkm">Distance maximum : <b id="maxkmv"></b></label><input type="range" id="maxkm" min="10" max="250" step="10"></div>
      <button type="button" class="btn primary wide" id="go">Trouver des villages</button>
      ${simPos() ? `<p class="hint simnote">📍 Position simulée : <b>${esc(simPos().name)}</b>. Pour utiliser le GPS du téléphone : ⚙ Réglages › Position.</p>` : ''}
    </details>`;
  placeField($('#fp'), { label: 'Point de départ', get: () => a.pos, set: v => { a.pos = v; a.res = null; drawZone(true); sync(); } });
  const sync = () => {
    $('#maxh').value = a.maxH; $('#maxhv').textContent = hm(a.maxH);
    $('#maxkm').value = a.maxKm; $('#maxkmv').textContent = km(a.maxKm);
    $('#limh').classList.toggle('off', a.limit !== 'h'); $('#limkm').classList.toggle('off', a.limit !== 'km');
    const n = Object.values(store.settings().labels).filter(Boolean).length;
    $('#asum').textContent = `${a.pos ? (a.pos.me ? (a.pos.sim ? `${a.pos.name} (simulée)` : 'Ma position') : a.pos.name) : 'Choisir un départ'} · ${a.limit === 'h' ? hm(a.maxH) : km(a.maxKm)} · ${n} label${n > 1 ? 's' : ''}`;
  };
  const drawZone = fit => { a.off = false; markTab(); syncBar(); if (a.pos) weather?.set(a.pos);
    if (a.pos) mapx.showMe(a.pos, aroundRadius(a), { fit, keepHighlight: !!a.hi, ...zoneOpts(a) }); };
  sync();
  $('#maxh').oninput = e => { a.maxH = +e.target.value; a.limit = 'h'; sync(); drawZone(false); };
  $('#maxkm').oninput = e => { a.maxKm = +e.target.value; a.limit = 'km'; sync(); drawZone(false); };
  ['#limh', '#limkm'].forEach((sel, i) => $(sel).addEventListener('pointerdown', () => { a.limit = i ? 'km' : 'h'; sync(); drawZone(false); }));
  $('#go').onclick = () => runAround();
  mapx.clearTrip();
  if (a.res) renderAround(false);
  else if (a.off && a.pos) { weather?.set(a.pos); mapx.showMe(a.pos, 0, { fit: false }); mapx.showPlaces(activePlaces()); }   // annulé par la croix
  else if (a.pos) { drawZone(true); autoAround(); }
  else locate().then(p => { a.pos = p; if (state.view === 'around') viewAround(); }).catch(() => {});
}

/** À l'ouverture de l'app : lance tout seul la recherche autour de la position (une fois). */
function autoAround() {
  const a = state.around;
  if (a.autoDone || a.res || !a.pos) return;
  a.autoDone = true;
  if (store.settings().orsKey) runAround();
  else toast('Ajoutez votre clé OpenRouteService (⚙) pour voir les villages à moins de 1 h 30.', 7000);
}

function runAround() {
  const a = state.around;
  if (!a.pos) { toast('Choisissez un point de départ ou utilisez votre position.'); return; }
  a.off = false; markTab(); syncBar();
  guard(async () => {
    busy(true, 'Calcul des temps de trajet…');
    const res = await aroundMe(a.pos, a.limit === 'h' ? a.maxH : Infinity, a.limit === 'km' ? a.maxKm : null);
    if (a.off) return;   // annulé entre-temps
    a.res = res;
    a.res.limit = a.limit; a.res.value = a.limit === 'h' ? a.maxH : a.maxKm;
    a.hi = null;
    if (isPhone()) { drawer.set('mini'); const f = $('#aform'); if (f) f.open = false; }
    renderAround(true);
  });
}

/** Met un village en évidence (liste + carte) et calcule son trajet par les petites routes. */
function pickAround(id, { scroll = false, fromMap = false, swap = false } = {}) {
  const a = state.around, p = placeById(id);
  if (!p) return;
  a.hi = id;
  $$('#out [data-row]').forEach(li => li.classList.toggle('hi', li.dataset.row === id));
  const row = $(`#out [data-row="${CSS.escape(id)}"]`);
  if (scroll && row && !isPhone()) { const pn = $('#panel'), r0 = row.getBoundingClientRect(), p0 = pn.getBoundingClientRect();
    if (r0.top < p0.top || r0.bottom > p0.bottom) pn.scrollTo({ top: pn.scrollTop + r0.top - p0.top - 60, behavior: 'smooth' }); }
  const open = () => openPlace(p, { from: a.pos }), e = road(a.pos, p), kind = drawnKind();
  // Vrai tracé dès qu'on l'a ; rien pendant le calcul ; pointillé seulement si la route n'a pas pu être calculée.
  const draw = () => { if (a.hi === id && kind === drawnKind()) mapx.highlight(p, e.err ? a.pos : null, { coords: e.r?.coords, onClick: open, label: !fromMap }); };
  const fit = () => { draw(); if (swap && a.hi === id && kind === drawnKind()) mapx.fitHighlight(); };
  if (!(swap && e.busy)) fit();   // en changeant de route, l'ancienne reste visible pendant le calcul
  if (e.busy) e.done.then(fit);
}

/* Route précise d'un point à un lieu, avec les options de l'utilisateur. Gardée en mémoire : la fiche, la carte et
   le survol partagent le même calcul. Entrée : { busy, done, r: route, err: 'nokey' ou message }. */
const roads = new Map();
/* Deux trajets par lieu : le plus rapide, et le tranquille, sans autoroute ni péage. Les ferries suivent les réglages. */
const fastAvoid = () => ({ highways: false, tollways: false, ferries: !!store.settings().avoid.ferries });
const calmAvoid = () => ({ highways: true, tollways: true, ferries: !!store.settings().avoid.ferries });
/** Celui qu'on trace sur la carte : celui touché dans la fiche (gardé d'un lieu à l'autre), sinon le tranquille, sauf si les réglages acceptent autoroutes et péages. */
let roadPick = null;   // 'fast' ou 'calm'
const drawnKind = () => { const a = store.settings().avoid; return roadPick || (a.highways || a.tollways ? 'calm' : 'fast'); };
const drawnAvoid = () => drawnKind() === 'calm' ? calmAvoid() : fastAvoid();
function road(from, p, { retry = false, avoid = drawnAvoid() } = {}) {
  const s = store.settings();
  if (!s.orsKey) return { err: 'nokey' };
  const k = JSON.stringify([from.lat, from.lon, p.lat, p.lon, avoid, s.slowFactor, s.orsKey]);
  let e = roads.get(k);
  if (!e || (e.err && retry)) {
    e = { busy: true };
    e.done = ors.route([from, p], { avoid }).then(r => { e.r = r; }, x => { e.err = x.message || 'Erreur inconnue.'; }).then(() => { e.busy = false; });
    roads.set(k, e);
  }
  return e;
}

/** Survol d'un lieu à la souris dans Autour de moi : sa route s'affiche, sans ouvrir la fiche. */
let hoverId = null, hoverT = 0;
function hoverPlace(p) {
  clearTimeout(hoverT); hoverId = p?.id || null; mapx.showHover(null);
  const a = state.around;
  if (!p || state.view !== 'around' || !a.pos || a.hi === p.id) return;
  hoverT = setTimeout(() => {   // on attend que la souris s'arrête : traverser la carte ne lance pas de calcul
    const e = road(a.pos, p, { retry: true }), show = () => { if (hoverId === p.id && e.r) mapx.showHover(e.r.coords); };
    show(); e.done?.then(show);
  }, 220);
}

/* Temps de route dans la fiche : précis dès que la route est calculée, estimé (≈) en attendant ou en cas d'échec. */
let fiche = null;   // { p, from, res, e }
function ficheTimeHtml() {
  const f = fiche;
  if (!f?.from || hav(f.from, f.p) < 0.3) return '';
  const est = hav(f.from, f.p) * ROAD_FACTOR, { fast, calm } = f;
  const src = f.from.me ? (f.from.sim ? `${f.from.name} (position simulée)` : 'ma position') : f.from.name;
  // Toucher une durée trace sa route ; l'autre durée s'éclaircit. Pas quand la carte montre déjà un itinéraire ou une boucle.
  const pickable = f.draw || state.view === 'around';
  const line = (e, icon, txt, kind) => {
    const t = `<i role="img" aria-label="${txt}">${icon}</i> ${e?.r ? `<b>${hm(e.r.hours)}</b> · ${km(e.r.km)}` : e?.busy || !e ? '<b>…</b>' : '<b>non calculé</b>'}`;
    return pickable ? `<button type="button" class="pv-t" data-road="${kind}" aria-pressed="${kind === drawnKind()}" title="${txt} : voir la route">${t}</button>` : `<span class="pv-t" title="${txt}">${t}</span>`;
  };
  const err = fast?.err || calm?.err;
  if (err && !fast?.r && !calm?.r) return `<p class="pv-time"><b>≈ ${hm(est / estSpeed())}</b> · ≈ ${km(est)}</p><div class="pv-slow">${err === 'nokey'
    ? '<span class="slow-err">Durée estimée : il manque la clé OpenRouteService sur cet appareil.</span><button type="button" class="btn" data-slowfix="key">Ajouter la clé pour le temps précis et la vraie route</button>'
    : `<span class="slow-err">Durée estimée, la vraie route n'a pas pu être calculée. ${esc(err)}</span><button type="button" class="btn" data-slowfix="retry">Réessayer</button>`}</div>`;
  return `<p class="pv-time pv-two">${line(fast, '🐆', 'Le plus rapide', 'fast')}${line(calm, '🐢', 'Sans autoroute ni péage', 'calm')}</p>`
    + `<div class="pv-slow"><small>depuis ${esc(src)}</small>${err ? '<button type="button" class="btn" data-slowfix="retry">Réessayer</button>' : ''}</div>`;
}
const paintFiche = () => {
  const el = document.querySelector('[data-ftime]'); if (!el) return;
  const had = el.contains(document.activeElement) && document.activeElement.dataset.road;
  el.innerHTML = ficheTimeHtml();
  if (had) el.querySelector(`[data-road="${had}"]`)?.focus({ preventScroll: true });   // le clavier garde sa place
};
/** Prépare le temps de route de la fiche ouverte ; le tracé s'ajoute sur la carte si le lieu vient d'Autour de moi. */
function ficheRoad(f, retry = false, swap = false) {
  f.calm = road(f.from, f.p, { retry, avoid: calmAvoid() });
  // Le plus rapide est déjà connu si le lieu vient de la liste d'Autour de moi.
  if (drawnKind() === 'fast') f.exact = true;   // la vraie route a été demandée : on garde sa durée
  f.fast = f.res && !f.exact && !state.around.res?.estimated ? { r: f.res } : road(f.from, f.p, { retry, avoid: fastAvoid() });
  const e = f.e = road(f.from, f.p, { retry }); paintFiche();
  for (const x of [f.calm, f.fast]) x.done?.then(() => { if (fiche === f) paintFiche(); });
  const draw = () => {
    if (fiche !== f || f.e !== e) return;
    paintFiche();
    if (f.draw) {
      if (f.p === found) foundRoute = f.e.r?.coords || null;
      mapx.highlight(f.p, f.e.err ? f.from : null, { coords: f.e.r?.coords, label: false });
    }
    if (sheet.state === 'peek' || (swap && f.draw)) mapx.fitHighlight();
  };
  if (f.e.busy) f.e.done.then(draw); else draw();
}
function onSlowFix(e) {
  const k = e.target.closest('[data-road]');
  if (k) {
    if (!fiche?.from || k.dataset.road === drawnKind()) return;
    roadPick = k.dataset.road;
    ficheRoad(fiche, true, true);
    if (!fiche.draw && state.around.hi) pickAround(state.around.hi, { fromMap: true, swap: true });
    return;
  }
  const b = e.target.closest('[data-slowfix]'); if (!b) return;
  if (b.dataset.slowfix === 'key') { go('settings'); $('#key')?.focus(); }
  else if (fiche) { ficheRoad(fiche, true); if (state.view === 'around' && state.around.hi) pickAround(state.around.hi, { fromMap: true }); }
}
/** iPhone : si aucune app ne s'ouvre avec l'adresse de navigation du système, on propose Plans. */
function onNavLink(e) {
  const l = e.target.closest('[data-navfb]'); if (!l) return;
  let left = false;
  const gone = () => { if (document.hidden) left = true; };
  document.addEventListener('visibilitychange', gone);
  setTimeout(() => {
    document.removeEventListener('visibilitychange', gone);
    if (left) return;
    toast('', 9000);
    const t = $('#toast'), k = document.createElement('a');
    k.href = l.dataset.navfb; k.target = '_blank'; k.rel = 'noopener'; k.textContent = 'Ouvrir dans Plans';
    t.append('Rien ne s\'est ouvert ? ', k);
  }, 2500);
}

function renderAround(fit) {
  const a = state.around, out = $('#out'); if (!out) return;
  const items = [...a.res.items];
  const sorters = { interest: (x, y) => y.interest - x.interest || x.hours - y.hours, km: (x, y) => x.km - y.km, h: (x, y) => x.hours - y.hours };
  const wish = x => store.isWished(x.place.id);
  items.sort((x, y) => wish(y) - wish(x) || sorters[a.sort](x, y));   // les envies toujours en haut
  out.hidden = false;
  out.innerHTML = `
    <h2 class="res-t">${items.length} lieu${items.length > 1 ? 'x' : ''} à moins de ${a.res.limit === 'h' ? hm(a.res.value) : km(a.res.value)}</h2>
    <p class="res-s">autour de ${esc(a.pos.me ? (a.pos.sim ? a.pos.name + ' (position simulée)' : 'ma position') : a.pos.name)} · touchez un lieu pour sa fiche</p>
    <div class="seg" id="sort"></div>
    <p class="hint" style="margin:6px 0 8px">${a.res.estimated
      ? `${typeof a.res.estimated === 'string' ? esc(a.res.estimated) + ' ' : ''}Durées et distances <b>estimées</b> (vol d'oiseau × 1,3)${store.settings().orsKey ? '' : ' : ajoutez une clé OpenRouteService dans les réglages pour les vrais temps de route'}.`
      : 'Temps <b>par la route</b>, par le trajet le plus rapide. La fiche donne aussi le temps sans autoroute ni péage.'}</p>
    <ul class="list compact">${items.map(x => {
      const p = x.place, v = store.isVisited(p.id);
      return `<li class="${v ? 'visited' : ''} ${a.hi === p.id ? 'hi' : ''}" data-row="${esc(p.id)}">
        <div class="li-main" role="button" tabindex="0" data-hi="${esc(p.id)}">
          <span class="nm">${esc(p.name)}${v ? ' <small>· visité</small>' : ''}${wish(x) ? ' <small class="wish-t">♥ envie d\'y aller</small>' : ''}</span>
          <span class="meta">${esc(p.dep)}</span>
          <span class="tags">${labelTags(p.labels, p)}</span>
        </div>
        <div class="li-side" data-hi="${esc(p.id)}"><b>${hm(x.hours)}</b><span>${km(x.km)}</span></div></li>`;
    }).join('') || '<li class="empty">Aucun lieu labellisé dans ce rayon. Allongez la durée ou la distance, ou cochez d\'autres labels.</li>'}</ul>`;
  segmented($('#sort'), [['interest', 'Intérêt'], ['km', 'Distance'], ['h', 'Durée']], a.sort, k => { a.sort = k; renderAround(false); });
  out.onclick = e => {
    if (e.target.closest('.ctl, a')) return;
    const h = e.target.closest('[data-hi]'); if (h) tapPlace(placeById(h.dataset.hi));
  };
  out.onkeydown = e => { const h = e.target.closest('[data-hi]'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tapPlace(placeById(h.dataset.hi)); } };
  mapx.showPlaces(items.map(x => x.place));
  mapx.showMe(a.pos, aroundRadius(a), { fit, ...zoneOpts(a) });
  if (a.hi) { const id = a.hi; a.hi = null; pickAround(id); }
}

/* ---------- mode boucle ---------- */

function viewLoop() {
  const l = state.loop;
  // Ville de la barre de recherche : des boucles de week-end au départ de cette ville se calculent tout de suite.
  const fresh = city && (l.city !== city || !l.proposals.length);
  if (city && l.city !== city) Object.assign(l, { home: cityPlace(), city, weekend: true, proposals: [], sel: -1 });
  if (!l.home) l.home = store.settings().home;
  $('#panel').innerHTML = `
    <section class="card" id="props" hidden></section>
    <section class="card" id="out" hidden></section>
    <details class="card asearch" id="lform" ${l.proposals.length ? '' : 'open'}>
      <summary><span class="as-t">${l.proposals.length ? 'Modifier la boucle' : 'Boucle'}</span><span class="as-s">${l.home ? `au départ de ${esc(l.home.me ? 'ma position' : l.home.name)}` : 'au départ de chez soi'}</span></summary>
      <div id="fh" class="fld"></div>
      <label class="check"><input type="checkbox" id="sethome"> Enregistrer comme « chez moi »</label>
      <div class="seg" id="kind"></div>
      <div id="kindf"></div>
      <span class="lbl">Conduite par jour</span>
      <div class="seg" id="dmode"></div>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="daily" id="dailyl"></label><input type="number" id="daily" min="0.5" step="0.5"></div>
        <div class="fld"><label class="lbl" for="spacing">Un arrêt tous les (km)</label><input type="number" id="spacing" min="30" max="250" step="5"></div>
      </div>
      <button type="button" class="btn primary wide" id="go">Proposer des trajets</button>
    </details>`;
  placeField($('#fh'), { label: 'Départ et retour', get: () => l.home, set: v => { l.home = v; } });
  const renderKind = () => {
    $('#kindf').innerHTML = l.weekend
      ? `<div class="fld"><label class="lbl" for="fri">Vendredi soir : heures de route</label><input type="number" id="fri" min="0.5" max="5" step="0.5" value="${l.fridayH}"></div><p class="hint" style="margin:-4px 0 12px">Petite étape le vendredi soir, samedi et dimanche normaux, retour dimanche soir.</p>`
      : `<div class="fld"><label class="lbl" for="days">Nombre de jours</label><input type="number" id="days" min="1" max="14" step="1" value="${l.days}"></div>`;
  };
  segmented($('#kind'), [['we', 'Week-end'], ['days', 'Vacances']], l.weekend ? 'we' : 'days', k => { read(); l.weekend = k === 'we'; renderKind(); });
  const syncD = () => { $('#dailyl').textContent = l.dailyMode === 'h' ? 'Heures par jour' : 'Kilomètres par jour'; $('#daily').value = l.daily[l.dailyMode]; $('#daily').step = l.dailyMode === 'h' ? '0.5' : '10'; };
  const read = () => {
    const d = parseInt($('#days')?.value, 10); if (d >= 1 && d <= 14) l.days = d;
    const f = parseFloat(String($('#fri')?.value || '').replace(',', '.')); if (f > 0) l.fridayH = f;
    const s = parseFloat($('#spacing').value); if (s >= 30) l.spacing = s;
    const v = parseFloat(String($('#daily').value).replace(',', '.')); if (v > 0) l.daily[l.dailyMode] = v;
  };
  segmented($('#dmode'), [['h', 'En heures'], ['km', 'En kilomètres']], l.dailyMode, k => { read(); l.dailyMode = k; syncD(); });
  renderKind(); syncD(); $('#spacing').value = l.spacing;
  $('#go').onclick = () => { read(); if ($('#sethome').checked && l.home) { store.setSettings({ home: l.home }); toast('Adresse enregistrée comme « chez moi ».'); } runLoops(); };
  if (l.proposals.length) renderProposals(false); else mapx.clearTrip();
  if (fresh) runLoops();
}

function runLoops() {
  const l = state.loop;
  if (!l.home) { toast('Choisissez le point de départ.'); return; }
  guard(async () => {
    busy(true, 'Recherche de trajets…');
    const sp = estSpeed();
    const perDay = l.dailyMode === 'km' ? l.daily.km : l.daily.h * sp;
    const dayKm = l.weekend ? [l.fridayH * sp, perDay, perDay] : Array(l.days).fill(perDay);
    const dayNames = l.weekend ? ['vendredi', 'samedi', 'dimanche'] : dayKm.map((_, i) => `jour ${i + 1}`);
    let props = await proposeLoops({ home: l.home, dayKm, spacingKm: l.spacing, dayNames, weekend: l.weekend });
    if (!props.length) { toast('Pas de trajet intéressant trouvé : essayez d\'autres réglages ou plus de labels.', 6000); }
    if (props.length && store.settings().orsKey) {
      busy(true, `Calcul des ${props.length} tracés…`);
      let n = 0;   // tous en même temps : quatre fois moins d'attente
      props = await Promise.all(props.map(p => exactTrip(p).catch(e => ({ ...p, A: p.home, B: p.home, error: e.message }))
        .finally(() => busy(true, `Calcul des tracés par les petites routes (${++n}/${props.length})…`))));
      const failed = props.filter(p => p.error);
      if (failed.length) toast(`${failed.length} tracé${failed.length > 1 ? 's' : ''} sur ${props.length} n'${failed.length > 1 ? 'ont' : 'a'} pas pu être calculé${failed.length > 1 ? 's' : ''} : ${failed[0].error}`, 9000);
    } else props = props.map(p => ({ ...p, A: p.home, B: p.home }));
    l.proposals = props; l.sel = -1;
    if (state.view !== 'loop') return;
    renderProposals(true);
    if (props.length) {   // les trajets passent en haut, les réglages se replient
      const f = $('#lform');
      f.open = false; $('.as-t', f).textContent = 'Modifier la boucle'; $('.as-s', f).textContent = `au départ de ${l.home.me ? 'ma position' : l.home.name}`;
      if (isPhone()) drawer.set('half');
      $('#panel').scrollTop = 0;
    }
  });
}

function renderProposals(fit) {
  const l = state.loop, el = $('#props'), out = $('#out'); if (!el) return;
  el.hidden = !l.proposals.length; syncBar();
  el.innerHTML = `<h2>${l.proposals.length} trajet${l.proposals.length > 1 ? 's' : ''} possible${l.proposals.length > 1 ? 's' : ''}</h2>
    <p class="hint">Touchez un trajet, ici ou sur la carte, pour voir ses étapes.</p>
    <div class="props">${l.proposals.map((p, i) => `<button type="button" class="prop" data-i="${i}" aria-pressed="${l.sel === i}" style="--c:${mapx.TRIP_COLORS[i % 4]}">
      <b><i></i>${esc(p.short || p.title)}</b>
      <span>${p.legs ? '' : '≈ '}${km(p.legs ? p.km : p.estKm)} · ${p.legs ? hm(p.hours) : '≈ ' + hm(p.estKm / estSpeed())} · ${p.stops.length} arrêts</span>
      <span class="small">${p.stops.filter(s => s.night).map(s => esc(s.name)).join(' · ') || 'Sans nuit'}</span>
      ${p.free ? `<span class="small">${p.free} arrêt${p.free > 1 ? 's' : ''} libre${p.free > 1 ? 's' : ''}</span>` : ''}
      ${p.error ? `<span class="small warn">Tracé estimé à vol d'oiseau : ${esc(p.error)}</span>` : ''}</button>`).join('')}</div>`;
  let shown = null;
  const draw = (sel, fitIt) => {
    shown = sel;
    const pick = i => { if (i === l.sel) return; if (fiche) closePlace(); select(i); out.scrollIntoView({ block: 'start' }); };
    mapx.showTrips(l.proposals, { selected: sel, fit: fitIt, onPick: pick,
      onStopClick: p => { if (shown === l.sel) openPlace(p); else pick(shown); },   // simple survol : toucher une étape choisit d'abord le trajet
      onHover: i => { const n = i >= 0 ? i : l.sel; if (n !== shown) draw(n, false); } });
  };
  const overview = () => { l.sel = -1; out.hidden = true; renderProposals(false); draw(-1, true); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const select = i => {
    l.sel = i;
    $$('.prop', el).forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.i === i)));
    const t = l.proposals[i];
    out.hidden = false;
    out.innerHTML = `<h2>${esc(t.title)}</h2>` + tripHtml(t, { alts: true, back: true });
    bindTrip(out, t, {
      onBack: overview,
      onAlt: (si, pid) => guard(async () => {
        const p = placeById(pid); if (!p) return;
        const s = t.stops[si];
        t.stops[si] = { ...s, placeId: p.id, name: p.name, dep: p.dep, lat: p.lat, lon: p.lon, labels: p.labels, free: false, alts: s.alts.filter(a => a.placeId !== pid) };
        closePlace();
        busy(true, 'Recalcul…');
        l.proposals[i] = store.settings().orsKey ? await exactTrip(t) : t;
        select(i);
      })
    });
    draw(i, true);
    if (isPhone()) { drawer.set('half'); out.scrollIntoView({ block: 'start' }); }
  };
  el.onclick = e => { const b = e.target.closest('[data-i]'); if (b) select(+b.dataset.i); };
  el.onmouseover = e => { const b = e.target.closest('[data-i]'); if (b && matchMedia('(hover: hover)').matches) draw(+b.dataset.i, false); };
  el.onmouseleave = () => { if (matchMedia('(hover: hover)').matches) draw(l.sel, false); };
  if (l.sel < 0) out.hidden = true;
  mapx.showPlaces(activePlaces(), true);
  draw(l.sel, fit || l.sel >= 0);
}

/* ---------- carnet ---------- */

/** Sous-onglets du compte : le carnet, puis le profil si l'on est connecté. */
function tabs(tab) {
  segmented($('#btab'), [['wish', 'Envies'], ['trips', 'Itinéraires'], ['seen', 'Visités'], ...(account.signedIn() ? [['me', 'Profil']] : [])], tab, k => { state.book = k; viewBook(); });
}
/** Onglet du compte : « Login », ou le pseudo une fois connecté. */
function paintAccountTab() {
  if (!account.enabled) return;
  const el = $('#tab-me'), on = account.signedIn();
  el.querySelector('span').textContent = on ? account.profile().pseudo : 'Login';
  el.setAttribute('aria-label', on ? `Mon compte, ${account.profile().pseudo}` : 'Se connecter');
}
function watchAccount() {
  paintAccountTab();
  account.on(what => {
    if (what === 'sync') { const el = $('#syncst'); if (el) el.dispatchEvent(new Event('paint')); return; }
    if (what === 'user') { state.localBook = false; state.book = null; $$('[data-rate],[data-visit],[data-wish]').length && closePlace(); }
    paintAccountTab();
    mapx.refreshDots();
    if (state.view === 'book' && !(what !== 'user' && state.book === 'me')) viewBook();
  });
  if (account.signedIn()) account.start().catch(() => {});   // l'app s'ouvre sans attendre la connexion
}

function viewBook() {
  const tab0 = state.book || 'wish', ui = { placeField, segmented, guard, busy, openProfile: () => { state.book = 'me'; go('book'); }, refresh: () => { if (state.view === 'book') viewBook(); } };
  if (account.enabled && !account.signedIn() && !state.localBook) {   // pas connecté : l'onglet sert à se connecter
    loginView(ui, { onLocal: () => { state.localBook = true; viewBook(); } });
    mapx.clearTrip(); mapx.showPlaces(activePlaces()); return;
  }
  if (account.signedIn() && tab0 === 'me') {
    profileView(ui, tabs);
    mapx.clearTrip(); mapx.showPlaces(activePlaces()); return;
  }
  const trips = store.trips();
  const vis = store.visitedIds().map(id => placeById(id)).filter(Boolean).sort((a, b) => (store.visitedAt(b.id) || '').localeCompare(store.visitedAt(a.id) || ''));
  const wishes = store.wishedIds().map(id => placeById(id)).filter(Boolean);
  const tab = tab0 === 'me' ? 'wish' : tab0;
  $('#panel').innerHTML = `
    ${account.enabled && !account.signedIn() ? '<button type="button" class="btn ghost" id="tologin">← Se connecter ou s\'inscrire</button>' : ''}
    <div class="seg" id="btab"></div>
    ${tab === 'wish' ? `<section class="card">
      <h2>Envies d'y aller (${wishes.length})</h2>
      <ul class="list">${wishes.map(p => `<li><div class="li-main"><button type="button" class="nm link" data-pid="${esc(p.id)}">${esc(p.name)}</button><span class="meta">${esc(p.dep)}</span><span class="tags">${labelTags(p.labels, p)}</span>${controls(p.id)}</div></li>`).join('') || '<li class="empty">Cochez « Envie d\'y aller » dans la fiche d\'un lieu pour le retrouver ici.</li>'}</ul>
    </section>` : tab === 'trips' ? `<section class="card">
      <h2>Itinéraires enregistrés</h2>
      <ul class="list">${trips.map(t => `<li><div class="li-main" role="button" tabindex="0" data-trip="${esc(t.id)}">
        <span class="nm">${esc(t.title)}</span>
        <span class="meta">${km(t.km)} · ${hm(t.hours)} · ${t.stops.length} arrêts · ${t.doneAt ? 'fait le ' + new Date(t.doneAt).toLocaleDateString('fr-FR') : 'enregistré le ' + new Date(t.savedAt).toLocaleDateString('fr-FR')}</span></div>
        <div class="li-side">${t.doneAt ? '' : `<button type="button" class="mini" data-done="${esc(t.id)}">Fait</button>`}<button type="button" class="mini danger" data-del="${esc(t.id)}">Suppr.</button></div></li>`).join('') || '<li class="empty">Aucun itinéraire enregistré pour l\'instant.</li>'}</ul>
      <p class="hint">« Fait » marque tous les arrêts comme visités : ils remonteront moins souvent dans les prochains itinéraires.</p>
    </section>` : `<section class="card">
      <h2>Lieux visités (${vis.length})</h2>
      <ul class="list">${vis.map(p => `<li><div class="li-main"><button type="button" class="nm link" data-pid="${esc(p.id)}">${esc(p.name)}</button><span class="meta">${esc(p.dep)} · visité le ${new Date(store.visitedAt(p.id)).toLocaleDateString('fr-FR')}</span>${controls(p.id)}</div></li>`).join('') || '<li class="empty">Cochez « Visité » sous le nom d\'un village pour le retrouver ici.</li>'}</ul>
    </section>`}
    <section class="card" id="trip" hidden></section>`;
  tabs(tab);
  $('#tologin')?.addEventListener('click', () => { state.localBook = false; viewBook(); });
  $('#panel').onclick = e => {
    if (e.target.closest('.ctl')) return;
    const t = e.target.closest('[data-trip]');
    if (t) {
      const trip = store.trips().find(x => x.id === t.dataset.trip);
      const el = $('#trip'); el.hidden = false;
      el.innerHTML = `<h2>${esc(trip.title)}</h2>` + tripHtml(trip, { saved: true });
      bindTrip(el, trip);
      mapx.showPlaces(activePlaces(), true); mapx.showTrip(trip, { onStopClick: p => openPlace(p) });
      el.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const d = e.target.closest('[data-del]');
    if (d) { if (d.dataset.confirm) { store.deleteTrip(d.dataset.del); viewBook(); } else { d.dataset.confirm = '1'; d.textContent = 'Sûr ?'; } return; }
    const f = e.target.closest('[data-done]');
    if (f) { store.markTripDone(f.dataset.done); toast('Bravo ! Les arrêts sont marqués comme visités.'); viewBook(); return; }
    const p = e.target.closest('[data-pid]');
    if (p) { const pl = placeById(p.dataset.pid); openPlace(pl); }
  };
  mapx.clearTrip();
  const shown = tab === 'wish' ? wishes : tab === 'seen' ? vis : [];   // la carte montre les lieux de l'onglet
  mapx.showPlaces(shown.length ? shown : activePlaces());
  if (shown.length) mapx.fitPlaces(shown);
}

/* ---------- réglages ---------- */

function viewSettings() {
  const s = store.settings();
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Réglages</h2>
      <div class="fld"><label class="lbl" for="key">Clé OpenRouteService</label>
        <div class="pf"><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="Collez votre clé ici"><button type="button" class="btn" id="test">Tester</button></div>
        ${s.orsKey ? '<button type="button" class="btn ghost" id="copykey">Copier la clé (pour un autre appareil)</button>' : '<p class="hint warn">Pas de clé sur cet appareil. Chaque appareil garde la sienne : si elle marche déjà ailleurs, copiez-la depuis les réglages de cet autre appareil.</p>'}
        <p class="hint">Gratuite : créez un compte sur <a href="https://openrouteservice.org/dev/#/signup" target="_blank" rel="noopener">openrouteservice.org</a>, puis créez un token. Il reste dans ce navigateur et n'est jamais publié.</p></div>
      <div id="labs" class="fld"></div>
      <div id="avoid" class="fld"></div>
      <p class="hint" style="margin-top:-4px">Ces choix s'appliquent à tous les modes (Autour, Itinéraire, Boucle).</p>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="slow">Durées × (voiture ancienne)</label><input type="number" id="slow" min="1" max="1.6" step="0.05"></div>
        <div class="fld"><label class="lbl" for="det">Détour max. pour un arrêt (km)</label><input type="number" id="det" min="3" max="60" step="1"></div>
      </div>
      <div class="fld"><span class="lbl">Découpage par défaut des itinéraires (« Y aller »)</span>
        <div class="seg" id="spmode"></div>
        <div class="pf" style="margin-top:8px"><input type="number" id="spval" inputmode="decimal" min="0"><span class="unit" id="spunit"></span></div></div>
      <div class="fld"><span class="lbl">Position</span>
        <div class="seg" id="posmode"><button type="button" class="seg-b" data-m="sim">Simulée</button><button type="button" class="seg-b" data-m="gps">GPS du téléphone</button></div>
        <div id="simp" class="fld top"></div>
        <p class="hint">Simulée : l'app fait comme si vous étiez à cet endroit (pratique depuis l'étranger). GPS : votre vraie position.</p></div>
      <div class="fld"><span class="lbl">Chez moi</span><p>${s.home ? esc(s.home.name) : 'Pas encore défini (mode Boucle).'}</p></div>
    </section>
    <section class="card">
      <h2>Sauvegarde</h2>
      <p class="hint">Vos itinéraires, villages visités et notes sont gardés dans ce navigateur. Exportez-les pour les garder ou les passer sur un autre appareil.</p>
      <div class="acts"><button type="button" class="btn" id="exp">Exporter</button><label class="btn">Importer<input type="file" id="imp" accept="application/json" hidden></label></div>
    </section>
    <section class="card">
      <h2>Sources</h2>
      <p class="hint">${Object.values(LABELS).filter((v, i, a) => v.url && a.findIndex(x => x.url === v.url) === i).map(v => `<a href="${v.url}" target="_blank" rel="noopener">${esc(v.name.replace(' (en projet)', ''))}</a>`).join(' · ')}. Listes 2026 (Villages étapes, Villes d'art et d'histoire, Grands Sites Occitanie, Patrimoine rural de Bretagne et Village préféré des Français reconstitués depuis Wikipédia et des guides) ; points au centre des communes ; outre-mer non couvert. Toucher un label dans une fiche ouvre la page du village sur le site du réseau (Plus Beaux Villages, Villages étapes) ou la page d'accueil du réseau. Village préféré des Français : émission de France 3. Fond de carte © contributeurs OpenStreetMap. Itinéraires : OpenRouteService. Météo : Open-Meteo (CC BY 4.0). Photos et textes : Wikipédia et Wikimedia Commons.</p>
      <p class="hint">Version ${VERSION}</p>
    </section>`;
  $('#key').value = s.orsKey;
  // Nouvelle clé : les résultats estimés d'Autour de moi sont à refaire avec les vraies routes.
  const setKey = v => { const k = v.replace(/\s+/g, ''); if (k === store.settings().orsKey) return false; store.setSettings({ orsKey: k }); Object.assign(state.around, { res: null, hi: null, autoDone: false }); return true; };
  $('#key').onchange = e => { if (setKey(e.target.value)) toast('Clé enregistrée.'); };
  $('#copykey')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(store.settings().orsKey); toast('Clé copiée. Collez-la dans les réglages de l\'autre appareil.'); }
    catch { toast('Copie refusée par le navigateur.'); }
  });
  $('#test').onclick = () => guard(async () => {
    setKey($('#key').value);
    busy(true, 'Test de la clé…');
    const r = await ors.route([{ lat: 48.8566, lon: 2.3522 }, { lat: 49.0896, lon: 1.6356 }]);
    toast(`Clé valide : Paris → La Roche-Guyon, ${km(r.km)} avec vos options d'évitement.`);
  });
  const ps = s.position || { mode: 'sim', sim: { name: 'Paris', lat: 48.8566, lon: 2.3522 } };
  const resetMe = () => { const a = state.around; if (!a.pos || a.pos.me) { a.pos = null; a.res = null; a.autoDone = false; } };
  const paintMode = () => {
    $$('#posmode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === (store.settings().position?.mode || 'sim')));
    $('#simp').hidden = store.settings().position?.mode === 'gps';
  };
  $$('#posmode button').forEach(b => b.onclick = () => {
    store.setSettings({ position: { ...(store.settings().position || ps), mode: b.dataset.m } }); resetMe(); paintMode();
    toast(b.dataset.m === 'gps' ? 'Position : GPS du téléphone.' : `Position simulée : ${store.settings().position.sim.name}.`);
  });
  placeField($('#simp'), { label: 'Lieu simulé', allowMe: false, get: () => (store.settings().position || ps).sim,
    set: v => { if (!v) return; store.setSettings({ position: { ...(store.settings().position || ps), sim: { name: v.name, lat: v.lat, lon: v.lon } } }); resetMe(); toast(`Position simulée : ${v.name}.`); } });
  paintMode();
  const sp = { mode: 'h', value: { n: 3, km: 150, h: 2 }, ...(s.split || {}) };
  const units = { n: 'arrêts', km: 'km max. par étape', h: 'heures max. par étape' };
  const syncSp = () => { $('#spval').value = sp.value[sp.mode]; $('#spval').step = sp.mode === 'h' ? '0.25' : '1'; $('#spunit').textContent = units[sp.mode]; };
  segmented($('#spmode'), [['n', 'Nombre d\'arrêts'], ['km', 'Distance'], ['h', 'Durée']], sp.mode, k => { sp.mode = k; syncSp(); store.setSettings({ split: { ...sp, value: { ...sp.value } } }); state.route.init = false; });
  $('#spval').onchange = e => { const v = parseFloat(String(e.target.value).replace(',', '.')); if (isFinite(v) && v > 0) { sp.value[sp.mode] = v; store.setSettings({ split: { ...sp, value: { ...sp.value } } }); state.route.init = false; } };
  syncSp();
  labelChips($('#labs'), () => { state.around.res = null; state.around.autoDone = false; state.route.trip = null; }); avoidChips($('#avoid'));
  $('#slow').value = s.slowFactor; $('#det').value = s.detourKm;
  $('#slow').onchange = e => { const v = parseFloat(e.target.value); if (v >= 1 && v <= 1.6) store.setSettings({ slowFactor: v }); };
  $('#det').onchange = e => { const v = parseFloat(e.target.value); if (v >= 3 && v <= 60) store.setSettings({ detourKm: v }); };
  $('#exp').onclick = () => {
    const blob = new Blob([store.exportAll()], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `md-road-trip-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('#imp').onchange = async e => { try { store.importAll(await e.target.files[0].text()); toast('Données importées.'); viewSettings(); } catch (err) { toast('Import impossible : ' + err.message); } };
  mapx.clearTrip(); mapx.showPlaces(activePlaces());
}

/* ---------- fiche d'un lieu ---------- */

/**
 * opts.from : point de départ pour « Itinéraire » (sinon, la position actuelle de l'appareil).
 * opts.choose : affiche « Choisir cet arrêt » (alternatives d'un itinéraire).
 */
/** Toucher un lieu (rond de la carte, ligne de la liste, résultat de recherche) : sa fiche sort tout de suite. */
function tapPlace(p, { zoom } = {}) {
  const a = state.around, inRes = state.view === 'around' && a.res?.items?.some(x => x.place.id === p.id);
  // Comme si on l'avait cherché : son nom va dans la barre et il reste actif jusqu'à la croix, même fiche baissée ou fermée.
  const running = (state.view === 'around' && !a.off) || state.view === 'route' || state.view === 'loop';
  if (p !== (tapped || city)) {
    if (running) tapped = p === city ? null : p; else { city = p; tapped = null; }
    if (p.id) store.addRecent({ name: p.name, dep: '', detail: p.dep || '', lat: p.lat, lon: p.lon, placeId: p.id });
  }
  if (p !== found) foundRoute = null;
  if (inRes) { found = null; placeHl = false; pickAround(p.id, { scroll: true, fromMap: true }); }
  else { found = p; mapx.highlight(p, null, { coords: foundRoute, label: false }); placeHl = true; }
  syncBar();
  openPlace(p, { from: inRes ? a.pos : null, center: true, zoom, draw: !inRes && !(state.view === 'route' && state.route.trip) && !(state.view === 'loop' && state.loop.proposals.length) });
}
let placeSeq = 0, placeHl = false, drawerBefore = null;

/** Fiche d'un lieu : volet qui monte du bas, sur tous les écrans ; la carte reste accessible derrière. */
async function openPlace(p, opts = {}) {
  const root = $('#sheet-body');
  const my = ++placeSeq;
  const alive = () => my === placeSeq && !$('#sheet').hidden;
  const pl = placeById(p.placeId || p.id);
  const id = pl?.id;
  const from = opts.from;
  const own = ownDesc(id);
  const a = state.around, res = id && state.view === 'around' && a.res?.items?.find(x => x.place.id === id);
  weather?.set(p);
  const f = fiche = { p, from: from || (state.view === 'around' ? a.pos : null) || (simPos() ? { ...simPos(), me: true, sim: true } : null), res, e: { busy: true }, draw: opts.draw };
  const nav0 = () => f.from || { ...p, me: true };   // départ inconnu : l'app de navigation part d'où l'on est
  const render = d => {
    const photos = d?.photos || [];
    root.innerHTML = `
      <div class="pb pb-head">
        <h2 id="place-title">${esc(p.me ? 'Ma position' : p.name)}</h2>
        <p class="meta">${esc(p.me ? '' : placeLabel(p))}</p>
        ${p.me ? '' : `<div data-ftime aria-live="polite">${ficheTimeHtml()}</div>`}
        ${pl ? `<div class="tags">${pl.labels.includes('vpf') ? badge(pl) : ''}${pl.labels.filter(l => l !== 'vpf' && LABELS[l]).map(l => { const u = labelLink(pl, l); return u
          ? `<a class="tag" style="--c:${LABELS[l].color}" href="${esc(u)}" target="_blank" rel="noopener" title="${LABELS[l].page ? 'Page du village' : 'Site'} : ${esc(LABELS[l].name)}">${esc(labelText(pl, l))} ↗</a>`
          : `<span class="tag" style="--c:${LABELS[l].color}">${esc(labelText(pl, l))}</span>`; }).join('')}</div>` : p.free ? '<p class="hint">Arrêt libre : commune la plus proche du point idéal de pause, sans label.</p>' : ''}
        <div class="qacts">
          ${opts.choose ? '<button type="button" class="btn primary" data-choose>Choisir cet arrêt</button>' : `<button type="button" class="btn primary" data-a="go">Y aller</button><button type="button" class="btn" data-a="around">Lieux autour</button>`}
          ${navButtons([nav0(), p])}
        </div>
        ${controls(id)}
      </div>
      ${photos.length ? `<div class="galw" id="galw" tabindex="0" aria-label="Photos : balayez ou utilisez les flèches">
        <img class="gimg" id="gimg" src="${esc(photos[0].src)}" alt="${esc(photos[0].caption || p.name)}" decoding="async">
        ${photos.length > 1 ? `<button type="button" class="gal-b prev" data-gal="-1" aria-label="Photo précédente" hidden>‹</button><button type="button" class="gal-b next" data-gal="1" aria-label="Photo suivante">›</button><span class="gal-n" id="galn">1 / ${photos.length}</span>` : ''}</div>`
        : `<div class="ph none">${d === undefined ? 'Chargement des photos…' : 'Pas de photo trouvée'}</div>`}
      <div class="pb">
        ${own ? `<div class="own"><h3>Pourquoi s'y arrêter</h3><p class="desc">${esc(own.why)}</p>
          ${own.see?.length ? `<h3>À voir</h3><ul>${own.see.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${own.tip ? `<p class="tip">${esc(own.tip)}</p>` : ''}
          <p class="src">Sources : ${own.sources.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>`).join(' · ')}</p></div>`
        : `<p class="desc">${d?.text ? esc(d.text) : d === undefined ? '' : 'Pas de description trouvée sur Wikipédia.'}</p>`}
        ${d?.url ? `<p><a href="${esc(d.url)}" target="_blank" rel="noopener">${own ? 'Article Wikipédia' : 'Lire la suite sur Wikipédia'}</a></p>` : ''}
      </div>`;
    $('[data-choose]', root)?.addEventListener('click', () => opts.choose());
    const here = { name: p.name, dep: p.dep || '', lat: p.lat, lon: p.lon, placeId: id || null };
    $$('[data-a]', root).forEach(b => b.addEventListener('click', () => placeAction(b.dataset.a, here, pl)));
    // Une seule photo affichée à la fois (balayage ou flèches) : pas de défilement horizontal imbriqué,
    // que Safari sur iPhone dessinait mal dans le volet (deuxième photo coupée, reste noir).
    const wrap = $('#galw', root), img = $('#gimg', root);
    if (wrap) {
      const list = photos.slice(); let i = 0;
      const show = k => {
        i = Math.max(0, Math.min(list.length - 1, k));
        img.src = list[i].src; img.alt = list[i].caption || p.name;
        const n = $('#galn', root); if (n) n.textContent = `${i + 1} / ${list.length}`;
        const pv = $('.prev', root), nx = $('.next', root);
        if (pv) pv.hidden = i === 0; if (nx) nx.hidden = i >= list.length - 1;
        if (list[i + 1]) new Image().src = list[i + 1].src;   // on prépare la suivante
      };
      img.onerror = () => { list.splice(i, 1); if (!list.length) { wrap.outerHTML = '<div class="ph none">Pas de photo trouvée</div>'; return; } show(i); };
      $$('[data-gal]', root).forEach(b => b.addEventListener('click', () => show(i + +b.dataset.gal)));
      wrap.addEventListener('keydown', e => { if (e.key === 'ArrowRight') show(i + 1); if (e.key === 'ArrowLeft') show(i - 1); });
      let x0 = null, y0 = 0;
      wrap.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
      wrap.addEventListener('touchend', e => {
        if (x0 === null) return; const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) show(i + (dx < 0 ? 1 : -1));
      });
      if (list[1]) new Image().src = list[1].src;
    }
  };
  render(undefined);
  if (!p.me) {
    if (f.from) ficheRoad(f);
    else locate().then(me => { if (fiche === f) { f.from = me; ficheRoad(f); } }).catch(() => {});
  }
  const el = $('#sheet');
  if (el.hidden) { if (drawerBefore === null) drawerBefore = drawer.state; el.hidden = false; sheet.set('hidden', false); }
  drawer.set('hidden');
  requestAnimationFrame(() => { sheet.set(opts.full ? 'full' : 'half'); if (opts.center) mapx.centerOn(p, opts.zoom || mapx.zoom()); });
  root.scrollTop = 0;
  try { const d = await describe(pl || p); if (alive()) render(d || null); } catch { if (alive()) render(null); }
}

/** Ferme la fiche (volet ou fenêtre) et rend la liste. */
function closePlace() {
  placeSeq++; fiche = null;
  weather?.set(state.around.pos || simPos());
  const el = $('#sheet');
  if (!el.hidden) {
    sheet.set('hidden');
    setTimeout(() => { if (sheet.state === 'hidden') { el.hidden = true; $('#sheet-body').innerHTML = ''; } }, 260);
    if (drawerBefore !== null) { drawer.set(drawerBefore === 'hidden' ? 'mini' : drawerBefore); drawerBefore = null; }
  }
  if (found && placeHl) { showFoundPlace(); return; }   // la fiche se ferme, le lieu cherché reste sur la carte
  if (placeHl) { mapx.highlight(null); placeHl = false; if (state.view === 'around' && state.around.hi) { const id = state.around.hi; state.around.hi = null; pickAround(id); } }
}

/** Les catégories ou les labels ont changé : on redessine les lieux et on relance Autour de moi. */
function refreshPlaces() {
  if (state.view === 'around') { const a = state.around; a.res = null; a.hi = null; a.autoDone = false; viewAround(); }
  else mapx.showPlaces(activePlaces(), !!currentTrip());
}

/** Note et « visité » : mêmes boutons partout, on met tout l'écran à jour. */
function onControl(e) {
  const r = e.target.closest('[data-rate]');
  if (r && e.type === 'click') {
    const id = r.dataset.id, n = +r.dataset.rate;
    store.setRating(id, store.rating(id) === n ? 0 : n);
    $$(`[data-rate][data-id="${CSS.escape(id)}"]`).forEach(b => { const on = store.rating(id) >= +b.dataset.rate; b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', String(on)); });
    $$(`[data-navis="${CSS.escape(id)}"]`).forEach(x => { x.textContent = nAvis(id); });
    e.stopPropagation();
    return;
  }
  const w = e.target.closest('[data-wish]');
  if (w && e.type === 'change') {
    const id = w.dataset.wish;
    store.setWished(id, w.checked);
    $$(`[data-wish="${CSS.escape(id)}"]`).forEach(x => { x.checked = w.checked; });
    if (state.around.res) state.around.res.items.forEach(x => { x.interest = interest(x.place); });
    if (state.view === 'around' && state.around.res) renderAround(false); else mapx.refreshDots?.();
    toast(w.checked ? 'Ajouté à vos envies : les itinéraires et boucles passeront par là dès que possible.' : 'Retiré de vos envies.');
    return;
  }
  const v = e.target.closest('[data-visit]');
  if (v && e.type === 'change') {
    const id = v.dataset.visit;
    store.setVisited(id, v.checked);
    $$(`[data-visit="${CSS.escape(id)}"]`).forEach(x => { x.checked = v.checked; });
    $$(`[data-row="${CSS.escape(id)}"]`).forEach(li => li.classList.toggle('visited', v.checked));
    if (state.around.res) state.around.res.items.forEach(x => { x.interest = interest(x.place); });
    toast(v.checked ? 'Marqué comme visité : il remontera moins souvent.' : 'Retiré des lieux visités.');
  }
}

/* ---------- navigation ---------- */

const VIEWS = { route: viewRoute, around: viewAround, loop: viewLoop, book: viewBook, settings: viewSettings };

/** Onglet en cours. Autour de moi n'est allumé que si la zone est affichée. */
let mapOnly = true;   // comme dans index.html : la carte seule dès le départ
function markTab() {
  const on = state.view === 'around' && state.around.off ? null : state.view;
  if ($('#app').classList.toggle('map-only', !on) !== mapOnly) { mapOnly = !mapOnly; mapx.resized(); }   // grand écran : rien en cours, la carte prend toute la place
  $$('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === on ? 'page' : 'false'));
}

function go(view, { tab = false } = {}) {
  if (!VIEWS[view]) view = 'around';
  // Le village touché devient la ville de la barre, sauf si l'on revient simplement à l'itinéraire affiché.
  if (tapped && !(tab && view === 'route' && state.view === 'route' && state.route.trip)) city = tapped;
  tapped = null;
  if (tab && view === 'around') {   // Autour s'applique à la ville de la barre de recherche ; barre vide : à ma position
    const a = state.around, p = activePlace(), same = a.pos && (p && !p.me ? hav(p, a.pos) < 0.1 : a.pos.me);
    if (!same) Object.assign(a, { pos: p && !p.me ? { name: p.name, dep: p.dep || '', lat: p.lat, lon: p.lon } : null, res: null, hi: null });
    if (!same || a.off) Object.assign(a, { off: false, autoDone: false });
  }
  state.view = view;
  found = null; closePlace();
  markTab();
  if (view !== 'around') mapx.showMe(null);
  mapx.showPlaces(activePlaces(), view === 'route' && !!state.route.trip);
  VIEWS[view]();
  $('#panel').scrollTop = 0;
  if (isPhone()) drawer.set({ around: 'mini', route: state.route.trip ? 'mini' : 'half', loop: state.loop.proposals?.length ? 'mini' : 'half' }[view] || 'full');
  if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
  syncBar();
  if (tab) frameView(view);
}

/** En touchant un onglet, la carte se cadre sur ce qui compte : la zone autour de moi, l'itinéraire ou les boucles,
 *  sinon ma position. */
function frameView(view) {
  requestAnimationFrame(() => {
    if (view === 'around') { if (state.around.pos) mapx.fitWhat('zone'); return; }   // sans position, viewAround la cherche et cadre
    if ((view === 'route' && state.route.trip) || (view === 'loop' && state.loop.proposals?.length)) { if (mapx.fitWhat('route')) return; }
    if (state.route.computing && view === 'route') return;
    if (view === 'loop' && city) { mapx.showMe(city, 0, { fit: false }); mapx.centerOn(city, 9); return; }
    if (view === 'route' || view === 'loop') locate().then(me => { if (state.view !== view || (view === 'route' && (state.route.trip || state.route.computing))) return; mapx.showMe(me, 0, { fit: false }); mapx.centerOn(me, 10); }).catch(() => {});
  });
}

async function boot() {
  mapx.initMap($('#map'));
  mapSearch();
  mapx.setBackgroundClick(() => { if (!$('#sheet').hidden) sheet.set('peek'); });
  mapx.setPlaceClick(p => { hoverPlace(null); tapPlace(p); });
  mapx.setPlaceHover(hoverPlace);
  drawer = makeDrawer($('#drawer'), $('#panel'), {
    order: ['mini', 'half', 'full'],
    snaps: h => ({ mini: 92, half: Math.round(h * 0.5), full: h - 8 }),
    onChange: (s, v) => {
      mapx.setPadBottom(v);
      // Le volet a changé de hauteur : les routes (ou les boucles) restent toutes visibles au-dessus.
      if (drawerBefore === null && (s === 'mini' || s === 'half') && ((state.view === 'route' && state.route.trip) || (state.view === 'loop' && state.loop.proposals.length))) mapx.fitWhat('route');
    }
  });
  sheet = makeDrawer($('#sheet'), $('#sheet-body'), {
    order: ['peek', 'half', 'full'],   // peek : fiche baissée mais toujours active, pour voir la route
    snaps: h => ({ peek: 122, half: Math.round(h * 0.5), full: h - 8 }),
    always: true,
    onChange: (s, v) => { if (s !== 'hidden' || !isPhone()) mapx.setPadBottom(v); if (s === 'peek') mapx.fitHighlight(); }
  });
  $('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closePlace(); });
  $$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view, { tab: true })));
  document.addEventListener('click', onControl, true);
  document.addEventListener('click', onSlowFix);
  document.addEventListener('click', onNavLink);
  document.addEventListener('change', onControl, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closePlace(); });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  watchUpdates();
  mapx.fitFrance();
  const slow = setTimeout(() => toast('Chargement des lieux…', 6000), 2500);
  watchAccount();
  const descs = loadDescriptions();   // les descriptifs n'empêchent pas l'app de s'ouvrir
  await loadPlaces(() => toast('Réseau lent ou coupé : nouvel essai pour charger les lieux…', 8000));
  clearTimeout(slow);
  loadCommunes().catch(() => {});
  state.around.off = true; go('around');   // l'app s'ouvre avec tous les lieux ; Autour se lance en touchant son onglet
  mapx.fitFrance();
  // Puis la carte se cadre à environ 1 h 30 de route (≈ 100 km à vol d'oiseau par le plus rapide) autour de ma position, sans cercle (sauf si l'on a déjà commencé autre chose).
  locate().then(me => { if (state.view === 'around' && state.around.off && !found && !fiche) mapx.fitRadius(me, 100); }).catch(() => {});
  descs.then(() => {
    // Lieux à tester : seulement sur les appareils qui les ont déjà eus ; un ami qui s'inscrit commence avec un carnet vide.
    const seeded = account.enabled && !store.hasSeeds() ? [] : Object.entries(testBatches()).flatMap(([n, ids]) => store.seedVisited(`desc-test-${n}`, ids.filter(id => placeById(id))) ? ids : []);
    if (seeded.length) toast(`${seeded.length} nouveaux descriptifs à tester : ${seeded.map(id => placeById(id)?.name).filter(Boolean).join(', ')}. Ils sont dans Carnet › Visités (décochez « Visité » ensuite si vous voulez).`, 10000);
    else if (!store.settings().orsKey) toast('Bienvenue ! Ajoutez votre clé OpenRouteService dans les réglages (⚙) pour calculer les itinéraires.', 7000);
  });
}

/** Nouvelle version installée en arrière-plan : on recharge si l'on n'a encore rien touché, sinon on le propose. */
function watchUpdates() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const had = !!sw.controller;
  let used = false;
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { used = true; }, { capture: true, once: true });
  const renew = () => {
    if (!used && !sessionStorage.getItem('mdrt-renew')) { sessionStorage.setItem('mdrt-renew', '1'); location.reload(); return; }   // une seule fois par ouverture : jamais de boucle
    toast('', 15000);
    const b = Object.assign(document.createElement('a'), { href: '#', textContent: 'Recharger', onclick: e => { e.preventDefault(); location.reload(); } });
    $('#toast').append('Nouvelle version prête. ', b);
  };
  let told = false;
  const once = () => { if (!told) { told = true; renew(); } };
  sw.addEventListener('controllerchange', () => { if (had) once(); });   // sauf à la toute première visite
  // La nouvelle version a pu prendre la main avant que cette page écoute : ses fichiers ont alors remplacé les nôtres.
  const mine = `mdrt-v${VERSION.split(' ').pop()}`;
  if (had) caches.keys().then(k => { const v = k.filter(x => x.startsWith('mdrt-v')); if (v.length && !v.includes(mine)) once(); }).catch(() => {});
  sw.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
}

boot();
