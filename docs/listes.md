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
  - L'artiste du morceau, sinon celui de l'album. Sans artiste : `#EXTINF:secondes,Titre`.
  - Titre : le tag, sinon le nom du fichier sans son extension.
  - Un retour à la ligne ou une tabulation dans un tag devient une espace.
- **Chemins** : relatifs au dossier du fichier de la liste (`..\Album\01.flac`) par
  défaut, ou complets, au choix. Un morceau sur un autre disque ou un autre partage
  reste complet. Séparateur `\` par défaut, ou `/` (pour un téléphone), au choix.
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
  artiste. Un morceau présent est préféré à un fichier disparu.
- Ses favoris continuent d'aller aux favoris (KAN-32), depuis l'archive aussi.
- Ses listes par règle (`ruleLists`) attendent KAN-57.
