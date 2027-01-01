# MD Road Trip

Web app de road trip par les petites routes, avec des pauses dans les plus beaux villages de France. Pensée pour voyager en voiture ancienne : étapes courtes, pas d'autoroute, arrêts réguliers dans des endroits qui valent le coup.

## Ce que fait l'app

- **Itinéraire** : départ (ou « où je suis ») et arrivée, découpage par nombre d'arrêts, distance ou durée moyenne entre deux arrêts. L'app calcule le vrai trajet (sans autoroute, péage ou ferry si on le demande), le coupe sur la route réelle et propose à chaque pause un lieu labellisé à quelques kilomètres de la route, avec d'autres idées pour chaque arrêt.
- **Autour** (de ma position, ou de la ville affichée dans la barre de recherche) : les lieux labellisés à moins de X heures de route, triés par intérêt, distance ou durée.
- **Boucle** : départ et retour au même endroit, sur plusieurs jours ou en week-end (petite étape le vendredi soir). Quatre propositions, deux boucles et deux aller-retour par des villages différents, tracées sur la carte avec leur vrai itinéraire.
- **Fiche d'un lieu** : galerie de photos (Wikipédia et Wikimedia Commons), description, deux durées (🐆 le plus rapide, 🐢 sans autoroute ni péage) : toucher l'une trace sa route. Sous chaque nom, partout : note sur 5 et case « Visité ».
- **Carnet** : itinéraires enregistrés, « fait » (marque les arrêts comme visités), villages visités et notés. Un lieu visité remonte moins souvent.
- **Export** : un seul bouton, qui ouvre l'app de navigation par défaut de l'appareil (iPhone : adresse `geo-navigation:` ; Android : `geo:` ; ordinateur : Google Maps, 10 lieux max. par lien), et road book PDF via l'impression.
- **Hors ligne** : l'app s'installe sur l'écran d'accueil (PWA) et s'ouvre sans réseau ; les calculs demandent une connexion.

## Mise en route

1. Créer un compte gratuit sur [openrouteservice.org](https://openrouteservice.org/dev/#/signup) et copier la clé « Standard ».
2. Ouvrir l'app, aller dans ⚙ Réglages, coller la clé, appuyer sur « Tester ».

La clé reste dans le navigateur (localStorage). Elle n'est jamais dans le dépôt.

Quota gratuit ORS : 2 000 itinéraires par jour, 40 par minute. Un itinéraire A → B coûte 2 appels, un changement d'arrêt 1, une recherche « autour de moi » 1 appel de matrice.

L'API est appelée sur `api.heigit.org` (l'ancienne adresse `api.openrouteservice.org` est fermée depuis le 24 novembre 2026).

## Lancer en local

```sh
python3 -m http.server 8000
# puis http://localhost:8000
```

Aucune étape de build : HTML, CSS et modules JavaScript natifs. Leaflet est chargé depuis unpkg.

## Publier sur GitHub Pages

Settings → Pages → Source : « Deploy from a branch », branche `main`, dossier `/ (root)`.

## Architecture

```
index.html            coquille de l'app (barre, carte, panneau, fiche)
css/app.css           styles (mobile d'abord, panneau à gauche sur ordinateur, impression du road book)
js/main.js            interface : vues, formulaires, listes, fiche d'un lieu
js/planner.js         algorithmes : itinéraire découpé, autour de moi, boucles
js/ors.js             appels OpenRouteService (directions, matrix, geocode)
js/map.js             carte Leaflet + OpenStreetMap
js/data.js            lieux, communes, score d'intérêt
js/store.js           données de l'utilisateur (localStorage) : réglages, carnet, visites, notes
js/wiki.js            photo et résumé Wikipédia
js/export.js          app de navigation, road book
js/weather.js         météo Open-Meteo (gratuit en usage non commercial seulement)
js/util.js            géométrie (distance, projection sur la route), petits outils
data/lieux.json       582 lieux : Plus Beaux Villages, Petites Cités de Caractère, Plus Beaux Détours, Grands Sites de France
data/communes.json    35 000 communes (recherche locale, arrêts libres)
sw.js, manifest       PWA
```

### Découpage d'un itinéraire

1. ORS calcule le trajet A → B avec les options d'évitement.
2. Chaque lieu labellisé proche est projeté sur la route : position le long du trajet et écart à la route.
3. Pour chaque pause, on cherche les lieux entre 60 % et 120 % de la longueur d'étape voulue, à moins du détour maximal ; le score combine l'écart à la position idéale, le détour et l'intérêt (plusieurs labels, note, déjà visité). Sans candidat : arrêt libre dans la commune la plus proche.
4. ORS recalcule le trajet passant par tous les arrêts, pour les vrais km et temps de chaque étape.

### Données des labels

904 lieux dans `data/lieux.json`, un champ `labels` par lieu :

| Clé | Réseau | Lieux | Source de la liste |
|---|---|---|---|
| `pbv` | Plus Beaux Villages de France | 185 | dossier de presse 2026 |
| `pcc` | Petites Cités de Caractère | 267 | carte nationale (homologables compris) |
| `pbd` | Plus Beaux Détours de France | 103 | site du réseau |
| `gsf`, `gsf-projet` | Grands Sites de France (labellisés / en projet) | 24 + 27 | ministère, 1er janvier 2026 |
| `ccbfc` | Cités de caractère de Bourgogne-Franche-Comté | 58 | site du réseau et liste des communes membres |
| `cprb` | Communes du patrimoine rural de Bretagne | 48 | Wikipédia |
| `vah` | Villes d'art et d'histoire (hors Pays et métropoles) | 115 | Wikipédia |
| `gso` | Grands Sites Occitanie, chaque site rattaché à sa ville principale (`site`) | 41 | Wikipédia et Tourisme Occitanie |
| `vpf` | Village préféré des Français : lauréats 2012-2026 (`vpf.win`), badge doré dans l'app | 15 | Wikipédia |
| `vpfc` | Village préféré des Français : candidats 2012-2018 (`vpf.year`) | 116 | Wikipédia, TheTVDB |
| `ve` | Villages étapes (désactivé par défaut) | 80 | france-voyage.com |

Points au centre des communes, outre-mer non couvert. Le poids de chaque réseau dans l'intérêt d'un lieu est `w` dans `LABELS` (`js/data.js`) ; `labelLink()` donne la page du lieu sur le site du réseau quand son adresse est fiable (Plus Beaux Villages, Villages étapes), sinon la page d'accueil du réseau ; rien pour l'émission.

### Descriptifs maison

`data/descriptions.json` : « pourquoi s'y arrêter », « à voir », un conseil et les sources, rédigés à partir de Wikipédia, de la fiche de l'association et de sites touristiques. Ils passent avant l'extrait Wikipédia dans la fiche et le road book. Les lots d'essai portent `test: <n° du lot>` ; chaque lot est ajouté une seule fois aux villages visités.

### Écran du téléphone

- Carte plein écran ; la liste (`#drawer`) et la fiche d'un lieu (`#sheet`) sont des volets qui montent du bas, à tirer par la poignée (`js/drawer.js`). Sur grand écran : liste à gauche, carte à droite, fiche en fenêtre.
- L'app s'ouvre à environ 1 h 30 de route autour de la position, avec tous les lieux ; toucher l'onglet « Autour » cherche ceux à moins de 1 h 30. La position est simulée (Paris par défaut) tant que ⚙ Réglages › Position n'est pas passé sur « GPS du téléphone ».
- Toucher un rond ou une ligne de la liste ouvre directement la fiche ; un résultat de la barre de recherche s'affiche d'abord sur la carte, et la fiche s'ouvre en touchant son rond (Y aller, Lieux autour, Naviguer, note, photos, descriptif). Le lieu touché va dans la barre de recherche et reste actif, route comprise, jusqu'à la croix ; la fiche monte du bas sur tous les écrans et se baisse sans se fermer.
- « Y aller » calcule tout de suite l'itinéraire depuis la position, avec le découpage par défaut de ⚙ Réglages. Dans Itinéraire, le calcul part dès que départ et arrivée sont choisis.
- Labels et options d'évitement se règlent seulement dans ⚙ Réglages.
- Téléphone : onglets en bas ; à droite de la recherche, recentrer sur ma position et Réglages ; dessous, les catégories (Villages, Sites ; Musées, Restaurants, Hôtels, Architecture à venir), réglées dans `CATS` (`js/data.js`).
- Le cercle d'Autour se règle en tirant sa poignée, qui affiche la durée de route.
- « Envie d'y aller » (case dans la fiche) donne un gros bonus d'intérêt : les itinéraires et boucles passent par ces lieux quand c'est possible.

### Photos

`js/wiki.js` : photo principale de l'article Wikipédia, photos de l'article, puis photos Wikimedia Commons à moins de 1,5 km. Seuls les JPEG sont gardés ; les plans, cadastres, cartes, blasons, panneaux, gravures, cartes postales et documents sont écartés (nom, légende, catégories), ainsi que les images trop petites ou anciennes. Une même image en deux tailles n'apparaît qu'une fois. 8 photos au plus.

## Pistes pour la suite

- Compte en ligne (synchro entre téléphone et ordinateur) : remplacer `store.js` par un backend (Supabase, Firebase…).
- Relais pour cacher la clé ORS si l'app est partagée (Cloudflare Worker).
- Application iOS / Android : empaqueter la PWA avec Capacitor, sans réécrire l'interface.
- Hébergements et restaurants près des étapes du soir.
- Jardins remarquables, sites UNESCO, points d'intérêt à l'intérieur des villages.
- Descriptifs maison pour tous les lieux.

## Numéros de version

- Grand ajout (comptes utilisateur, navigation…) : numéro suivant, en `.0` (19.0).
- Améliorations de l'interface, retouches et corrections : `.1`, `.2`, etc. (19.1, 19.2).
- À chaque mise en ligne : changer `VERSION` dans `js/main.js` et `sw.js`, et ajouter la ligne au journal des versions (Notion). Les lots de descriptifs de la nuit ne changent pas le numéro.

## Comptes (v19)

- `js/account.js` : connexion, inscription avec code d'invitation, profil, envoi et fusion du carnet ; `js/compte.js` : les écrans ; `js/firebase-config.js` : le projet Firebase (`null` = pas de comptes, tout reste sur l'appareil).
- `firebase/firestore.rules` : règles de sécurité à coller dans la console Firebase. Chacun n'accède qu'à ses données ; un code d'invitation sert une seule fois.
- `vendor/firebase/` : bibliothèque réduite, chargée seulement quand on se connecte.
