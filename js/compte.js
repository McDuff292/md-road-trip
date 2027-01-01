// Écrans du compte : connexion, inscription en deux temps, profil, voitures, codes d'invitation.
import { $, $$, esc, toast } from './util.js';
import * as account from './account.js';
import * as store from './store.js';
import * as inviteMail from './invitation.js';

const TYPES = { classique: 'Classique', sportive: 'Sportive', daily: 'Daily', moto: 'Moto', 'camping-car': 'Camping-car' };
const FUELS = { sp95: 'SP95', e10: '95-E10', sp98: 'SP98', e85: 'E85', diesel: 'Diesel', hybride: 'Hybride', gpl: 'GPL', elec: 'Électrique' };
const options = (o, v) => '<option value="">Choisir…</option>' + Object.entries(o).map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${t}</option>`).join('');
const field = (id, label, attrs = '', type = 'text') => `<div class="fld"><label class="lbl" for="${id}">${label}</label><input type="${type}" id="${id}" ${attrs}></div>`;
const val = id => $('#' + id)?.value.trim() || '';

let mode = 'in', draft = {}, welcome = false;   // welcome : deuxième étape juste après l'inscription

/** Envoie un formulaire : bouton bloqué pendant l'envoi, erreur écrite sous les champs. */
function onSubmit(form, fn) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('button[type=submit]', form), err = $('.ac-err', form), txt = b.textContent;
    err.hidden = true; b.disabled = true; b.textContent = 'Un instant…';
    try { await fn(); }
    catch (x) { err.textContent = x.message; err.hidden = false; }
    finally { b.disabled = false; b.textContent = txt; }
  });
}
const errLine = '<p class="ac-err" role="alert" hidden></p>';

export function loginView(ui, { onLocal }) {
  const n = store.bookSize(), some = n.wishes + n.visited + n.trips + n.ratings;
  const keep = some ? `<p class="ac-note">Le carnet de cet appareil (${[n.wishes && `${n.wishes} envie${n.wishes > 1 ? 's' : ''}`, n.visited && `${n.visited} visité${n.visited > 1 ? 's' : ''}`, n.trips && `${n.trips} itinéraire${n.trips > 1 ? 's' : ''}`].filter(Boolean).join(', ') || 'vos notes'}) s'ajoutera à votre compte, sans rien effacer. <button type="button" class="link" id="local">Voir ce carnet</button></p>` : '';
  const mail = v => field('ac-mail', 'Adresse email', `autocomplete="${v}" inputmode="email" autocapitalize="off" spellcheck="false" required value="${esc(draft.mail || '')}"`, 'email');
  const P = $('#panel');
  P.onclick = null;
  if (mode === 'up') {
    P.innerHTML = `<section class="card ac-f"><h2>Créer un compte</h2>${keep}<form id="ac">
      ${field('ac-code', 'Code d\'invitation', `autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(draft.code || '')}"`)}
      ${field('ac-pseudo', 'Pseudo', `autocomplete="nickname" maxlength="24" required value="${esc(draft.pseudo || '')}"`)}
      ${mail('email')}
      ${field('ac-pw', 'Mot de passe (8 caractères au moins)', 'autocomplete="new-password" minlength="8" required', 'password')}
      ${errLine}<button type="submit" class="btn primary wide">S'inscrire</button></form>
      <p class="hint">L'app garde en ligne votre email, votre profil et votre carnet, pour vous les rendre sur vos appareils. Vous pouvez supprimer votre compte à tout moment dans Profil.</p>
      <div class="ac-or">Déjà un compte ?</div><button type="button" class="btn wide" data-m="in">Se connecter</button></section>`;
    onSubmit($('#ac'), async () => {
      draft = { code: val('ac-code'), pseudo: val('ac-pseudo'), mail: val('ac-mail') };
      welcome = true;
      try { await account.signUp({ ...draft, password: $('#ac-pw').value }); } catch (e) { welcome = false; throw e; }
      toast(`Bienvenue ${draft.pseudo} ! Un email vous attend pour vérifier votre adresse.`, 7000);
      draft = {}; mode = 'in';
      ui.openProfile();
    });
  } else if (mode === 'pw') {
    P.innerHTML = `<section class="card ac-f"><h2>Mot de passe oublié</h2><form id="ac">${mail('username')}
      ${errLine}<button type="submit" class="btn primary wide">Recevoir un lien</button></form>
      <button type="button" class="btn ghost" data-m="in">← Retour</button></section>`;
    onSubmit($('#ac'), async () => {
      draft.mail = val('ac-mail');
      await account.resetPassword(draft.mail);
      toast('Si cette adresse a un compte, un email arrive avec un lien. Regardez aussi dans les indésirables.', 8000);
      mode = 'in'; loginView(ui, { onLocal });
    });
  } else {
    P.innerHTML = `<section class="card ac-f"><h2>Se connecter</h2>${keep}<form id="ac">${mail('username')}
      ${field('ac-pw', 'Mot de passe', 'autocomplete="current-password" required', 'password')}
      ${errLine}<button type="submit" class="btn primary wide">Se connecter</button></form>
      <button type="button" class="btn ghost" data-m="pw">Mot de passe oublié ?</button>
      <div class="ac-or">Pas encore de compte ?</div><button type="button" class="btn wide" data-m="up">S'inscrire avec un code</button>
      <p class="hint">Sans compte, la carte, les itinéraires et les boucles marchent normalement.</p></section>`;
    onSubmit($('#ac'), async () => {
      draft.mail = val('ac-mail');
      await account.signIn(draft.mail, $('#ac-pw').value);
      draft = {}; toast(`Bonjour ${account.profile().pseudo} !`);
    });
  }
  $$('[data-m]', P).forEach(b => { b.onclick = () => { draft = { code: val('ac-code') || draft.code, pseudo: val('ac-pseudo') || draft.pseudo, mail: val('ac-mail') || draft.mail }; mode = b.dataset.m; loginView(ui, { onLocal }); P.scrollTop = 0; }; });
  $('#local')?.addEventListener('click', onLocal);
}

const carName = c => [c.make, c.model].filter(Boolean).join(' ') || 'Voiture';
const carInfo = c => [c.year, TYPES[c.type], FUELS[c.fuel]].filter(Boolean).join(' · ');

const carFields = (c = {}) => `
  <div class="grid2">${field('car-make', 'Marque', `maxlength="40" value="${esc(c.make || '')}"`)}${field('car-model', 'Modèle', `maxlength="40" value="${esc(c.model || '')}"`)}</div>
  <div class="grid2">${field('car-year', 'Année', `inputmode="numeric" min="1885" max="2100" step="1" value="${esc(c.year || '')}"`, 'number')}
    <div class="fld"><label class="lbl" for="car-type">Type</label><select id="car-type">${options(TYPES, c.type)}</select></div></div>
  <div class="fld"><label class="lbl" for="car-fuel">Énergie</label><select id="car-fuel">${options(FUELS, c.fuel)}</select></div>`;
/** Voiture saisie, ou null si rien n'est rempli. */
function readCar(id) {
  const c = { make: val('car-make'), model: val('car-model'), year: parseInt(val('car-year'), 10) || null, type: val('car-type') || null, fuel: val('car-fuel') || null };
  if (!c.make && !c.model && !c.year && !c.type && !c.fuel) return null;
  if (!c.make && !c.model) throw new Error('Indiquez au moins la marque ou le modèle de la voiture.');
  return { id: id || crypto.randomUUID(), ...c };
}
function cityField(ui, get, set) {
  ui.placeField($('#ac-city'), { label: 'Ville', allowMe: false, allowPick: false, get, set: v => set(v && { name: v.name, dep: v.dep || '', lat: v.lat, lon: v.lon }) });
  $('#ac-city-i').placeholder = 'Ville ou village';
}

export function profileView(ui, tabs) {
  const p = account.profile(), P = $('#panel');
  P.onclick = null;
  if (welcome) {   // deuxième étape de l'inscription, que l'on peut remettre à plus tard
    let city = p.city || null;
    P.innerHTML = `<section class="card ac-f"><h2>Encore deux choses, ${esc(p.pseudo)}</h2><form id="ac">
      <div class="grid2">${field('ac-first', 'Prénom', 'autocomplete="given-name" maxlength="60"')}${field('ac-last', 'Nom', 'autocomplete="family-name" maxlength="60"')}</div>
      <div id="ac-city" class="fld"></div><h3>Votre voiture</h3>${carFields()}
      ${errLine}<button type="submit" class="btn primary wide">Enregistrer</button></form>
      <button type="button" class="btn wide" id="skip">Plus tard</button></section>`;
    cityField(ui, () => city, v => { city = v; });
    onSubmit($('#ac'), async () => {
      const c = readCar();
      await account.saveProfile({ first: val('ac-first'), last: val('ac-last'), city, ...(c ? { cars: [c], car: c.id } : {}) });
      welcome = false; toast('Profil enregistré.'); ui.refresh();
    });
    $('#skip').onclick = () => { welcome = false; ui.refresh(); };
    return;
  }
  const cars = p.cars || [];
  let city = p.city || null;
  P.innerHTML = `<div class="seg" id="btab"></div>
    ${account.expired() ? '<p class="ac-note">Votre connexion a expiré sur cet appareil. <button type="button" class="link" id="relog">Se reconnecter</button></p>' : ''}
    <section class="card ac-f"><h2>${esc(p.pseudo)}</h2><p class="hint" id="syncst"></p><div id="verif"></div>
      <form id="ac">${field('ac-pseudo', 'Pseudo', `maxlength="24" required value="${esc(p.pseudo)}"`)}
      <div class="grid2">${field('ac-first', 'Prénom', `autocomplete="given-name" maxlength="60" value="${esc(p.first || '')}"`)}${field('ac-last', 'Nom', `autocomplete="family-name" maxlength="60" value="${esc(p.last || '')}"`)}</div>
      <div id="ac-city" class="fld"></div>${errLine}<button type="submit" class="btn primary wide">Enregistrer</button></form></section>
    <section class="card ac-f"><h2>Mes voitures</h2>
      ${cars.map(c => `<div class="car"><label><input type="radio" name="car" value="${esc(c.id)}"${c.id === p.car ? ' checked' : ''}><span><b>${esc(carName(c))}</b><small>${esc(carInfo(c))}</small></span></label><button type="button" class="mini" data-edit="${esc(c.id)}">Modifier</button></div>`).join('') || '<p class="hint">Aucune voiture pour l\'instant.</p>'}
      ${cars.length > 1 ? '<p class="hint">La voiture cochée est celle que vous utilisez en ce moment.</p>' : ''}
      <div id="carf"></div><button type="button" class="btn wide" id="addcar">＋ Ajouter une voiture</button></section>
    <section class="card ac-f" id="codes" hidden></section>
    <section class="card ac-f"><h2>Compte</h2><p class="hint">${esc(account.email())}</p>
      <div class="acts"><button type="button" class="btn" id="out">Se déconnecter</button><button type="button" class="btn ghost" id="del">Supprimer mon compte</button></div><div id="delf"></div></section>`;
  tabs('me');
  cityField(ui, () => city, v => { city = v; });
  onSubmit($('#ac'), async () => {
    const pseudo = val('ac-pseudo');
    if (pseudo.length < 2) throw new Error('Choisissez un pseudo de 2 à 24 caractères.');
    await account.saveProfile({ pseudo, first: val('ac-first'), last: val('ac-last'), city });
    toast('Profil enregistré.'); ui.refresh();
  });
  const st = $('#syncst'), paint = () => { st.textContent = { busy: 'Mise à jour du carnet…', ok: 'Carnet à jour sur tous vos appareils.', error: 'Carnet gardé sur cet appareil, envoyé dès que le réseau revient.', idle: 'Connexion…' }[account.sync.state]; };
  st.addEventListener('paint', paint); paint();
  $('#relog')?.addEventListener('click', () => ui.guard(async () => { await account.signOut(true); }));

  const save = async patch => { await account.saveProfile(patch); ui.refresh(); };
  $$('input[name=car]', P).forEach(r => { r.onchange = () => ui.guard(() => save({ car: r.value })); });
  const edit = c => {
    const el = $('#carf');
    el.innerHTML = `<form id="cf"><h3>${c ? 'Modifier la voiture' : 'Nouvelle voiture'}</h3>${carFields(c)}${errLine}<button type="submit" class="btn primary wide">Enregistrer la voiture</button>
      <div class="acts"><button type="button" class="btn ghost" id="cx">Annuler</button>${c ? '<button type="button" class="btn ghost" id="cd">Supprimer cette voiture</button>' : ''}</div></form>`;
    $('#addcar').hidden = true;
    onSubmit($('#cf'), async () => {
      const n = readCar(c?.id);
      if (!n) throw new Error('Indiquez au moins la marque ou le modèle de la voiture.');
      await save({ cars: c ? cars.map(x => x.id === c.id ? n : x) : [...cars, n], car: p.car || n.id });
    });
    $('#cx').onclick = () => { el.innerHTML = ''; $('#addcar').hidden = false; };
    $('#cd')?.addEventListener('click', e => {
      if (!e.target.dataset.sure) { e.target.dataset.sure = '1'; e.target.textContent = 'Sûr ? Toucher encore'; return; }
      const left = cars.filter(x => x.id !== c.id);
      ui.guard(() => save({ cars: left, car: p.car === c.id ? left[0]?.id || null : p.car }));
    });
    el.scrollIntoView({ block: 'nearest' });
  };
  $('#addcar').onclick = () => edit();
  $$('[data-edit]', P).forEach(b => { b.onclick = () => edit(cars.find(c => c.id === b.dataset.edit)); });

  $('#out').onclick = e => ui.guard(async () => {
    const force = !!e.target.dataset.force;
    ui.busy(true, 'Envoi du carnet…');
    if (await account.signOut(force)) { toast('Déconnecté. Votre carnet vous attend dans votre compte.'); return; }
    e.target.dataset.force = '1'; e.target.textContent = 'Déconnecter quand même';
    toast('Le carnet n\'a pas pu être envoyé (pas de réseau ?). Si vous vous déconnectez quand même, les derniers changements seront perdus.', 9000);
  });
  $('#del').onclick = () => {
    $('#delf').innerHTML = `<form id="df"><p class="ac-note">Votre profil, vos voitures et votre carnet seront effacés pour toujours, en ligne et sur cet appareil. Votre code d'invitation ne pourra pas resservir.</p>
      ${field('ac-del', 'Votre mot de passe', 'autocomplete="current-password" required', 'password')}${errLine}<button type="submit" class="btn primary wide">Supprimer définitivement</button></form>`;
    onSubmit($('#df'), async () => { await account.removeAccount($('#ac-del').value); toast('Votre compte est supprimé.'); });
  };
  extras(ui, P);
}

/** Ce qui demande le réseau : adresse à vérifier, et codes d'invitation pour la personne responsable. */
async function extras(ui, P) {
  const here = $('#codes');
  try { await account.start(); } catch { return; }
  if (account.expired() || !here.isConnected) return;
  const ok = await account.checkVerified().catch(() => account.verified());
  if (!here.isConnected) return;
  if (!ok) {
    $('#verif').innerHTML = `<p class="ac-note">Adresse email à vérifier : ouvrez le lien reçu par email. <button type="button" class="link" id="again">Renvoyer l'email</button></p>`;
    $('#again').onclick = () => ui.guard(async () => { await account.resendVerification(); toast('Email envoyé. Regardez aussi dans les indésirables.'); });
    return;
  }
  let list;
  try { list = await account.invites(); } catch { return; }   // pas responsable des codes
  const paint = () => {
    here.hidden = false;
    here.innerHTML = `<h2>Codes d'invitation</h2><p class="hint">Un code par personne, valable une seule fois.</p>
      <form id="nc">${field('nc-note', 'Prénom', 'maxlength="60" autocomplete="off" placeholder="Prénom de votre ami"')}
      ${field('nc-mail', 'Son adresse email', 'autocomplete="off" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="Facultatif"', 'email')}
      <p class="hint">Votre app mail s'ouvre avec l'email tout prêt : le code et la marche à suivre pour installer l'app. Il reste à toucher Envoyer. Son adresse n'est pas gardée ici.</p>${errLine}<button type="submit" class="btn primary wide">Préparer l'invitation</button></form>
      ${list.map(i => `<div class="inv"><div><code>${esc(i.code)}</code><small>${esc(i.note || 'Sans nom')} · ${i.usedBy ? 'utilisé' : 'pas encore utilisé'}</small></div>${i.usedBy ? '' : `<button type="button" class="mini" data-ml="${esc(i.code)}">Email</button><button type="button" class="mini" data-tx="${esc(i.code)}">Texte</button><button type="button" class="mini danger" data-rm="${esc(i.code)}">Suppr.</button>`}</div>`).join('')}`;
    const write = (i, to) => { location.href = inviteMail.mailto(to, { name: i.note, code: i.code, from: account.profile()?.pseudo }); };
    onSubmit($('#nc'), async () => {
      const note = val('nc-note'), to = val('nc-mail');
      if (to && !inviteMail.validMail(to)) throw new Error('Cette adresse email n\'est pas valide.');
      const i = { code: await account.createInvite(note), note, usedBy: null };
      list = [i, ...list]; paint();
      if (!to) { toast('Code créé. Touchez « Email » ou « Texte » pour l\'envoyer.'); return; }
      toast('Code créé. Si votre app mail ne s\'ouvre pas, touchez « Texte » et collez-le où vous voulez.', 8000);
      write(i, to);
    });
    $$('[data-ml]', here).forEach(b => { b.onclick = () => write(list.find(i => i.code === b.dataset.ml), ''); });
    $$('[data-tx]', here).forEach(b => { b.onclick = () => { const i = list.find(x => x.code === b.dataset.tx); navigator.clipboard.writeText(inviteMail.body({ name: i.note, code: i.code, from: account.profile()?.pseudo })).then(() => toast('Texte de l\'invitation copié.'), () => toast('Copie refusée par le navigateur.')); }; });
    $$('[data-rm]', here).forEach(b => { b.onclick = () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sûr ?'; return; }
      ui.guard(async () => { await account.deleteInvite(b.dataset.rm); list = list.filter(i => i.code !== b.dataset.rm); paint(); });
    }; });
  };
  paint();
}
