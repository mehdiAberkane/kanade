# Écouter dans le même esprit : les règles du mix

« Lancer un mix », « Continuer dans le même esprit » et la file sans fin choisissent des
morceaux proches d'un autre, parmi ceux de la bibliothèque (KAN-95). Tout se calcule sur
place, avec les tags et l'historique d'écoute : rien n'est demandé au réseau. Les règles
viennent d'Ongaku (ONG-57) : les garder pareilles. Le code est dans
`src-tauri/src/library/mix.rs` (le choix) et `src-tauri/src/audio/engine.rs` (la file),
chaque règle avec son test.

## Ce qui rapproche deux morceaux

Chaque candidat reçoit des points :

| En commun avec le morceau de départ | Points |
| --- | --- |
| Même artiste | 4 |
| Même genre | 3 |
| Même décennie | 2 |
| Écoutés l'un juste après l'autre | 2 à chaque fois, 6 au plus |

- **Artiste** : celui du morceau, sinon celui de l'album, sans casse ni accents ; le
  premier s'il y en a plusieurs (`docs/artistes-genres.md`). « A feat. B » compte comme A
  quand le réglage « ranger les invités » est activé. Un artiste absent ne rapproche rien.
- **Genre** : chacun de ceux du morceau, sans casse. Un seul genre commun suffit.
- **Décennie** : 1990 à 1999. Rien sans année.
- **À la suite** : deux écoutes qui se suivent dans l'historique, à 30 minutes au plus,
  dans un sens ou dans l'autre. Un morceau sorti de la bibliothèque entre les deux sépare
  ses voisins.

## Le choix

- Les candidats sont mélangés, puis rangés par points : le hasard départage les morceaux
  aussi proches, et deux mix du même morceau ne sont pas les mêmes.
- **Jamais deux fois de suite le même artiste** tant qu'il en reste un autre, le morceau de
  départ compris. Les morceaux sans artiste comptent comme un seul.
- Les morceaux sans rien en commun viennent en dernier : ils complètent un mix dans une
  petite bibliothèque.
- Candidats : les morceaux présents, pas exclus, d'une bibliothèque qui n'est pas hors
  ligne. Avec le lecteur intégré de Kanade, seulement les formats qu'il lit.

## « Lancer un mix »

- D'un morceau : lui d'abord, puis **50** morceaux proches.
- D'un album, d'un artiste, d'un genre, d'un dossier ou d'une sélection (Kanade
  seulement) : un de leurs morceaux tiré au hasard, puis 50. L'artiste de n'importe lequel
  compte ; un genre ou une décennie, seulement s'il est celui d'au moins un morceau sur
  quatre parmi ceux qui en ont : le seul titre de jazz d'un artiste de rock n'amène pas
  tout le jazz.
- La lecture aléatoire s'éteint : le mix se joue du plus proche au plus lointain.

## La file sans fin

Désactivée par défaut. Activée, elle ajoute **10** morceaux quand il en reste 2 ou moins
après celui qui joue, proches du **dernier** de la file (dans l'ordre de lecture), aucun
déjà dans la file. Rien ne s'ajoute :
- en pause ;
- quand la file ou le morceau se répète ;
- quand le lecteur doit s'arrêter après ce morceau, à la fin de l'album ou de la file
  (minuterie). Une minuterie en minutes ne change rien ;
- quand la file a changé pendant la recherche : elle est refaite pour la nouvelle.

Comme personne ne l'a demandé, un fichier seulement dans le nuage, ou disparu du disque,
n'est pas ajouté.

## « Continuer dans le même esprit »

Le bouton paraît sur la barre du lecteur quand la file est arrivée au bout, d'elle-même ou
par « Suivant ». Il ajoute 50 morceaux proches du dernier, aucun déjà dans la file, et lit
le premier. Une file arrêtée par « Arrêt après ce morceau » ou par la minuterie ne le
montre pas.
