# Plusieurs artistes, plusieurs genres

Un morceau peut avoir plusieurs artistes, plusieurs artistes de l'album ou plusieurs
genres (KAN-59). Ce document dit comment Kanade et Ongaku les lisent et les rangent : les
règles sont communes, les garder pareilles. Chez Kanade, le code est dans
`src-tauri/src/library/names.rs` (la lecture et ce que l'index garde), `src/lib/names.ts`
(les noms d'un tag) et `src/lib/featuring.ts` (les invités), chaque règle avec son test.

## Les noms d'un tag

Dans cet ordre :

1. **Chaque valeur du tag compte.** Un fichier peut en tenir plusieurs : séparées par un
   caractère nul dans un ID3v2, plusieurs champs `ARTIST` ou `GENRE` dans un FLAC ou un
   Ogg, plusieurs valeurs dans un MP4, un APE ou un WMA. Le genre ID3v2 « (24)Anime » en
   donne deux.
2. **Chaque valeur est coupée aux « ; »** : « Rock; Pop » est Rock, puis Pop ; « Sum 41;
   Nelly; Ja Rule » est trois artistes. Les espaces autour sont retirées, les morceaux
   vides aussi : « Persona 4 Animation; » est le seul « Persona 4 Animation ».
3. **Chaque nom une fois**, sans casse ni accents : « Électro; electro » est Électro, dans
   l'écriture rencontrée en premier.
4. **Rien d'autre ne coupe** : ni « , », ni « & », ni « / », ni « et », car des noms en
   contiennent (« Earth, Wind & Fire », « Simon & Garfunkel », « AC/DC »).

Puis, pour les artistes seulement :

5. **Les invités** : dans chaque nom, « A feat. B » donne A, puis l'invité B, quand le
   réglage « ranger les invités » est activé. Seuls « feat », « ft » et « featuring »
   coupent (ONG-21). « A feat. B; C » est donc A, B et C ; « A; B feat. C » aussi.

## Où va le morceau

- **Artistes** : le morceau est sous chacun de ses artistes, invités compris. Le premier
  est celui où « Aller à l'artiste » mène.
- **Albums** : plusieurs artistes de l'album font un seul album. Il se reconnaît à son
  titre, à son premier artiste et à son année : « Camille; Zoé » et « Camille » sont le
  même album, « Zoé; Camille » un autre. Il est rangé sous chacun de ses artistes (sans
  leurs invités), et son nom les montre tous.
  - Sans artiste de l'album : le premier artiste de chaque piste, sans son invité. Le même
    partout : l'album est à lui. Sinon : « Artistes divers ».
  - Sans album : dans le « Sans album » de son premier artiste.
- **Genres** : le morceau est sous chacun de ses genres, et répond au filtre de chacun.
- **Statistiques** : un morceau compte dans chacun de ses genres, et pour chacun de ses
  artistes. La somme des genres peut donc dépasser le nombre de morceaux. « Autres
  genres » ne compte un morceau qu'une fois.
- **Listes par règle** : `genre` et `artist` sont un des noms du tag, ou le tag entier
  (`docs/listes.md`).
- **Mix** : le premier artiste, et chaque genre (`docs/mix.md`).
- **Santé** : chaque nom est contrôlé à part, et corrigé à sa place, les autres gardés
  (`docs/sante.md`).

## Un seul nom

Certaines choses ne prennent qu'un nom, pour désigner le morceau de la même façon d'une
version à l'autre et d'un programme à l'autre :

- **Le premier nom** : les doublons probables, l'album cherché sur MusicBrainz, et un
  morceau cherché par ses tags quand l'artiste entier n'en trouve aucun (favoris et notes
  importés, listes importées).
- **La première valeur du tag, telle quelle** : le nom des dossiers et des fichiers rangés
  ou envoyés, les fichiers d'échange (favoris et notes, listes M3U8, sauvegarde), un
  fichier déplacé reconnu par ses tags, l'historique des écoutes et ce qui part à
  ListenBrainz. Pour un tag d'un seul texte (« Sum 41; Nelly »), c'est donc ce texte
  entier.

## Chez Kanade

- **L'index** : la première valeur reste dans `tracks`, les suivantes dans la table liée
  `track_names` (étape 27), dans l'ordre du fichier ; 32 au plus par tag, chacune coupée à
  1 024 caractères. Les fichiers déjà là sont relus une fois (`READ_VERSION` 6).
- **La liste, les règles, le lecteur** reçoivent les valeurs jointes par « ; » : couper ce
  texte redonne tous les noms, quelle que soit la façon dont le fichier les tient.
- **Écrire** : l'éditeur montre « Camille; Zoé ». Un champ laissé tel quel ne change rien
  au fichier. Un texte tapé est réécrit en valeurs séparées si le fichier en avait
  plusieurs, en un seul texte sinon : Kanade le lit pareil, et les programmes qui ne
  lisent qu'une valeur montrent tout. L'annulation remet les valeurs d'avant, séparées.
- **Pas lu** : le champ `ARTISTS` de Picard, qui répète l'artiste en liste à côté de
  `ARTIST`.
