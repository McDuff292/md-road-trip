// Interface : navigation entre les modes, formulaires, listes, fiche d'un lieu.
import { $, $$, esc, km, hm, debounce, toast, hav } from './util.js';
import { LABELS, DEPS, labelLink, labelText, loadDescriptions, ownDesc, testBatches, loadPlaces, loadCommunes, activePlaces, allPlaces, placeById, searchCommunes, placeLabel, interest, nearestCommune } from './data.js';
import * as store from './store.js';
import * as ors from './ors.js';
import * as mapx from './map.js';
import { planRoute, aroundMe, proposeLoops, exactTrip, estSpeed } from './planner.js';
import { describe } from './wiki.js';
import { googleLinks, googleTo, googlePlace, wazeLink, printRoadbook, trimIntro } from './export.js';

export const VERSION = '2026-12-28 · 10';

const state = {
  view: 'route',
  route: { A: null, B: null, vias: [], mode: 'km', value: { n: 3, km: 100, h: 1.5 }, overrides: {}, trip: null },
  around: { pos: null, limit: 'h', maxH: 1.5, maxKm: 120, sort: 'interest', res: null, hi: null, slow: {} },
  loop: { home: null, weekend: false, days: 3, fridayH: 1.5, dailyMode: 'h', daily: { h: 4, km: 220 }, spacing: 90, proposals: [], sel: -1 },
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
const controls = id => id ? `<div class="ctl">${starsHtml(id)}<label class="vis-chk"><input type="checkbox" data-visit="${esc(id)}" ${store.isVisited(id) ? 'checked' : ''}> Visité</label></div>` : '';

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

/** Barre de recherche en haut de la carte : chercher un lieu, le voir sur la carte, puis fiche / autour d'ici / y aller. */
function mapSearch() {
  const box = document.createElement('div');
  box.className = 'msearch';
  box.innerHTML = `
    <div class="ms-bar">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>
      <input type="search" placeholder="Rechercher un village, une ville…" autocomplete="off" enterkeyhint="search" aria-label="Rechercher un lieu">
      <button type="button" class="ms-x" aria-label="Effacer" hidden>×</button>
    </div>
    <ul role="listbox" hidden></ul>`;
  mapx.addOverlay(box);
  const inp = $('input', box), ul = $('ul', box), x = $('.ms-x', box);
  let items = [], cur = -1, seq = 0;
  const render = () => { ul.innerHTML = items.map((it, i) => `<li role="option" data-i="${i}" aria-selected="${i === cur}"><span>${esc(it.name)}</span><small>${esc(it.detail || '')}</small></li>`).join(''); ul.hidden = !items.length; };
  const clear = () => { inp.value = ''; items = []; render(); x.hidden = true; };
  const lookup = debounce(async () => {
    const q = inp.value.trim(), my = ++seq;
    x.hidden = !inp.value;
    if (q.length < 2) { items = []; render(); return; }
    items = await localSuggest(q); if (my !== seq) return; cur = items.length ? 0 : -1; render();
    const extra = await remoteSuggest(q, items);
    if (my === seq && extra.length) { items = [...items, ...extra].slice(0, 10); render(); }
  }, 180);
  const choose = it => {
    clear(); inp.blur();
    const p = it.placeId && placeById(it.placeId);
    if (p) { mapx.focus(p, 12); showPreview(p); return; }        // un lieu labellisé : même aperçu qu'en touchant son rond
    const where = { name: it.name, dep: it.dep || '', lat: it.lat, lon: it.lon };
    const html = `<b>${esc(it.name)}</b><small>${esc(it.detail || '')}</small>
      <div class="pv-acts"><button type="button" class="btn" data-a="around">Autour d'ici</button><button type="button" class="btn primary" data-a="go">Y aller</button></div>`;
    mapx.showFound(where, html, el => el.onclick = e => placeAction(e.target.closest('[data-a]')?.dataset.a, where));
  };
  inp.addEventListener('input', lookup);
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && items.length) { cur = (cur + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && items.length) { cur = (cur - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[cur]) choose(items[cur]); }
    else if (e.key === 'Escape') { clear(); inp.blur(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { ul.hidden = true; }, 150));
  inp.addEventListener('focus', () => { if (items.length) ul.hidden = false; });
  x.onclick = () => { clear(); inp.focus(); };
  ul.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(items[+li.dataset.i]); } });
}

/** Actions communes à l'aperçu et au résultat de recherche. */
function placeAction(a, where, p) {
  if (!a) return;
  if (a === 'fiche') { openPlace(p, { from: state.view === 'around' ? state.around.pos : null }); }
  else if (a === 'around') { mapx.clearFound(); closePreview(); Object.assign(state.around, { pos: where, res: null, hi: null, autoDone: false }); go('around'); runAround(); }
  else if (a === 'go') {
    mapx.clearFound(); closePreview();
    const r = state.route; r.B = where; r.trip = null; r.overrides = {};
    const from = state.view === 'around' && state.around.pos;
    (from ? Promise.resolve(from) : locate().catch(() => null)).then(me => {
      if (me && (!r.A || r.A.me)) r.A = me;
      go('route'); toast(r.A ? 'Départ et arrivée réglés : choisissez le découpage puis calculez.' : 'Arrivée réglée : choisissez le départ puis calculez.');
    });
  }
}

/** Aperçu d'un lieu au toucher de son rond, en volet en bas de l'écran : labels, temps de trajet, quelques mots
 *  et une photo, pour juger si ça vaut le détour. */
function showPreview(p) {
  const a = state.around;
  const res = state.view === 'around' && a.res?.items?.find(x => x.place.id === p.id);
  const sl = a.slow?.[p.id];
  const own = ownDesc(p.id);
  const cut = t => t.length > 170 ? t.slice(0, t.lastIndexOf(' ', 165)) + '…' : t;
  const where = { name: p.name, dep: p.dep, lat: p.lat, lon: p.lon, placeId: p.id };
  const el = $('#sheet');
  el.innerHTML = `
    <button type="button" class="sh-x" aria-label="Fermer l'aperçu">×</button>
    <div class="sh-top">
      <div class="pv-img" hidden></div>
      <div class="sh-head"><b class="pv-name">${esc(p.name)}</b><small>${esc(p.dep)}</small>
        ${res ? `<p class="pv-time">🚗 <b>${hm(res.hours)}</b> · ${km(res.km)}<span data-pvslow>${sl ? ` · ${avoidLabel().toLowerCase()} : ${hm(sl.hours)}` : ''}</span></p>` : ''}</div>
    </div>
    <div class="tags">${labelTags(p.labels, p)}</div>
    <p class="pv-txt">${own ? esc(cut(own.why)) : ''}</p>
    <div class="pv-acts"><button type="button" class="btn" data-a="fiche">Voir la fiche</button><button type="button" class="btn primary" data-a="go">Y aller</button></div>`;
  el.hidden = false; el.dataset.pid = p.id;
  el.dataset.hl = res ? '' : '1';   // hors des résultats : on marque le lieu nous-mêmes
  if (!res) mapx.highlight(p, null, { label: false });
  mapx.reveal(p);
  el.onclick = e => { if (e.target.closest('.sh-x')) return closePreview(); placeAction(e.target.closest('[data-a]')?.dataset.a, where, p); };
  describe(p).then(d => {
    if (el.hidden || el.dataset.pid !== p.id || !d) return;
    if (!own && d.text) $('.pv-txt', el).textContent = cut(trimIntro(d.text));
    if (d.photos?.[0]) { const box = $('.pv-img', el); box.innerHTML = `<img src="${esc(d.photos[0].src)}" alt="" onerror="this.parentNode.hidden=true">`; box.hidden = false; }
  }).catch(() => {});
}
function closePreview() {
  const el = $('#sheet'); if (!el || el.hidden) return;
  el.hidden = true; el.innerHTML = '';
  if (el.dataset.hl) { mapx.highlight(null); if (state.view === 'around' && state.around.hi) { const id = state.around.hi; state.around.hi = null; pickAround(id); } }
  el.dataset.hl = '';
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
    mapx.pickOnMap(async pt => {
      $('#app').classList.remove('map-focus'); mapx.invalidate();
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
      <span class="leg-go"><a href="${googleLinks([a, b])[0]}" target="_blank" rel="noopener">Google Maps</a><a href="${wazeLink(b)}" target="_blank" rel="noopener">Waze</a></span></div>`;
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
  const g = googleLinks(pts);
  const actions = `
    <div class="acts">
      ${saved ? '' : '<button type="button" class="btn primary" data-act="save">Enregistrer dans le carnet</button>'}
      ${g.map((u, j) => `<a class="btn" href="${u}" target="_blank" rel="noopener">Google Maps${g.length > 1 ? ` ${j + 1}/${g.length}` : ''}</a>`).join('')}
      <button type="button" class="btn" data-act="pdf">Road book PDF</button>
      ${Object.keys(state.route.overrides).length && trip.kind === 'route' ? '<button type="button" class="btn" data-act="reset">Arrêts proposés d\'origine</button>' : ''}
    </div>
    <p class="hint">${exact ? '' : 'Distances et durées estimées : le calcul exact a échoué' + (trip.error ? ` (${esc(trip.error)})` : '') + '. '}Waze ne gère qu'une destination à la fois : utilisez les liens Waze étape par étape.${g.length > 1 ? ' Google Maps limite un itinéraire à 10 lieux, d\'où plusieurs liens.' : ''}</p>`;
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
  if (last && !r.A && !r.B) Object.assign(r, { A: last.A, B: last.B, vias: last.vias || [], mode: last.mode || 'km', value: { ...r.value, ...last.value } });
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Itinéraire</h2>
      <div id="fa" class="fld"></div>
      <div id="vias"></div>
      <button type="button" class="btn ghost" id="addvia">＋ Ajouter une étape imposée</button>
      <div id="fb" class="fld"></div>
      <button type="button" class="btn ghost" id="swap">⇅ Inverser départ et arrivée</button>
      <div id="labs" class="fld top"></div>
      <span class="lbl">Découper par (un seul critère à la fois)</span>
      <div class="seg" id="mode"></div>
      <div class="fld"><label class="lbl" for="val" id="vall"></label><input type="number" id="val" inputmode="decimal" min="0"><p class="hint" id="valh"></p></div>
      <div id="avoid" class="fld"></div>
      <button type="button" class="btn primary wide" id="go">Calculer l'itinéraire</button>
    </section>
    <section class="card" id="out" hidden></section>`;
  placeField($('#fa'), { label: 'Départ', get: () => r.A, set: v => { r.A = v; r.overrides = {}; } });
  placeField($('#fb'), { label: 'Arrivée', get: () => r.B, set: v => { r.B = v; r.overrides = {}; } });
  const renderVias = () => {
    $('#vias').innerHTML = r.vias.map((_, i) => `<div class="fld via"><div id="via${i}"></div><button type="button" class="btn ghost rm" data-rmvia="${i}" aria-label="Retirer cette étape">✕ Retirer</button></div>`).join('');
    r.vias.forEach((_, i) => placeField($(`#via${i}`), { label: `Étape imposée ${r.vias.length > 1 ? i + 1 : ''} (chez des amis, un rendez-vous…)`, get: () => r.vias[i], set: v => { r.vias[i] = v; r.overrides = {}; } }));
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
  labelChips($('#labs'));
  avoidChips($('#avoid'));
  $('#swap').onclick = () => { [r.A, r.B] = [r.B, r.A]; r.vias.reverse(); r.overrides = {}; viewRoute(); };
  $('#go').onclick = () => { readVal(); r.overrides = {}; runRoute(); };
  $('#val').addEventListener('keydown', e => { if (e.key === 'Enter') $('#go').click(); });
  if (r.trip) renderRoute(); else mapx.clearTrip();
}

function runRoute() {
  const r = state.route;
  if (!r.A || !r.B) { toast('Choisissez un départ et une arrivée.'); return; }
  if (r.vias.some(v => !v)) { toast('Choisissez le lieu de chaque étape imposée, ou retirez-la.'); return; }
  if (r.mode === 'h' && r.value.h < 0.25) { toast('Une étape doit durer au moins 15 minutes.'); return; }
  if (r.mode === 'km' && r.value.km < 5) { toast('Une étape doit faire au moins 5 km.'); return; }
  guard(async () => {
    busy(true, 'Calcul de l\'itinéraire…');
    store.setLastRoute({ A: r.A, B: r.B, vias: r.vias, mode: r.mode, value: r.value });
    r.trip = await planRoute({ A: r.A, B: r.B, vias: r.vias, mode: r.mode, value: r.value[r.mode] }, r.overrides);
    renderRoute(true);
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
  out.innerHTML = `<h2>${esc(r.A.me ? 'Ma position' : r.A.name)} → ${esc(r.B.me ? 'Ma position' : r.B.name)}</h2><p class="hint" style="margin:0 0 6px">${target}</p>${warn}` + tripHtml(t, { alts: true });
  bindTrip(out, t, { onAlt: (i, pid) => { for (const k of Object.keys(r.overrides)) if (+k > i) delete r.overrides[k]; r.overrides[i] = pid; $('#place').close(); runRoute(); } });
  mapx.showPlaces(activePlaces(), true);
  mapx.showTrip(t, { fit, onStopClick: (p, i) => openPlace(p, { from: i > 0 ? [t.A, ...t.stops][i - 1] : null }) });
  if (fit && matchMedia('(max-width: 899px)').matches) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- mode autour de moi ---------- */

/** Rayon de la zone dessinée : distance choisie, ou ce qu'on parcourt en ce temps (estimation). */
const aroundRadius = a => a.limit === 'km' ? a.maxKm : a.maxH * 70;

function viewAround() {
  const a = state.around;
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Autour de moi</h2>
      <div id="fp" class="fld"></div>
      <div id="labs" class="fld top"></div>
      <span class="lbl">Jusqu'où ? Le dernier curseur touché compte.</span>
      <div class="lim" id="limh"><label class="lbl" for="maxh">Trajet maximum : <b id="maxhv"></b></label><input type="range" id="maxh" min="0.25" max="3" step="0.25"></div>
      <div class="lim" id="limkm"><label class="lbl" for="maxkm">Distance maximum : <b id="maxkmv"></b></label><input type="range" id="maxkm" min="10" max="250" step="10"></div>
      <button type="button" class="btn primary wide" id="go">Trouver des villages</button>
      ${simPos() ? `<p class="hint simnote">📍 Position simulée : <b>${esc(simPos().name)}</b>. Pour utiliser le GPS du téléphone : ⚙ Réglages › Position.</p>` : ''}
    </section>
    <section class="card" id="out" hidden></section>`;
  placeField($('#fp'), { label: 'Point de départ', get: () => a.pos, set: v => { a.pos = v; a.res = null; drawZone(true); } });
  const sync = () => {
    $('#maxh').value = a.maxH; $('#maxhv').textContent = hm(a.maxH);
    $('#maxkm').value = a.maxKm; $('#maxkmv').textContent = km(a.maxKm);
    $('#limh').classList.toggle('off', a.limit !== 'h'); $('#limkm').classList.toggle('off', a.limit !== 'km');
  };
  const drawZone = fit => { if (a.pos) mapx.showMe(a.pos, aroundRadius(a), { fit, keepHighlight: !!a.hi }); };
  sync();
  $('#maxh').oninput = e => { a.maxH = +e.target.value; a.limit = 'h'; sync(); drawZone(false); };
  $('#maxkm').oninput = e => { a.maxKm = +e.target.value; a.limit = 'km'; sync(); drawZone(false); };
  ['#limh', '#limkm'].forEach((sel, i) => $(sel).addEventListener('pointerdown', () => { a.limit = i ? 'km' : 'h'; sync(); drawZone(false); }));
  labelChips($('#labs'), () => a.res && runAround());
  $('#go').onclick = () => runAround();
  mapx.clearTrip();
  if (a.res) renderAround(false);
  else if (a.pos) { drawZone(true); autoAround(); }
  else locate().then(p => { a.pos = p; viewAround(); }).catch(() => {});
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
  guard(async () => {
    busy(true, 'Calcul des temps de trajet…');
    a.res = await aroundMe(a.pos, a.limit === 'h' ? a.maxH : Infinity, a.limit === 'km' ? a.maxKm : null);
    a.res.limit = a.limit; a.res.value = a.limit === 'h' ? a.maxH : a.maxKm;
    a.hi = null; a.slow = {};
    renderAround(true);
  });
}

/** Met un village en évidence (liste + carte) et calcule son trajet par les petites routes. */
function pickAround(id, { scroll = false, fromMap = false } = {}) {
  const a = state.around, p = placeById(id);
  if (!p) return;
  if (a.hi === id && !fromMap) { openPlace(p, { from: a.pos }); return; }   // deuxième toucher dans la liste : la fiche
  a.hi = id;
  $$('#out [data-row]').forEach(li => li.classList.toggle('hi', li.dataset.row === id));
  const row = $(`#out [data-row="${CSS.escape(id)}"]`);
  if (scroll && row) row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  const open = () => openPlace(p, { from: a.pos });
  mapx.highlight(p, a.pos, { coords: a.slow[id]?.coords, onClick: open, label: !fromMap });
  if (!a.slow[id] && store.settings().orsKey) {
    ors.route([a.pos, p]).then(r => {
      a.slow[id] = r;
      const el = $(`#out [data-slow="${CSS.escape(id)}"]`);
      if (el) el.innerHTML = `${avoidLabel()} : <b>${hm(r.hours)}</b> · ${km(r.km)}`;
      if (a.hi === id) mapx.highlight(p, a.pos, { coords: r.coords, onClick: open, label: !fromMap });
      const pv = document.querySelector('#sheet [data-pvslow]'); if (pv) pv.textContent = ` · ${avoidLabel().toLowerCase()} : ${hm(r.hours)}`;
    }).catch(() => {});
  }
}

const avoidLabel = () => {
  const av = store.settings().avoid;
  const parts = [av.highways && 'autoroute', av.tollways && 'péage', av.ferries && 'ferry'].filter(Boolean);
  return parts.length ? `Sans ${parts.join(' ni ')}` : 'Avec vos options';
};

function renderAround(fit) {
  const a = state.around, out = $('#out'); if (!out) return;
  const items = [...a.res.items];
  const sorters = { interest: (x, y) => y.interest - x.interest || x.hours - y.hours, km: (x, y) => x.km - y.km, h: (x, y) => x.hours - y.hours };
  items.sort(sorters[a.sort]);
  out.hidden = false;
  out.innerHTML = `
    <h2>${items.length} lieu${items.length > 1 ? 'x' : ''} à moins de ${a.res.limit === 'h' ? hm(a.res.value) : km(a.res.value)}</h2>
    <p class="hint" style="margin:0 0 8px">${a.res.estimated
      ? `${typeof a.res.estimated === 'string' ? esc(a.res.estimated) + ' ' : ''}Durées et distances <b>estimées</b> (vol d'oiseau × 1,3)${store.settings().orsKey ? '' : ' : ajoutez une clé OpenRouteService dans les réglages pour les vrais temps de route'}.`
      : 'Durées et distances <b>par la route</b>, par le trajet le plus rapide (autoroutes comprises si elles vont plus vite). Touchez un lieu : l\'app calcule aussi son trajet avec vos options d\'évitement.'}</p>
    <div class="seg" id="sort"></div>
    <ul class="list">${items.map(x => {
      const p = x.place, v = store.isVisited(p.id), sl = a.slow?.[p.id];
      return `<li class="${v ? 'visited' : ''} ${a.hi === p.id ? 'hi' : ''}" data-row="${esc(p.id)}">
        <div class="li-main" role="button" tabindex="0" data-hi="${esc(p.id)}">
          <span class="nm">${esc(p.name)}</span>
          <span class="meta">${esc(p.dep)} · ${km(hav(a.pos, p))} à vol d'oiseau</span>
          <span class="tags">${labelTags(p.labels, p)}</span>
          ${controls(p.id)}
          <span class="slow" data-slow="${esc(p.id)}">${sl ? `${avoidLabel()} : <b>${hm(sl.hours)}</b> · ${km(sl.km)}` : ''}</span>
        </div>
        <div class="li-side"><b>${hm(x.hours)}</b><span>${km(x.km)}</span>
          <button type="button" class="mini" data-fiche="${esc(p.id)}">Fiche</button>
          <a class="mini" href="${googleLinks([a.pos, p])[0]}" target="_blank" rel="noopener">Maps</a>
          <a class="mini" href="${wazeLink(p)}" target="_blank" rel="noopener">Waze</a></div></li>`;
    }).join('') || '<li class="empty">Aucun lieu labellisé dans ce rayon. Allongez la durée ou la distance, ou cochez d\'autres labels.</li>'}</ul>`;
  segmented($('#sort'), [['interest', 'Intérêt'], ['km', 'Distance'], ['h', 'Durée']], a.sort, k => { a.sort = k; renderAround(false); });
  out.onclick = e => {
    if (e.target.closest('.ctl, a')) return;
    const f = e.target.closest('[data-fiche]');
    if (f) { const p = placeById(f.dataset.fiche); openPlace(p, { from: a.pos }); return; }
    const h = e.target.closest('[data-hi]'); if (h) pickAround(h.dataset.hi);
  };
  out.onkeydown = e => { const h = e.target.closest('[data-hi]'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pickAround(h.dataset.hi); } };
  mapx.showPlaces(items.map(x => x.place));
  mapx.showMe(a.pos, a.res.limit === 'km' ? a.res.value : a.res.value * 70, { fit });
  if (a.hi) { const id = a.hi; a.hi = null; pickAround(id); }
}

/* ---------- mode boucle ---------- */

function viewLoop() {
  const l = state.loop;
  if (!l.home) l.home = store.settings().home;
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Boucle au départ de chez soi</h2>
      <div id="fh" class="fld"></div>
      <label class="check"><input type="checkbox" id="sethome"> Enregistrer comme « chez moi »</label>
      <div id="labs" class="fld top"></div>
      <div class="seg" id="kind"></div>
      <div id="kindf"></div>
      <span class="lbl">Conduite par jour</span>
      <div class="seg" id="dmode"></div>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="daily" id="dailyl"></label><input type="number" id="daily" min="0.5" step="0.5"></div>
        <div class="fld"><label class="lbl" for="spacing">Un arrêt tous les (km)</label><input type="number" id="spacing" min="30" max="250" step="5"></div>
      </div>
      <div id="avoid" class="fld"></div>
      <button type="button" class="btn primary wide" id="go">Proposer des trajets</button>
    </section>
    <section class="card" id="props" hidden></section>
    <section class="card" id="out" hidden></section>`;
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
  labelChips($('#labs')); avoidChips($('#avoid'));
  $('#go').onclick = () => { read(); if ($('#sethome').checked && l.home) { store.setSettings({ home: l.home }); toast('Adresse enregistrée comme « chez moi ».'); } runLoops(); };
  if (l.proposals.length) renderProposals(false); else mapx.clearTrip();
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
      props = await Promise.all(props.map(p => exactTrip(p).catch(e => ({ ...p, A: p.home, B: p.home, error: e.message }))));
    } else props = props.map(p => ({ ...p, A: p.home, B: p.home }));
    l.proposals = props; l.sel = -1;
    renderProposals(true);
    if (props.length && matchMedia('(max-width: 899px)').matches) $('#props').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function renderProposals(fit) {
  const l = state.loop, el = $('#props'), out = $('#out'); if (!el) return;
  el.hidden = !l.proposals.length;
  el.innerHTML = `<h2>${l.proposals.length} trajet${l.proposals.length > 1 ? 's' : ''} possible${l.proposals.length > 1 ? 's' : ''}</h2>
    <p class="hint">Survolez un trajet pour voir ses étapes sur la carte, touchez-le pour les détailler.</p>
    <div class="props">${l.proposals.map((p, i) => `<button type="button" class="prop" data-i="${i}" aria-pressed="${l.sel === i}" style="--c:${mapx.TRIP_COLORS[i % 4]}">
      <b><i></i>${esc(p.short || p.title)}</b>
      <span>${p.legs ? '' : '≈ '}${km(p.legs ? p.km : p.estKm)} · ${p.legs ? hm(p.hours) : '≈ ' + hm(p.estKm / estSpeed())} · ${p.stops.length} arrêts</span>
      <span class="small">${p.stops.filter(s => s.night).map(s => esc(s.name)).join(' · ') || 'Sans nuit'}</span>
      ${p.free ? `<span class="small">${p.free} arrêt${p.free > 1 ? 's' : ''} libre${p.free > 1 ? 's' : ''}</span>` : ''}</button>`).join('')}</div>`;
  const draw = (sel, fitIt) => mapx.showTrips(l.proposals, { selected: sel, fit: fitIt, onPick: i => select(i), onStopClick: p => openPlace(p), onHover: i => draw(i >= 0 ? i : l.sel, false) });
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
        $('#place').close();
        busy(true, 'Recalcul…');
        l.proposals[i] = store.settings().orsKey ? await exactTrip(t) : t;
        select(i);
      })
    });
    draw(i, true);
    if (matchMedia('(max-width: 899px)').matches) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  el.onclick = e => { const b = e.target.closest('[data-i]'); if (b) select(+b.dataset.i); };
  el.onmouseover = e => { const b = e.target.closest('[data-i]'); if (b && matchMedia('(hover: hover)').matches) draw(+b.dataset.i, false); };
  el.onmouseleave = () => { if (matchMedia('(hover: hover)').matches) draw(l.sel, false); };
  if (l.sel < 0) out.hidden = true;
  mapx.showPlaces(activePlaces(), true);
  draw(l.sel, fit || l.sel >= 0);
}

/* ---------- carnet ---------- */

function viewBook() {
  const trips = store.trips();
  const vis = store.visitedIds().map(id => placeById(id)).filter(Boolean).sort((a, b) => (store.visitedAt(b.id) || '').localeCompare(store.visitedAt(a.id) || ''));
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Itinéraires enregistrés</h2>
      <ul class="list">${trips.map(t => `<li><div class="li-main" role="button" tabindex="0" data-trip="${esc(t.id)}">
        <span class="nm">${esc(t.title)}</span>
        <span class="meta">${km(t.km)} · ${hm(t.hours)} · ${t.stops.length} arrêts · ${t.doneAt ? 'fait le ' + new Date(t.doneAt).toLocaleDateString('fr-FR') : 'enregistré le ' + new Date(t.savedAt).toLocaleDateString('fr-FR')}</span></div>
        <div class="li-side">${t.doneAt ? '' : `<button type="button" class="mini" data-done="${esc(t.id)}">Fait</button>`}<button type="button" class="mini danger" data-del="${esc(t.id)}">Suppr.</button></div></li>`).join('') || '<li class="empty">Aucun itinéraire enregistré pour l\'instant.</li>'}</ul>
      <p class="hint">« Fait » marque tous les arrêts comme visités : ils remonteront moins souvent dans les prochains itinéraires.</p>
    </section>
    <section class="card">
      <h2>Villages visités (${vis.length})</h2>
      <ul class="list">${vis.map(p => `<li><div class="li-main"><button type="button" class="nm link" data-pid="${esc(p.id)}">${esc(p.name)}</button><span class="meta">${esc(p.dep)} · visité le ${new Date(store.visitedAt(p.id)).toLocaleDateString('fr-FR')}</span>${controls(p.id)}</div></li>`).join('') || '<li class="empty">Cochez « Visité » sous le nom d\'un village pour le retrouver ici.</li>'}</ul>
    </section>
    <section class="card" id="trip" hidden></section>`;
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
  mapx.clearTrip(); mapx.showPlaces(activePlaces());
}

/* ---------- réglages ---------- */

function viewSettings() {
  const s = store.settings();
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Réglages</h2>
      <div class="fld"><label class="lbl" for="key">Clé OpenRouteService</label>
        <div class="pf"><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="Collez votre clé ici"><button type="button" class="btn" id="test">Tester</button></div>
        <p class="hint">Gratuite : créez un compte sur <a href="https://openrouteservice.org/dev/#/signup" target="_blank" rel="noopener">openrouteservice.org</a>, puis créez un token. Il reste dans ce navigateur et n'est jamais publié.</p></div>
      <div id="labs" class="fld"></div>
      <div id="avoid" class="fld"></div>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="slow">Durées × (voiture ancienne)</label><input type="number" id="slow" min="1" max="1.6" step="0.05"></div>
        <div class="fld"><label class="lbl" for="det">Détour max. pour un arrêt (km)</label><input type="number" id="det" min="3" max="60" step="1"></div>
      </div>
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
      <p class="hint">${Object.values(LABELS).filter((v, i, a) => v.url && a.findIndex(x => x.url === v.url) === i).map(v => `<a href="${v.url}" target="_blank" rel="noopener">${esc(v.name.replace(' (en projet)', ''))}</a>`).join(' · ')}. Listes 2026 (Villages étapes, Villes d'art et d'histoire, Grands Sites Occitanie, Patrimoine rural de Bretagne et Village préféré des Français reconstitués depuis Wikipédia et des guides) ; points au centre des communes ; outre-mer non couvert. Toucher un label dans une fiche ouvre la page du village sur le site du réseau (Plus Beaux Villages, Villages étapes) ou la page d'accueil du réseau. Village préféré des Français : émission de France 3. Fond de carte © contributeurs OpenStreetMap. Itinéraires : OpenRouteService. Photos et textes : Wikipédia et Wikimedia Commons.</p>
      <p class="hint">Version ${VERSION}</p>
    </section>`;
  $('#key').value = s.orsKey;
  $('#key').onchange = e => { store.setSettings({ orsKey: e.target.value.replace(/\s+/g, '') }); toast('Clé enregistrée.'); };
  $('#test').onclick = () => guard(async () => {
    store.setSettings({ orsKey: $('#key').value.replace(/\s+/g, '') });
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
  labelChips($('#labs')); avoidChips($('#avoid'));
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
async function openPlace(p, opts = {}) {
  const dlg = $('#place');
  const pl = placeById(p.placeId || p.id);
  const id = pl?.id;
  const from = opts.from;
  const goHref = from ? googleLinks([from, p])[0] : googleTo(p);
  const own = ownDesc(id);
  const render = d => {
    const photos = d?.photos || [];
    $('#place-body').innerHTML = `
      ${photos.length ? `<div class="galw"><div class="gal" id="gal" tabindex="0" aria-label="Photos, faites défiler">${photos.map((ph, i) => `<figure><img src="${esc(ph.src)}" alt="${esc(ph.caption || p.name)}" loading="${i < 2 ? 'eager' : 'lazy'}" onerror="this.parentNode.remove()"></figure>`).join('')}</div>
        ${photos.length > 1 ? `<button type="button" class="gal-b prev" data-gal="-1" aria-label="Photo précédente">‹</button><button type="button" class="gal-b next" data-gal="1" aria-label="Photo suivante">›</button><span class="gal-n" id="galn">1 / ${photos.length}</span>` : ''}</div>`
        : `<div class="ph none">${d === undefined ? 'Chargement des photos…' : 'Pas de photo trouvée'}</div>`}
      <div class="pb">
        <h2>${esc(p.me ? 'Ma position' : p.name)}</h2>
        <p class="meta">${esc(p.me ? '' : placeLabel(p))}</p>
        ${pl ? `<div class="tags">${pl.labels.includes('vpf') ? badge(pl) : ''}${pl.labels.filter(l => l !== 'vpf' && LABELS[l]).map(l => { const u = labelLink(pl, l); return u
          ? `<a class="tag" style="--c:${LABELS[l].color}" href="${esc(u)}" target="_blank" rel="noopener" title="${LABELS[l].page ? 'Page du village' : 'Site'} : ${esc(LABELS[l].name)}">${esc(labelText(pl, l))} ↗</a>`
          : `<span class="tag" style="--c:${LABELS[l].color}">${esc(labelText(pl, l))}</span>`; }).join('')}</div>` : p.free ? '<p class="hint">Arrêt libre : commune la plus proche du point idéal de pause, sans label.</p>' : ''}
        ${controls(id)}
        ${opts.choose ? '<button type="button" class="btn primary wide" data-choose>Choisir cet arrêt</button>' : ''}
        ${own ? `<div class="own"><h3>Pourquoi s'y arrêter</h3><p class="desc">${esc(own.why)}</p>
          ${own.see?.length ? `<h3>À voir</h3><ul>${own.see.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${own.tip ? `<p class="tip">${esc(own.tip)}</p>` : ''}
          <p class="src">Sources : ${own.sources.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>`).join(' · ')}</p></div>`
        : `<p class="desc">${d?.text ? esc(d.text) : d === undefined ? '' : 'Pas de description trouvée sur Wikipédia.'}</p>`}
        ${d?.url ? `<p><a href="${esc(d.url)}" target="_blank" rel="noopener">${own ? 'Article Wikipédia' : 'Lire la suite sur Wikipédia'}</a></p>` : ''}
        <div class="acts">
          <a class="btn" href="${googlePlace(p)}" target="_blank" rel="noopener">Photos et avis sur Google Maps</a>
          <a class="btn" href="${goHref}" target="_blank" rel="noopener">Itinéraire${from ? ` depuis ${esc(from.me ? 'ma position' : from.name)}` : ''}</a>
          <a class="btn" href="${wazeLink(p)}" target="_blank" rel="noopener">Waze</a>
        </div>
      </div>`;
    $('[data-choose]', dlg)?.addEventListener('click', () => opts.choose());
    const gal = $('#gal', dlg);
    if (gal && photos.length > 1) {
      const idx = () => Math.round(gal.scrollLeft / gal.clientWidth);
      const upd = () => { const i = idx(), n = $$('#gal figure', dlg).length; $('#galn', dlg).textContent = `${i + 1} / ${n}`; $('.prev', dlg).hidden = i === 0; $('.next', dlg).hidden = i >= n - 1; };
      const goTo = i => gal.scrollTo({ left: Math.max(0, Math.min(photos.length - 1, i)) * gal.clientWidth, behavior: 'smooth' });
      $$('[data-gal]', dlg).forEach(b => b.addEventListener('click', () => goTo(idx() + +b.dataset.gal)));
      gal.addEventListener('scroll', debounce(upd, 60));
      gal.addEventListener('keydown', e => { if (e.key === 'ArrowRight') goTo(idx() + 1); if (e.key === 'ArrowLeft') goTo(idx() - 1); });
      upd();
    }
  };
  render(undefined);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  try { const d = await describe(pl || p); if (dlg.open) render(d || null); } catch { render(null); }
}

/** Note et « visité » : mêmes boutons partout, on met tout l'écran à jour. */
function onControl(e) {
  const r = e.target.closest('[data-rate]');
  if (r && e.type === 'click') {
    const id = r.dataset.id, n = +r.dataset.rate;
    store.setRating(id, store.rating(id) === n ? 0 : n);
    $$(`[data-rate][data-id="${CSS.escape(id)}"]`).forEach(b => { const on = store.rating(id) >= +b.dataset.rate; b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', String(on)); });
    e.stopPropagation();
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

function go(view) {
  if (!VIEWS[view]) view = 'around';
  state.view = view;
  closePreview();
  $$('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  if (view !== 'around') mapx.showMe(null);
  mapx.showPlaces(activePlaces(), view === 'route' && !!state.route.trip);
  VIEWS[view]();
  $('#panel').scrollTop = 0;
  if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
}

async function boot() {
  mapx.initMap($('#map'));
  mapSearch();
  mapx.setBackgroundClick(closePreview);
  mapx.setPlaceClick(p => { if (state.view === 'around' && state.around.res) pickAround(p.id, { scroll: true, fromMap: true }); showPreview(p); });
  $$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
  document.addEventListener('click', onControl, true);
  document.addEventListener('change', onControl, true);
  $('#place').addEventListener('click', e => { if (e.target.id === 'place' || e.target.closest('[data-close]')) $('#place').close(); });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  await Promise.all([loadPlaces(), loadDescriptions()]);
  loadCommunes();
  const seeded = Object.entries(testBatches()).flatMap(([n, ids]) => store.seedVisited(`desc-test-${n}`, ids.filter(id => placeById(id))) ? ids : []);
  go('around');   // l'app s'ouvre toujours sur Autour de moi, quel que soit le lien mémorisé
  if (seeded.length) toast(`${seeded.length} nouveaux descriptifs à tester : ${seeded.map(id => placeById(id)?.name).filter(Boolean).join(', ')}. Ils sont dans Carnet › Villages visités (décochez « Visité » ensuite si vous voulez).`, 10000);
  else if (!store.settings().orsKey) toast('Bienvenue ! Ajoutez votre clé OpenRouteService dans les réglages (⚙) pour calculer les itinéraires.', 7000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
}

boot();
