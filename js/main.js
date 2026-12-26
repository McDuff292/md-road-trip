// Interface : navigation entre les modes, formulaires, listes, fiche d'un lieu.
import { $, $$, esc, km, hm, debounce, toast, hav } from './util.js';
import { LABELS, DEPS, loadPlaces, loadCommunes, activePlaces, allPlaces, placeById, searchCommunes, placeLabel, interest, nearestCommune } from './data.js';
import * as store from './store.js';
import * as ors from './ors.js';
import * as mapx from './map.js';
import { planRoute, aroundMe, proposeLoops, exactLoop, reroute } from './planner.js';
import { describe } from './wiki.js';
import { googleLinks, googleTo, wazeLink, tripText, printRoadbook } from './export.js';

export const VERSION = '2026-12-26 · 4';

const state = {
  view: 'route',
  route: { A: null, B: null, mode: 'km', value: { n: 6, km: 100, h: 1.5 }, tol: 1.3, overrides: {}, trip: null },
  around: { pos: null, maxH: 1.5, sort: 'interest', res: null },
  loop: { home: null, days: 3, dailyMode: 'h', daily: { h: 4, km: 220 }, spacing: 90, proposals: [], sel: null, trip: null },
  busy: false
};

/* ---------- utilitaires d'interface ---------- */

const labelTags = (labels = []) => labels.map(l => `<span class="tag" style="--c:${LABELS[l].color}">${esc(LABELS[l].short)}</span>`).join('');
const stars = id => `<span class="stars" role="group" aria-label="Note">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-rate="${n}" data-id="${esc(id)}" aria-label="${n} sur 5" aria-pressed="${store.rating(id) >= n}">${store.rating(id) >= n ? '★' : '☆'}</button>`).join('')}</span>`;

function busy(on, msg = 'Calcul en cours…') {
  state.busy = on;
  $('#busy').hidden = !on; $('#busy-msg').textContent = msg;
}

async function guard(fn) {
  try { await fn(); }
  catch (e) {
    console.error(e);
    toast(e instanceof ors.OrsError ? e.message : 'Une erreur est survenue : ' + (e.message || e), 6000);
  } finally { busy(false); }
}

function locate() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Localisation non disponible sur cet appareil.'));
    navigator.geolocation.getCurrentPosition(
      p => res({ name: 'Ma position', lat: p.coords.latitude, lon: p.coords.longitude, me: true }),
      () => rej(new Error('Position refusée ou introuvable. Autorisez la localisation ou tapez une ville.')),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  });
}

/** Champ de recherche de lieu : communes + lieux labellisés (local), adresses via ORS si la clé est là. */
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
  const show = v => { inp.value = v ? (v.me ? 'Ma position' : v.name) : ''; };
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
    await loadCommunes();
    const labelled = allPlaces().filter(p => p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 3)
      .map(p => ({ name: p.name, dep: '', detail: `${p.dep} · ${LABELS[p.labels[0]].short}`, lat: p.lat, lon: p.lon, placeId: p.id }));
    const local = searchCommunes(q, 6).map(c => ({ name: c.name, dep: c.dep, detail: DEPS[c.dep] || c.dep, lat: c.lat, lon: c.lon }));
    items = [...labelled, ...local.filter(c => !labelled.some(l => l.name === c.name))].slice(0, 8);
    cur = items.length ? 0 : -1; render();
    if (store.settings().orsKey && q.length >= 4) {
      try {
        const g = await ors.geocode(q);
        if (my !== seq) return;
        const extra = g.filter(x => !items.some(i => i.name === x.name)).slice(0, 4).map(x => ({ ...x, detail: x.detail || 'Adresse' }));
        items = [...items, ...extra].slice(0, 10); render();
      } catch { /* la recherche locale suffit */ }
    }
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
  return { refresh: () => show(get()) };
}

function labelChips(root, onChange) {
  const s = store.settings();
  root.innerHTML = `<span class="lbl">Labels pris en compte</span><div class="chips">${Object.entries(LABELS).map(([k, v]) =>
    `<button type="button" class="chip" data-l="${k}" aria-pressed="${!!s.labels[k]}" style="--c:${v.color}"><i></i>${esc(v.short)}</button>`).join('')}</div>`;
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    const labels = { ...store.settings().labels, [b.dataset.l]: !store.settings().labels[b.dataset.l] };
    if (!Object.values(labels).some(Boolean)) { toast('Gardez au moins un label.'); return; }
    store.setSettings({ labels });
    $$('[data-l]').forEach(x => x.setAttribute('aria-pressed', String(!!labels[x.dataset.l])));
    mapx.showPlaces(activePlaces(), !!currentTrip());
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

const currentTrip = () => state.view === 'route' ? state.route.trip : state.view === 'loop' ? state.loop.trip || state.loop.sel : null;

/* ---------- rendu d'un itinéraire (commun aux modes) ---------- */

function tripHtml(trip, { alts = false, saved = false } = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  const loop = trip.kind === 'loop';
  const exact = !!trip.legs;
  let day = 1;
  const legLine = i => {
    const l = trip.legs?.[i];
    const a = pts[i], b = pts[i + 1];
    const est = !l ? hav(a, b) * 1.3 : null;
    return `<div class="leg"><span>${l ? `<b>${km(l.km)}</b> · <b>${hm(l.hours)}</b>` : `≈ ${km(est)} (estimation)`}</span>
      <span class="leg-go"><a href="${googleLinks([a, b])[0]}" target="_blank" rel="noopener">Google Maps</a><a href="${wazeLink(b)}" target="_blank" rel="noopener">Waze</a></span></div>`;
  };
  const head = `
    <div class="sum">
      <div class="fig"><b>${exact ? '' : '≈ '}${km(exact ? trip.km : trip.estKm)}</b><span>${exact ? 'par la route' : 'estimation'}</span></div>
      <div class="fig"><b>${exact ? hm(trip.hours) : '—'}</b><span>de conduite</span></div>
      <div class="fig"><b>${trip.stops.length}</b><span>arrêt${trip.stops.length > 1 ? 's' : ''}${loop ? ` · ${trip.days} j` : ''}</span></div>
    </div>`;
  const list = pts.map((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    if (loop && i === pts.length - 1) return `<li class="end"><span class="pin pin-end">⌂</span><div class="st"><div class="nm">Retour à ${esc(trip.A.name)}</div></div></li>`;
    const num = i === 0 ? (loop ? '⌂' : 'D') : end ? 'A' : i;
    const pl = p.placeId ? placeById(p.placeId) : null;
    const visited = pl && store.isVisited(pl.id);
    const nightTag = p.night ? `<span class="tag night">Nuit · fin du jour ${day++}</span>` : '';
    const altHtml = alts && !end && p.alts?.length ? `<details class="alts"><summary>Autres idées (${p.alts.length})</summary><ul>${p.alts.map(a => `<li><button type="button" data-alt="${i - 1}" data-pid="${esc(a.placeId)}"><span class="nm2">${esc(a.name)}</span><small>${esc(a.dep)} · ${a.labels.map(l => LABELS[l].short).join(', ')} · à ${km(a.off)} de la route</small></button></li>`).join('')}</ul></details>` : '';
    return `<li class="${end ? 'end' : ''}">
      <span class="pin pin-${end ? 'end' : p.night ? 'night' : p.free ? 'free' : 'stop'}">${num}</span>
      <div class="st">
        <button type="button" class="nm link" data-open="${i}">${esc(p.name)}</button>
        <div class="meta">${esc(p.me ? 'Ma position' : placeLabel(p))}${p.off > 2 && !end ? ` · ${km(p.off)} de détour` : ''}${visited ? ' · <b>déjà visité</b>' : ''}</div>
        ${end ? '' : `<div class="tags">${p.free ? '<span class="tag free">Arrêt libre : aucun lieu labellisé assez proche</span>' : labelTags(p.labels)}${nightTag}</div>`}
        ${altHtml}
      </div>
      ${i < pts.length - 1 ? legLine(i) : ''}
    </li>`;
  }).join('');
  const g = googleLinks(pts);
  const actions = exact ? `
    <div class="acts">
      ${saved ? '' : '<button type="button" class="btn primary" data-act="save">Enregistrer</button>'}
      ${g.map((u, j) => `<a class="btn" href="${u}" target="_blank" rel="noopener">Google Maps${g.length > 1 ? ` ${j + 1}/${g.length}` : ''}</a>`).join('')}
      <button type="button" class="btn" data-act="pdf">Road book PDF</button>
      <button type="button" class="btn" data-act="copy">Copier</button>
      ${Object.keys(state.route.overrides).length && trip.kind === 'route' ? '<button type="button" class="btn" data-act="reset">Arrêts d\'origine</button>' : ''}
    </div>
    <p class="hint">Waze ne gère qu'une destination à la fois : utilisez les liens Waze étape par étape.${g.length > 1 ? ' Google Maps limite un itinéraire à 10 lieux, d\'où plusieurs liens.' : ''}</p>` : '';
  return head + `<ol class="tl">${list}</ol>` + actions;
}

function bindTrip(root, trip, { onAlt, onSaved } = {}) {
  const pts = [trip.A, ...trip.stops, trip.B];
  root.onclick = e => {
    const o = e.target.closest('[data-open]');
    if (o) { const p = pts[+o.dataset.open]; mapx.focus(p); openPlace(p); return; }
    const a = e.target.closest('[data-alt]');
    if (a && onAlt) { onAlt(+a.dataset.alt, a.dataset.pid); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') {
      const name = trip.title || (trip.kind === 'loop' ? `Boucle cap ${trip.dir} · ${trip.days} jours depuis ${trip.A.name}` : `${trip.A.name} → ${trip.B.name}`);
      const t = store.saveTrip({ ...trip, title: name });
      trip.id = t.id; trip.title = name;
      toast('Itinéraire enregistré dans le carnet.'); onSaved?.();
      e.target.closest('[data-act]').remove();
    } else if (act === 'pdf') {
      guard(async () => {
        busy(true, 'Préparation du road book…');
        const desc = {};
        await Promise.all(trip.stops.filter(s => s.placeId).map(async s => { desc[s.placeId] = await describe(s).catch(() => null); }));
        busy(false); printRoadbook(trip, desc);
      });
    } else if (act === 'copy') {
      navigator.clipboard?.writeText(tripText(trip)).then(() => toast('Itinéraire copié.'), () => toast('Copie refusée par le navigateur.'));
    } else if (act === 'reset') { state.route.overrides = {}; runRoute(); }
  };
}

/* ---------- mode itinéraire ---------- */

function viewRoute() {
  const r = state.route;
  const last = store.lastRoute();
  if (last && !r.A && !r.B) Object.assign(r, { A: last.A, B: last.B, mode: last.mode, value: { ...r.value, ...last.value }, tol: last.tol || 1.3 });
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Itinéraire</h2>
      <div id="fa" class="fld"></div>
      <div id="fb" class="fld"></div>
      <button type="button" class="btn ghost" id="swap">⇅ Inverser</button>
      <span class="lbl" style="margin-top:14px">Découper par</span>
      <div class="seg" id="mode"></div>
      <div class="fld"><label class="lbl" for="val" id="vall"></label><input type="number" id="val" inputmode="decimal" min="0"></div>
      <div id="avoid" class="fld"></div>
      <details class="more"><summary>Labels et réglages</summary><div id="labs" class="fld"></div>
        <div class="fld"><label class="lbl" for="tol">Dernière étape jusqu'à (% d'une étape)</label><input type="number" id="tol" min="100" max="200" step="5"></div>
      </details>
      <button type="button" class="btn primary wide" id="go">Calculer l'itinéraire</button>
    </section>
    <section class="card" id="out" hidden></section>`;
  placeField($('#fa'), { label: 'Départ', get: () => r.A, set: v => { r.A = v; r.overrides = {}; } });
  placeField($('#fb'), { label: 'Arrivée', get: () => r.B, set: v => { r.B = v; r.overrides = {}; } });
  const valLabel = { n: 'Nombre d\'arrêts entre départ et arrivée', km: 'Distance moyenne entre deux arrêts (km)', h: 'Durée moyenne entre deux arrêts (heures)' };
  const syncVal = () => { $('#vall').textContent = valLabel[r.mode]; $('#val').value = r.value[r.mode]; $('#val').step = r.mode === 'h' ? '0.25' : '1'; };
  segmented($('#mode'), [['n', 'Nombre d\'arrêts'], ['km', 'Distance'], ['h', 'Durée']], r.mode, k => { readVal(); r.mode = k; syncVal(); });
  const readVal = () => { const v = parseFloat(String($('#val').value).replace(',', '.')); if (isFinite(v) && v >= 0) r.value[r.mode] = v; const t = parseFloat($('#tol').value); if (isFinite(t)) r.tol = Math.min(2, Math.max(1, t / 100)); };
  syncVal(); $('#tol').value = Math.round(r.tol * 100);
  avoidChips($('#avoid'));
  labelChips($('#labs'));
  $('#swap').onclick = () => { [r.A, r.B] = [r.B, r.A]; r.overrides = {}; viewRoute(); };
  $('#go').onclick = () => { readVal(); r.overrides = {}; runRoute(); };
  $('#val').addEventListener('keydown', e => { if (e.key === 'Enter') $('#go').click(); });
  if (r.trip) renderRoute(); else mapx.clearTrip();
}

function runRoute() {
  const r = state.route;
  if (!r.A || !r.B) { toast('Choisissez un départ et une arrivée.'); return; }
  if (r.mode === 'h' && r.value.h < 0.25) { toast('Une étape doit durer au moins 15 minutes.'); return; }
  if (r.mode === 'km' && r.value.km < 5) { toast('Une étape doit faire au moins 5 km.'); return; }
  guard(async () => {
    busy(true, 'Calcul de l\'itinéraire sans autoroute…');
    store.setLastRoute({ A: r.A, B: r.B, mode: r.mode, value: r.value, tol: r.tol });
    r.trip = await planRoute({ A: r.A, B: r.B, mode: r.mode, value: r.value[r.mode], tol: r.tol }, r.overrides);
    renderRoute(true);
  });
}

function renderRoute(fit = false) {
  const r = state.route, out = $('#out');
  if (!out || !r.trip) return;
  out.hidden = false;
  out.innerHTML = `<h2>${esc(r.A.name)} → ${esc(r.B.name)}</h2>` + tripHtml(r.trip, { alts: true });
  bindTrip(out, r.trip, { onAlt: (i, pid) => { for (const k of Object.keys(r.overrides)) if (+k > i) delete r.overrides[k]; r.overrides[i] = pid; runRoute(); } });
  mapx.showPlaces(activePlaces(), true);
  mapx.showTrip(r.trip, { fit, onStopClick: p => openPlace(p) });
  if (fit && matchMedia('(max-width: 899px)').matches) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- mode autour de moi ---------- */

function viewAround() {
  const a = state.around;
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Autour de moi</h2>
      <div id="fp" class="fld"></div>
      <div class="fld"><label class="lbl" for="maxh">Trajet maximum : <b id="maxhv"></b></label><input type="range" id="maxh" min="0.25" max="3" step="0.25"></div>
      <details class="more"><summary>Labels</summary><div id="labs" class="fld"></div></details>
      <button type="button" class="btn primary wide" id="go">Trouver des villages</button>
    </section>
    <section class="card" id="out" hidden></section>`;
  placeField($('#fp'), { label: 'Point de départ', get: () => a.pos, set: v => { a.pos = v; } });
  const sync = () => { $('#maxh').value = a.maxH; $('#maxhv').textContent = hm(a.maxH); };
  sync(); $('#maxh').oninput = e => { a.maxH = +e.target.value; sync(); };
  labelChips($('#labs'), () => a.res && runAround());
  $('#go').onclick = () => runAround();
  mapx.clearTrip();
  if (a.res) renderAround(false);
  else if (!a.pos) guard(async () => { a.pos = await locate(); viewAround(); }).catch(() => {});
}

function runAround() {
  const a = state.around;
  if (!a.pos) { toast('Choisissez un point de départ ou utilisez votre position.'); return; }
  guard(async () => {
    busy(true, 'Calcul des temps de trajet…');
    a.res = await aroundMe(a.pos, a.maxH);
    renderAround(true);
  });
}

function renderAround(fit) {
  const a = state.around, out = $('#out'); if (!out) return;
  const items = [...a.res.items];
  const sorters = { interest: (x, y) => y.interest - x.interest || x.hours - y.hours, km: (x, y) => x.km - y.km, h: (x, y) => x.hours - y.hours };
  items.sort(sorters[a.sort]);
  out.hidden = false;
  out.innerHTML = `
    <div class="row-between"><h2>${items.length} lieu${items.length > 1 ? 'x' : ''} à moins de ${hm(a.maxH)}</h2></div>
    ${a.res.estimated ? `<p class="hint warn">${typeof a.res.estimated === 'string' ? esc(a.res.estimated) + ' ' : ''}Distances et durées estimées à vol d'oiseau${store.settings().orsKey ? '' : ' : ajoutez une clé OpenRouteService dans les réglages pour les vrais temps de route'}.</p>` : ''}
    <div class="seg" id="sort"></div>
    <ul class="list">${items.map(x => {
      const p = x.place, v = store.isVisited(p.id);
      return `<li class="${v ? 'visited' : ''}"><button type="button" class="li-main" data-pid="${esc(p.id)}">
        <span class="nm">${esc(p.name)}</span>
        <span class="meta">${esc(p.dep)}${v ? ' · déjà visité' : ''}${store.rating(p.id) ? ' · ' + '★'.repeat(store.rating(p.id)) : ''}</span>
        <span class="tags">${labelTags(p.labels)}</span></button>
        <div class="li-side"><b>${hm(x.hours)}</b><span>${km(x.km)}</span><a class="mini" href="${wazeLink(p)}" target="_blank" rel="noopener">Waze</a><a class="mini" href="${a.pos.me ? googleTo(p) : googleLinks([a.pos, p])[0]}" target="_blank" rel="noopener">Maps</a></div></li>`;
    }).join('') || '<li class="empty">Aucun lieu labellisé dans ce rayon. Augmentez la durée ou cochez d\'autres labels.</li>'}</ul>`;
  segmented($('#sort'), [['interest', 'Intérêt'], ['km', 'Distance'], ['h', 'Durée']], a.sort, k => { a.sort = k; renderAround(false); });
  out.onclick = e => { const b = e.target.closest('[data-pid]'); if (b) { const p = placeById(b.dataset.pid); mapx.focus(p); openPlace(p); } };
  mapx.showPlaces(items.map(x => x.place));
  if (fit) mapx.showMe(a.pos, a.maxH * 55);
}

/* ---------- mode boucle ---------- */

function viewLoop() {
  const l = state.loop;
  if (!l.home) l.home = store.settings().home;
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Boucle de plusieurs jours</h2>
      <div id="fh" class="fld"></div>
      <label class="check"><input type="checkbox" id="sethome"> Enregistrer comme « chez moi »</label>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="days">Nombre de jours</label><input type="number" id="days" min="1" max="14" step="1"></div>
        <div class="fld"><label class="lbl" for="spacing">Un arrêt tous les (km)</label><input type="number" id="spacing" min="30" max="250" step="5"></div>
      </div>
      <span class="lbl">Conduite par jour</span>
      <div class="seg" id="dmode"></div>
      <div class="fld"><label class="lbl" for="daily" id="dailyl"></label><input type="number" id="daily" min="0.5" step="0.5"></div>
      <div id="avoid" class="fld"></div>
      <details class="more"><summary>Labels</summary><div id="labs" class="fld"></div></details>
      <button type="button" class="btn primary wide" id="go">Proposer des boucles</button>
    </section>
    <section class="card" id="props" hidden></section>
    <section class="card" id="out" hidden></section>`;
  placeField($('#fh'), { label: 'Départ et retour', get: () => l.home, set: v => { l.home = v; } });
  $('#days').value = l.days; $('#spacing').value = l.spacing;
  const syncD = () => { $('#dailyl').textContent = l.dailyMode === 'h' ? 'Heures de conduite par jour' : 'Kilomètres par jour'; $('#daily').value = l.daily[l.dailyMode]; $('#daily').step = l.dailyMode === 'h' ? '0.5' : '10'; };
  const read = () => {
    const d = parseInt($('#days').value, 10); if (d >= 1 && d <= 14) l.days = d;
    const s = parseFloat($('#spacing').value); if (s >= 30) l.spacing = s;
    const v = parseFloat(String($('#daily').value).replace(',', '.')); if (v > 0) l.daily[l.dailyMode] = v;
  };
  segmented($('#dmode'), [['h', 'En heures'], ['km', 'En kilomètres']], l.dailyMode, k => { read(); l.dailyMode = k; syncD(); });
  syncD(); avoidChips($('#avoid')); labelChips($('#labs'));
  $('#go').onclick = () => { read(); if ($('#sethome').checked && l.home) { store.setSettings({ home: l.home }); toast('Adresse enregistrée comme « chez moi ».'); } runLoops(); };
  if (l.proposals.length) renderProposals(); else mapx.clearTrip();
  if (l.trip) renderLoopTrip(false);
}

function runLoops() {
  const l = state.loop;
  if (!l.home) { toast('Choisissez le point de départ.'); return; }
  guard(async () => {
    busy(true, 'Recherche de boucles…');
    const dailyKm = l.dailyMode === 'km' ? l.daily.km : l.daily.h * 55 / (store.settings().slowFactor || 1);
    l.proposals = await proposeLoops({ home: l.home, days: l.days, dailyKm, spacingKm: l.spacing });
    l.sel = null; l.trip = null; $('#out').hidden = true;
    if (!l.proposals.length) { toast('Pas de boucle intéressante trouvée : essayez d\'autres réglages ou plus de labels.', 6000); }
    renderProposals();
  });
}

function renderProposals() {
  const l = state.loop, el = $('#props'); if (!el) return;
  el.hidden = !l.proposals.length;
  el.innerHTML = `<h2>${l.proposals.length} boucle${l.proposals.length > 1 ? 's' : ''} possible${l.proposals.length > 1 ? 's' : ''}</h2>
    <p class="hint">Distances estimées. Choisissez une boucle pour la voir, puis calculez le trajet exact.</p>
    <div class="props">${l.proposals.map((p, i) => `<button type="button" class="prop" data-i="${i}" aria-pressed="${l.sel === p}">
      <b>Cap ${esc(p.dir)}</b>
      <span>≈ ${km(p.estKm)} · ${p.stops.length} arrêts</span>
      <span class="small">${p.stops.filter(s => s.night).map(s => esc(s.name)).join(' · ') || '—'}</span>
      ${p.free ? `<span class="small">${p.free} arrêt${p.free > 1 ? 's' : ''} libre${p.free > 1 ? 's' : ''}</span>` : ''}</button>`).join('')}</div>`;
  el.onclick = e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    l.sel = l.proposals[+b.dataset.i]; l.trip = null;
    renderProposals();
    const t = { ...l.sel, A: l.home, B: l.home };
    mapx.showPlaces(activePlaces(), true);
    mapx.showTrip(t, { onStopClick: p => openPlace(p) });
    const out = $('#out'); out.hidden = false;
    out.innerHTML = `<h2>Boucle cap ${esc(l.sel.dir)}</h2>` + tripHtml(t) + `<button type="button" class="btn primary wide" id="exact">Calculer le trajet exact</button>`;
    bindTrip(out, t);
    $('#exact').onclick = () => guard(async () => { busy(true, 'Calcul du trajet exact…'); l.trip = await exactLoop(l.sel); renderLoopTrip(true); });
  };
}

function renderLoopTrip(fit) {
  const l = state.loop, out = $('#out'); if (!out || !l.trip) return;
  out.hidden = false;
  out.innerHTML = `<h2>Boucle cap ${esc(l.trip.dir)} · ${l.trip.days} jours</h2>` + tripHtml(l.trip, { alts: true });
  bindTrip(out, l.trip, {
    onAlt: (i, pid) => guard(async () => {
      const p = placeById(pid); if (!p) return;
      const s = l.trip.stops[i];
      l.trip.stops[i] = { ...s, placeId: p.id, name: p.name, dep: p.dep, lat: p.lat, lon: p.lon, labels: p.labels, free: false, alts: s.alts.filter(a => a.placeId !== pid) };
      busy(true, 'Recalcul…'); l.trip = await reroute(l.trip); renderLoopTrip(false);
    })
  });
  mapx.showTrip(l.trip, { fit, onStopClick: p => openPlace(p) });
}

/* ---------- carnet ---------- */

function viewBook() {
  const trips = store.trips();
  const vis = store.visitedIds().map(id => placeById(id)).filter(Boolean).sort((a, b) => (store.visitedAt(b.id) || '').localeCompare(store.visitedAt(a.id) || ''));
  $('#panel').innerHTML = `
    <section class="card">
      <h2>Itinéraires enregistrés</h2>
      <ul class="list">${trips.map(t => `<li><button type="button" class="li-main" data-trip="${esc(t.id)}">
        <span class="nm">${esc(t.title)}</span>
        <span class="meta">${km(t.km)} · ${hm(t.hours)} · ${t.stops.length} arrêts · ${t.doneAt ? 'fait le ' + new Date(t.doneAt).toLocaleDateString('fr-FR') : 'enregistré le ' + new Date(t.savedAt).toLocaleDateString('fr-FR')}</span></button>
        <div class="li-side">${t.doneAt ? '' : `<button type="button" class="mini" data-done="${esc(t.id)}">Fait</button>`}<button type="button" class="mini danger" data-del="${esc(t.id)}">Suppr.</button></div></li>`).join('') || '<li class="empty">Aucun itinéraire enregistré pour l\'instant.</li>'}</ul>
      <p class="hint">« Fait » marque tous les arrêts comme visités : ils remonteront moins souvent dans les prochains itinéraires.</p>
    </section>
    <section class="card">
      <h2>Villages visités (${vis.length})</h2>
      <ul class="list">${vis.map(p => `<li><button type="button" class="li-main" data-pid="${esc(p.id)}"><span class="nm">${esc(p.name)}</span><span class="meta">${esc(p.dep)} · ${new Date(store.visitedAt(p.id)).toLocaleDateString('fr-FR')}</span></button><div class="li-side">${stars(p.id)}</div></li>`).join('') || '<li class="empty">Ouvrez la fiche d\'un village pour le marquer comme visité et le noter.</li>'}</ul>
    </section>
    <section class="card" id="trip" hidden></section>`;
  $('#panel').onclick = e => {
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
    const r = e.target.closest('[data-rate]');
    if (r) { const id = r.dataset.id, n = +r.dataset.rate; store.setRating(id, store.rating(id) === n ? 0 : n); viewBook(); return; }
    const p = e.target.closest('[data-pid]');
    if (p) { const pl = placeById(p.dataset.pid); mapx.focus(pl); openPlace(pl); }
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
        <p class="hint">Gratuite : créez un compte sur <a href="https://openrouteservice.org/dev/#/signup" target="_blank" rel="noopener">openrouteservice.org</a>, puis copiez la clé « Standard ». Elle reste dans ce navigateur et n'est jamais publiée.</p></div>
      <div id="labs" class="fld"></div>
      <div id="avoid" class="fld"></div>
      <div class="grid2">
        <div class="fld"><label class="lbl" for="slow">Durées × (voiture ancienne)</label><input type="number" id="slow" min="1" max="1.6" step="0.05"></div>
        <div class="fld"><label class="lbl" for="det">Détour max. pour un arrêt (km)</label><input type="number" id="det" min="3" max="60" step="1"></div>
      </div>
      <div class="fld"><span class="lbl">Chez moi</span><p>${s.home ? esc(s.home.name) : 'Pas encore défini (mode Boucle).'}</p></div>
    </section>
    <section class="card">
      <h2>Sauvegarde</h2>
      <p class="hint">Vos itinéraires, villages visités et notes sont gardés dans ce navigateur. Exportez-les pour les garder ou les passer sur un autre appareil.</p>
      <div class="acts"><button type="button" class="btn" id="exp">Exporter</button><label class="btn">Importer<input type="file" id="imp" accept="application/json" hidden></label></div>
    </section>
    <section class="card">
      <h2>Sources</h2>
      <p class="hint">${Object.values(LABELS).filter((v, i, a) => a.findIndex(x => x.url === v.url) === i).map(v => `<a href="${v.url}" target="_blank" rel="noopener">${esc(v.name.replace(' (en projet)', ''))}</a>`).join(' · ')}. Listes 2026 ; points au centre des communes ; outre-mer non couvert. Fond de carte © contributeurs OpenStreetMap. Itinéraires : OpenRouteService. Photos et textes : Wikipédia.</p>
      <p class="hint">Version ${VERSION}</p>
    </section>`;
  $('#key').value = s.orsKey;
  $('#key').onchange = e => { store.setSettings({ orsKey: e.target.value.replace(/\s+/g, '') }); toast('Clé enregistrée.'); };
  $('#test').onclick = () => guard(async () => {
    store.setSettings({ orsKey: $('#key').value.replace(/\s+/g, '') });
    busy(true, 'Test de la clé…');
    const r = await ors.route([{ lat: 48.8566, lon: 2.3522 }, { lat: 49.0896, lon: 1.6356 }]);
    toast(`Clé valide : Paris → La Roche-Guyon, ${km(r.km)} sans autoroute.`);
  });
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

async function openPlace(p) {
  const dlg = $('#place');
  const pl = p.placeId ? placeById(p.placeId) : p.id ? placeById(p.id) : null;
  const id = pl?.id;
  const render = d => {
    $('#place-body').innerHTML = `
      ${d?.img ? `<img class="ph" src="${esc(d.img)}" alt="${esc(d.title)}">` : `<div class="ph none">${d === undefined ? 'Chargement de la photo…' : 'Pas de photo trouvée'}</div>`}
      <div class="pb">
        <h2>${esc(p.me ? 'Ma position' : p.name)}</h2>
        <p class="meta">${esc(p.me ? '' : placeLabel(p))}</p>
        ${pl ? `<div class="tags">${pl.labels.map(l => `<a class="tag" style="--c:${LABELS[l].color}" href="${LABELS[l].url}" target="_blank" rel="noopener">${esc(LABELS[l].short)}</a>`).join('')}</div>` : p.free ? '<p class="hint">Arrêt libre : commune la plus proche du point idéal de pause, sans label.</p>' : ''}
        <p class="desc">${d?.text ? esc(d.text) : d === undefined ? '' : 'Pas de description trouvée sur Wikipédia.'}</p>
        ${d?.url ? `<p><a href="${esc(d.url)}" target="_blank" rel="noopener">Lire la suite sur Wikipédia</a></p>` : ''}
        ${id ? `<div class="vis"><label class="check"><input type="checkbox" id="pv" ${store.isVisited(id) ? 'checked' : ''}> Déjà visité</label>${stars(id)}</div>` : ''}
        <div class="acts">
          <a class="btn" href="${googleTo(p)}" target="_blank" rel="noopener">Y aller avec Google Maps</a>
          <a class="btn" href="${wazeLink(p)}" target="_blank" rel="noopener">Waze</a>
        </div>
      </div>`;
    $('#pv')?.addEventListener('change', e => { store.setVisited(id, e.target.checked); refreshAfterChange(); });
  };
  render(undefined);
  if (!dlg.open) dlg.showModal();
  try { const d = await describe(pl || p); if (dlg.open) render(d || null); } catch { render(null); }
}

function refreshAfterChange() {
  if (state.view === 'around' && state.around.res) {
    state.around.res.items.forEach(x => { x.interest = interest(x.place); });
    renderAround(false);
  }
  if (state.view === 'book') viewBook();
}

/* ---------- navigation ---------- */

const VIEWS = { route: viewRoute, around: viewAround, loop: viewLoop, book: viewBook, settings: viewSettings };

function go(view) {
  if (!VIEWS[view]) view = 'route';
  state.view = view;
  $$('[data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  if (view !== 'around') mapx.showMe(null);
  mapx.showPlaces(activePlaces(), view === 'route' && !!state.route.trip);
  VIEWS[view]();
  $('#panel').scrollTop = 0;
  if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
}

async function boot() {
  mapx.initMap($('#map'));
  mapx.setPlaceClick(p => openPlace(p));
  $$('[data-view]').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
  $('#place').addEventListener('click', e => {
    if (e.target.id === 'place' || e.target.closest('[data-close]')) $('#place').close();
    const r = e.target.closest('[data-rate]');
    if (r) { const id = r.dataset.id, n = +r.dataset.rate; store.setRating(id, store.rating(id) === n ? 0 : n);
      $$('#place [data-rate]').forEach(b => { const on = store.rating(id) >= +b.dataset.rate; b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', String(on)); }); refreshAfterChange(); }
  });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  await loadPlaces();
  loadCommunes();
  go(location.hash.slice(1) || 'route');
  if (!store.settings().orsKey) toast('Bienvenue ! Ajoutez votre clé OpenRouteService dans les réglages (⚙) pour calculer les itinéraires.', 7000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
}

boot();
