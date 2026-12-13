# Volume égalisé : les règles de ReplayGain

Kanade analyse le volume des morceaux et l'écrit dans leurs tags ReplayGain (KAN-35),
puis l'applique dans son lecteur intégré (KAN-63). Ongaku prévoit de les appliquer aussi
(ONG-27) : des fichiers analysés une fois sur le PC sonnent pareil sur le téléphone. Ce
document fixe les règles communes. Le code est dans `src-tauri/src/library/loudness.rs`
(l'analyse) et `src-tauri/src/audio/gain.rs` (la lecture), chaque règle avec son test.

## Ce que Kanade écrit

- **Norme** : ReplayGain 2.0. Le volume perçu est mesuré selon EBU R 128 ; le gain est
  ce qui le ramène à **−18 LUFS**. Le pic est le plus grand échantillon, sur une échelle
  où 1 est le maximum.
- **Tags** : `REPLAYGAIN_TRACK_GAIN`, `REPLAYGAIN_TRACK_PEAK`, `REPLAYGAIN_ALBUM_GAIN`,
  `REPLAYGAIN_ALBUM_PEAK`, dans le bloc de tags de chaque format (ID3v2 en `TXXX`,
  Vorbis Comments, APE, atomes `----` du MP4), comme les écrivent foobar2000 et rsgain.
- **Texte** : un gain s'écrit `-6.20 dB` (deux décimales, un point, jamais `-0.00`), un
  pic `0.988525` (six décimales).
- **Album** : mesuré en entier ; tous ses morceaux reçoivent le même gain et le même pic
  d'album. Un morceau sans album n'a que les tags du morceau.

## La lecture des tags

Un tag peut venir de n'importe quel programme. Une valeur qui ne se lit pas est absente,
jamais devinée.

- **Gain** : un nombre, avec ou sans signe, suivi ou non de `dB` (casse libre) ; une
  virgule vaut un point. Au-delà de ±99 dB, ou qui n'est pas un nombre fini : absent.
- **Pic** : un nombre strictement positif, au plus 10 (au-delà, il a été écrit sur une
  autre échelle, comme 32767) ; une virgule vaut un point.
- **Opus** : ses tags `R128_TRACK_GAIN` et `R128_ALBUM_GAIN` sont des entiers en 1/256
  de dB, par rapport à −23 LUFS : le gain ReplayGain vaut `R128 / 256 + 5` dB. Un tag
  `REPLAYGAIN_*` présent passe avant, chacun des deux gains pour lui-même. Le gain de
  l'en-tête du fichier (« output gain », RFC 7845) n'est pas un ReplayGain : il fait
  partie du son, donc il est toujours appliqué, même en mode *Désactivé*, et l'analyse
  mesure le son qui en sort.

## Le gain appliqué

Réglages : un mode, une préamplification et un gain pour les morceaux sans ReplayGain.

- **Modes** :
  - *Désactivé* : le son du fichier, tel quel ;
  - *Par morceau* : le gain du morceau, sinon celui de l'album ;
  - *Par album* : le gain de l'album, sinon celui du morceau ;
  - *Automatique* (le défaut) : par album quand le morceau joué juste avant ou juste
    après, dans l'ordre de lecture, est du même album ; par morceau sinon. Un album
    écouté dans l'ordre garde ainsi ses écarts voulus ; une liste variée ou l'aléatoire
    sur toute la bibliothèque met chaque morceau au même volume. Le même morceau
    répété n'est pas « du même album ».
  - *Même album* : même titre d'album et même artiste (celui de l'album, sinon celui du
    morceau), sans tenir compte de la casse ni des espaces autour.
- **Préamplification** : ajoutée au gain de chaque morceau qui a un ReplayGain. Entre −12
  et +12 dB, 0 dB par défaut.
- **Morceau sans ReplayGain** (aucun des deux gains) : son propre gain, entre −12 et
  +12 dB, **−6 dB** par défaut (proche du gain d'un morceau d'aujourd'hui, pour qu'un
  morceau pas encore analysé ne sonne pas beaucoup plus fort). Pas de préamplification.
- **Pas de saturation** : le gain ne dépasse jamais `−20 × log10(pic)`, pour que le pic
  reste au plus à 1. Le pic est celui du gain choisi (morceau ou album), sinon l'autre.
  Sans pic, rien n'est limité.
- **Borne** : jamais plus de +15 dB au total, pour qu'un tag mal écrit sans pic ne fasse
  pas exploser le son.
- **Facteur** : un gain de *g* dB multiplie les échantillons par `10^(g / 20)`, avant le
  volume du lecteur.

## Quand le gain est posé

- Chaque morceau reçoit son gain quand il est chargé, y compris le suivant, ajouté
  quelques secondes avant la fin du courant : l'enchaînement sans blanc reste.
- Un réglage changé s'entend tout de suite, sur le morceau en cours et sur le suivant
  déjà chargé. La file qui change (morceau ajouté, déplacé) ne change pas le gain du
  morceau en cours : son volume ne saute pas au milieu.
