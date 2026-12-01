# Paroles : où les trouver et comment les lire

Kanade montre les paroles d'un morceau (KAN-37) ; Ongaku les montre sur le téléphone
(ONG-29). Ce document fixe les règles communes : des paroles préparées sur le PC
s'affichent pareil sur le téléphone. Le code est dans `src-tauri/src/library/lyrics.rs`
(trouver, borner, décoder) et `src/lib/lyrics.ts` (le format LRC), chaque règle avec son
test.

## Où sont les paroles

- **Un fichier `.lrc` à côté du morceau**, même nom, extension `.lrc` :
  `01 Aube.flac` → `01 Aube.lrc`. Seule la dernière extension change
  (`a.b.mp3` → `a.b.lrc`). Sous Windows, la casse ne compte pas (`01 Aube.LRC`).
- **Sinon, les paroles des tags** : le bloc principal du fichier (celui où Kanade lit le
  titre), `LYRICS` en Vorbis Comments et en APE, `USLT` en ID3v2, `©lyr` en MP4. Les
  paroles synchronisées d'ID3v2 (`SYLT`) ne sont pas lues.
- **Le `.lrc` d'abord** : c'est celui qu'on prépare à la main. Quand les deux existent,
  Kanade montre le `.lrc` et laisse choisir les tags.
- Un fichier seulement en ligne (OneDrive…) n'est pas lu : le lire le téléchargerait.
  Kanade le dit.

## Bornes

Un `.lrc` et un tag viennent de n'importe où.

- **512 Ko au plus**, pour le fichier comme pour le texte d'un tag. Au-delà, ce ne sont
  plus des paroles : rien n'est lu, et Kanade dit pourquoi.
- Le texte est affiché comme du texte, jamais interprété (pas de HTML).

## Encodage d'un `.lrc`

Beaucoup de vieux fichiers ne sont pas en UTF-8. Dans l'ordre :

1. une marque d'ordre des octets : UTF-8, UTF-16 (petit- ou gros-boutiste) ;
2. de l'UTF-16 sans marque : un octet nul un octet sur deux, du même côté ;
3. de l'UTF-8 valide ;
4. sinon, l'encodage que devine le détecteur de Firefox (`chardetng`) : Windows-1252
   (Europe de l'Ouest), Shift-JIS (japonais), GBK, Big5, EUC-KR, Windows-1251…

Un octet qui ne se décode pas devient `�`, jamais une erreur. Kanade dit l'encodage
quand ce n'est pas de l'UTF-8 (« Lu en Shift-JIS (japonais). »). Ongaku ne lit encore
que l'UTF-8 : à reprendre.

Les tags ont leur propre encodage, que la bibliothèque de lecture des tags connaît.

## Le format LRC

- **Une ligne horodatée** : `[mm:ss.xx]texte`. Les minutes ont 1 à 3 chiffres, les
  secondes 1 ou 2, la fraction 1 à 3 chiffres après un point ou deux-points :
  `[01:23.45]`, `[1:23]`, `[01:23:45]`. `.5` vaut 500 ms, `.45` 450 ms, `.456` 456 ms.
- **Plusieurs heures sur une ligne** (`[00:10.00][00:50.00]Refrain`) : la ligne est
  chantée à chacune.
- **Décalage** : `[offset:+500]`, en millisecondes. Positif, les paroles arrivent plus
  tôt. Une ligne n'est jamais avant 0.
- **Balises sur le fichier** (`[ar:…]`, `[ti:…]`, `[al:…]`, `[by:…]`, `[length:…]`) :
  ignorées.
- **Heures des mots** (LRC enrichi, `<00:12.34>`) : retirées du texte.
- **Dès qu'une ligne a une heure**, les paroles sont synchronisées : les lignes sans
  heure, ou à l'heure mal écrite (`[xx:12]`), sont ignorées sans erreur. Les lignes sont
  remises dans l'ordre des heures ; deux lignes à la même heure gardent leur ordre.
- **Une ligne horodatée vide** est une pause dans le chant : elle est gardée (Kanade
  montre ♪).
- **Sans aucune heure**, ce sont des paroles simples, ligne à ligne. Kanade garde un
  blanc entre deux couplets (plusieurs blancs n'en font qu'un, aucun au début ni à la
  fin) ; Ongaku retire les blancs.
- Rien de lisible (que des blancs ou des balises) : pas de paroles.

## Suivre la lecture

- **La ligne chantée** est la dernière dont l'heure est passée ; avant la première,
  aucune.
- Un clic (un toucher) sur une ligne y amène la lecture.
- Kanade garde la ligne chantée au milieu du panneau, sauf pendant 4 secondes après que
  l'utilisateur a fait défiler les paroles lui-même.

## Le `.lrc` suit son morceau

- **Ranger** (KAN-29) : le `.lrc` du même nom est renommé avec son morceau.
- **Envoyer vers un dossier** (KAN-34) : il est copié à côté du morceau envoyé, sous son
  nouveau nom (`01 - Aube.flac` → `01 - Aube.lrc`), là où Ongaku le cherche. Jamais par
  dessus un autre fichier : un `.lrc` déjà là et identique est laissé, un autre est
  signalé.
