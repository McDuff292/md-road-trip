// Email d'invitation envoyé à un ami depuis l'app mail de la personne responsable : texte simple, prêt à relire.
export const APP_URL = 'https://mcduff292.github.io/md-road-trip/';
const MAIL = /^[^\s@<>,;:?&"]+@[^\s@<>,;:?&"]+\.[^\s@<>,;:?&"]+$/;
export const validMail = m => MAIL.test(m);

export const subject = 'Ton invitation pour MD Road Trip';

export function body({ name, code, from }) {
  return `Salut${name ? ' ' + name : ''},

Je t'invite à essayer MD Road Trip, mon app pour préparer de belles virées : villages labellisés, petites routes, boucles pour le week-end.

Ton code d'invitation, pour toi seul et valable une fois :
${code}

Compte 5 minutes pour tout installer.

1. OUVRE L'APP DANS SAFARI (iPhone ou iPad)
${APP_URL}
Si le lien s'ouvre ailleurs que dans Safari, copie-le et colle-le dans Safari.

2. METS-LA SUR TON ÉCRAN D'ACCUEIL
- Touche le bouton Partager (le carré avec une flèche vers le haut). Si tu ne le vois pas, touche d'abord les trois points à côté de l'adresse.
- Descends et touche « Sur l'écran d'accueil ». Si besoin, touche d'abord « En voir plus ».
- Laisse « Ouvrir comme app web » activé, puis touche « Ajouter ».
Sur Android : ouvre le lien dans Chrome, touche les trois points en haut, puis « Ajouter à l'écran d'accueil ».

3. CRÉE TON COMPTE
- Ferme Safari et ouvre l'app avec sa nouvelle icône.
- Touche « Login » en bas, puis « S'inscrire avec un code ».
- Entre le code ci-dessus, un pseudo, ton email et un mot de passe.
- Ouvre l'email de vérification et touche le lien. Regarde aussi dans les indésirables.

4. ACTIVE TA POSITION
L'app démarre à Paris. Touche ⚙, puis « Position », « GPS du téléphone », et accepte quand ton téléphone te le demande.

5. POUR DES TEMPS DE ROUTE PRÉCIS (facultatif, gratuit)
Sans cette étape, l'app marche mais les durées sont estimées.
- Crée un compte sur https://openrouteservice.org/dev/#/signup et copie ta clé.
- Dans l'app, touche ⚙ et colle-la dans « Clé OpenRouteService ».

L'app est encore en test : si quelque chose te bloque ou te plaît, réponds-moi simplement à cet email.

Bonne route !
${from || ''}`.trim();
}

export const mailto = (to, o) => `mailto:${encodeURIComponent(to || '').replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body(o).replace(/\n/g, '\r\n'))}`;
