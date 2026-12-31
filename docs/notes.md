# Notes : les étoiles dans les fichiers

Kanade garde favoris et notes dans son index (KAN-32). Avec KAN-49, il reprend au scan
la note qu'un fichier tient déjà, écrite par Windows, MusicBee, foobar2000 ou un autre
lecteur, et il écrit sur demande ses propres notes dans les fichiers, comme ces
programmes les lisent. Ce document fixe les échelles, par format et par programme. Le
code est dans `src-tauri/src/library/rating.rs`, le seul fichier qui les connaît. Ses
tests sont dans `rating/tests.rs` ; ceux de `track`, `tag_write`, `cover_write`, `scan`
et `tag_changes` les vérifient sur de vrais fichiers.

Une note va de 1 à 5 étoiles ; aucune note vaut 0 dans l'index.

## Où chaque programme l'écrit

| Bloc de tags | Champ | Échelle | Écrit par |
| --- | --- | --- | --- |
| ID3v2 (MP3, WAV, AIFF, AAC) | `POPM` de `Windows Media Player 9 Series` | 1, 64, 128, 196, 255 | Windows (Explorateur, Lecteur Windows Media), MusicBee, MediaMonkey, foobar2000 |
| ID3v2 | `POPM` de `users@musicbrainz.org` | 51 par étoile | MusicBrainz Picard |
| ID3v2 | `POPM` d'une autre adresse | comme Windows | les autres lecteurs |
| ID3v2 | `TXXX` `FMPS_Rating` | 0.0 à 1.0 | Strawberry, Clementine, Amarok |
| ID3v2 | `TXXX` `RATING` | lue d'après sa valeur | divers |
| Vorbis (FLAC, Ogg, Opus) | `RATING`, `RATING:adresse` | 1 à 5 ou sur 100 | foobar2000 (1 à 5), MusicBee et MediaMonkey (sur 100) |
| Vorbis | `FMPS_RATING` | 0.0 à 1.0 | Strawberry, Clementine, Amarok, Quod Libet |
| MP4 (M4A) | atome `rate` | sur 100 | MusicBee, MediaMonkey |
| APE (APE, WavPack, Musepack, parfois MP3) | `Rating` | 1 à 5 ou sur 100 | MusicBee, MediaMonkey, foobar2000 |
| ASF (WMA) | `WM/SharedUserRating` | 1, 25, 50, 75, 99 | Windows (Lecteur Windows Media, Explorateur) |

ID3v1, RIFF INFO et les chunks texte de l'AIFF n'ont pas de note.

## Lire une note

**Dans un bloc**, la première note lisible l'emporte, dans cet ordre :

- ID3v2 : le `POPM` de Windows, puis les autres `POPM` dans l'ordre du fichier, puis
  `TXXX` `FMPS_Rating`, puis `TXXX` `RATING` ;
- Vorbis : `RATING`, puis `RATING:adresse`, puis `FMPS_RATING` ;
- MP4 : l'atome `rate`, en texte ou en entier ;
- APE : l'élément `Rating` ;
- ASF : `WM/SharedUserRating`, en nombre ou en texte (KAN-100). Kanade la lit
  seulement : il n'écrit pas les tags d'un WMA.

**Entre les blocs**, le bloc principal d'abord : MP3 (ID3v2 puis APE), FLAC (Vorbis puis
ID3v2), APE et Musepack (APE puis ID3v2), WavPack (APE), WAV, AIFF et AAC (ID3v2), Ogg,
Opus et Speex (Vorbis), MP4 (`ilst`).

**Les échelles** :

- `POPM`, de 0 à 255. 0 n'est pas une note : la trame ne tient qu'un compteur
  d'écoutes. Ensuite les plages de Windows : 1–31 → 1 étoile, 32–95 → 2, 96–159 → 3,
  160–223 → 4, 224–255 → 5. Une demi-étoile est ainsi arrondie au-dessus (MediaMonkey
  écrit 1½ en 54, lu 2). Picard : la valeur divisée par 51, arrondie au-dessus.
- Texte (`RATING`, `rate`, `Rating`), d'après sa valeur :
  - un entier de 1 à 5 : des étoiles ; de 6 à 100 : sur 100, 20 par étoile ; de 101 à
    255 : une valeur de `POPM` écrite en texte, lue comme Windows ;
  - un nombre à virgule (point ou virgule) : jusqu'à 1, une fraction ; jusqu'à 5, des
    étoiles (`4.5`) ; jusqu'à 100, sur 100 ;
  - 0, un nombre négatif, au-delà ou ce qui n'est pas un nombre : pas de note.
- FMPS : une fraction de 0.0 à 1.0, multipliée par 5.
- `WM/SharedUserRating`, de 0 à 99 : 0 n'est pas une note. Ensuite, autour des valeurs
  du Lecteur Windows Media : 1–12 → 1 étoile, 13–37 → 2, 38–62 → 3, 63–86 → 4,
  87–100 → 5 ; au-delà, pas de note.
- Une demi-étoile s'arrondit au-dessus (4,5 → 5 ; 50 sur 100 → 3), une étoile au moins.

## La reprendre au scan

- Un nouveau morceau prend la note de son fichier.
- Un morceau relu (fichier changé, ou `READ_VERSION` monté) prend celle de son fichier
  seulement s'il n'a pas de note dans Kanade, et si elle a changé depuis la dernière
  lecture : une note retirée dans Kanade ne revient pas au scan suivant.
- **Une note déjà dans Kanade n'est jamais remplacée par celle du fichier.**
- La note lue est gardée dans `details` (`rating`) de l'index.

## L'écrire

« Écrire les notes dans les fichiers… » du menu d'un morceau ou d'une sélection, d'un
album, d'un artiste, d'une liste ; « Écrire toutes les notes dans les fichiers… » de
Réglages › Favoris, notes et écoutes.

- Seuls les morceaux notés dans Kanade : un morceau sans note garde son fichier tel quel.
- Par le chemin sûr de l'écriture des tags (KAN-7) : copie vérifiée, puis renommage,
  journal et « Annuler ». Mêmes refus : lecture seule, seulement sur OneDrive, WMA,
  fichier changé depuis la lecture, ouvert par un autre programme.
- **Chaque note déjà là est réécrite dans son échelle** :
  - un `POPM` selon son adresse (Windows 1/64/128/196/255, Picard 51 par étoile), son
    compteur d'écoutes gardé ;
  - `FMPS` en fraction (`0.8`) ;
  - un texte en étoiles reste en étoiles, une fraction reste une fraction ; sur 100, ou
    une valeur de `POPM` en texte, devient sur 100 (un `1` ou un `64` se reliraient
    dans une autre échelle).
- **Un bloc principal sans note** en reçoit une :
  - MP3, WAV, AIFF, AAC : un `POPM` de Windows (1, 64, 128, 196, 255) ;
  - FLAC, Ogg, Opus : `RATING` sur 100 (20, 40, 60, 80, 100) ;
  - MP4 : l'atome `rate` en texte, sur 100 ;
  - APE, WavPack, Musepack : `Rating` sur 100.

  Les autres blocs ne reçoivent pas de nouvelle note ; les leurs sont mises à jour.
- **Annuler** remet la note d'avant, à l'étoile près : une demi-étoile revient arrondie,
  dans l'échelle du champ. Un fichier qui n'avait pas de note la perd : le `POPM` repasse
  à 0, et part s'il n'a pas de compteur ; un champ texte est retiré.

## Les tags et les pochettes gardent les notes

La vue générique de lofty arrondit les notes à ses propres pas, lit un `POPM` de note 0
comme une étoile et perd un `RATING=5` de Vorbis en réécrivant le bloc. Kanade lit donc
les notes de chaque bloc lui-même. Avant que lofty réécrive un bloc, il les met de côté,
puis les remet telles quelles ou avec les étoiles écrites.

Les écritures de tags (KAN-7) et de pochettes (KAN-33) gardent ainsi chaque note octet
pour octet. Avant KAN-49, elles changeaient une demi-étoile, faisaient d'un compteur
d'écoutes une étoile, et refusaient un FLAC noté `RATING=5`. Leur vérification compare
aussi les étoiles avant et après.
