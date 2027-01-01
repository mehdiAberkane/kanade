# Listes de lecture : les règles d'échange

Kanade (KAN-31) et Ongaku (ONG-34) s'échangent des listes de lecture. Le PC et le
téléphone n'ont pas les mêmes chemins : une liste se retrouve donc d'abord par ses
chemins, puis par les noms de fichiers, puis par les tags. Ce document fixe ces règles,
pour qu'une liste faite sur l'un se relise sur l'autre. Le code est dans
`src-tauri/src/library/m3u.rs` (lecture et écriture des fichiers) et
`src/lib/playlists.ts` (morceaux retrouvés), chaque règle avec son test.

## Le fichier M3U8

- **Encodage** : UTF-8, sans BOM, fins de ligne `\r\n`. Une première ligne `#EXTM3U`.
- **Chaque morceau** : une ligne `#EXTINF:secondes,Artiste - Titre`, puis son chemin.
  - Secondes entières, arrondies ; `-1` quand la durée est inconnue.
  - L'artiste du morceau, sinon celui de l'album ; la première valeur du tag s'il en a
    plusieurs (`docs/artistes-genres.md`). Sans artiste : `#EXTINF:secondes,Titre`.
  - Titre : le tag, sinon le nom du fichier sans son extension.
  - Un retour à la ligne ou une tabulation dans un tag devient une espace.
- **Chemins** : relatifs au dossier du fichier de la liste (`..\Album\01.flac`) par
  défaut, ou complets, au choix. Un morceau sur un autre disque ou un autre partage
  reste complet. Séparateur `\` par défaut, ou `/` (pour un téléphone), au choix.
  Un chemin relatif qui commence par `#` (un dossier `#1 Dads`) est écrit après `.\`
  (ou `./`) : sinon tout lecteur le prendrait pour un commentaire.
- **Ordre** : celui de la liste. Un morceau n'y est qu'une fois.
- Un morceau dont le fichier a disparu garde son dernier chemin connu.

## La lecture d'un fichier

Le fichier importé est une donnée non fiable.

- **Bornes** : 32 Mo au plus ; 100 000 morceaux au plus, les lignes suivantes ne sont
  pas lues (et c'est dit) ; un titre ou un artiste est coupé à 1 024 caractères.
- **Encodage** : UTF-8, avec ou sans BOM ; sinon la page de code de Windows en Europe
  de l'Ouest (Windows-1252), comme l'écrivaient les anciens lecteurs.
- **Lignes** :
  - `#EXTINF:` (casse indifférente) donne la durée, l'artiste et le titre du chemin
    qui suit : coupé à la première virgule, puis au premier ` - ` ; des attributs avant
    la virgule (`tvg-id="…"`) sont ignorés, une durée décimale tronquée.
  - Les autres lignes en `#` (`#EXTM3U`, `#EXTGRP`, `#PLAYLIST`…) sont ignorées.
  - `file:///C:/Mus%C3%A9e/a.mp3` et `file://serveur/partage/a.mp3` sont des chemins.
  - Une adresse web (`https://`, `rtsp://`…) est écartée et signalée.
  - Une ligne qui ne peut pas être un chemin Windows (caractères `<>"|?*`, `:` hors du
    lecteur, `C:dossier` sans `\`, partage sans nom, plus de 32 767 unités) est écartée
    et signalée comme « ligne non comprise ».
- **Chemins relatifs** : résolus depuis le dossier de la liste ; `\Dossier\a.mp3` part
  de la racine de son disque. `.` et `..` sont résolus, jamais au-dessus de la racine.
- Aucun fichier cité n'est ouvert : les chemins ne sont que comparés à ceux de l'index.
  Un chemin hors des bibliothèques ne correspond donc à aucun morceau.

## Les morceaux retrouvés

Pour chaque ligne, dans l'ordre :

1. **Le chemin**, sans casse.
2. **Le nom de fichier**, sans casse, s'il n'y en a qu'un de ce nom. Plusieurs : celui
   de même titre et artiste (`#EXTINF`) s'il est seul ; sinon celui dont le plus de
   dossiers parents concordent, s'il est seul.
3. **Le titre et l'artiste** de `#EXTINF`, comparés comme Ongaku (sans accents, sans
   casse, espaces de bord retirées), s'ils ne désignent qu'un morceau.

Un artiste de plusieurs noms (« A; B ») est comparé en entier, puis par son premier nom si
aucun morceau n'a le même en entier.

Deux candidats à égalité ne sont jamais départagés au hasard : la ligne est
« introuvable ». Les introuvables sont listés, jamais ignorés en silence. Un morceau
déjà retrouvé plus haut est compté « en double » et écarté.

## La sauvegarde d'Ongaku

Kanade lit la sauvegarde d'Ongaku (`ongaku-backup`) : l'archive ZIP, dont seul
`ongaku.json` est lu (borné, 5 000 entrées au plus), ou l'ancien fichier JSON seul.

- Ses listes (`playlists`) deviennent des listes de Kanade, chacune sous son nom
  (numéroté s'il est pris : « Voiture (2) »).
- Chaque morceau, décrit par `title`, `artist` et `album`, est retrouvé comme Ongaku
  retrouve ses favoris (KAN-32) : même titre, artiste et album, sinon même titre et
  artiste ; l'artiste en entier, puis son premier nom. Un morceau présent est préféré à un fichier disparu.
- Ses favoris continuent d'aller aux favoris (KAN-32), depuis l'archive aussi.
- Ses listes par règle (`ruleLists`) deviennent des listes par règle de Kanade
  (KAN-57), chacune lue à part : une règle que Kanade ne sait pas lire, ou qui n'a ni
  condition ni limite, est écartée et le compte rendu le dit. Son dossier (`folder`)
  se lit depuis la racine de chaque bibliothèque : le compte rendu demande de le
  vérifier, car les dossiers du téléphone ne sont pas ceux du PC.

## Les listes par règle

Une liste par règle (KAN-57, `src-tauri/src/library/rules.rs`) garde sa règle, jamais
ses morceaux : ils sont calculés à chaque lecture des listes, parmi les morceaux
présents (ni manquants, ni illisibles). Elle suit donc les morceaux ajoutés, retagués,
notés, écoutés ou partis.

- **Les mots d'Ongaku** (son `RuleList`), mêmes clés dans la sauvegarde et dans Kanade,
  sauf le dossier :
  - `genre` : un des genres du morceau (`docs/artistes-genres.md`), sans casse ; les
    accents comptent, comme chez Ongaku ;
  - `yearFrom`, `yearTo` : années comprises ; un morceau sans année n'y répond pas ;
  - `minSeconds`, `maxSeconds` : durée en secondes entières, bornes comprises ; un
    morceau sans durée n'y répond pas ;
  - `folder` : un dossier, que Kanade lit comme le seul de ses `folders` (KAN-129,
    ci-dessous). Il n'écrit que `folders`.
- **Ceux de Kanade en plus** :
  - `artist` : un des artistes du morceau ou de l'album (`docs/artistes-genres.md`), ou
    un invité après « feat. » (coupé comme ONG-21), sans casse ni accents ;
  - `formats` : un de ces formats (16 au plus) ;
  - `lossless` : sans perte ou avec, d'après l'index, sinon d'après le format ;
  - `folders` : un de ces dossiers, ou un de leurs sous-dossiers (100 au plus, chacun
    une fois). Chacun dit ses noms depuis la racine de sa bibliothèque (`folder`,
    1 024 caractères au plus, `\` ou `/` entre les noms, sans casse) et cette
    bibliothèque (`library`, sinon n'importe laquelle). Un texte comparé aux chemins
    de l'index, jamais ouvert : un dossier renommé dans Windows vide la liste, sa règle
    se corrige à la main ;
  - `library` : l'identifiant d'une bibliothèque ;
  - `minRating` : au moins tant d'étoiles (0 à 5) ;
  - `minPlays`, `maxPlays` : écoutes du lecteur intégré (KAN-48), `maxPlays: 0` pour
    les jamais écoutés ;
  - `addedDays` : ajoutés ces derniers jours.
- **Toutes ensemble** : un morceau doit répondre à chaque condition. Une condition à 0
  ou vide n'en est pas une.
- **Ordre** (`order`) : `library` (par défaut, celui d'Ongaku : artiste de l'album,
  sinon artiste, puis album, disque, piste, titre ; un numéro inconnu en dernier),
  `random` (tiré de `seed` : le même tant que « Remélanger » n'en donne pas un autre),
  `added` (les derniers ajoutés d'abord), `rating` (les mieux notés, puis les plus
  écoutés). Égalité : le titre, sans casse ni accents.
  - `folder` (Kanade seulement) : comme « Lire » de l'onglet Dossiers. Les dossiers de
    la règle l'un après l'autre, un morceau avec le premier qui le tient ; dans
    chacun, ses propres fichiers par nom, puis ceux de chaque sous-dossier. Les noms
    se comparent comme dans l'interface : sans casse ni accents, les nombres par leur
    valeur, les symboles avant les chiffres.
- **Limite** (`limit`) : `tracks`, `minutes` ou `megabytes` (Mo de l'Explorateur,
  1 024 × 1 024 octets), de 1 à 1 000 000. Les morceaux sont pris dans l'ordre tant
  que le total ne dépasse pas la limite.
- **Refusée** : ni condition ni limite (elle prendrait toute la musique), un début
  après sa fin, plus de 5 étoiles, une limite hors bornes, une bibliothèque absente
  (la sienne ou celle d'un dossier), plus de 100 dossiers.
- **Suivre un dossier** (KAN-129) : depuis l'onglet Dossiers, sans ouvrir l'éditeur.
  Une nouvelle liste a pour règle ce seul dossier, dans l'ordre `folder`, et son nom,
  numéroté s'il est pris. Seule une liste dont la règle n'a que des dossiers en reçoit
  un de plus ; celle qui tient déjà le dossier (lui ou un dossier au-dessus) s'ouvre,
  et une liste qui ne suit que lui n'est pas refaite.
- **Figer** : la liste garde ses morceaux du moment et devient une liste ordinaire.

## Les listes automatiques

Celles d'Ongaku (ONG-32), plus « Mieux notés », calculées à chaque lecture parmi les
morceaux présents. Leur taille se règle (25, 50, 100 ou 200, 50 par défaut). Égalité :
le titre, sans casse ni accents.

| Liste | Morceaux | Ordre |
| --- | --- | --- |
| Ajouts récents | ceux dont la date d'ajout est connue | les derniers ajoutés |
| Top N | écoutés au moins une fois | les plus écoutés, puis les derniers écoutés |
| Écoutés récemment | écoutés au moins une fois | les derniers écoutés |
| Jamais écoutés | jamais écoutés | les derniers ajoutés |
| Les moins écoutés | écoutés au moins une fois | les moins écoutés, puis les plus anciennement écoutés |
| Redécouvertes | favoris pas écoutés depuis 30 jours (ou jamais) | les plus oubliés, jamais écoutés d'abord |
| Mieux notés | notés | les mieux notés, puis les plus écoutés |

« Copier en liste » en fait une liste ordinaire, avec ses morceaux du moment.

## La copie des listes dans un dossier

Au choix (Réglages › Listes de lecture), Kanade écrit chaque liste, faite à la main ou
par règle, dans un fichier M3U8 d'un dossier choisi (`playlist_folder.rs`), au format
d'« Exporter » : chemins relatifs au dossier, `\` entre les noms. Le fichier d'une
liste porte son nom, comme celui que propose « Exporter » (`playlists::file_name` :
les caractères que Windows refuse deviennent `_`).

- Récrit quelques secondes après une modification d'une liste, une minute au plus après
  un autre changement (une écoute, une note, un tag, un scan), et au moins tous les
  quarts d'heure (une règle « ajoutés depuis N jours » change avec les jours).
- Dossier absent ou refusé : Kanade le dit, et réessaie toutes les minutes.
- Jamais par-dessus un fichier que Kanade n'a pas écrit, ou modifié depuis : il est
  laissé, et Réglages le dit. Une liste supprimée ou renommée emporte son ancien
  fichier, sauf s'il a été modifié.
- Changer de dossier ou arrêter laisse les fichiers déjà écrits.
