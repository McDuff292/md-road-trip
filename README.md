# MD Road Trip

Web app de road trip par les petites routes, avec des pauses dans les plus beaux villages de France. Pensée pour voyager en voiture ancienne : étapes courtes, pas d'autoroute, arrêts réguliers dans des endroits qui valent le coup.

## Ce que fait l'app

- **Itinéraire** : départ (ou « où je suis ») et arrivée, découpage par nombre d'arrêts, distance ou durée moyenne entre deux arrêts. L'app calcule le vrai trajet (sans autoroute, péage ou ferry si on le demande), le coupe sur la route réelle et propose à chaque pause un lieu labellisé à quelques kilomètres de la route, avec d'autres idées pour chaque arrêt.
- **Autour de moi** : les lieux labellisés à moins de X heures de route, triés par intérêt, distance ou durée.
- **Boucle** : départ et retour au même endroit, sur plusieurs jours ou en week-end (petite étape le vendredi soir). Quatre propositions, deux boucles et deux aller-retour par des villages différents, tracées sur la carte avec leur vrai itinéraire.
- **Fiche d'un lieu** : galerie de photos (Wikipédia et Wikimedia Commons), description, lien vers la fiche Google Maps. Sous chaque nom, partout : note sur 5 et case « Visité ».
- **Carnet** : itinéraires enregistrés, « fait » (marque les arrêts comme visités), villages visités et notés. Un lieu visité remonte moins souvent.
- **Exports** : Google Maps (10 lieux max. par lien, donc plusieurs liens pour un long trajet), Waze (une destination par lien), road book PDF via l'impression du navigateur.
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
js/export.js          Google Maps, Waze, road book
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

Listes 2026 : dossier de presse des Plus Beaux Villages de France, carte des Petites Cités de Caractère (communes en cours d'homologation comprises), Plus Beaux Détours de France, liste des Grands Sites de France du ministère (1er janvier 2026). Points au centre des communes, outre-mer non couvert.

## Pistes pour la suite

- Compte en ligne (synchro entre téléphone et ordinateur) : remplacer `store.js` par un backend (Supabase, Firebase…).
- Relais pour cacher la clé ORS si l'app est partagée (Cloudflare Worker).
- Application iOS / Android : empaqueter la PWA avec Capacitor, sans réécrire l'interface.
- Hébergements et restaurants près des étapes du soir.
- Autres réseaux de sites, points d'intérêt à l'intérieur des villages.
