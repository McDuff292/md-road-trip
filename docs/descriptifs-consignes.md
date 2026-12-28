# Consignes pour les descriptifs maison

Ces consignes servent à la tâche planifiée qui rédige les descriptifs chaque nuit. Le modèle validé par Jules, ce sont les 13 descriptifs d'essai de `data/descriptions.json` (Saint-Quirin, Candes-Saint-Martin, Mauléon, Millau, Villeneuve, Bonneval-sur-Arc, Langon, Bar-sur-Seine, Quintin, Bazouges-la-Pérouse, Venasque, Plougonven, Belcastel) : relis-en quelques-uns avant d'écrire.

## Quels lieux

- `data/descriptions-queue.json` donne l'ordre (`ids`). Prends les 30 premiers identifiants qui ne sont pas encore des clés de `data/descriptions.json`.
- Les informations du lieu (nom, département, labels, coordonnées) sont dans `data/lieux.json`.

## Recherche

Pour chaque lieu, lis au moins deux sources fiables avant d'écrire :
- l'article Wikipédia (fr) de la commune ;
- la page du lieu sur le site de son réseau (Plus Beaux Villages, Petites Cités de Caractère, etc.) quand elle existe ;
- un site d'office de tourisme ou de comité départemental du tourisme ;
- Wikivoyage s'il y a une page.

N'écris que ce que les sources disent. Pas de chiffre, de date, d'horaire ou de nom de restaurant qui ne vienne pas d'une source. Si une information est incertaine, laisse-la de côté. Ne copie pas les phrases des sources : reformule entièrement.

## Format (en français)

Une entrée par lieu, clé = identifiant du lieu :

```json
"identifiant--departement": {
  "why": "2 ou 3 phrases : pourquoi s'y arrêter, l'ambiance, ce qui le distingue.",
  "see": ["3 ou 4 choses à voir, une phrase chacune, avec un détail concret (siècle, particularité)."],
  "tip": "Un conseil pratique : quand venir, où se garer, quoi combiner à proximité. Pour une voiture ancienne quand c'est utile (col, route étroite, autoroute à éviter).",
  "sources": [{ "title": "Nom du site – Lieu", "url": "https://…" }]
}
```

- Pas de champ `test` (il ne sert qu'aux lots d'essai).
- Ton : clair, chaleureux, sans superlatifs creux (« magnifique », « incontournable »), sans commencer par « X est une commune… ».
- `why` fait au plus 400 caractères ; chaque élément de `see` au plus 220.
- Les grandes villes (Villes d'art et d'histoire, Grands Sites) : parle du centre historique et de ce qu'on voit en une demi-journée.

## Avant d'enregistrer

- `data/descriptions.json` doit rester un JSON valide, chaque clé doit exister dans `data/lieux.json`.
- Ne modifie aucune entrée existante.
- Mets à jour la ligne de version dans `js/main.js` (`VERSION`) seulement si tu changes du code (normalement non).
- Commit avec l'auteur `Claude <noreply@anthropic.com>`, message « Descriptifs : N lieux (premier → dernier) », puis push sur `main`.
