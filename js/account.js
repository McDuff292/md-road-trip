// Compte utilisateur (Firebase) : connexion, inscription avec un code d'invitation, profil, et carnet partagé entre appareils.
// En ligne : invites/{code} ; users/{uid} (profil et voitures) ; users/{uid}/data/book (carnet) ; users/{uid}/trips/{id} (contenu des itinéraires).
import * as store from './store.js';
import { FIREBASE } from './firebase-config.js';

const TEST = location.hostname === 'localhost' ? window.__mdrtEmu : null;   // essais sur la base de test, jamais en ligne
const config = TEST?.config || FIREBASE;
export const enabled = !!config;

let F = null, auth = null, db = null, user = null, ready = null, joining = false;
const listeners = new Set();
/** fn('user') : connexion ou déconnexion ; fn('book') : carnet reçu d'un autre appareil ; fn('sync') : état de l'envoi. */
export const on = fn => listeners.add(fn);
const emit = what => listeners.forEach(fn => fn(what));

/** Connecté, ou connecté la dernière fois et sans réseau pour l'instant. */
export const signedIn = () => !!(enabled && store.owner() && store.profile());
export const profile = () => store.profile();
export const verified = () => !!user?.emailVerified;
/** Ce compte doit se reconnecter sur cet appareil (mot de passe changé, par exemple). */
let checked = false;
export const expired = () => signedIn() && checked && !user;
export const email = () => user?.email || '';
export const sync = { state: 'idle', at: 0 };   // idle | busy | ok | error

/** Charge la bibliothèque (une seule fois) ; l'app s'ouvre sans l'attendre. */
export function start() {
  if (!enabled) return Promise.resolve();
  return ready ||= (async () => {
    F = await import('../vendor/firebase/firebase.js');
    const app = F.initializeApp(config);
    auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence] });
    auth.languageCode = 'fr';
    db = F.getFirestore(app);
    if (TEST) { F.connectAuthEmulator(auth, TEST.auth, { disableWarnings: true }); F.connectFirestoreEmulator(db, ...TEST.db); }
    await new Promise(ok => F.onAuthStateChanged(auth, async u => {
      user = u; checked = true;
      if (!joining) { if (u && store.owner() === u.uid) syncNow(); else if (!u && store.owner()) emit('user'); }
      ok();
    }, ok));
  })().catch(e => { ready = null; throw e; });
}

const MSG = {
  'auth/operation-not-allowed': 'La connexion par email n\'est pas encore activée. Réessayez plus tard.',
  'auth/password-login-disabled': 'La connexion par email n\'est pas encore activée. Réessayez plus tard.',
  'auth/invalid-email': 'Cette adresse email n\'est pas valable.',
  'auth/missing-password': 'Entrez votre mot de passe.',
  'auth/weak-password': 'Mot de passe trop court : 8 caractères au moins.',
  'auth/password-does-not-meet-requirements': 'Mot de passe trop simple : 8 caractères au moins.',
  'auth/email-already-in-use': 'Cette adresse a déjà un compte : connectez-vous, ou utilisez « Mot de passe oublié ».',
  'auth/invalid-credential': 'Email ou mot de passe incorrect.',
  'auth/wrong-password': 'Email ou mot de passe incorrect.',
  'auth/user-not-found': 'Email ou mot de passe incorrect.',
  'auth/user-disabled': 'Ce compte a été désactivé.',
  'auth/too-many-requests': 'Trop d\'essais. Attendez quelques minutes.',
  'auth/network-request-failed': 'Pas de réseau. Réessayez une fois connecté.',
  'unknown': 'Le service ne répond pas. Vérifiez votre réseau, puis réessayez.',
  'unavailable': 'Pas de réseau. Réessayez une fois connecté.',
  'resource-exhausted': 'Le service est trop sollicité aujourd\'hui. Réessayez plus tard.',
  'permission-denied': 'Action refusée.'
};
const fail = e => e.ours ? e : Object.assign(new Error(MSG[e.code] || (navigator.onLine === false || /import|fetch|network/i.test(e.message) ? MSG.unavailable : `Une erreur est survenue (${e.code || e.message}).`)), { ours: true, code: e.code });
const say = msg => Object.assign(new Error(msg), { ours: true });
const run = fn => async (...a) => { try { await start(); return await fn(...a); } catch (e) { throw fail(e); } };
export const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const userDoc = uid => F.doc(db, 'users', uid);

/** Le compte est ouvert sur cet appareil. Carnet sans propriétaire : il rejoint le compte ; carnet d'un autre compte : effacé d'ici. */
function adopt(uid, p) {
  if (store.owner() && store.owner() !== uid) store.clearBook();
  store.setOwner(uid); store.setProfile(p);
  if (p.city && !store.settings().home) store.setSettings({ home: p.city });
  emit('user');
}

export const signIn = run(async (mail, password) => {
  joining = true;
  try {
    user = (await F.signInWithEmailAndPassword(auth, mail.trim(), password)).user;
    const snap = await F.getDoc(userDoc(user.uid));
    if (!snap.exists()) { await F.signOut(auth); throw say('Votre inscription n\'est pas terminée : refaites-la avec le même email, le même mot de passe et votre code.'); }
    adopt(user.uid, snap.data());
  } finally { joining = false; }
  await syncNow();
});

/** Première étape de l'inscription : code, pseudo, email, mot de passe. Le code et le compte sont enregistrés ensemble ou pas du tout. */
export const signUp = run(async ({ code, pseudo, mail, password }) => {
  code = cleanCode(code); pseudo = pseudo.trim(); mail = mail.trim();
  if (pseudo.length < 2 || pseudo.length > 24) throw say('Choisissez un pseudo de 2 à 24 caractères.');
  if (password.length < 8) throw say(MSG['auth/weak-password']);
  if (code) {
    const inv = await F.getDoc(F.doc(db, 'invites', code));
    if (!inv.exists()) throw say('Ce code d\'invitation n\'existe pas.');
    if (inv.data().usedBy) throw say('Ce code d\'invitation a déjà servi.');
  }
  joining = true;
  let fresh = true;
  try {
    try { user = (await F.createUserWithEmailAndPassword(auth, mail, password)).user; }
    catch (e) {   // inscription interrompue la fois d'avant : on la reprend
      if (e.code !== 'auth/email-already-in-use') throw e;
      fresh = false;
      try { user = (await F.signInWithEmailAndPassword(auth, mail, password)).user; } catch { throw e; }
      if ((await F.getDoc(userDoc(user.uid))).exists()) { await F.signOut(auth); throw e; }
    }
    const now = new Date().toISOString(), p = { pseudo, code: code || null, cars: [], car: null, createdAt: now };
    const b = F.writeBatch(db);
    b.set(userDoc(user.uid), p);
    if (code) b.update(F.doc(db, 'invites', code), { usedBy: user.uid, usedAt: now });
    try { await b.commit(); }
    catch (e) {
      if (fresh) await F.deleteUser(user).catch(() => {}); else await F.signOut(auth).catch(() => {});
      throw e.code === 'permission-denied' ? say(code ? 'Ce code d\'invitation ne marche pas ou vient de servir.' : 'Il faut un code d\'invitation pour s\'inscrire.') : e;
    }
    F.sendEmailVerification(user).catch(() => {});
    adopt(user.uid, p);
  } finally { joining = false; }
  await syncNow();
});

export const resetPassword = run(async mail => {
  try { await F.sendPasswordResetEmail(auth, mail.trim()); }
  catch (e) { if (e.code !== 'auth/user-not-found') throw e; }   // on ne dit pas si l'adresse a un compte
});
export const resendVerification = run(async () => { if (user) await F.sendEmailVerification(user); });
/** L'adresse vient peut-être d'être vérifiée dans la boîte mail. */
export const checkVerified = run(async () => {
  if (!user) return false;
  if (!user.emailVerified) await F.reload(user);
  // Le laissez-passer envoyé à la base date parfois d'avant la vérification (il dure une heure) : on le renouvelle.
  if (user.emailVerified && !(await user.getIdTokenResult()).claims.email_verified) await user.getIdToken(true);
  return verified();
});

export const saveProfile = run(async patch => {
  if (!user) throw say('Reconnectez-vous pour modifier votre profil.');
  await F.updateDoc(userDoc(user.uid), patch);
  store.setProfile({ ...store.profile(), ...patch });
  if (patch.city && !store.settings().home) store.setSettings({ home: patch.city });
  emit('profile');
});

/** Déconnexion : le carnet est envoyé, puis retiré de cet appareil. Renvoie false si l'envoi a échoué (force : déconnecter quand même). */
export async function signOut(force = false) {
  try { await start(); } catch { /* sans réseau */ }
  if (user && !(await syncNow()) && !force) return false;
  if (!user && !force) return false;
  clearTimeout(timer);
  joining = true;
  try { if (auth) await F.signOut(auth); } catch { /* sans réseau */ } finally { joining = false; }
  user = null; store.clearBook(); emit('user');
  return true;
}

export const removeAccount = run(async password => {
  if (!user) throw say('Reconnectez-vous pour supprimer votre compte.');
  await F.reauthenticateWithCredential(user, F.EmailAuthProvider.credential(user.email, password));
  clearTimeout(timer);
  const uid = user.uid;
  for (const d of (await F.getDocs(F.collection(db, 'users', uid, 'trips'))).docs) await F.deleteDoc(d.ref);
  await F.deleteDoc(F.doc(db, 'users', uid, 'data', 'book'));
  await F.deleteDoc(userDoc(uid));
  joining = true;
  try { await F.deleteUser(user); } finally { joining = false; }
  user = null; store.clearBook(); emit('user');
});

/* ---------- codes d'invitation (responsable seulement : les règles de la base refusent les autres) ---------- */

export const invites = run(async () => {
  const s = await F.getDocs(F.collection(db, 'invites'));
  return s.docs.map(d => ({ code: d.id, ...d.data() })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
});
export const createInvite = run(async note => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sans 0/O ni 1/I
  const code = [...crypto.getRandomValues(new Uint8Array(10))].map(x => abc[x % 32]).join('');
  await F.setDoc(F.doc(db, 'invites', code), { usedBy: null, note: String(note || '').slice(0, 60), createdAt: new Date().toISOString() });
  return code;
});
export const deleteInvite = run(code => F.deleteDoc(F.doc(db, 'invites', code)));

/* ---------- carnet : envoi et fusion ---------- */

let timer = 0, running = null, again = false;
/** Contenu d'un itinéraire, en texte ; tracé allégé si besoin (1 Mo au maximum par document). */
function pack(t) {
  let s = JSON.stringify(t), c = t.coords;
  while (s.length > 9e5 && c?.length > 100) { c = c.filter((_, i) => i % 2 === 0 || i === c.length - 1); s = JSON.stringify({ ...t, coords: c }); }
  return s;
}
async function exchange() {
  const uid = user.uid, ref = F.doc(db, 'users', uid, 'data', 'book'), tripDoc = id => F.doc(db, 'users', uid, 'trips', id);
  let bodies = {}, all;
  await F.runTransaction(db, async tx => {
    bodies = {};
    const snap = await tx.get(ref), M = store.mergeBooks(store.book(), snap.exists() ? snap.data() : null);
    for (const id of M.pull) { const d = await tx.get(tripDoc(id)); if (d.exists()) bodies[id] = JSON.parse(d.data().json); }
    all = M.all;
    if (!M.up) return;
    for (const id of M.push) { const t = store.trip(id); if (t) tx.set(tripDoc(id), { json: pack(t) }); else tx.delete(tripDoc(id)); }
    tx.set(ref, all);
  });
  if (store.owner() !== uid) return;   // déconnecté entre-temps
  if (store.applyBook(all, bodies)) emit('book');
  const p = await F.getDoc(userDoc(uid));
  if (p.exists() && store.owner() === uid && JSON.stringify(p.data()) !== JSON.stringify(store.profile())) { store.setProfile(p.data()); emit('profile'); }
}
/** Envoie le carnet et reçoit celui des autres appareils. Renvoie true si c'est fait. */
export async function syncNow() {
  if (!user || store.owner() !== user.uid) return false;
  if (running) { again = true; return running; }
  sync.state = 'busy'; emit('sync');
  running = (async () => {
    try { do { again = false; await exchange(); } while (again); sync.state = 'ok'; sync.at = Date.now(); return true; }
    catch (e) { console.warn('Carnet non envoyé', e.code || e.message); sync.state = 'error'; return false; }
    finally { running = null; emit('sync'); }
  })();
  return running;
}
const later = ms => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };
if (enabled) {
  store.onBook(() => { if (running) again = true; else if (user) later(1500); });
  addEventListener('online', () => later(500));
  document.addEventListener('visibilitychange', () => { if (!user) return; if (document.hidden) { if (timer) syncNow(); } else if (Date.now() - sync.at > 20000) later(300); });
}
