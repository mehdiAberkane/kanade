# Interface : les échelles, et quel niveau pour quoi

Tout ce que l'interface mesure tient dans quelques valeurs, écrites une fois en tête
de `src/styles/base.css` (« The scales », KAN-195). Une règle prend l'une d'elles, par sa variable.
Les couleurs sont à part : elles viennent des palettes (`src/themes.css`).

## Les feuilles de style

Une par zone, dans `src/styles` (KAN-212), que `src/App.css` réunit : de deux règles de même
poids, la dernière gagne, donc leur ordre compte.

| Feuille | Ce qu'elle habille |
| --- | --- |
| `base.css` | le socle : échelles, ce qui flotte, contrôles, boutons, petites pièces, états, fond de la fenêtre |
| `settings.css` | Réglages |
| `tracks.css` | le tableau des morceaux |
| `music.css` | albums, artistes, genres, dossiers, recherche, en-tête d'une page |
| `pages.css` | premier lancement, bibliothèques, Santé, Statistiques, Listes, Doublons |
| `windows.css` | les fenêtres et les avis |
| `player.css` | le lecteur, sa file, l'égaliseur, la minuterie |
| `library.css`, `deck.css`, `modules.css`, `wall.css` | les dispositions |

Les palettes (`themes.css`) passent après elles, la Scène (`stage.css`) et le mini-lecteur
(`mini.css`) ont la leur. Une nouvelle feuille s'ajoute à `src/App.css` (un test).


`src/scale.test.ts` lit les feuilles de style et refuse une valeur hors échelle. Il garde la
liste de celles d'avant (`before`), avec leur nombre : elle ne fait que raccourcir. Ce qui a
une raison de garder sa valeur (le dessin d'une palette, la Scène, dont les tailles suivent
l'écran) est dans `own`.

## Texte

En `rem`, pour suivre la taille du texte d'Apparence.

| Variable | Taille | Pour |
| --- | --- | --- |
| `--type-small` | 12 px | une étiquette, un nombre à côté d'un nom, une touche du clavier |
| `--type-note` | 13 px | une seconde ligne (l'artiste sous un titre), une aide, un état |
| `--type-row` | 14 px | une ligne de liste ou de menu, un bouton, un champ |
| `--type-body` | 16 px | le texte de la page, le titre du morceau en cours |
| `--type-heading` | 20 px | le titre d'une section, d'une fenêtre |
| `--type-title` | 28 px | le titre de la page |
| `--type-page` | 40 px | au plus, le titre d'un album, d'un artiste, d'une liste : il descend jusqu'à 28 px quand la page est étroite ou basse (hors de la disposition classique) |

Six tailles, donc, et un titre qui cède la place (KAN-200). La Scène a les siennes, qui suivent
l'écran.

**Deux graisses** : 400, et 600 pour ce qui ressort. Les titres sont à 600 sans rien écrire.
**Pas d'italique** : les polices livrées n'en ont pas, il s'afficherait droit. Une valeur à part
(« plusieurs valeurs », « Artistes divers ») est en gris.

## Mots

Ce que disent les boutons et les erreurs (KAN-190).

- **« … »** : le bouton ou l'entrée de menu ouvre une fenêtre, une question ou un formulaire
  (« Renommer… », « Exporter en CSV… », « Voir les nouveautés… »). Rien de plus à faire une fois
  cliqué : pas de « … » (« Supprimer la liste », qui s'annule depuis son avis). Ni pour un menu,
  ni pour un panneau dont chaque choix s'applique aussitôt (« Filtres », « Colonnes »,
  « Exclusions »). `windows.test.tsx` lit le libellé de chaque bouton qui ouvre une fenêtre.
- **« Dossier »** est toujours un dossier du disque. Ce qui range des listes est un
  « groupe de listes » (`folder` dans le code).
- **Une erreur** dit ce qui s'est passé et quoi faire, jamais le numéro de Windows : tout message
  venu de Rust passe par `told` (`src/lib/windowsError.ts`). Les mots de Windows sont dans « Ce que
  dit Windows », repliés (`WindowsSays.tsx`), là où ils aident : une bibliothèque hors ligne, une
  base qui ne s'ouvre pas.

## Clavier et lecteur d'écran

KAN-191.

- **Le nom d'un bouton dit ce qu'il ouvre** : « Aller à l'album de « titre » » quand le texte est
  le titre du morceau, pas celui de l'album.
- **Une page qui s'ouvre prend le clavier sur son titre** (`usePageTitle`), sauf si elle l'a déjà
  mis ailleurs (un morceau montré) ou qu'on est en train d'écrire. Espace y lance la musique,
  Tab continue dans la page.
- **Un seul anneau sous le clavier** (KAN-203) : deux pixels de la couleur principale, à deux
  pixels du contrôle. Il vaut pour tout ce qui prend le focus, la ligne ou la pochette d'une
  liste comprise : un nouveau contrôle n'a rien à écrire, et `src/styles.test.ts` refuse une
  copie. Dans ce qui rogne (une liste, un menu, une colonne), il passe à l'intérieur : ajouter
  ce conteneur à la règle `--ring-offset`.
- **Une infobulle** (`title`) se montre aussi sous le clavier, après une demi-seconde
  (`FocusTips.tsx`) : rien à faire pour un nouveau bouton. Elle ne dit rien que le bouton
  montre déjà.
- **Une sélection de plusieurs morceaux est lue à voix haute** (`ChosenSaid`). Une ligne d'état
  qui change a `role="status"`, une erreur `role="alert"`, comme le texte d'un avis.
- **Une cible fait 24 px au moins** (`--space-5`), le cœur et les étoiles d'une ligne compris.
- **Ctrl+K mène partout** (KAN-214) : une page, un réglage, une action, un artiste, un album ou
  une liste, par quelques lettres. Une nouvelle action utile de partout s'y ajoute, avec sa
  touche si elle en a une.
- **Une touche se change** (KAN-216) : un texte, une infobulle ou un menu prend celle du moment
  (`hint` de `useKeys`), jamais une touche écrite en dur. Seules celles des listes sont fixes
  (flèches, Entrée seule, avec Ctrl ou Maj, Suppr, Ctrl+Espace, 0 à 5).
- **Ctrl+clic suit un nom** (KAN-217) : l'artiste ou l'album d'une ligne ouvre sa page. Un clic
  choisit toujours la ligne. Ctrl tenu, le nom sous la souris est souligné.
- **Le lecteur est toujours là** (KAN-183), morceau ou pas : sans morceau, il dit quoi faire et
  grise ce qui en demande un. Rien ne bouge sur la page quand la musique commence.
- **Dans sa barre, les boutons ne bougent jamais** (KAN-227) : à gauche, seulement ce qui change
  avec le morceau (pochette et textes) ; à droite, tous les boutons fixes. Un bouton qui ne sert
  pas est grisé, pas retiré.
- **Des morceaux se glissent** (KAN-184) d'une liste vers une liste de la médiathèque ou vers la
  file d'attente : leur nombre suit le pointeur, ce qui les prendrait est entouré, et un avis
  offre « Annuler ». Échap abandonne. Le menu d'un morceau fait la même chose au clavier.
- **Ctrl+Z annule le dernier geste** (KAN-215), où qu'il ait été fait, et un avis dit ce qui a
  été annulé ; Ctrl+Maj+Z le refait. Une seule pile pour la fenêtre : les listes, la file, les
  favoris et les notes, les tags, le rangement, la corbeille, les pochettes. « Annuler » d'un
  avis et les annulations des menus y prennent le leur. Un nouveau geste qui change quelque
  chose s'y met ; un travail qui dure en arrière-plan (l'analyse du volume), non : il serait
  annulé par surprise, des minutes plus tard.

## Fenêtre basse ou étroite

KAN-192. Les seuils suivent « Taille du texte » (`lowWindow`, `narrowWindow` d'`arrangement.ts`).

- **Basse** (moins de 760 px de haut) : les pages de la colonne de gauche sont une rangée
  d'icônes, et le titre de la page est plus petit. Les listes gardent la hauteur : à
  1 024 × 680, lecteur compris, six entrées de la médiathèque et neuf morceaux.
- **Étroite** (moins de 900 px de large) : la colonne est un rail d'icônes ; un de ses boutons
  ouvre la médiathèque à côté, par-dessus la page.
- **Au plus petit** : 720 × 480 (`tauri.conf.json`), moins que la moitié d'un écran de 1 920 px à
  125 %. Une nouvelle disposition se regarde à cette taille.
- Une largeur de colonne est en `rem`, avec une part de la fenêtre pour limite.

## Espaces

En `rem` aussi : tout suit « Taille du texte ». Plus deux choses vont ensemble, plus l'espace est
petit. Trois rythmes suffisent presque toujours :

- **dans un contrôle** : 8 px (`--space-2`), entre l'icône et le mot d'un bouton, entre une case et
  son texte ;
- **entre deux contrôles** : 12 px (`--space-3`), d'un bouton à l'autre, d'un champ à l'autre ;
- **entre deux sections** : 24 px (`--space-5`), d'une carte de réglages ou de statistiques à
  l'autre.

| Variable | Taille | Pour |
| --- | --- | --- |
| `--space-half` | 2 px | un titre et sa seconde ligne, les entrées serrées d'une liste |
| `--space-1` | 4 px | un nom de champ et son champ, un titre de colonne et la liste dessous |
| `--space-2` | 8 px | dans un contrôle ; les lignes d'une liste de choix |
| `--space-3` | 12 px | entre deux contrôles ; la marge intérieure d'une ligne, d'une carte dense |
| `--space-4` | 16 px | la marge intérieure d'un panneau, d'une carte |
| `--space-5` | 24 px | entre deux sections ; le retrait d'une liste à puces |
| `--space-6` | 32 px | le haut d'une page |

- Une règle prend une variable, jamais une valeur : `src/scale.test.ts` refuse les autres, et nomme
  les quelques dessins qui ont la leur.
- Une barre de boutons qui doit tenir dans peu de place (le lecteur, les barres du haut, la file)
  reste à 4 ou 8 px.

## Affichage compact

KAN-210. « Affichage compact » prend les mêmes échelles un cran plus bas (titres, espaces, hauteurs
de contrôle : le second `:root` de `base.css`), dans les cinq dispositions. Une nouvelle règle qui
prend ses variables se resserre donc seule, et n'écrit rien pour lui (`src/scale.test.ts`).

- Les lignes des listes ont leurs deux hauteurs dans `ROW_HEIGHTS` (`appearance.ts`).
- Une entrée de la médiathèque y tient sur une ligne de 28 px : son nom, puis combien de morceaux.
- Mesuré à 1 440 × 900, lecteur et « En cours » ouverts : 17 morceaux au lieu de 13, et 13 entrées
  de la médiathèque au lieu de 7.
- Jamais un contrôle de moins de 24 px.

## Coins

| Variable | Rayon | Pour |
| --- | --- | --- |
| `--round-small` | 4 px | une petite pochette, une étiquette, une case, l'entrée d'un menu |
| `--round` | 8 px | un contrôle, une carte, une pochette, un menu |
| `--round-panel` | 12 px | un panneau, une fenêtre, ce qui s'ouvre par un bouton |
| `--round-pill` | 999 px | un onglet, un filtre, la recherche |
| `--round-disc` | 50 % | un bouton rond |

- Jamais plus rond que ce qui le contient : chaque palette donne les coins de ses panneaux
  (`--frame-radius`), et le reste en découle (`min`).
- « Coins » d'Apparence agit sur tout : avec « Droits », les cinq variables valent zéro. Une
  règle prend donc une variable, jamais une valeur : `src/scale.test.ts` refuse les autres.
- Reste rond ce qui est un disque par nature (`50%` écrit tel quel) : un bouton radio, une
  couleur à choisir, la photo d'un artiste, le disque d'une palette.

## Cartes

Une seule carte, la classe `card`, pour tout bloc posé sur une page ou dans une fenêtre : une
section des réglages ou des statistiques, une bibliothèque, un contrôle de la Santé, un groupe
de doublons, un dossier, « rien à montrer »…

- Un fond un cran au-dessus du panneau (`--raised`), sans trait, les coins d'un contrôle. En
  disposition classique, où elle est posée sur la page elle-même, le fond d'un panneau.
- Un nouveau bloc prend `card` et sa propre classe, qui ne dit que sa marge et ce qu'il y a
  dedans : jamais un fond, un trait ou des coins à elle. Un test de `src/styles.test.ts` les
  compare dans chaque palette et chaque disposition.
- Pas de carte dans une carte : ce qui s'y range prend le fond de la souris (`--hover`), ou
  rien.

## Ombres

Une ombre dit qu'une chose est au-dessus d'une autre : rien de posé sur la page n'en a. Plus
profonde en thème sombre, où elle se voit moins.

| Variable | Pour |
| --- | --- |
| `--shadow-lifted` | une petite pochette, un bouton de lecture |
| `--shadow-menu` | un menu, un panneau ouvert par un bouton, un avis, une grande pochette |
| `--shadow-window` | une fenêtre |

## Durées

| Variable | Durée | Pour |
| --- | --- | --- |
| `--time-hover` | 120 ms | sous la souris, pressé |
| `--time-menu` | 180 ms | un menu qui s'ouvre |
| `--time-panel` | 240 ms | une fenêtre, un panneau, un avis |

Toujours avec `--ease`. « Réduire les animations » les arrête toutes.

## Niveaux

Ce qui passe devant quoi, dans la fenêtre entière.

| Variable | Pour |
| --- | --- |
| `--layer-behind` | un décor, derrière le texte de son bloc |
| `--layer-above` | ce qui passe devant ses voisins, dans un même bloc |
| `--layer-sticky` | ce qui reste en place quand le reste défile (l'en-tête d'un tableau) |
| `--layer-panel` | un panneau qu'une page ouvre sur elle-même (les filtres) |
| `--layer-over` | ce qui reste devant ce panneau |
| `--layer-player` | ce que le lecteur ouvre (la file d'attente, la minuterie) |
| `--layer-notice` | un avis |
| `--layer-window` | une fenêtre |
| `--layer-menu` | un menu, d'où qu'il s'ouvre |
| `--layer-drop` | le bandeau des fichiers qu'on dépose |
| `--layer-tip` | l'infobulle du clavier |
| `--layer-screen` | le voile d'une palette sur tout l'écran (Terminal) |

Jamais un nombre dans une règle (KAN-212). Un bloc qui garde ses niveaux pour lui, comme le mur,
le dit par `isolation: isolate`.

## Contrôles et fonds

- `--control` (32 px) : la hauteur d'un bouton, d'un champ, d'une liste déroulante.
  `--control-small` (28 px) : la même dans un endroit dense (une ligne, un outil d'une
  fenêtre).
- `--raised` : une carte posée sur un panneau. `--hover` : ce qui est sous la souris. Les deux
  valent pour chaque disposition.
- **La souris éclaircit** en thème sombre, et assombrit en clair : toujours par `--hover` (ou
  `--wash` sur un bouton), jamais par la couleur de la page (`--bg`).
- `--surface-overlay` : ce qui flotte (KAN-201), un menu, un panneau qu'un bouton ouvre, la file
  d'attente, un avis. En sombre, 10 % plus clair que les panneaux, pour s'en détacher là où une
  ombre ne suffit pas ; en clair, le blanc du panneau et son ombre. Une nouvelle chose qui
  flotte s'ajoute aux deux listes de « What floats » (`base.css`) : tout ce qu'elle contient,
  textes, boutons et cartes, suit son fond. Une fenêtre n'en est pas : son voile suffit.

## Petites pièces

Une classe chacune, la même sur toutes les pages (KAN-212, « Small pieces » en tête de
`base.css`). La place où elle est lui donne sa marge, jamais un autre aspect.

| Classe | Pour |
| --- | --- |
| `badge` | un mot à côté d'un nom, à savoir de lui (« Hors ligne », « Introuvable ») |
| `chip` | un choix fait, qu'un clic retire (un filtre, « Arrêt après ce morceau ») |
| `link-btn` | un bouton qui est un mot du texte ; avec `link-quiet`, dans la couleur de ce texte (un artiste, un album) |
| `kbd` (la balise) | une touche du clavier |
| `menu-entry` | une ligne de menu : son icône, son nom, sa touche |
| `notice` | ce que la page a à dire, là où c'est |
| `card` | un bloc posé sur un panneau |

Un champ, un bouton et ce qui flotte ont leurs propres règles, plus bas et plus haut.

## Champs et grisé

- Un champ de saisie et une liste déroulante ont le même aspect partout, écrit une seule fois
  (« Controls » en tête de `base.css`) : 32 px de haut, et un bord (`--edge`) à 3:1 au moins, dedans
  comme dehors. Une page ne leur donne que leur largeur.
- Le texte d'exemple d'un champ est du gris d'une seconde ligne (`--muted`), lisible comme lui.
- Ce qu'on ne peut pas lire, ou qu'on a mis de côté (un disque débranché, un signalement ignoré),
  est **grisé par sa couleur** (`--muted`), jamais par une opacité : ce qu'elle donne dépend du
  fond, et rien ne le mesure. Seule l'image d'une pochette s'efface.
- Ce qui est désactivé (un bouton qui ne sert pas maintenant) garde son opacité.

## Icônes

Une icône est un dessin (`src/components/Icon.tsx`), jamais un caractère : ♥, ▲, ✕ ou un emoji
ont le dessin de la police, et il change avec celle qu'on choisit dans Apparence. Un test refuse
ces signes dans l'interface.

- Trois tailles, qui suivent « Taille du texte » : 16 à côté d'un mot, 20 (le défaut) dans un
  bouton à elle, 24 dans un grand bouton.
- À la place d'une pochette, l'icône prend 40 % de sa place. Dans le lecteur en grand (sa barre
  haute, Platine, la Scène), elle suit son bouton.
- Un nouveau dessin s'ajoute au jeu : un carré de 24, un trait de 2, sans couleur à lui.
- Dans une phrase, une flèche ou un `×` reste un caractère (« Artiste → artiste de l'album »,
  « 1 200 × 1 200 px »).

## La couleur principale

Elle dit trois choses, et rien d'autre : **ce qu'on vient faire** (le bouton principal, lire),
**ce qui est actif** (voir la partie suivante, et un cœur plein) et **ce qui joue**.

- Jamais en décor : ni fond, ni bord de panneau, ni icône posée à côté d'un nom. Le décor vient
  de la palette, dans ses autres couleurs.
- Une seule lueur, faible, dans le coin en haut à gauche de la fenêtre (`--lamp`). Une palette
  peut l'éteindre (`--lamp: none`).
- Une valeur est de la couleur du texte : les étoiles, le volume.
- Le bouton qui lance la lecture est le même partout (page, pochette, chaque lecteur) : il ne
  donne que sa taille, son habillage vient de `--play`, `--play-text` et `--play-glow`.
- « Teinter selon la pochette » (éteint par défaut) ne la change pas : la couleur de la pochette
  n'est qu'un fond, en haut de sa page et de « En cours », et tout s'y lit comme sur un panneau.

## Actif, sélectionné, en lecture

Trois états, pas plus (KAN-204, « The three states » en tête de `base.css`), les mêmes dans chaque
disposition et chaque palette.

| État | Ce que c'est | Comment il se voit |
| --- | --- | --- |
| Actif | la page ou l'onglet ouvert, la liste montrée, le choix d'un réglage, ce qui est en marche | un fond gris et **un trait de la couleur principale** |
| Sélectionné | des lignes, sur quoi portera le prochain geste | **toute la ligne** teintée de la couleur principale |
| En lecture | le morceau, ou la liste d'où vient la file | **le haut-parleur**, et le titre du morceau en couleur, sur une ligne à peine teintée |

- **Où va le trait** : devant une ligne d'une colonne, sous ce qui a des voisins à côté (un onglet,
  un bouton), tout autour d'une image à choisir (une palette, une pochette).
- **Les deux à la fois** : un morceau sélectionné qui joue a le fond de l'un, le haut-parleur et
  le titre de l'autre.
- **Un texte en couleur est un lien, ou ce qui joue** : jamais ce qui est actif.
- **Le texte gris** se rapproche de celui du texte sur une ligne sélectionnée ou active
  (`--active-muted`) : 4,5:1 dans chaque palette, souris dessus comprise.
- À part : un menu a une coche, une case est cochée, un cœur est plein, et la pastille de la
  couleur principale choisie est cerclée de la couleur du texte (un trait de sa propre couleur
  ne se verrait pas).
- Un nouvel état de ce genre s'ajoute aux listes de cette section, jamais à une règle à lui :
  `src/styles.test.ts` la refuse.

## Boutons

Trois niveaux (KAN-199, « Buttons » en tête de `base.css`), dans chaque disposition et chaque
palette.

| Niveau | Classe | Pour |
| --- | --- | --- |
| Principal, plein | `btn btn-primary` | ce pour quoi la zone est là : un seul par zone |
| Secondaire, sur un fond | `btn` | ce qu'on y fait souvent |
| Discret, en texte seul | `btn btn-quiet` | ce qu'on y fait rarement, à côté des autres |

- **Une zone** : la page, une carte, une fenêtre, un formulaire, la barre du haut. Deux boutons
  pleins dans une même zone : l'un des deux est secondaire (`src/components/buttons.test.tsx`
  les compte sur chaque page).
- **Ce qui supprime, ou retire sans retour d'un clic** (`btn btn-danger`) : écrit en rouge, sur
  le fond d'un secondaire. Plein et rouge (`btn btn-primary btn-danger`) seulement dans la
  question qui suit.
- **Ce qui est en marche** (un filtre qui filtre, un choix pressé) : `btn-on`, ou
  `aria-pressed`. Il est « actif » : un trait à son pied, jamais le plein d'un bouton principal.
- **Deux hauteurs**, 32 px et 28 (`btn-small`), et une seule taille de texte. Un signe seul
  (`icon`) est carré.
- **Les coins d'un contrôle** (`--round`). La pastille est pour les onglets, les filtres et la recherche.
- **Presque pas de contour** : un fond (`--button`), un cran au-dessus de celui d'une carte, et
  un trait à son pied (`--edge`). Le fond seul ne se voit pas assez (1,4:1 au mieux) ; plus clair, il
  rendrait son texte illisible. Le trait fait au moins 3:1 sur un panneau, une carte et la
  page, dans chaque palette (`appearance.test.ts`). En contraste élevé, le contour est entier.
- **Un lien** (`link-btn`) mène ailleurs ; un bouton fait quelque chose.

## Barres de défilement

Celles du navigateur, fines, de la couleur du texte, sans fond (KAN-198, « Scroll bars » en
tête de `base.css`) : elles suivent la palette, le thème et le contraste élevé.

- **Rien ne bouge quand une barre arrive.** Tout ce qui défile garde sa place
  (`scrollbar-gutter: stable`), même vide. Un menu n'en garde pas : il s'ouvre à sa taille.
- **Cette place est prise dans une marge**, quand il y en a une : `padding` moins
  `--scroll-bar` (10 px). L'allure reste celle d'un panneau sans barre.
- **Une fenêtre, une colonne, un panneau qui flotte** : la place est gardée des deux côtés
  (`stable both-edges`), pour que leurs deux marges restent pareilles.
- **Une liste dans un panneau** : sa barre est dans la marge du panneau (une marge négative),
  ses lignes s'arrêtent au même bord que ce qui est au-dessus d'elles.
- **Une fenêtre trop haute défile** en entier, toutes par la règle de `.dialog`.
- **3:1 au moins** sur un panneau, une carte, la page et le verre, dans chaque palette
  (`appearance.test.ts`).

## Fenêtres et questions

Toutes sont faites par `src/components/Dialog.tsx` (KAN-177).

- **Les boutons** : les autres d'abord, puis « Annuler », puis l'action, à droite. L'action
  porte son verbe (« Ranger 12 fichiers »), jamais « OK ». Même ordre dans un formulaire de
  page.
- **Le clavier** arrive sur la première chose à répondre : le premier champ s'il y en a un,
  sinon l'action, sinon « Annuler » quand l'action retire quelque chose (elle est alors en
  rouge). Tab reste dans la fenêtre ; fermée, ce qui l'a ouverte reprend le clavier.
- **Pour la fermer** : « Annuler », Échap, ou un clic à côté. Rien de tout cela pendant que des
  fichiers sont écrits ; et un clic à côté ne perd pas ce qui a été tapé.
- **Une question** se pose pour ce qui ne se rattrape pas d'un clic, ou qui surprendrait
  (des fichiers à télécharger). Une seule forme, la même de partout : son titre nomme ce
  qui est touché, son texte dit ce qui part et ce qui reste.
- **Pour le reste**, pas de question : c'est fait, et un avis propose d'annuler.

## En-tête d'une page

Le même pour un album, un artiste, un genre, un dossier, une liste et les favoris
(`src/components/GroupHeader.tsx`, KAN-170).

- **Le nom d'une liste ou d'un groupe de listes se change sur place** : F2, ou un double clic
  sur lui.
- **Une seule rangée d'actions** : Lire, Lancer un mix, Ajouter à une liste…, puis « Plus ».
  Les trois premières servent à écouter ; tout le reste est dans « Plus ».
- **L'ordre de « Plus »** : la file d'attente, ce qui est propre à la page (renommer, une
  règle), les tags, la pochette, l'envoi, le fichier, et en dernier la suppression.
- **Une ligne par fait**, sous le nom. Un long chemin est coupé, et entier sous la souris.
- **Moins de place** : l'image et le titre rapetissent, puis les boutons ne gardent que leur
  icône. La rangée ne se plie jamais.
- **Ouverte depuis la musique, elle a toute la page** (KAN-169) : un album, un artiste, un
  genre ou un dossier remplace le titre et les onglets. Un seul titre, un seul « Lire ».
- **Un fil d'Ariane au-dessus** (`Trail.tsx`) : « Toute la musique › Albums › Kind of Blue ».
  Il reste à l'écran quand la page défile. Chaque étape y ramène, comme on l'a laissée ;
  Échap revient à la dernière. Il dit ce qu'est la page : rien d'autre ne le répète.
- **Dix pistes d'un album sans défiler** à 1 440 × 900, dans la médiathèque avec « En cours ».
  À revoir à chaque ligne ajoutée au-dessus des pistes.

## Liste de morceaux

La liste prend la page (KAN-168) : treize morceaux à 1 440 × 900 avec le lecteur et « En
cours », huit à 1 024 × 680. À remesurer dès qu'une rangée s'ajoute au-dessus d'elle.

- **Deux rangées au-dessus**, sur la page Musique : « Lire », le titre et les totaux ; puis les
  onglets, et à droite les outils de la liste (« Exporter en CSV… », « Colonnes »).
- **Les totaux sont dits une fois** : à côté du titre, ou dans l'en-tête de la page. Une
  sélection a toujours les siens.
- **Moins de place** : le titre garde la sienne, les totaux sont coupés ; les outils ne gardent
  que leur icône.
- **Deux affichages** (KAN-202) : « Tableau serré », ou « Lignes avec pochette » (vignette de
  40 px, l'artiste sous le titre, puis Album, Durée, Favori). Chacun garde ses colonnes.
- **Un seul filet**, sous l'en-tête. Les traits entre les colonnes ne se voient qu'avec la souris
  sur l'en-tête, là où une largeur se règle.
- **Le morceau en cours** a le haut-parleur, son titre en couleur et sa ligne un peu teintée
  (« Actif, sélectionné, en lecture »).
- **La liste va jusqu'au bas du panneau**, sans marge : ce qui y est défile.

## Menus du clic droit

Tous sont écrits en groupes par `src/components/Menu.tsx` (KAN-172).

- **L'ordre** : lire, ajouter, aller à, marquer, puis ce qui touche au fichier, et en dernier,
  en rouge, ce qui retire quelque chose. Un trait entre les groupes.
- **14 lignes au plus** au premier niveau, une icône devant chacune. Le reste va dans un
  sous-menu, d'un seul niveau.
- **La touche** qui fait la même chose est à droite de l'entrée, et seulement si elle la fait
  vraiment à cet endroit.
- **Une entrée qui ne sert pas maintenant** reste grisée et dit pourquoi, si l'on peut y
  remédier (un téléphone à relier) ; sinon elle n'est pas là.
- **Au clavier** : ↑ et ↓, → pour un sous-menu, ← ou Échap pour en revenir.

## Avis

Ce qui vient d'être fait, ou ce qui se passe en arrière-plan, se dit en bas à droite,
au-dessus du lecteur (`src/lib/notices.ts`, `src/components/Notices.tsx`, KAN-176). Un seul
endroit, une seule durée.

- **Pour** : la suite d'un geste (« Liste « Rock » supprimée. »), un geste refusé, un travail
  qui continue (l'analyse du volume, l'envoi au téléphone). Ce qui dure et appartient à une
  page (une liste qui ne se lit pas) reste une ligne de cette page.
- **Durée** : 8 s, pour tous. Le temps s'arrête sous la souris, sous le clavier, pendant que
  son bouton travaille, et quand Kanade est derrière une autre fenêtre. Un travail qui
  continue garde le sien jusqu'à sa fin.
- **Pile** : trois au plus, ce qui dure en haut, le plus récent en bas. Un même sujet (les
  tags, la corbeille) n'en a qu'un : le nouveau prend la place de l'ancien.
- **Texte** : ce qui est fait, en une phrase. Quatre lignes au plus, puis « Et 3 autres. ».
- **Un bouton au plus**, en plus de la croix et d'« Annuler ». « Annuler » dès que le geste se
  défait, ce que Ctrl+Z fait aussi (KAN-215). Ce qui vient d'être annulé offre « Rétablir », ou
  d'ouvrir la liste revenue.
- **Un cœur et une note n'ont pas d'avis** : ils se voient sur la ligne. Annulés par Ctrl+Z, ils
  en ont un, la ligne n'étant peut-être plus là.
- **Il ne prend jamais le clavier.** Un lecteur d'écran lit son texte ; un refus passe avant
  le reste.
