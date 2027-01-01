// Volets glissants du téléphone, comme dans Google Maps : la carte occupe tout l'écran,
// la liste et la fiche d'un lieu montent du bas. On les tire par la poignée (ou par le contenu
// tant que le volet n'est pas tout en haut), ou on touche la poignée pour passer d'un cran à l'autre.

export const isPhone = () => matchMedia('(max-width: 899px)').matches;

/**
 * el : le volet (position absolue sur toute la hauteur de la zone carte).
 * scroller : la partie qui défile à l'intérieur.
 * snaps(h) : { nom: hauteur visible en px } selon la hauteur h de la zone.
 * order : crans du plus bas au plus haut ; 'hidden' = rangé.
 */
export function makeDrawer(el, scroller, { snaps, order, onChange, onDismiss, always = false }) {
  const on = () => always || isPhone();   // always : volet aussi sur tablette et ordinateur (fiche d'un lieu)
  let state = 'hidden', y = 0, dragging = null, dragEnd = -1e3;
  const area = () => el.parentElement.clientHeight;
  const heightOf = s => s === 'hidden' ? 0 : Math.min(area() - 8, snaps(area())[s]);
  const place = (visible, anim = true) => {
    el.style.transition = anim ? '' : 'none';
    y = area() - visible;
    el.style.transform = `translateY(${y}px)`;
    el.classList.toggle('is-full', state === order[order.length - 1]);
    scroller.style.overflowY = state === order[order.length - 1] ? 'auto' : 'hidden';
  };
  const set = (s, anim = true) => {
    if (!on()) { state = s; return; }
    state = s; place(heightOf(s), anim);
    el.dataset.state = s;
    onChange?.(s, heightOf(s));
  };
  const nearest = (visible, dir) => {
    const list = order.map(s => [s, heightOf(s)]);
    if (Math.abs(dir) > 0.35) {                       // geste rapide : cran suivant dans ce sens
      const cur = list.findIndex(([s]) => s === state);
      const next = list[Math.max(0, Math.min(list.length - 1, cur + (dir < 0 ? 1 : -1)))];
      if (next) return next[0];
    }
    return list.reduce((b, x) => Math.abs(x[1] - visible) < Math.abs(b[1] - visible) ? x : b)[0];
  };

  // --- tirer au doigt
  const start = (ev, fromContent) => {
    if (!on() || state === 'hidden') return;
    const t = ev.touches ? ev.touches[0] : ev;
    dragging = { y0: t.clientY, top0: y, t0: performance.now(), last: t.clientY, lt: performance.now(), moved: false, fromContent };
  };
  const move = ev => {
    if (!dragging) return;
    const t = ev.touches ? ev.touches[0] : ev;
    const dy = t.clientY - dragging.y0;
    const full = state === order[order.length - 1];
    // depuis le contenu : on ne tire le volet que s'il n'est pas tout en haut, ou si la liste est déjà en haut et qu'on descend
    if (dragging.fromContent && full && !(scroller.scrollTop <= 0 && dy > 0)) { dragging = null; return; }
    if (!dragging.moved && Math.abs(dy) < 6) return;
    dragging.moved = true;
    ev.cancelable && ev.preventDefault();
    const top = Math.max(8, dragging.top0 + dy);
    el.style.transition = 'none'; el.style.transform = `translateY(${top}px)`;
    dragging.v = (t.clientY - dragging.last) / Math.max(1, performance.now() - dragging.lt);
    dragging.last = t.clientY; dragging.lt = performance.now(); dragging.cur = top;
  };
  const end = () => {
    if (!dragging) return;
    const d = dragging; dragging = null;
    if (!d.moved) return;
    dragEnd = performance.now();
    const vis = area() - d.cur;
    if (onDismiss && (vis < heightOf(order[0]) * 0.6 || (state === order[0] && d.v > 0.5))) { onDismiss(); return; }   // tiré vers le bas : on range
    set(nearest(vis, d.v || 0));
  };
  const grip = el.querySelector('.grip');
  grip.addEventListener('touchstart', e => start(e, false), { passive: true });
  scroller.addEventListener('touchstart', e => start(e, true), { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  grip.addEventListener('mousedown', e => { start(e, false); const up = () => { end(); removeEventListener('mousemove', move); removeEventListener('mouseup', up); }; addEventListener('mousemove', move); addEventListener('mouseup', up); });
  // toucher la poignée : cran suivant (et retour en bas depuis le haut)
  grip.addEventListener('click', () => {
    if (!on() || performance.now() - dragEnd < 300) return;   // fin d'un glissement, pas un toucher
    const i = order.indexOf(state);
    set(i === order.length - 1 ? order[0] : order[i + 1]);
  });
  // À la souris : la molette ouvre la fiche en entier pour la lire, et la rebaisse une fois revenu en haut.
  let wheelAt = 0;
  scroller.addEventListener('wheel', e => {
    if (!on() || performance.now() - wheelAt < 500) return;
    const i = order.indexOf(state), last = order.length - 1;
    if (e.deltaY > 8 && i >= 0 && i < last) { wheelAt = performance.now(); set(order[last]); }
    else if (e.deltaY < -8 && i === last && scroller.scrollTop <= 0) { wheelAt = performance.now(); set(order[last - 1]); }
  }, { passive: true });
  grip.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); grip.click(); } });
  addEventListener('resize', () => { if (on()) set(state, false); else { el.style.transform = ''; scroller.style.overflowY = ''; } });

  return { set, get state() { return state; }, visible: () => heightOf(state) };
}
