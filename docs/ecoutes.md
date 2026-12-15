# Écoutes : compteur, passages et historique

Kanade compte les écoutes de son lecteur intégré (KAN-48), Ongaku celles du téléphone
(`CrossfadeRules`, `PlayCounts`). Les deux suivent la même règle, pour des chiffres
comparables, et s'échangent leurs compteurs dans un même format. Ce document fixe les
règles communes. Le code est dans `src-tauri/src/audio/listening.rs` (la règle),
`src-tauri/src/library/listens.rs` (l'écriture) et `src-tauri/src/library/marks.rs`
(l'échange), chaque règle avec son test.

## Ce qui compte comme une écoute

- **Seuil** : 30 s entendues, ou la moitié d'un morceau plus court. Sans durée connue,
  30 s. C'est `shouldCountPlay` d'Ongaku.
- **Entendu** : ce que la position a parcouru en lisant. Un saut dans le morceau n'est
  pas entendu, ni un écart qui dépasse de plus de 2 s le temps écoulé entre deux relevés
  (quatre par seconde, en lecture). Un relevé en retard (un PC occupé) ne perd donc rien
  de ce qui a joué entre-temps (KAN-87).
- **Une fois par lecture** : l'écoute compte au moment où elle passe le seuil, puis plus
  jamais pour cette lecture. Répéter un morceau (répétition « un ») commence une nouvelle
  lecture ; une pause, un changement de sortie (casque branché) ou la reprise au
  lancement de Kanade gardent la même.
- **Fin du morceau** : entendue jusqu'au bout, même si le dernier relevé tombe un peu
  avant.
- Seul le lecteur intégré compte : un morceau ouvert avec un autre lecteur n'est pas vu.

## Les passages

- « Suivant » (le bouton, une touche multimédia, la pastille de Windows) avant que la
  lecture ait compté : un passage. Kanade seulement, Ongaku n'en compte pas.
- Ne sont pas des passages : « Précédent », un clic dans la file d'attente, une nouvelle
  lecture lancée, la file vidée, un morceau illisible que le lecteur saute.

## Ce que Kanade garde

- **Sur le morceau**, par son identifiant (il suit un fichier renommé ou déplacé) : le
  nombre d'écoutes, la date de la dernière, le nombre de passages. Ce sont les colonnes
  « Écoutes », « Dernière écoute » et « Passages » de la liste, cachées au départ.
- **Historique** (table `listens`) : une ligne par écoute, datée, avec les tags du
  moment (titre, artiste, artiste de l'album, album ; la première valeur d'un tag qui en
  a plusieurs, `docs/artistes-genres.md`). Une ligne s'ajoute, rien n'est
  réécrit : c'est le défaut d'Ongaku relevé dans ONG-51, où tout l'historique était
  réécrit à chaque écoute. Un morceau sorti de l'index garde son historique, par ses
  tags.
- **Temps écouté**, par heure (table `listening_hours`) : l'interface le regroupe en
  jours dans le fuseau du PC (statistiques d'écoute, KAN-50). Il est noté toutes les
  minutes et à chaque pause.
- **Écriture** : sur un fil à part, le lecteur n'attend jamais la base. Mesuré avec
  100 000 écoutes déjà dans l'historique (`listens_cost`) : 84 µs par écoute, sur disque.
- **Doublons** (KAN-9) : quand un morceau part à la corbeille, ses écoutes et ses
  passages s'ajoutent à ceux du morceau gardé, avec la plus récente des deux dernières
  écoutes ; son historique le suit.

## Les statistiques d'écoute (KAN-50)

Onglet « Écoutes » de la page Statistiques. Les définitions sont celles d'Ongaku
(ONG-33, ONG-58, `ListeningStats`), pour comparer le PC et le téléphone. Le code est dans
`src/lib/listening.ts`, chaque règle avec son test.

- **Jours** : ceux du calendrier du PC (son fuseau, heure d'été comprise). Une semaine
  commence le lundi. Rien n'est compté après aujourd'hui, même si l'horloge a reculé.
- **Temps écouté** : la somme des heures de `listening_hours` (pas la durée des
  morceaux). Aujourd'hui, cette semaine, ce mois-ci, cette année et en tout ; un
  graphique des 30 derniers jours, des 26 dernières semaines ou des 24 derniers mois.
- **Périodes des classements** : les 7 derniers jours (aujourd'hui et les 6 d'avant), les
  30 derniers jours, l'année en cours, depuis le début.
- **Classements** : les écoutes de l'historique, pas le compteur du morceau. Un morceau
  est son titre et son artiste, un artiste son nom, un album son titre et son artiste
  d'album (l'artiste du morceau sans lui), sans casse, accents ni espaces autour. Chacun
  est nommé par les tags de sa dernière écoute. À égalité, le dernier écouté passe
  devant. Une écoute sans artiste ne compte pas pour les artistes, sans album pour les
  albums. 10 par classement sur la page, 5 dans le bilan.
  - Différence avec Ongaku : ses écoutes n'ont pas d'artiste d'album, il range un album
    sous l'artiste du morceau. Une compilation y est donc un album par artiste.
- **Bilan de l'année** : le temps écouté et son écart avec l'année d'avant (rien si elle
  n'a pas de temps écouté), les écoutes, les morceaux différents, les découvertes (les
  morceaux dont la toute première écoute de l'historique est dans l'année), le jour le
  plus écouté (le premier à égalité), les 5 premiers de chaque classement et le temps
  par mois. Les années proposées sont celles qui ont des écoutes ou du temps écouté.
- **Jamais écoutés** : les morceaux présents dont le compteur est à 0 (ni ici, ni dans
  un fichier importé). Le chiffre ouvre la Musique avec le filtre « Jamais écoutés ».
- **À redécouvrir** : les favoris présents sans écoute depuis 30 jours (ou jamais
  écoutés), le plus oublié d'abord, puis par titre.
- Un fichier introuvable ne compte pas dans la collection ; ses écoutes restent dans
  l'historique et les classements.
- Export : texte (copier ou enregistrer) et image de la carte du bilan, comme le résumé
  de la collection (KAN-36).

## L'envoi vers ListenBrainz (KAN-95)

Réglages › Envoi des écoutes à ListenBrainz, désactivé tant qu'aucun compte n'est
connecté. Kanade seulement ; si Ongaku le fait un jour, avec ces règles. Le code est dans
`src-tauri/src/library/listenbrainz.rs` (ce qui part, la file) et
`library/listenbrainz/sender.rs` (le fil qui envoie), chaque règle avec son test.

- **Ce qui part**, vers `api.listenbrainz.org` seulement : l'artiste du morceau (celui de
  l'album sans lui), le titre, l'album quand il est connu, l'heure de début de l'écoute,
  le nom et la version de Kanade. Ni chemin, ni identifiant, ni durée. Un texte est coupé
  comme un tag (1 024 caractères), ses caractères de contrôle retirés : un seul caractère
  nul fait refuser toute la requête.
- **Ce qui compte** : la règle de ListenBrainz, la moitié du morceau ou 4 minutes
  entendues. Elle s'ajoute à la nôtre (30 s) : une écoute comptée ici, mais coupée avant
  la moitié, ne part pas, même avec l'historique.
- **Heure de l'écoute** : celle où elle a compté, moins 30 s, en secondes. Toujours la
  même pour une même écoute : ListenBrainz reconnaît celle qu'il a déjà, envoyée deux
  fois (lu dans son code, pas dans sa documentation).
- **File d'envoi** : l'historique lui-même, colonne `sending` de `listens` (étape 23).
  Vide : gardée ici seulement ; 0 : pas entendue assez ; 1 : en attente ; 2 : envoyée ;
  3 : refusée par ListenBrainz. Elle survit à une relance.
- **Sans réponse** : nouvel essai après 1, 5, 15, puis toutes les 30 minutes, au lancement,
  ou tout de suite par « Réessayer maintenant ». Trop de demandes (429) : l'attente que
  ListenBrainz donne, une heure au plus. Jeton refusé (401) ou disparu de Windows : plus
  rien ne part, l'utilisateur en donne un autre.
- **Écoute refusée** (400) : la requête entière l'est. Kanade la coupe en deux jusqu'à
  trouver l'écoute en cause, la laisse de côté (3) et envoie les autres.
- **Historique** : il ne part que par « Envoyer l'historique existant », les plus
  anciennes d'abord, 500 par requête, une requête par seconde au plus.
- **Jeton** : donné par l'utilisateur (listenbrainz.org/settings), vérifié auprès de
  ListenBrainz, puis confié au gestionnaire d'identifiants de Windows, sur ce PC
  seulement. Jamais dans la base, la sauvegarde des données ni un message.
- **Déconnecter** : le jeton est effacé de Windows, ce qui attendait reste ici. Un autre
  compte n'a encore rien reçu : tout l'historique peut lui être envoyé. Les écoutes
  importées d'une sauvegarde sont gardées ici, jamais envoyées d'elles-mêmes.

## L'échange avec Ongaku

Réglages › Favoris, notes et écoutes : un fichier JSON lisible, `kanade-marks`, où chaque
morceau est décrit par ses tags.

```json
{
  "format": "kanade-marks",
  "version": 1,
  "tracks": [
    {
      "title": "Yesterday",
      "artist": "The Beatles",
      "album": "Help!",
      "favorite": true,
      "rating": 4,
      "count": 12,
      "last": 1764000000000,
      "skips": 2
    }
  ]
}
```

- `count` et `last` ont les noms et le sens de `playCounts` dans la sauvegarde d'Ongaku
  (`ongaku-backup`) : le nombre d'écoutes, et la dernière en millisecondes depuis 1970
  (0 : jamais). `skips` est à Kanade seulement. Un champ absent vaut 0.
- Kanade lit aussi la sauvegarde d'Ongaku : ses `favorites` et ses `playCounts`. Un
  morceau nommé dans les deux n'est compté qu'une fois.
- **Retrouver un morceau** : même titre, artiste et album, sinon même titre et artiste,
  sans tenir compte des accents, de la casse et des espaces autour, comme Ongaku.
  L'artiste est comparé en entier, puis par son premier nom (`docs/artistes-genres.md`).
- **Fusionner** : chaque compteur garde le plus grand des deux (écoutes, passages), et la
  dernière écoute la plus récente, jamais après l'heure du PC. Rien n'est retiré. Ongaku
  fusionne ses propres compteurs de la même façon (`mergeMax`).
- L'historique daté ne passe pas par ce fichier, mais par la sauvegarde des données de
  Kanade (KAN-42, partie « Écoutes ») : une écoute s'y ajoute si l'historique n'en a pas
  déjà une au même instant et du même titre, et chaque heure garde le plus grand temps
  écouté.
- Ongaku ne lit pas encore ce fichier : ce sera à faire de son côté, avec les mêmes
  règles. Kanade ne lit pas encore l'historique d'Ongaku (`history`).
