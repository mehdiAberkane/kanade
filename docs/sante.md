# Santé de la bibliothèque : les règles

La page « Santé » de Kanade (KAN-28) montre ce qui ne va pas dans la collection. Ce
document fixe ses règles de détection, pour qu'Ongaku les reprenne (ONG-59) et que les
deux apps disent la même chose de la même collection. Le code est dans
`src/lib/health.ts`, et chaque règle y a son test (`src/lib/health.test.ts`).

## Principes

- **Rien sans un geste** : l'écran montre, explique et propose ; il ne modifie aucun
  fichier lui-même. Un signalement des tags se corrige dans l'édition des tags (KAN-54,
  voir « Corriger » plus bas) : rien n'est écrit avant « Enregistrer ». Un fichier
  illisible peut partir à la corbeille de Windows, après une confirmation (KAN-102, voir
  « Fichiers illisibles »).
- **Rien n'est relu** : tout vient de l'index, sauf la présence d'une image de pochette
  dans un dossier, que seul le disque connaît (Rust, `tracks_without_folder_cover`). Ce
  que la liste n'a pas (la pochette des tags, les blocs de tags, l'extension, le total de
  pistes, les noms selon le modèle) vient aussi de l'index, par `health_details` (KAN-47).
- **Morceaux pris en compte** : ceux présents. Un fichier disparu n'est jamais signalé ;
  un illisible n'est signalé qu'en « Fichiers illisibles ». Un fichier dont le son se lit
  mais pas les tags, même en passant ce qui est abîmé, est présent : il est signalé en
  « Tags illisibles » (KAN-97).
- **Même nom** : deux textes sont le même nom quand ils sont égaux sans casse, sans
  accents, sans espaces ni signes (« AC/DC », « Ac-Dc » et « acdc »). Un nom fait
  seulement de signes (« !!! ») n'est comparé à rien.
- **Plusieurs noms** (KAN-59, `docs/artistes-genres.md`) : dans « AC/DC; Zoé », chaque
  artiste et chaque genre est contrôlé à part. Corriger en remplace un, les autres restent.
- **Valeur proposée** : la plus fréquente ; à égalité, celle rencontrée en premier.
- **Album** : celui de Kanade (titre et artiste de l'album, sans casse ni accents ; une
  année différente donne un autre album, voir `src/lib/albums.ts`). Les contrôles
  « dans un dossier » prennent les pistes d'un même dossier dont l'album est le même nom.

## Les contrôles, du plus grave au plus bénin

| Gravité | Contrôle | Règle |
|---|---|---|
| Grave | Fichiers illisibles | Le dernier scan n'a pas pu lire le fichier. Chacun dit pourquoi (voir « Fichiers illisibles »). |
| Grave | Durée nulle | Lu, mais durée absente ou égale à 0. |
| À corriger | Pistes en double | Dans un album, deux pistes du même disque portent le même numéro. |
| À corriger | Pistes manquantes | Dans un album, des numéros manquent entre 1 et la plus haute piste d'un disque. Ignoré au-delà de 98 numéros manquants (la numérotation veut dire autre chose). |
| À corriger | Album écrit de plusieurs façons | Dans un dossier, les pistes du même album l'écrivent de plusieurs façons. |
| À corriger | Années différentes dans un album | Dans un dossier, les pistes du même album donnent plusieurs années (les pistes sans année ne comptent pas). |
| À corriger | Artiste de l'album absent ou différent | Dans un dossier, les pistes du même album ont plusieurs artistes de l'album, ou une partie n'en a pas. |
| À corriger | Sans titre | Pas de tag titre (Kanade montre le nom du fichier). |
| À corriger | Sans artiste | Pas d'artiste, ou seulement des espaces. |
| À corriger | Sans album | Pas d'album, ou seulement des espaces. |
| À corriger | Sans numéro de piste | Dans un album, sans numéro. |
| À corriger | Artistes écrits de plusieurs façons | Parmi les artistes et artistes de l'album, le même nom écrit de plusieurs façons ; une différence d'espaces seule relève du contrôle suivant. |
| À corriger | Espaces en trop dans un artiste | Un espace au début, à la fin, ou plusieurs à la suite. |
| À corriger | Genres en chiffres | Un genre fait d'un numéro, avec ou sans parenthèses : « (17) », « 17 ». Le nom proposé vient de la table d'ID3v1 et de Winamp (192 genres, de 0 « Blues » à 191 « Psybient ») ; au-delà, « un numéro inconnu ». |
| À corriger | Genres écrits de plusieurs façons | Le même genre écrit de plusieurs façons (les genres en chiffres à part). |
| À corriger | Albums sans pochette | Aucune piste de l'album n'a d'image dans ses tags, et son dossier n'a pas de `cover`, `folder`, `front` ou `albumart` en `.jpg`, `.jpeg`, `.png` ou `.webp`. |
| À corriger | Pochettes différentes dans un album | Les pistes de l'album qui ont une image dans leurs tags n'ont pas toutes la même (voir « Pochettes »). Fautives : celles dont l'image n'est pas la plus fréquente. |
| À corriger | Tags illisibles | Le son se lit, mais pas les tags, même en laissant de côté ce qui est abîmé (une date mal écrite) : le fichier n'a que ses propriétés. |
| À corriger | Extension trompeuse | Le contenu du fichier n'est pas le format que dit son extension (un FLAC nommé `.mp3`). |
| À corriger | Tags ID3v1 seulement | Le seul bloc de tags du fichier est un ID3v1. |
| À corriger | Blocs de tags qui se contredisent | Deux blocs de tags du fichier donnent un titre, un artiste, un album, une année ou un numéro différents, à la casse et aux espaces près ; un ID3v1, qui garde 30 caractères, s'accorde avec une valeur plus longue qu'il commence. |
| À corriger | Caractères cassés | Un titre, un artiste, un artiste de l'album, un album, un genre ou un compositeur qui, écrit en octets Windows-1252 puis lu en UTF-8, donne un autre texte (de l'UTF-8 lu comme du Windows-1252 : « Ã© » pour « é ») ; cette lecture est proposée. Ou un caractère de remplacement « � ». |
| À voir | Non joués par le lecteur intégré | Propre à Kanade : les morceaux présents d'un format que son lecteur intégré ne décode pas (WMA, APE, WavPack, Musepack…), un signalement par format. « Voir dans la liste » ouvre la page Musique filtrée sur ce format. Aucun fichier n'est fautif. |
| À voir | Formats mélangés dans un album | Plusieurs formats dans un album. |
| À voir | Total de pistes différent | Sur un disque d'un album, le total de pistes que donnent les tags (le plus fréquent) n'est pas le nombre de ses fichiers présents ou illisibles. |
| À voir | Débit bas | MP3, MP4 ou AAC sous 128 kb/s, Ogg Vorbis sous 112, Opus sous 64. Les formats sans perte ne sont pas concernés. |
| À voir | Version avec perte en trop | Un morceau avec perte dont un doublon probable (règle 3 des doublons) est sans perte. |
| À voir | Sans année | Dans un album, sans année. |
| À voir | Sans genre | Pas de genre, ou seulement des espaces. |
| À voir | Genres très rares | Parmi au moins 200 morceaux avec un genre : un genre porté par un ou deux morceaux, qui n'est ni un numéro ni une autre écriture d'un genre plus fréquent. |
| À voir | Pochettes trop petites | Une image des tags de moins de 300 px sur son petit côté. |
| À voir | Pochettes trop lourdes | Une image des tags de plus de 1 Mo (1 048 576 octets). |
| À voir | Pochettes non carrées | Une image des tags dont les côtés diffèrent de plus de 2 % du plus grand. |
| À voir | Noms qui ne suivent pas le modèle | Le chemin que donnerait « Ranger le fichier… » avec le modèle du dernier rangement n'est pas celui du fichier (la casse compte, comme pour le rangement). Avant un premier rangement, rien n'est signalé. |

## Fichiers illisibles

La raison (KAN-102, `src-tauri/src/library/unreadable.rs`) ne vient pas du message du
lecteur de tags, qui dit la même chose d'un fichier vide, de zéros et d'un FLAC coupé.
Elle vient du refus de Windows, ou des premiers octets du fichier et de la taille qu'il
annonce. La première qui convient :

| Raison dite | Quand | Corbeille |
|---|---|---|
| Ouvert par un autre programme | Windows refuse : partage ou verrou (erreurs 32 et 33). | Non |
| Windows refuse de le lire | Accès refusé. | Non |
| Windows n'arrive pas à l'ouvrir | Autre erreur de Windows : disque, réseau. | Non |
| Trop gros pour un morceau | Plus de 4 Go : pas regardé. | Non |
| Fichier vide | 0 octet. | Oui |
| Fichier tronqué : la fin manque | Il commence comme de la musique, et sa fin manque : un WAV ou un AIFF plus court que la taille qu'il annonce ; un MP4 dont un bloc dépasse la fin ; un tag ID3v2 plus long que le fichier ; un FLAC, un Ogg ou un WMA dont la lecture a rencontré la fin. | Oui |
| Pas du son : une page web | Ses 1 024 premiers octets sont du texte, avec `<html` ou `<!doctype html`. | Oui |
| Pas du son : du texte | Ses 1 024 premiers octets sont du texte en UTF-8. | Oui |
| Contenu abîmé, ou qui n'est pas du son | Le reste. | Oui |

- Un fichier marqué illisible par une version plus ancienne n'a pas de raison : le scan
  suivant le relit une fois pour la dire.
- **Corbeille** : celle des doublons (plus bas), avec la même annulation. Un fichier part
  seulement s'il est encore illisible pour une raison qui tient à lui, sous une
  bibliothèque, et tel que Kanade l'a lu. Un à la fois, après une confirmation : un autre
  lecteur y arrive peut-être. Son favori, sa note et ses listes lui restent, et
  reviennent avec lui.

## Pochettes

L'image regardée est celle que Kanade montre : dans les tags, la couverture avant, sinon
la première image. Sa taille vient de l'en-tête de l'image ; une taille qui ne se lit pas
n'est ni petite ni non carrée. Deux images sont les mêmes quand leurs octets ont la même
empreinte (FNV-1a). Les contrôles de pochettes se font album par album ; les morceaux
sans album ne sont pas regroupés. Ces contrôles ne baissent pas le score, sauf des
pochettes différentes dans un album.

## Score

Le pourcentage des morceaux (présents ou illisibles) qui ne sont fautifs dans aucun
contrôle grave ou à corriger. Les contrôles « à voir » et les signalements ignorés ne
comptent pas.

Un morceau est **fautif** quand c'est son tag qui s'écarte : celui dont l'album, l'année
ou l'artiste de l'album n'est pas la valeur la plus fréquente, celui qui porte le numéro
en double, l'écriture minoritaire d'un nom. Une piste manquante ne rend fautif aucun des
fichiers présents.

## Ignorer

Un signalement ignoré est gardé dans la base sous la forme `contrôle|clé`, la clé
désignant un morceau (`track:12`), un album (`album:…`), un album dans un dossier
(`folder:…`), un artiste (`artist:…`), un genre (`genre:…`) ou un format (`format:…`). Il
ne revient pas, et peut être montré de nouveau puis remis.

## Corriger

Un signalement des tags ouvre l'édition groupée des tags (KAN-7) sur ses morceaux
présents (`src/lib/healthFix.ts`, KAN-54). La valeur proposée est déjà dans le formulaire,
dans le champ fautif de chaque morceau ; ceux qui l'ont déjà ne changent pas.

| Contrôle | Ce qui est rempli |
| --- | --- |
| Album écrit de plusieurs façons | L'album proposé, dans chaque piste du dossier. |
| Années différentes dans un album | L'année proposée. |
| Artiste de l'album absent ou différent | L'artiste de l'album proposé. |
| Genres en chiffres, Genres écrits de plusieurs façons | Le genre proposé, à la place de celui en cause. |
| Artistes écrits de plusieurs façons | Le nom proposé, dans l'artiste ou l'artiste de l'album de chaque morceau où c'est le même nom. |
| Espaces en trop dans un artiste | Le nom sans espaces en trop, là où il a ce nom. |
| Caractères cassés | La lecture proposée de chaque titre, artiste, artiste de l'album, album et genre (le compositeur ne s'édite pas). |
| Pistes en double, Pistes manquantes, Sans titre, Sans artiste, Sans album, Sans numéro de piste, Sans année, Sans genre, Genres très rares | Rien : l'éditeur s'ouvre sur les morceaux, la valeur se tape. |

Les autres contrôles (fichiers, pochettes, noms de fichiers) ne passent pas par les tags.
Chez Kanade, « Pochettes trop lourdes » propose « Alléger… » (KAN-58) : la fenêtre
« Alléger les pochettes » s'ouvre sur les morceaux du signalement, ou de toute la liste,
et dit la place gagnée avant d'écrire.
Quand une liste a plusieurs signalements, « Corriger les N signalements » les ouvre tous
ensemble, chaque morceau avec sa valeur. Rien n'est écrit avant « Enregistrer », et la
page relit la liste après l'écriture.

## Doublons

Les morceaux présents plusieurs fois (KAN-9, page « Doublons » ; ONG-59 chez Ongaku), du
plus sûr au plus douteux. Seuls les morceaux présents comptent.

1. **Fichiers identiques** : les mêmes octets. Kanade compare d'abord les tailles, puis
   une empreinte du fichier entier, seulement pour les fichiers de même taille et de même
   format. Un fichier seulement en ligne (OneDrive) n'est pas lu.
2. **Même son, tags différents** : la même empreinte du son (les 10 premières secondes
   décodées, KAN-41), des tags ou une pochette différents. Un groupe dont tous les
   fichiers ont les mêmes octets est dit identique. Les formats sans empreinte (WMA,
   APE, WavPack…) ne passent que par le premier niveau.
3. **Probablement le même morceau** : même titre et même artiste (le premier s'il y en a
   plusieurs ; à défaut, l'artiste de l'album), une fois normalisés (sans casse, sans accents, sans ponctuation), et des
   durées à 2 secondes près de la plus courte du groupe.
   - Les mots entre parenthèses restent : « So What (Live) » n'est pas « So What ».
   - Ne comptent pas : un morceau sans tag de titre, sans artiste ou sans durée, et un
     titre générique fait d'un numéro (« Piste 5 », « Track 05 », « 12 »).
   - Un morceau déjà dans un groupe des niveaux 1 ou 2 n'est pas regroupé de nouveau.
   - Ce niveau n'est jamais présenté comme certain : à écouter avant de choisir.

Le morceau **proposé** à garder, critère après critère, le premier qui les départage :
sans perte avant avec perte, puis le débit le plus haut, puis les tags les plus complets
(artiste, album, année, numéro, genre), puis le fichier rangé dans le dossier de son
album (le nom du dossier contient celui de l'album) ; sinon le premier trouvé.

**« Ce ne sont pas des doublons »** : le groupe est gardé avec les signalements ignorés,
sous la forme `doublons|12,40` (ses identifiants, triés). Un groupe qui gagne ou perd un
morceau est un autre groupe.

**Corbeille** : rien n'est coché d'avance. Un fichier part à la corbeille de Windows,
jamais supprimé, seulement s'il est sous une bibliothèque et tel que Kanade l'a lu
(taille et date). Son favori, sa note et ses listes passent sur le morceau gardé. Il
n'est plus listé, ni compté comme introuvable. La dernière mise à la corbeille
s'annule : les fichiers reviennent à leur place, et leurs morceaux avec, mêmes
identifiants (leurs favoris et leurs listes restent au morceau gardé ; un fichier
illisible, qui n'en a pas, retrouve les siens).
