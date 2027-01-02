@~/.claude/facon-de-travailler.md

# Kanade

Logiciel Windows pour gérer ses fichiers musique (MP3, FLAC, MP4/M4A, OGG…) : bibliothèques, morceaux, albums, artistes.

## Ce projet

- **Tickets** : tableau Todoom « Kanade », cartes KAN-1, KAN-2…
- **Dépôt** : https://github.com/mehdiAberkane/kanade (GitHub, public), branche principale `main`.
- **PR/MR** : `gh pr create` vers `main`, en fusion automatique quand la CI est verte.
  Checks obligatoires sur `main` : `interface` (typage, lint, tests et couverture, audit
  npm, sur Ubuntu), `rust` (build, format, Clippy, tests et couverture, cargo-deny, sur
  Windows), `e2e` (la vraie app par tauri-driver, sur Windows), `workflows` (zizmor),
  `dependency-review`, et les trois analyses CodeQL (`codeql.yml`, KAN-72) :
  `analyze (javascript-typescript)`, `analyze (rust)` et `analyze (actions)`, la plus
  lente des vérifications (7 min 30 pour Rust). Renommer un de ces jobs, ou changer les
  langues de CodeQL, oblige à mettre à jour la protection de `main`, sinon plus aucune
  PR ne fusionne. Une alerte CodeQL ne fait pas échouer son job : elle va dans l'onglet
  Security et sur la PR. Le job `sbom` (Syft, KAN-73) n'est pas exigé ; la release
  l'attend.
- **Techno** : Tauri 2 (Rust, édition 2024) + React 19 + TypeScript 6 (Vite 8) ; Node 22 en CI.

## Commandes

- Installer : `npm install`
- Tests : `npm test`, puis `cargo test --locked` dans `src-tauri`
- Tests de bout en bout : `npm run test:e2e` (build avec l'option `e2e`, puis `e2e/` par
  tauri-driver). Il ouvre une vraie fenêtre Kanade sur le PC quelques secondes :
  demande-moi avant de le lancer. Outil : `cargo install tauri-driver --locked --version
  2.1.0` (version aussi dans `e2e/setup.mjs` et `ci.yml`) ; le pilote d'Edge qui
  correspond à WebView2 se télécharge seul depuis Microsoft, signature vérifiée.
- Couverture, comme la CI : `npm run test:coverage` (seuils dans `vitest.config.ts`),
  puis dans `src-tauri` : `cargo llvm-cov --locked --fail-under-lines 95` (seuil dans
  `ci.yml`). Les seuils sont posés juste sous le niveau atteint : monte-les quand des
  tests s'ajoutent, ne les baisse jamais. Installer l'outil :
  `cargo install cargo-llvm-cov --locked --version 0.9.2` (ce qu'il mesure,
  `llvm-tools-preview`, vient avec la version de Rust du projet).
- Typage : `npm run typecheck`
- Lint / format : `npm run lint` et `npm run format` (Prettier ; la CI lance
  `npm run format:check`), puis dans `src-tauri` : `cargo fmt` et
  `cargo clippy --locked --all-targets -- -D warnings`.
  - ESLint lit les types (`strictTypeChecked`) et vérifie l'accessibilité
    (`eslint-plugin-jsx-a11y-x`, le fork : l'original ne supporte pas encore ESLint 10).
    Pas de `eslint-disable` sans un commentaire qui dit pourquoi.
  - Clippy ajoute quelques règles `pedantic` choisies, dans `[lints.clippy]` de
    `src-tauri/Cargo.toml` (conversions de nombres, copies inutiles, lisibilité).
- Crates Rust (failles, licences, sources, doublons) : `cargo deny --locked check` dans
  `src-tauri`, réglé par `src-tauri/deny.toml`. Une nouvelle crate sous une licence
  absente de la liste fait échouer la CI : demande-moi avant de l'ajouter. Installer
  l'outil : `cargo install cargo-deny --locked --version 0.22.0`, la version de la CI.
- Code et dépendances inutilisés : `npm run knip` (fichiers, exports et paquets npm), puis
  `cargo machete` dans `src-tauri` (crates déclarées mais jamais utilisées ; outil :
  `cargo install cargo-machete --locked --version 0.10.1`). La CI échoue sur chacun :
  supprime ce qui ne sert plus. cargo-machete lit le code comme du texte ; une crate
  utilisée seulement par le code qu'une macro génère (comme `serde_json` pour
  `generate_context!`) se garde avec un commentaire, ou va dans
  `[package.metadata.cargo-machete] ignored` si elle n'apparaît nulle part.
- Lancer en local : `npm run tauri dev`
- Interface seule dans le navigateur intégré de Claude : `preview_start` avec `kanade-web`
  (`npm run dev` sur le port 1430, pour ne pas gêner `tauri dev` sur le 1420). L'entrée est
  dans `.claude/launch.json` du dépôt, et dans celui de `C:\xampp\htdocs` pour les sessions
  ouvertes là. Le faux contrôle des mises à jour se choisit dans l'adresse :
  `?update=available`, `?update=unfinished` (la dernière ne s'est pas installée),
  `?update=offline` ou `?update=unpublished` (à jour sinon). L'état
  de la base aussi : `?db=restored`, `?db=empty`, `?db=newer` ou `?db=failed` (prête
  sinon), et les bibliothèques : `?libraries=empty` (trois d'exemple sinon, dont une
  hors ligne et une avec des fichiers OneDrive), et l'image de fond :
  `?background=light` (une image claire, pour vérifier le texte dessus), et Mica :
  `?mica=unsupported` (un Windows 10 ; ailleurs la page imite Mica par un dégradé), et la
  surveillance des dossiers : `?watch=live` (12 fichiers arrivent dans « Musique » toutes
  les 8 s), et les écoutes : `?listens=none` (aucune ; 400 jours d'exemple sinon), et
  l'envoi à ListenBrainz : `?listenbrainz=connected` (compte connecté),
  `?listenbrainz=offline` (injoignable) ou `?listenbrainz=refused` (jeton refusé) (aucun
  compte sinon ; n'importe quel jeton en
  connecte un sauf « faux »), et
  les listes de lecture : `?playlists=empty` (six d'exemple sinon, dont deux par
  règle ; « Importer… » donne tour à tour une liste M3U et une sauvegarde d'Ongaku avec
  trois listes par règle, dont une refusée ; « Choisir un dossier… » de Réglages ›
  Listes de lecture choisit un dossier où « Voiture » est déjà prise, puis se ferme), et
  MusicBrainz : `?online=offline` (injoignable) ou `?online=none` (aucune édition ; trois
  sinon, dont une de deux disques et une pirate avec la moitié des pistes ; les deux
  premières ont des images sur Cover Art Archive), et les fichiers ouverts depuis
  l'Explorateur : `?handed=opened` (au lancement : deux morceaux, un fichier hors des
  bibliothèques, un WMA), et le téléphone : `?phone=none` (aucun relié à Windows) ou
  `?phone=away` (celui choisi n'est plus relié) (« Pixel 8 » relié sinon ; ses fichiers
  y arrivent trois par trois, « Choisir un autre dossier… » donne `F:\Musique`). Les raccourcis globaux, une fois activés, disent
  Ctrl+Alt+Origine pris par un autre programme ; L (ouvrir des fichiers) joue trois
  morceaux comme s'ils venaient de l'Explorateur. Dans
  Réglages, « Importer… » de la sauvegarde des données lit tour à tour celle d'un autre
  PC et celle d'une version plus récente, refusée. Le mini-lecteur (KAN-78) est la page
  `/mini.html`, où 40 morceaux jouent déjà ; son bouton de la barre du lecteur y mène,
  « Ouvrir Kanade » ramène à `/` (garder les paramètres de l'adresse). Ils se
  combinent
  (`?update=available&db=restored`). Le zoom de la fenêtre y est imité par le zoom CSS de
  la page. Le faux sélecteur de dossier (`src/dev/mockLibraries.ts`)
  donne un dossier par clic, dont certains refusés, et les faux scans jouent leur
  progression en deux secondes. Les bibliothèques d'exemple totalisent 50 000 faux
  morceaux (`src/dev/mockTracks.ts`) ; les tests en prennent une fraction (`trackScale`).
- Mesurer une durée dans le navigateur intégré : quand son panneau est masqué, la page
  tourne en arrière-plan et Chromium n'y réveille les minuteries (et React) qu'une fois
  par seconde. Mesurer du code synchrone (`performance.now()` autour de l'appel, modules
  importés par `await import("/src/…")`), pas un clic jusqu'à l'affichage.
- Installeur de test : après chaque fusion sur `main`, le job `installer` de la CI joint
  au run un MSI et un setup `.exe` non signés (artefact `kanade-windows-<commit>`, 30
  jours) ; la commande pour les télécharger est dans le README. Ce job ne tourne pas sur
  les PR et n'est pas exigé.
- Publier une version : `npm run release` (ou `minor`, `major`, `x.y.z`) depuis `main` à
  jour. Le tag lance `release.yml`, qui vérifie, construit et signe l'installeur MSI,
  puis publie la Release que l'app propose d'installer. Ses notes sont les titres des PR
  fusionnées depuis le tag précédent (l'app les montre avant d'installer) : un titre de PR
  se lit donc aussi comme une ligne de notes de version. La page de la Release ajoute le
  SHA-256 du MSI, et son SBOM CycloneDX (`Kanade_x.y.z_sbom.cdx.json`, KAN-73) : fait par
  le job `sbom` de `ci.yml` (Syft lit `package-lock.json`, `Cargo.lock` et les workflows,
  sans rien installer), puis joint par le job `sbom` de `release.yml`, sans la clé. Monter
  `syft-version` quand Dependabot monte `anchore/sbom-action`. Le job `provenance` signe
  ensuite l'attestation du MSI et du SBOM (KAN-126, `actions/attest`), sans la clé ni
  droit d'écrire la Release : elle reste pour toujours dans le registre public de
  Sigstore. La Release est un brouillon jusqu'au dernier job, `publish` (KAN-128), qui la
  relit (les quatre fichiers et aucun autre, leurs empreintes, `latest.json` qui mène à ce
  MSI), puis la publie : GitHub verrouille alors ses fichiers et son tag (réglage
  « immutable releases » du dépôt). Donc :
  - un nouveau fichier de la Release se joint avant `publish`, et s'ajoute à sa liste ;
  - un job raté se relance (« Re-run failed jobs ») : le brouillon est repris ;
  - une version publiée ne se corrige jamais sur place : en publier une autre. Son
    numéro ne resservira pas, même Release supprimée.

  Après une publication, vérifier que l'installeur a son attestation (commande dans le
  README, « Vérifier l'installeur ») et que `gh release verify` passe. Clé de
  signature : secrets de l'environnement GitHub `release`, jamais du dépôt
  (`docs/cle-de-signature.md`). Avant d'installer, l'app copie la base
  (`backup_before_update`). Quand publier :
  - **Une fois tous les tickets de « À faire » terminés** (colonne vide, tout fusionné et
    en « A verifier »), publie une nouvelle version sans attendre que je la demande :
    `npm run release minor` si la série apporte une fonctionnalité, `npm run release`
    sinon. Attends que la Release soit en ligne, puis dis-moi le numéro et ce qu'elle
    contient.
  - Sinon, seulement quand je le demande.

## Vérifier sans prendre la main sur le PC

- **Demande-moi toujours avant de prendre le contrôle du PC** (captures d'écran, clics,
  outils computer-use), à chaque fois : je peux être en train de travailler sur autre
  chose, et la prise de contrôle me bloque.
- L'interface se vérifie dans le **navigateur intégré** de Claude, comme Todoom :
  `preview_start` avec `kanade-web`, puis `read_page`, clics et captures dans ce navigateur.
  Hors de Tauri, en dev seulement, `src/dev/mockBackend.ts` répond aux commandes Rust
  (`mockIPC`) : **chaque nouvelle commande Rust y ajoute sa réponse simulée**, avec des
  données d'exemple réalistes.
- Chaque écran a aussi ses **tests de composants** (Testing Library dans jsdom, voir
  `src/App.test.tsx`) : ils rendent l'interface, cliquent comme un utilisateur et
  répondent aux commandes Rust avec ce même faux backend. Un fichier de test de
  composant commence par `// @vitest-environment jsdom` ; il importe l'app après
  `vi.resetModules()` pour repartir d'un état neuf à chaque test.
- La logique Rust se vérifie par `cargo test`, sur des fichiers d'exemple :
  `src-tauri/tests/fixtures` (un son d'une seconde par format, sans tags ; les tests y
  écrivent les tags avec lofty). Son README dit comment les régénérer avec VLC.
- La vraie app se vérifie par les tests de bout en bout (`e2e/`, job `e2e` de la CI) : le
  build `e2e` (`src-tauri/src/e2e.rs`, jamais publié) prend sa base dans
  `KANADE_E2E_DATA`, répond au sélecteur de dossier par `KANADE_E2E_LIBRARY`, n'a pas de
  mises à jour et a son propre identifiant (`tauri.e2e.conf.json`). Il passe lui-même à
  WebView2 les options du pilote Edge (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), que
  WebView2 ignore sur les runners GitHub ; ce code ne compile qu'avec l'option `e2e`, ses
  tests (`cargo test --features e2e --lib e2e`) tournent dans le job `e2e`. Le test s'arrête
  avant tout clic si la base n'apparaît pas dans son dossier (un autre build ouvrirait
  la vraie). Un parcours que seule la vraie app montre (Rust et interface ensemble, base
  gardée après une relance) y ajoute un scénario ; les écrans eux-mêmes restent aux
  tests de composants.
- Seul ce que Windows est le seul à montrer demande une prise de contrôle : fenêtre native,
  barre des tâches, sélecteur de dossier, lecture audio réelle. Demande d'abord ; si je
  refuse ou ne réponds pas, mets-le dans « À vérifier » du compte rendu.

## Sécurité

Les tags et les noms de fichiers viennent de n'importe où. L'interface est
donc traitée comme si un script pouvait s'y glisser : ce qu'elle demande à Rust ne doit
pas pouvoir atteindre un autre fichier que ceux des bibliothèques. Règles (KAN-23) :

- **Jamais de chemin de l'interface vers Rust.**
  - Elle désigne un morceau, une bibliothèque, une liste ou un lecteur par son
    identifiant, et Rust retrouve le chemin dans son index.
  - Un dossier ou un fichier vient d'un sélecteur ouvert côté Rust, d'un dépôt que
    Windows remet au Rust, ou de la ligne de commande (un fichier ouvert depuis
    l'Explorateur, KAN-74). Une image collée arrive en octets.
  - Rust peut envoyer des chemins à l'interface, qui les affiche ; elle ne les renvoie
    jamais.
  - Le test `no_command_takes_a_path` (`src-tauri/src/command_rules.rs`) lit chaque
    commande avec syn. Il échoue sur un `PathBuf`, `Path`, `OsString` ou `OsStr`, même
    au fond d'un type reçu, ou sur un argument nommé « path ».
- Ce que Kanade écrit reste sous la racine d'une bibliothèque : le scan ne suit ni liens
  ni jonctions (`follow_links(false)`), le rangement vérifie le chemin final. La mise à
  la corbeille (KAN-94) prend des identifiants, comme toute commande à venir (copier
  vers un appareil).
- Pas de protocole `asset:`, pas d'extension « système de fichiers » de Tauri :
  pochettes, images et son passent par des commandes.
- Un texte lu dans un fichier est une donnée :
  - React l'affiche comme texte, jamais par `dangerouslySetInnerHTML` ;
  - il est coupé à la lecture (1 024 caractères par valeur de tag) ;
  - un numéro de piste ou de disque, ou leur total, au-delà de 9 999 (`MAX_NUMBER`
    de `track.rs`), et une année hors de 1 à 9 999 sont laissés de côté (KAN-84) :
    l'interface compte jusqu'à eux (les pistes manquantes d'un album), et ne compte
    pas au-delà de 98 trous.

  Une image est bornée avant décodage, puis réencodée.
- Politique de contenu (`tauri.conf.json`) : `script-src 'self'`, aucun accès réseau.
  - Une PR qui l'élargit dit pourquoi.
  - Le réseau passe par Rust (`online.rs`, KAN-30), jamais par `connect-src` : HTTPS
    seulement, vers les seuls hôtes de `HOSTS` (musicbrainz.org, coverartarchive.org,
    archive.org, api.listenbrainz.org) et les serveurs de fichiers d'Internet Archive
    (`ARCHIVE_NODES` : un seul nom de lettres et chiffres devant `us.archive.org` ou
    `ca.archive.org`), chaque redirection vérifiée (3 au plus), réponse bornée (4 Mo),
    délais, une requête par seconde vers MusicBrainz et ListenBrainz (`PACED`),
    redirections comprises (KAN-91 : Kanade les suit lui-même, une requête à la fois),
    User-Agent de Kanade avec l'adresse du dépôt (jamais une adresse personnelle).
  - Une requête au nom de l'utilisateur, avec son jeton (`Fetch::ask`, KAN-95), ne va
    qu'aux hôtes de `TOKEN_HOSTS` (api.listenbrainz.org), jamais redirigée.
  - Un secret de l'utilisateur va dans le gestionnaire d'identifiants de Windows
    (`secrets.rs`), jamais dans `kanade.db`, la sauvegarde des données, une erreur ni un
    `Debug`. L'interface le donne une fois à Rust, qui ne le lui rend jamais.
  - Un nouvel hôte s'ajoute à `HOSTS`, et la PR dit pourquoi. Rien ne part sans un
    geste de l'utilisateur et un réglage activé (les écoutes, une fois son compte
    ListenBrainz connecté).
- Deux fenêtres (KAN-78), chacune avec ses commandes :
  - `build.rs` déclare à Tauri les commandes de `generate_handler!` (`lib.rs`,
    `AppManifest::commands`) : une fenêtre n'atteint plus que celles que ses capacités
    lui donnent. Il écrit aussi le jeu `main-window` (`permissions/main-window.toml`,
    ignoré par git) : toutes les commandes, pour la fenêtre `main`
    (`capabilities/default.json`). Une nouvelle commande n'a rien d'autre à faire.
  - Le mini-lecteur (`mini`, `capabilities/mini.json`) n'a que les huit de
    `permissions/mini-player.toml` (le lecteur et sa suite, les pochettes, le cœur, sa
    hauteur), et de la fenêtre seulement la déplacer, l'épingler et la fermer. Lui en
    donner une autre se fait à la main, et la PR dit pourquoi.
  - `each_window_is_granted_its_own_commands` (`command_rules.rs`) vérifie les deux
    capacités et les deux jeux ; `each_window_reaches_only_the_commands_it_is_granted`
    (`mini.rs`) les essaie depuis chaque fenêtre.
  - Une troisième fenêtre : sa capacité, son jeu de commandes, et ces deux tests.
- Pas de code `unsafe`, paniques de lofty rattrapées, lecture des fichiers abîmés
  fuzzée : voir « À savoir ».

## À savoir

- Rust embarque l'interface construite : sur un clone neuf, lance `npm run build` avant
  `cargo clippy` ou `cargo test` (sinon `../dist` manque).
- Cargo est dans `%USERPROFILE%\.cargo\bin` : l'ajouter au PATH du shell s'il n'y est pas.
- Le build demande CMake, qui compile libopus (KAN-101, plus bas) : README.
- Version de Rust (KAN-40) : fixée dans `rust-toolchain.toml`, à la racine, la même pour
  le PC et la CI (`rustc --version` dans le dépôt, et l'étape « Install Rust » de chaque
  job). rustup l'installe seul, avec Clippy, rustfmt et `llvm-tools-preview`. La changer
  se fait par une PR à elle :
  - monter `channel` (une version exacte, jamais `stable`) ;
  - `cargo clippy --locked --all-targets -- -D warnings`, avec et sans `--features e2e`,
    puis `cargo test --locked` et `cargo llvm-cov` dans `src-tauri` ; corriger ce que le
    nouveau Clippy relève ;
  - rien à monter dans le cache Rust : sa clé suit la version de `rustc` ;
  - sur le PC, supprimer `src-tauri/target/llvm-cov-target` avant de mesurer la
    couverture : les binaires de test de l'ancienne version y restent (`cargo llvm-cov
    clean` ne les retire pas), et le rapport les compte comme jamais lancés (91 % au
    lieu de 95 %).
- Mises à jour des dépendances (KAN-118, `.github/dependabot.yml`) : Dependabot les
  propose chaque semaine, la CI de chaque PR décide.
  - Tauri a son groupe, côté npm et côté Rust : `tauri build` refuse des paquets npm et
    des crates qui ne sont pas sur la même version mineure (« Found version mismatched
    Tauri packages », au job `e2e`). Une nouvelle mineure se monte donc à la main, les
    deux côtés dans une même PR, qui remplace celles de Dependabot :
    - `npm update @tauri-apps/api @tauri-apps/cli` (et les plugins qui changent) ;
    - dans `src-tauri`, `cargo update -p tauri -p tauri-plugin-window-state`. Si Cargo
      garde l'ancienne version sans rien dire (« Locking 0 packages »), une autre crate
      la retient. `cargo update -p tauri-plugin-window-state --precise <version>` la
      nomme ; l'ajouter à la première commande. Pour la 2.13, c'était
      `file_icon_provider`, qui partage avec Tauri des crates de GTK (Linux).
  - Une version qu'on ne prend pas s'écrit dans `ignore`, avec ce qu'elle attend :
    `notify` 9 (licence Boost, plus bas), TypeScript à partir de 6.1 (typescript-eslint
    s'arrête à 6.0), jsdom à partir de 31.3 (KAN-143 : les tests qui montrent une image
    échouent avec Vitest 5.1.2, corrigé dans une version à venir ; monter alors les deux
    ensemble et retirer le `~` de `package.json`). Regarder si la raison tient encore en
    montant typescript-eslint, Vitest ou `deny.toml`.
- La partie Rust de la CI tourne sur Windows (job `rust`), comme l'app : pas de paquets
  système à installer pour Tauri. L'interface tourne sur Ubuntu (job `interface`), en
  parallèle.
- Cache Rust de la CI (rust-cache) : il n'enregistre rien quand sa clé existe déjà, et la
  clé ne suit que `Cargo.toml`, `Cargo.lock` et la version de Rust. Après l'ajout d'un
  outil installé par `cargo install` ou d'un nouveau build, monte `key` dans `ci.yml`
  (`v1` → `v2`), sinon il est refait à chaque run.
- `tauri build` demande la clé de signature, car il écrit les fichiers de mise à jour.
  Pour un installeur local sans clé :
  `npm run tauri build -- --config src-tauri/tauri.unsigned.conf.json`.
- Mise à jour qui ne s'installe pas (KAN-133) :
  - Windows Installer demande un point de restauration avant d'installer, et l'attend
    sans fin quand le service de clichés instantanés (VSS) est bloqué. Le MSI s'en passe :
    propriété `MSIFASTINSTALL` à 1, dans `windows/associations.wxs` (Tauri lie ce
    fragment en entier, par son composant). `scripts/check-msi.ps1` la relit dans le MSI
    construit, au job `installer` de `ci.yml` et au job `build` de `release.yml`.
  - L'installeur ferme Kanade, qui ne peut pas le suivre. Une fois la mise à jour
    téléchargée, juste avant de la lancer (`download`, `update_installing`, `install`),
    Kanade garde la version quittée et celle visée (`updating` dans `settings`,
    `library/updating.rs`, hors de la sauvegarde des données). Relancé sur la version
    quittée, il le dit une fois (`update_unfinished`), par un avis avec « Réessayer »
    (`UpdateNotice.tsx`).
- Interface en français, code et commits en anglais.
- Index des morceaux (`src-tauri/src/library`) : chaque morceau a un identifiant
  (`TrackId`) qui ne change pas quand son fichier est renommé ou déplacé, et qui n'est
  jamais redonné. Les commandes Rust et l'interface désignent un morceau par cet
  identifiant, jamais par son chemin. Un fichier manquant ou illisible reste dans l'index,
  marqué, pendant 30 jours (`KEEP_GONE_MS`) avant d'en sortir.
- Empreinte du son (KAN-41, `library/fingerprint.rs`) : les 10 premières secondes
  décodées par Symphonia, hachées (FNV-1a, stable d'une version à l'autre) avec la
  fréquence, les canaux et la durée. Les tags n'y sont pas : un fichier déplacé puis
  retagué ailleurs garde son identifiant.
  - Colonne `print` de `tracks` : NULL à faire, 0 sans empreinte (WMA, APE…), remise à
    NULL quand le fichier est relu. Changer la façon de la faire = monter `PRINT_VERSION`
    et une étape de migration qui les vide.
  - Faite en fond par le fil des scans quand aucun scan n'attend, 50 à la fois
    (`print_some`) ; un fichier seulement sur OneDrive n'est pas lu. Le scan reste
    aussi rapide : au premier scan, rien n'a d'empreinte.
  - La ronde (`Round`, KAN-106) reprend où elle en était après un scan ou une mise à
    jour de la surveillance, puis refait un tour depuis le début pour les morceaux
    relus avant elle. Un fichier seulement sur OneDrive est retenu pour le lancement,
    avec sa taille et sa date : revu seulement quand il change. Index partiel
    `tracks_unprinted` (étape 21). Une empreinte que la base refuse arrête la ronde,
    dite sur la sortie d'erreur (Kanade n'a pas de journal).
  - Le scan ne la calcule que pour un nouveau fichier que ses tags ne relient à rien,
    s'il existe un morceau disparu empreint, de même format et de durée voisine
    (index partiel `tracks_sound`) ; deux candidats égaux ne sont pas devinés.
  - Les tests attendent aussi la fin des empreintes (`wait_idle`) : Windows ne renomme
    pas le dossier d'un fichier ouvert.
  - Le fichier s'ouvre par `sound::open` (`Seeking::IfNeeded`, plus bas) : sans retour
    en arrière, puis avec si Symphonia n'a pas pu (KAN-98). Un MP4 dont l'index
    (`moov`) suit le son, la disposition de ffmpeg par défaut, ne s'ouvre qu'ainsi
    (`tests/fixtures/tone-moov-last.m4a`). Ouvert avec retour en arrière, un MP3 ou un
    Ogg aurait une autre durée, donc une autre empreinte :
    `the_prints_made_before_stay_the_same` fige celles des fichiers d'exemple.
- Ouvrir le son d'un fichier (KAN-99, `library/sound.rs`) : une seule fonction,
  `sound::open`, pour le lecteur intégré, l'empreinte et l'analyse du volume. Un
  nouveau format décodé s'ajoute là.
  - Le lecteur demande un fichier où l'on peut aller partout (`Seeking::Always`), les
    deux autres non (`IfNeeded`, pour garder les mêmes empreintes).
  - Quand Symphonia refuse le fichier, un MP3 ordinaire y est peut-être caché
    (`mpeg_sound`) : après un tag ID3v2 abîmé, ou dans un RIFF (un WAV au codec 0x55,
    ou la forme `RMP3`, qui ne dit pas son codec). Kanade saute ces en-têtes et donne
    le reste seul (`Part`), borné à la taille du fichier.
  - Les en-têtes sont bornés (8 tags, 64 blocs), les paniques rattrapées, et leur
    lecture est fuzzée (`fuzzed_headers_never_lead_outside_the_file`). Les fichiers des
    tests sont faits depuis `tone.mp3` (`hidden_mp3s`).
  - Essayé sur les 22 fichiers de l'audit du 07/12/2026 : tous lus. Leurs empreintes
    manquantes sont refaites (étape 24).
- Opus (KAN-101, `library/sound/opus.rs`) : Symphonia ne le décode pas. Elle sort les
  paquets du fichier Ogg, libopus (1.6.1) les décode.
  - Symphonia 0.6 (KAN-139) pour ce seul usage, la dépendance directe de Kanade (option
    `ogg`). Tout le reste du son passe par rodio 0.23, qui garde la sienne, la 0.5 :
    deux versions dans Kanade (`symphonia`, `-core`, `-format-ogg`, `-metadata`),
    signalées par cargo-deny sans échec. Elles se rejoignent quand rodio passe à la
    0.6 : vérifier alors `cargo tree -d`. La 0.6.1 ne décode toujours pas l'Opus.
  - En 0.6, la fin du son est la position de la dernière page (`num_frames` de la
    piste, RFC 7845), le début `start_ts` ; un paquet dit sa durée sans ce que
    Symphonia coupe (`trim_start`, `trim_end`), que Kanade compte lui-même (`decoded`).
  - Crate `opus` 0.4 (MIT ou Apache-2.0), qui amène `opusic-sys` (le source de libopus,
    BSD-3-Clause, pareil à celui de Xiph) ; leur code `unsafe` reste chez elles.
    Aucun décodeur tout en Rust n'est prêt (étude sur la carte, 13/12/2026, revu avec
    Symphonia 0.6.1 le 20/12/2026) ; à revoir quand Symphonia lira l'Opus.
  - Construire Kanade demande donc CMake (README). Sur ce PC, son chemin est dans
    `.cargo/config.toml`, ignoré par git ; les runners de GitHub l'ont dans le `PATH`.
  - Lu par tout ce qui passe par `sound::open` : le lecteur, l'empreinte, l'analyse du
    volume. Mono et stéréo, un seul flux ; autre chose est refusé comme illisible.
  - Le début à ne pas entendre (`pre-skip`) et la fin dite par la dernière page sont
    coupés ; le gain de l'en-tête est appliqué (RFC 7845). Un paquet que
    libopus refuse est sauté, sa durée comptée.
  - Kanade compte lui-même les trames décodées : Symphonia date mal la première page
    d'un fichier court. Un seek décode 240 ms avant la place demandée (`PRE_ROLL`) : à
    80 ms, le minimum de la RFC, le volume était encore faux de 10 %.
  - Son empreinte n'est pas figée par `the_prints_made_before_stay_the_same` : libopus
    calcule en flottants, avec les instructions du processeur. Au pire, un autre PC ne
    reconnaît pas un Opus à la fois déplacé et retagué.
  - Gains propres à l'Opus (`R128_*`) lus avec les tags (`r128_gains` de `track.rs`),
    règle dans `docs/volume.md`. Étape 25 : les Opus déjà là sont relus et reçoivent
    leur empreinte.
  - Fuzzing : `fuzzed_opus_never_takes_kanade_down`, aussi chaque semaine.
  - Le WMA reste au lecteur de Windows : rien de prêt en Rust (décodeur inachevé, ou
    LGPL), et Media Foundation ne se lit pas sans `unsafe`.
- Formats non lus (KAN-101 : WMA, APE, WavPack, Musepack) : une file qui en tient les
  passe sans compter vers les « trois de suite », qui restent aux fichiers introuvables
  ou illisibles ; une file faite d'eux seuls s'arrête après un tour.
  - « Lire avec le lecteur de Windows » (`sayPassed` d'`elsewhere.ts`, au nom du programme
    que Windows ouvre) : sur l'avis d'un morceau passé (`Notice::Skipped`, raison
    `format`, avec l'identifiant du morceau ; `PlayerSays.tsx`) et sur celui des morceaux
    laissés en ajoutant une sélection (`leftOut`, leurs identifiants). Il passe par
    `tracks_play`, qui met Kanade en pause. Le mini-lecteur dit seulement l'avis.
  - Une lecture demandée sur l'un d'eux part du premier morceau lu après lui.
- Bibliothèques (`library/libraries.rs`) : un morceau appartient à la bibliothèque dont la
  racine contient son chemin ; deux racines ne se chevauchent jamais (même dossier, l'un
  dans l'autre), et le disque système ou le profil entier sont refusés.
  - **L'interface ne donne jamais de chemin** : un dossier vient du sélecteur ouvert côté
    Rust (`rfd`, dans `commands.rs`) ou d'un glisser-déposer, que Windows remet au Rust.
    Les commandes prennent l'identifiant de la bibliothèque.
  - Exclusions (KAN-43, `library/exclusions.rs`, `src/lib/exclusions.ts`) : par
    bibliothèque, des sous-dossiers (gardés relatifs à la racine) et des extensions,
    dans la colonne `exclusions` de `libraries`. Le scan ne les parcourt pas, la
    surveillance les ignore. Leurs morceaux sont cachés tout de suite (`excluded_ms`),
    gardés `KEEP_GONE_MS`, puis sortent de l'index. Une exclusion retirée les remet,
    même identifiant, favoris et notes. Pour retirer un dossier, l'interface renvoie le
    nom que Rust a listé, jamais un nouveau chemin. La liste des extensions existe des
    deux côtés : un test Rust vérifie qu'elles restent pareilles.
  - Liens et jonctions (KAN-82) : la mise à jour de la surveillance ne les traverse pas
    non plus. Elle descend de la racine dossier par dossier (`paths::real_folder`,
    `symlink_metadata`, qui lit un lien sans le suivre), puis vérifie le dossier tel que
    Windows le résout juste avant de le relire (`still_under`). Un morceau sous aucune
    bibliothèque sort de l'index à la fin de chaque scan complet (`forget_strays`).
  - Un dossier remplacé par une jonction pendant le parcours n'est pas traversé non plus
    (KAN-144) : walkdir 3 ouvre chaque dossier depuis celui du dessus, qu'il garde ouvert,
    et dit illisible celui qui a changé. Ne pas lui donner de `max_open` : il repasserait
    par les chemins. Il a son propre type `Metadata` : `is_online_only` et `FileStamp::of`
    prennent les deux (trait `Details` de `paths.rs`). walkdir 2 reste dans `Cargo.lock`
    par Tauri et `notify` (deux versions, signalées par cargo-deny sans échec).
  - Les scans tournent sur un fil à part (`library/scanner.rs`), un à la fois, avec
    progression (événements Tauri) et annulation. Retirer ou déplacer une bibliothèque
    passe par `Scanner::without_scan_of`, pour qu'aucun scan ne réécrive ses morceaux.
  - Tags lus sur plusieurs fils (KAN-107, `library/readers.rs`) : la moitié de ceux du
    processeur, 8 au plus, lancés à mesure que des fichiers sont à lire. Le fil du scan
    parcourt, écrit seul, et prend les morceaux dans l'ordre du parcours
    (`Scan::reading`, 128 d'avance, `AHEAD`) : mêmes identifiants qu'avec un seul fil.
    Un scan arrêté laisse ceux qu'il n'a pas encore pris : le suivant les relit.
    - Mesuré en release sur un SSD, fichiers hors du cache de Windows : 20 367 vrais
      morceaux en 7 à 8 s (30 à 60 s avant), 50 000 fichiers d'essai en 48 s (349 s
      avant). 200 000, cache laissé tel quel : 5 min 44 (avant : pas mesuré). Sur un
      disque dur, la lecture ne gagne ni ne perd, quel que soit le nombre de fils : le
      disque décide.
    - Mesurer : `scan_cost`, avec `KANADE_SCAN_DIR` pour un vrai dossier (seulement lu).
  - Surveillance des dossiers (KAN-27, `library/watcher.rs`) : chaque bibliothèque est
    surveillée pendant que Kanade est ouvert (réglage `watch`, activé par défaut). Les
    changements sont regroupés (2 s de calme, 30 s au plus pendant une longue copie), puis
    leurs dossiers relus sur le fil des scans par une mise à jour discrète
    (`ScanQueue::enqueue_folders`) : pas de progression, le résumé du dernier scan
    intact, l'événement `library-updated` seulement si quelque chose a changé. Une
    bibliothèque non surveillée, ou que Windows ne sait pas surveiller, est scannée toutes
    les 30 min. `notify` reste en 8.x : la 9 entraîne une crate sous licence Boost
    (BSL-1.0), absente de `deny.toml`.
  - Les commandes se testent par l'IPC de Tauri (runtime de test, `tauri` avec `test` en
    dev-dependency) ; les dialogues passent par le trait `Dialogs`, simulé dans les tests.
    `build.rs` met le manifeste Windows (`windows-app-manifest.xml`) dans tous les
    binaires, ceux des tests compris : sans lui, le binaire de test ne démarre pas
    (`STATUS_ENTRYPOINT_NOT_FOUND`).
- Liste des morceaux (`library/listing.rs`, `src/lib/tracks.ts`) : Rust envoie tous les
  morceaux d'un coup, un tableau compact par morceau (`tracks_list`) ; l'interface trie,
  filtre et sélectionne en mémoire, et ne dessine que les lignes à l'écran. Mesuré sur
  50 000 morceaux : 130 ms et 10,7 Mo côté Rust, tri en 35 à 60 ms (230 ms par chemin).
  Le tri passe par `Intl.Collator` (accents, casse, nombres) sur des rangs calculés une
  fois par valeur distincte ; ajouter un champ = l'ajouter à `TrackRow` des deux côtés,
  dans le même ordre.
  - Tri secondaire (KAN-113) : Maj+clic sur un en-tête trie ensuite par sa colonne
    (`then` de `SortPref`, des deux côtés, absent d'une vue gardée avant). `nextSort`
    dit ce que fait un clic : sur la première colonne, l'autre sens, la seconde
    gardée ; sur une autre, elle seule ; avec Maj, la seconde ajoutée, retournée, puis
    retirée. `aria-sort` sur la première seulement, la seconde dite dans le nom de son
    bouton (« Titre, tri secondaire croissant »). `sortReadsMarks` regarde les deux.
    Mesuré sur 50 000 morceaux : 50 à 64 ms, autant qu'un tri simple.
  - Largeur des colonnes (KAN-189, `columnTracks`, `resizeColumn` de `tracks.ts`) : les
    colonnes de texte (`LEAST`) se partagent la place, chacune selon son poids, jusqu'à un
    minimum ; les autres gardent la leur. Le navigateur fait le calcul (`minmax(…, fr)`), rien
    n'est mesuré. La liste ne défile en largeur que sous la somme des minimums : 736 px à
    1 440, « En cours » ouverte, où les colonnes de départ tiennent (un test le vérifie).
    - Une largeur réglée à la main est gardée en pixels (`chosen` de `ColumnPref`, des deux
      côtés) ; sinon `width` est le poids. Sans `chosen`, la vue date d'avant : une largeur
      par défaut d'alors (`FORMER_WIDTHS`) n'est pas un choix.
    - Tirer un bord : ce qui est à gauche ne bouge pas, les colonnes de texte de droite
      donnent la différence. Double clic : largeur automatique.
    - Un en-tête se glisse (`startMove`, par les évènements de pointeur) ; un clic droit
      dessus ouvre le panneau des colonnes à la souris.
  - Une seule liste pour la fenêtre (KAN-86, `useTrackStore` de `useTracks.ts`,
    `TracksProvider` dans `App`), que chaque page lit par `useTracks()` :
    - lue quand une page la montre pour la première fois ; changer de page ne la relit
      pas. À `libraries-changed`, relue tout de suite si une page la montre, sinon
      quand la suivante la montre ;
    - favoris, notes et écoutes changent sur les morceaux eux-mêmes (`markTracks`,
      `countListens`), et `marks` compte ces changements : le tableau garde son
      identité, donc albums, Santé, doublons et statistiques ne sont pas refaits pour un
      cœur ;
    - un calcul qui lit ces champs passe par `useMarksMemo` (avec `readsMarks` pour les
      filtres, `sortReadsMarks` pour le tri, `markCounts` pour les statistiques). Sans
      lui, il ne suit pas un cœur. Le lint vérifie ses dépendances (`additionalHooks`) ;
    - `groupAlbums`, `groupArtists` et `duplicateGroups` gardent leur résultat par liste :
      une liste ne change jamais en place, sauf ces champs ;
    - mesuré sur 50 000 morceaux, un cœur avant : 316 ms de statistiques, 360 ms de
      contrôles de Santé (avec `health_details` redemandé), 155 ms de doublons ; après :
      1 ms. Sur 200 000 : 1,1 s, 1,4 s et 840 ms, contre 5 ms ;
    - la page d'un album montre ses morceaux 500 par 500.
  - Les gestes d'une liste (KAN-166, `src/lib/useTrackRows.ts`) : clic, double clic,
    Entrée, menu, flèches, 0 à 5, communs au tableau (`TrackTable`) et aux pistes d'un album
    (`AlbumTracks.tsx`). Un nouveau geste s'ajoute là. Les lignes d'un album sont toutes
    dessinées, disque par disque : c'est la page qui défile (`scrollerOf` de `follow.ts`).
    Lue d'une piste, la file prend tout l'album, même les pistes pas encore dessinées.
    - Ctrl+clic sur un artiste ou un album ouvre sa page (KAN-217), la sélection laissée telle
      quelle ; ailleurs sur la ligne, il ajoute à la sélection. Le nom est un simple texte
      (`rowNames`, une fonction, pas un composant) que la liste reconnaît à `data-go`. Ctrl
      tenu (`data-ctrl` sur `<html>`), il se souligne sous la souris.
  - Glisser des morceaux (KAN-184, `src/lib/carry.ts`, `CarriedTracks.tsx`) : d'une liste vers
    une liste faite à la main de la médiathèque, ou vers la file (son bouton, son panneau).
    Par `followDrag`, comme le reste ; Échap l'arrête.
    - Ce qui prend des morceaux le dit sur son élément (`takes`, `data-takes`), que le
      pointeur trouve (`takerAt`) : une nouvelle cible s'y ajoute. Une colonne qui défile
      pendant le geste porte `data-takes-within`.
    - Ce qui est montré (le nombre près du pointeur, la cible entourée) est tenu à part
      (`useCarried`) : la liste n'est pas redessinée à chaque mouvement.
    - Dans une liste faite à la main, le même geste range entre deux lignes (`order` de
      `useTrackRows`), sauf passé un côté du tableau.
  - La liste prend la page (KAN-168) : treize lignes à 1 440 × 900, lecteur et « En cours »
    ouverts, huit à 1 024 × 680. Rien ne s'ajoute au-dessus sans le remesurer.
    - Au-dessus des onglets, une rangée : « Lire », le titre, les totaux. Les outils de la
      liste (`ListExport`, `ColumnsMenu`) sont dans celle des onglets. `TrackTable` les y
      dessine, par la prop `bar` (deux portails).
    - Sur les autres pages, une rangée à elle : les outils, et les totaux si l'en-tête ne les
      dit pas (`told` : alors seulement ceux d'une sélection).
    - Une rangée trop étroite : les outils ne gardent que leur icône.
    - Le panneau des colonnes est placé comme un menu (`putMenu` de `menuPlace.ts`), sur
      `document.body`.
    - L'en-tête du tableau est plus bas qu'une ligne : `headHeight`, jamais `rowHeight`.
  - Deux affichages (KAN-202, les deux boutons au bout des outils) : « Tableau serré », celui
    de départ, et « Lignes avec pochette » (`covers` de `TrackView`, des deux côtés, gardé avec
    la vue) : neuf lignes à 1 440 × 900, lecteur et « En cours » ouverts.
    - Chacun a ses colonnes : celles de l'affichage montré sont dans `columns`, les autres dans
      `others` ; `withCovers` les échange. Tout ce qui lit `view.columns` suit donc. Au départ,
      avec les pochettes : Titre, Album, Durée, Favori (`BESIDE_COVERS`).
    - L'artiste est sous le titre : un vrai texte (`.cell-artist`), ou seulement dessiné
      (`data-artist`) quand la colonne Artiste est montrée aussi. Le CSV lui rend sa colonne.
    - Une liste de lecture garde toujours les pochettes, sauf en disposition classique, où elle
      suit le choix.
    - Changer la hauteur des lignes (affichage, densité, taille du texte) garde la première
      ligne à l'écran.
    - Mesuré en version de production sur 50 000 morceaux, des JPEG de 25 Ko : 9 à 12 ms par
      pas de dix lignes ou d'un écran entier, comme le tableau. En mode développement, le faux
      serveur dessine ses pochettes dans la page : trois fois plus, à ne pas croire.
  - Le morceau en cours : une ligne teintée de la couleur principale (10 % sur le panneau), son
    titre entre cette couleur et celle du texte, 4,5:1 dans chaque palette (un test), ligne
    sélectionnée comprise (KAN-204).
  - « Lire » de la page Musique (KAN-77, `PlayAll`, devant le titre) : ce que la
    page montre (bibliothèque, recherche, filtres), dans l'ordre de la liste, sans les
    morceaux introuvables, illisibles ou d'une bibliothèque hors ligne : trois de suite
    arrêteraient le lecteur intégré.
- Ce que Kanade lit d'un fichier (KAN-26, `library/track.rs`) :
  - le format vient du contenu, l'extension seulement quand le contenu ne dit rien. Un
    fichier dont l'extension ment se lit, marqué `extension_mismatch`. Un MP4 est lu
    comme tel, pour son codec (AAC, ALAC) ;
  - la liste reçoit le compositeur et la qualité : fréquence, bits, codec d'un MP4,
    sans perte. Avec eux, mesuré sur 50 000 morceaux (`list_cost`) : 123 ms et
    14,8 Mo, contre 13,5 Mo sans ;
  - le reste est en JSON dans la colonne `details` (`TrackDetails`), sans les valeurs
    vides : tags de tri, totaux, compilation, dates, ReplayGain, MusicBrainz, blocs de
    tags et leur désaccord, pochette (taille, poids, empreinte), date de création. Il
    sert aux cartes à venir (KAN-30, 35, 47) ;
  - lire plus d'un fichier = monter `READ_VERSION`. Le scan suivant relit alors une fois
    les fichiers inchangés, sans toucher à leur empreinte du son, et son résumé le dit
    (`reread`). Ils partent par lots de 500 comme le reste (`Changes::len`, KAN-85) ;
  - « sans perte » : la valeur de l'index d'abord, une estimation d'après le format
    pour un fichier pas encore relu (`isLossless`) ;
  - codec d'un WAV (KAN-125, `Codec::of_wav`) : lu dans son bloc `fmt `. Des
    échantillons (PCM, flottants) ou du FLAC : sans perte ; tout autre codec : avec
    perte, nommé s'il est connu (« WAV, avec perte (MP3) ») ;
  - MP3 dans un en-tête WAV (KAN-125, `in_wav_header`) : relu comme un MP3, donc avec
    l'ID3v1 posé après la fin du WAV. Nommé `.mp3`, il est dit MP3 ; sinon, WAV de
    codec MP3. Si les tags du WAV (`LIST INFO`, `id3 `) donnent un titre, un artiste ou
    un album, il reste un WAV, avec eux. Un `.wav` que lofty refuse faute de bloc
    `fact` se lit de la même façon (étape 26 : ceux marqués illisibles sont relus) ;
  - tags abîmés (KAN-97, `WAYS` de `track.rs`) : chaque lecture n'est tentée que si la
    précédente a échoué sur le contenu du fichier. D'abord `BestAttempt` ; puis
    `Relaxed`, qui laisse de côté une date mal écrite, dont l'année est reprise si elle
    se lit simplement (`id3v2_year.rs` : quatre chiffres en tête ou en fin, lus dans le
    cadre lui-même) ; puis le format de l'extension (des octets entre le tag et le son
    font prendre un MP3 pour de l'AAC) ; enfin sans les tags (`tags_unreadable`, contrôle
    « Tags illisibles » de la Santé). L'écriture des tags reste stricte : ces fichiers
    sont refusés (`Damaged`).
  - Lyrics3 (KAN-138) : un bloc ancien à la fin d'un MP3, avant l'ID3v1 (des paroles, et
    une version longue du titre, de l'artiste et de l'album de l'ID3v1). lofty les lit
    depuis la 0.26 ; Kanade les laisse de côté comme avant (`read_typed`) : ni montrés
    dans les blocs de la Santé, ni comparés, ni lus pour une valeur. Fréquents dans les
    MP3 des années 2000 (un sur 130 dans une vraie bibliothèque essayée).
- Plusieurs artistes ou genres dans un tag (KAN-59, `library/names.rs`,
  `src/lib/names.ts`) : règles communes avec Ongaku dans `docs/artistes-genres.md`, à
  garder pareilles. Chaque valeur du tag, coupée aux « ; » (jamais « , », « & » ni « / »),
  chaque nom une fois, puis « feat. » dans chaque nom d'artiste.
  - La première valeur reste dans `tracks` (`artist`, `album_artist`, `genre`) : ce qui
    désigne un morceau ne change pas (fichier déplacé, favoris échangés, rangement,
    écoutes, ListenBrainz). Les suivantes dans la table liée `track_names` (étape 27),
    gardées par `names::keep` ; un morceau lu seul les reçoit par `MORE_NAMES_SQL`, ce qui
    lit toute la bibliothèque par `names::of_all` (peu de morceaux en ont).
  - Ce qui est montré, cherché ou filtré a toutes les valeurs, jointes par « ; »
    (`Track::artist_text`, `MoreNames::joined`) : les couper les redonne toutes. Une
    nouvelle lecture de ces colonnes choisit donc entre la première et le texte joint.
  - Côté interface, jamais `track.artist` ni `track.genre` pour ranger ou comparer :
    `namesOf`, `firstName`, `mainNames`, `mapNames` (remplacer un nom, les autres gardés)
    et `genresOf` de `search.ts`.
  - Écrire (`list_of`, `tag_write.rs`) : un champ dont le texte montré n'a pas changé
    n'est pas réécrit ; sinon, des valeurs séparées si le fichier en avait plusieurs.
  - Mesuré en release sur 50 000 morceaux (`list_cost`) : la liste en 136 ms et 15,8 Mo
    (inchangé) ; si tous ont deux artistes, deux genres et un ReplayGain, 280 ms et
    16,6 Mo. Côté interface, albums, artistes, genres et Santé se calculent dans le même
    temps qu'avant (chaque tag d'artiste n'est coupé qu'une fois par liste).
- WMA (KAN-100, `library/asf.rs`) : lofty ne lit pas l'ASF, Kanade lit l'en-tête
  lui-même, en lecture seule (l'écriture des tags reste refusée, KAN-7).
  - Reconnu par son contenu (le GUID de l'en-tête), dans `track::parse` : un WMA nommé
    `.mp3` se lit, un MP3 nommé `.wma` aussi, tous deux marqués `extension_mismatch`.
  - Durée (durée de lecture moins le preroll ; celle de VLC n'a pas le preroll, prise
    telle quelle quand elle est plus courte), débit du flux audio, fréquence, canaux,
    codec (« WMA Pro », « WMA Lossless », sans perte pour ce dernier seulement).
  - Tags : Content Description (`Title`, `Author`, `Description`), Extended Content
    Description et, dans le Header Extension, Metadata et Metadata Library (où le
    Lecteur Windows Media met une pochette de plus de 64 Ko). Noms des champs dans
    `asf::fill` (`WM/AlbumTitle`, `WM/TrackNumber`, `WM/PartOfSet`…), comparés sans la
    casse. Bloc de tags : « ASF ». Note : `WM/SharedUserRating` (`docs/notes.md`).
  - `read_cover` et `read_pictures` lisent aussi l'ASF.
  - Bornes : chaque taille vérifiée dans l'objet qui la tient, rien d'alloué avant
    d'être lu, une valeur de plus de `ALLOCATION_LIMIT` sautée (une pochette sautée
    compte quand même), 64 Mo et 4 096 champs gardés au plus. Un objet qui dépasse
    l'en-tête : fichier abîmé ; un champ qui dépasse son objet : la fin de l'objet est
    laissée. Paniques rattrapées comme celles de lofty. Fuzzing en mémoire
    (`fuzzed_headers_are_errors_never_panics`, aussi chaque semaine dans `fuzz.yml`)
    et dans celui des fichiers.
  - Les tests écrivent leurs propres objets ASF (`asf/tests.rs`, `tagged_wma`) sur
    `tests/fixtures/tone.wma` (VLC, WMA 2 mono).
- Albums (`src/lib/albums.ts`, onglet « Albums » de la page Musique) : regroupés dans
  l'interface, à partir des mêmes lignes que la liste. Règles :
  - un album = titre + artiste de l'album, sans casse ni accents ; de plusieurs artistes
    de l'album, le premier compte, et l'album est sur la page de chacun (KAN-59) ;
  - une année différente donne un autre album ;
  - des dossiers fusionnent si leurs numéros disque/piste ne se recouvrent pas (CD1/CD2),
    sinon deux albums nommés par leur dossier ;
  - un dossier « CD2 » donne le disque quand le tag manque ;
  - sans tag d'album : un « Sans album » par artiste.
- Artistes (`src/lib/artists.ts`, onglet « Artistes ») : tirés des albums.
  - La liste montre les artistes d'album ; une case ajoute ceux des seuls morceaux
    (invités, compilations).
  - « A feat. B » est rangé sous A, B en invité (réglage `groupFeaturing`, activé par
    défaut). La coupe suit la règle d'Ongaku (ONG-21, `src/lib/featuring.ts`) : seulement
    « feat », « ft », « featuring », jamais « & » ni une virgule. Garder les deux apps
    pareilles.
  - « Various Artists », « VA », « Compilation »… : une seule entrée « Artistes divers »,
    en fin de liste, après « Artiste inconnu ».
  - Le dernier départage d'un tri compare les clés code par code (`byCode`) : le
    collator prend « Strauß » et « Strauss » pour égaux.
- Genres (KAN-111, `src/lib/genres.ts`, onglet « Genres », `GenresView.tsx`,
  `GenrePage.tsx`) :
  - un genre se reconnaît comme dans le filtre et les statistiques (`genresOf` de
    `search.ts`) : sans casse, accents ni espaces autour. « Rock; Pop » est sous chacun
    (KAN-59). Le nom est l'écriture la plus fréquente ; les morceaux sans genre font
    « Sans genre », en fin de liste ;
  - tirés des albums (`groupGenres`, gardé par liste comme `groupAlbums`) : un album va
    sous chaque genre de ses morceaux, et la pochette d'un genre est celle de l'album
    qui en a le plus. Mesuré sur 50 000 morceaux : 5 à 16 ms ;
  - la page d'un genre : ses albums par artiste, 60 à la fois (« Afficher … de plus »),
    puis ses morceaux. Ce qui y est lu vient du genre (`Origin::Genre`) ;
  - la liste (`CoverList.tsx`) et l'en-tête de la page (`TracksActions` de
    `TrackGroup.tsx`) sont ceux des artistes.
- Dossiers (KAN-112, `src/lib/folders.ts`, onglet « Dossiers », `FoldersView.tsx`) :
  - l'arbre se fait dans l'interface, avec les chemins que la liste a déjà
    (`folderTree`, gardé par liste et par bibliothèques) : sous la racine de la
    bibliothèque du morceau, un dossier par chemin sans la casse. Un chemin est
    montré, jamais renvoyé à Rust (KAN-23) : ce qu'on fait d'un dossier part avec les
    identifiants de ses morceaux. Seuls les dossiers qui tiennent un morceau existent ;
  - toute la musique commence aux racines des bibliothèques, une bibliothèque à sa
    racine, sans en-tête (le titre et « Lire » de la page suffisent) ;
  - un dossier : son chemin, ses boutons (ceux d'un artiste, sur tous ses morceaux),
    ses dossiers 100 à la fois, puis ses propres morceaux. Le fil d'Ariane et Échap
    remontent, le clavier sur le dossier quitté. Un dossier parti (scan, recherche) :
    le plus proche au-dessus (`nearest`) ;
  - « Lire » : ses morceaux comme l'Explorateur les range (`folderTracks` : les siens
    par nom de fichier, puis chaque dossier), depuis le dossier (`Origin::Directory`),
    ou depuis la bibliothèque pour sa racine ;
  - mesuré sur 50 000 morceaux (5 251 dossiers) : l'arbre en 24 à 39 ms, les 45 945
    morceaux d'une racine rangés en 43 à 62 ms à son ouverture.
- Lire et ranger depuis une tuile ou une ligne (KAN-174, `src/lib/groups.ts`,
  `TilePlay.tsx`, `GroupMenu.tsx`) : un album, un artiste, un genre ou un dossier, sans
  l'ouvrir, dans l'onglet comme sur le Mur.
  - Un `Group` dit son nom, l'origine de ce qu'il joue et ses morceaux, dans l'ordre de sa
    page (`tracks`, calculés à la demande : `lazily`). Une nouvelle liste de ce genre en
    donne un.
  - Le bouton rond se voit sous la souris, sous le clavier, et sur ce qui joue, où il met en
    pause (`playAllDoes`). Ctrl+Entrée fait la même chose. Dans une grille ou une liste
    (`role="listbox"`), dont les lignes ne contiennent pas de bouton, il est seulement
    dessiné : la liste répond à son clic (`data-play`). À côté d'un vrai bouton (la page d'un
    artiste), c'en est un.
  - Clic droit, touche Menu ou Maj+F10 (`isMenuKey`) : `GroupMenu`. La tuile reste marquée
    (`asked`), et le clavier y revient (`useGiveBack`).
  - Les lignes de la médiathèque aussi (KAN-185, `src/lib/sideMenu.ts`, `SideMenus.tsx`) : une
    liste, un groupe, une liste automatique, une bibliothèque (`SideThing`). Double clic : lire
    (jamais une pause) ; Ctrl+Entrée : comme le bouton rond ; F2 et « Renommer… » : le nom se
    tape sous la ligne (`NameHere`), sauf F2 sur la liste montrée, dont la page a le sien.
    - Un seul `SideMenus` pour la fenêtre, comme `QueueMenus` : la colonne peut être dans un
      volet, fermé avant la question ou la fenêtre que son menu ouvre.
    - Les morceaux sont lus par `read` au moment de jouer, jamais avant. Ceux d'une bibliothèque,
      dans l'ordre de la page Musique (`libraryOrder`).
    - Ce qu'il partage avec « Plus » d'une liste est dans `playlistEntries.ts` et
      `ExportPlaylist.tsx`. Une modification dite par un avis, d'où qu'elle vienne : `editsSaid`.
- En-tête d'une page (KAN-170, `GroupHeader.tsx`, règles dans `docs/interface.md`) : le même
  pour un album, un artiste, un genre, un dossier, une liste, un groupe de listes et les
  Favoris. Une nouvelle page de ce genre le prend aussi.
  - `GroupHeader` : l'image, ce que c'est, le nom, une ligne par fait. `GroupActions` : une
    seule rangée, « Lire », « Lancer un mix », « Ajouter à une liste… », puis « Plus ». Une
    action de plus va dans « Plus », jamais dans la rangée.
  - `useGroupEntries` (`groupEntries.ts`) : les entrées de « Plus » communes à ces pages. Chaque
    page les range et y met les siennes.
  - Il suit sa propre largeur (`@container`) : l'image et le titre rapetissent, puis les
    boutons ne gardent que leur icône (`.action-word`). Jamais deux rangées, jusqu'à 860 px
    avec le texte à 130 %.
  - Page Listes (KAN-186) : elle commence par la pochette et le titre. Tout ce qui crée une
    liste est dans un menu, « Créer ou importer » (`useMakeLists`) : le « + » de la colonne,
    le bouton de celle de la classique, et la page tant qu'il n'y a aucune liste.
    - Ce qu'on y fait est dans la place (`doing` : `rule`, `rename`), posé d'où l'on veut ; il
      part avec elle, « Précédent » n'y ramène jamais. « Annuler » une nouvelle règle rend la
      page d'avant.
    - Renommer : F2 où que soit le clavier (`askRename`), double clic sur le titre
      (`NamedHeading`), « Renommer… ».
    - Une liste se glisse sur un dossier de la colonne, ou en dehors (`followDrag` de
      `src/lib/drag.ts`, Échap l'arrête) : un nouveau glisser vers une cible le prend aussi.
    - « Ajouter à une liste… » (KAN-187, `PlaylistChooser.tsx`, `playlistsToAddTo`) : les
      trois dernières listes changées d'abord, puis les autres par nom. Dès huit, un champ
      qui a le clavier (`data-first`, que `Menu` suit) : Entrée prend la première trouvée.
    - Le compte rendu d'un import est dans `usePlaylists` (`report`), pour tout endroit qui
      importe ; les morceaux y sont lus par `read` d'`useTrackStore`, sans page qui les montre.
  - Un album, un artiste, un genre ou un dossier ouvert a toute la page (KAN-169, `opened` de
    `TracksPage.tsx`) : ni titre, ni onglets, ni « Lire » de la musique. Au-dessus, un fil
    d'Ariane (`Trail.tsx`), fait d'étapes (`Step` : un nom, et comment y revenir par `close`) ;
    la page en donne le début (`trail`), chaque vue ajoute les siennes. Échap revient à la
    dernière (`useEscapeBack`). Le titre de la page est son seul `h1`, et prend le clavier.
    - Mesuré à 1 440 × 900, « En cours » ouverte : la pochette et dix pistes d'un album, 11 px
      de reste (six pistes avant). Une ligne de plus dans l'en-tête en coûte une.
    - Tests : `openTab`, `backTo` et `trailOf` (`src/dev/testPages.ts`).
- Accueil (KAN-213, `src/lib/home.ts`, `HomePage.tsx`, `src/lib/opening.ts`) : la page où Kanade
  s'ouvre. Quatre rangées de pochettes : « Reprendre », « Ajoutés récemment », « Les plus écoutés
  ces 30 derniers jours », « Favoris au hasard ». Une rangée vide n'est pas montrée.
  - Rien de nouveau n'est mesuré : la liste des morceaux, l'historique d'écoute, et les dernières
    listes jouées (album, liste, liste automatique, favoris), que `App` garde dans le stockage du
    navigateur (`keepRecent`, `kanade.recents`, 24 au plus). Trop peu encore : les albums des
    derniers morceaux écoutés. Ce qui est gardé est un `PlayOrigin`, cherché de nouveau à
    l'ouverture de la page : disparu, il n'est pas montré.
  - Seulement ce qui peut jouer (`playableAlbums`). Comme partout, le bouton rond lit, un clic
    ouvre, un clic droit a le menu du groupe.
  - Les rangées viennent toutes à la fois, et ce qu'on y lit n'en déplace aucune tant que la page
    est ouverte. Le tirage des favoris suit un numéro (`drawnFavourites`), gardé avec la place.
  - Une rangée tient sur une ligne : de deux à huit pochettes selon sa largeur (`@container home`).
  - Réglage `opensHome` (au pied de la page, activé par défaut) : décoché, Kanade s'ouvre sur
    Musique. Lu dans une copie du stockage du navigateur (`openingPlace`), pour que la bonne page
    soit là tout de suite. Le mur de pochettes s'ouvre toujours sur lui-même.
  - Mesuré sur 50 000 morceaux : 35 ms pour les quatre rangées, après le groupement en albums
    (160 ms, gardé, le même que celui de l'onglet Albums).
  - Tests : `src/dev/testSetup.ts` les fait tous commencer sur Musique ; ceux de l'accueil retirent
    ce remplacement (`vi.unmock("../lib/opening")`).
- Premier lancement (KAN-193, `Welcome.tsx`, `blank` d'`useMusic`) : sans aucun morceau dans
  Kanade, l'accueil prend la place de la musique, ni titre de page, ni onglets, ni recherche ;
  puis la progression du premier scan, jusqu'aux premiers morceaux. Commun à la page Musique et
  au mur. Une bibliothèque vide à côté d'autres garde les onglets (`NoMusic`). L'icône vient de
  `src-tauri/icons` : elle suit celle de l'app.
- Clavier et lecteur d'écran (KAN-191, règles dans `docs/interface.md`,
  `src/accessibility.test.tsx`) :
  - une page qui s'ouvre prend le clavier sur son titre (`usePageTitle`, `pageTitle.ts`) ; une
    nouvelle page a donc un `h1`. De même quand ce qui avait le clavier part avec sa place ;
  - l'infobulle d'un bouton (`title`) se montre aussi sous le clavier (`FocusTips.tsx`, monté
    par `App`) ;
  - une sélection de plusieurs morceaux est lue à voix haute (`ChosenSaid` de `TrackTable`) ;
  - le cœur et les étoiles d'une ligne font 24 px : la colonne Note en fait 120, et le titre
    cède jusqu'à 104 px pour que les colonnes tiennent à 1 440.
- Actif, sélectionné, en lecture (KAN-204, « The three states » en tête de `base.css`, règles dans
  `docs/interface.md`) : un habillage par état, écrit une fois pour tous les écrans. Une page, un
  onglet, un bouton en marche : un fond gris et un trait de la couleur principale ; une ligne
  sélectionnée : toute teintée ; ce qui joue : le haut-parleur et le titre en couleur. Un nouvel
  endroit s'ajoute à leurs listes, jamais par une règle à lui (un test de `src/styles.test.ts`).
- Mots de l'interface (KAN-190, règles dans `docs/interface.md`) : « … » sur ce qui ouvre une
  fenêtre, une question ou un formulaire ; « dossier » pour un dossier du disque seulement (des
  listes se rangent dans un « groupe ») ; un message venu de Rust passe par `told`
  (`src/lib/windowsError.ts`) avant d'être montré, jamais « os error ».
- Menus (KAN-172, `Menu.tsx`, règles dans `docs/interface.md`) : un menu est écrit en
  groupes (`MenuGroups`), des données que lui seul dessine. `TrackMenu`, `GroupMenu`,
  `QueueMenu` et « Plus » en sont faits ; un nouveau menu aussi.
  - Ouvert à la souris (`x`, `y`), ou par un bouton (`MenuButton.tsx`, `from`) : sous lui, ou
    au-dessus quand la place manque (`placeUnder`). Fermé, le bouton reprend le clavier.
  - Une entrée (`MenuEntry`) dit son nom, son icône, la touche qui fait pareil (`keys`),
    pourquoi elle ne sert pas maintenant (`why`, grisée), si elle retire quelque chose
    (`danger`, en rouge, toujours la dernière), si elle est le choix en cours parmi quelques
    autres (`checked`). Une entrée absente, un groupe ou un sous-menu vide ne laissent rien.
  - `panel` : ce qui prend la place des entrées une fois choisie (choisir une liste, suivre un
    dossier).
  - Le premier niveau du menu d'un morceau tient en 14 lignes, celui d'une liste compris
    (un test) : une nouvelle entrée va dans un sous-menu (Tags, Pochette, Fichier, Envoyer).
  - `keys` ne se dit que si la touche fait la même chose là où le menu s'ouvre : Entrée sur
    une seule ligne lit la liste depuis elle, donc « Lire » ne la montre que pour plusieurs.
  - Un sous-menu est un autre `.track-menu`, monté sur `document.body` et placé par
    `placeBeside` : à droite de son entrée, à gauche quand la place manque. Un clic dehors
    est donc un clic hors de tout `.track-menu`.
  - Clavier : ↑ et ↓ (une rangée comme le cœur et les étoiles, `.menu-along`, est un seul
    arrêt, ← et → la parcourent), → ou Entrée ouvre un sous-menu, ← ou Échap le ferme et
    revient sur son entrée. À la souris, il s'ouvre après 150 ms ; le clavier n'est jamais
    laissé dans un sous-menu qui part.
  - Tests : `src/dev/testMenus.ts` (`chooseIn` pour une entrée d'un sous-menu, `chooseMore`
    pour une de « Plus », `createOrImport`, `labelsOf` pour les noms sans leur touche).
- Recherche et filtres (`src/lib/search.ts`, barre au-dessus des onglets) : en
  mémoire, comme le tri.
  - Chaque morceau a un texte normalisé (`searchText`), fait une fois et préparé en
    arrière-plan à l'arrivée de la liste (`warmSearch`).
  - Mesuré sur 50 000 morceaux : préparation d'environ 450 ms en étapes de 9 ms ;
    recherche en 10 à 15 ms ; nombres du panneau en 20 à 40 ms.
  - Pas de SQL, donc rien de tapé n'atteint une requête.
  - Panneau des filtres (KAN-188, `FilterPanel.tsx`) : une seule barre de défilement, aucune
    à 1 440 × 900. Les dix genres les plus fréquents, un champ pour les autres
    (`genresFound`), sur une hauteur qui ne change pas pendant la frappe.
    - « Enregistrer comme liste par règle… » (`ruleDraft`) : ce qu'une règle sait dire
      remplit l'éditeur (`doing` de la place) ; le reste y est nommé, jamais laissé de côté
      en silence. Un nouveau filtre va dans l'un ou l'autre.
  - Un panneau ou un menu qui se ferme sur Échap écoute en capture et marque la touche
    traitée, pour que la page dessous (un artiste, un album) ne recule pas aussi.
  - Résultats (KAN-173, `src/lib/results.ts`, `FoundGroups.tsx`) : dès qu'un mot est tapé,
    une rangée d'artistes et d'albums au-dessus de l'onglet, sauf ceux qu'il liste déjà ;
    sur le Mur, les artistes. D'abord ce que la recherche nomme, artistes puis albums, puis
    ceux des morceaux trouvés. Un clic ouvre la page entière (`useGoTo`), la recherche vidée ; « Précédent »
    rend les résultats. Le nombre de cartes suit la largeur (`data-rank`).
    - Une hauteur toujours pareille, et le nombre trouvé dans le champ (`said`) : rien ne
      bouge pendant la frappe. Un nouvel élément de la recherche garde cette règle.
    - Mots marqués dans les lignes : `Marked`, d'après `foundIn`, qui retrouve dans le texte
      écrit ce que `searchText` compare. Une nouvelle liste qui se cherche l'utilise.
    - Entrée ou ↓ dans le champ : `goToList` (`LIST_KEY`), que prend la liste montée par
      son `JumpTo` ; sans elle, la première chose de l'onglet.
    - Mesuré sur 50 000 morceaux : 9 à 47 ms par recherche ; la première fait les groupes
      (200 ms), gardés ensuite.
- Santé de la bibliothèque (KAN-28, page « Santé », `src/lib/health.ts`) : chaque contrôle
  est une fonction pure sur les mêmes lignes que la liste, calculée dans l'interface (pas
  de cache). Seule la présence d'une image de pochette dans un dossier est demandée au
  Rust (`tracks_without_folder_cover`, par identifiant). Les règles sont dans
  `docs/sante.md`, à garder pareilles qu'Ongaku (ONG-59). Les signalements ignorés vont
  dans `settings` (`health_ignored`), par `useIgnored`, commun avec les Doublons : chaque
  changement se voit tout de suite, les écritures se suivent, une écriture refusée
  n'annule que le sien (KAN-89). Mesuré sur 50 000 morceaux : albums en 95 ms, puis
  contrôles en 100 ms, lancés juste après l'affichage de la page.
  - KAN-47 : ce que la liste n'a pas (pochette des tags, blocs de tags, extension,
    total de pistes, et les fichiers que le dernier modèle de rangement déplacerait)
    vient de `health_details` (`library/health.rs`), demandé à l'ouverture de la page ;
    ses contrôles sont dans `src/lib/healthDetails.ts`, en attente (« … ») jusqu'à la
    réponse. « Caractères cassés » et « Version avec perte en trop » se calculent sur
    les lignes, dans `health.ts`. Le chemin attendu d'un fichier est celui du rangement
    (`tidy::Targets`), le même pour les deux.
  - Fichiers illisibles (KAN-102, `library/unreadable.rs`, règles dans `docs/sante.md`) :
    - pourquoi un fichier ne se lit pas est un `ReadCause`, cherché après l'échec
      seulement (`read_track`) : le message de lofty ne départage pas un fichier vide,
      des zéros et un FLAC coupé. Gardé en un mot dans `status_cause` (étape 22), le
      message restant dans `status_reason`. Sans raison (marqué par une version plus
      ancienne), le scan suivant relit le fichier une fois (`retry`) ;
    - la phrase en français est faite en Rust (`ReadCause::sentence`), la même pour la
      Santé (`health_details`, `unreadable`), les erreurs d'un scan et leur export ;
    - les colonnes d'un état se lisent par `STATUS_COLUMNS` et `status_from_row`
      (`index.rs`), jamais recopiées ;
    - corbeille : `unreadable_trash` (des identifiants), seulement pour une raison
      `disposable`, par le module commun (KAN-94, plus bas) ;
    - un fichier devenu illisible, ou pour une autre raison, compte dans `updated` de la
      surveillance (`ScanReport::marked`) : la liste est relue après une annulation ;
    - « Non joués par le lecteur intégré » : `PLAYED_FORMATS` (`search.ts`), comparé à
      `READ` de `audio/mod.rs` par un test Rust.
  - Mesuré sur 50 000 morceaux : `health_details` en 585 ms et 4,2 Mo, quand le modèle
    les déplacerait tous (`health_cost`) ; contrôles des lignes en 260 ms (127 ms avant
    KAN-47, surtout les doublons probables), ceux des détails en 70 ms.
- Doublons (KAN-9, page « Doublons », `library/duplicates.rs`, `src/lib/duplicates.ts`) :
  - trois niveaux, règles dans `docs/sante.md` (communes avec ONG-59) :
    - le Rust trouve les fichiers identiques (empreinte du fichier entier, seulement entre
      fichiers de même taille et de même format) et le même son (`print` de KAN-41) ;
    - l'interface trouve les « probables » d'après les tags, et propose celui à garder.
  - Empreinte du fichier entier gardée (KAN-105) : colonnes `whole_hash`, `whole_size`
    et `whole_ms` de `tracks` (étape 20), la taille et la date du fichier haché. Une
    recherche ne relit que les fichiers changés depuis. Ce qu'elle hache, même
    arrêtée, est écrit par le fil des scans (`Scanner::keep_hashes`) : la recherche
    n'attend aucune commande (KAN-103).
  - Une recherche plus récente arrête la précédente (`duplicate_searches`, un
    compteur) : elle ne lit plus de fichier et répond `duplicates_outdated`, que
    l'interface ignore (`whileLive`, page Doublons et lien de la Santé).
  - « Ce ne sont pas des doublons » va avec les signalements ignorés (`doublons|12,40`).
  - Un groupe (KAN-194) dit une fois ce que ses copies ont en commun, puis, copie par copie,
    seulement ce qui les distingue (`compareCopies`), et leur chemin avec la partie qui
    diffère en gras (`pathsApart`) : jamais un tableau, rien n'y défile en largeur. Une
    nouvelle donnée à comparer s'ajoute à `FACTS`. Les dix premiers groupes sont ouverts, les
    autres pliés. « Ne garder qu'une copie par groupe… » : les fichiers identiques seulement,
    les autres se comparent un par un.
  - Un doublon ne part que si le morceau gardé est sur le disque (KAN-83). Favori, note
    et listes passent au morceau gardé. Le reste est dans le module commun, ci-dessous.
  - Mesuré sur 50 000 morceaux : les probables en 160 à 220 ms dans l'interface.
- Corbeille (KAN-94, `library/bin.rs`, `src/lib/useTrash.ts`) : un seul chemin pour les
  doublons (`duplicates_trash`), les fichiers illisibles (`unreadable_trash`) et les
  morceaux choisis dans une liste (`tracks_trash`, « Mettre à la corbeille… » du menu d'un
  morceau ou d'une sélection).
  - Corbeille de Windows par la crate `trash`, derrière le trait `Bin` : les tests
    utilisent un dossier (`bin/tests.rs`, `FolderBin`), jamais la corbeille du PC. Sur
    un disque sans corbeille (clé, réseau), Windows refuse : rien n'est supprimé.
  - Des identifiants seulement. Un fichier ne part que s'il est sous une bibliothèque,
    tel que l'index l'a lu, et pas seulement sur OneDrive (`online_only`) : il ne
    passerait pas par la corbeille du PC, donc l'annulation ne le retrouverait pas.
  - Un chemin dont un dossier ou le nom finit par un point ou une espace est refusé
    (`trimmed`, `paths::trimmed_by_windows`, KAN-108) : la crate `trash` passe par le
    shell sans `\\?\`, qui les retire, et `Album.\x` deviendrait `Album\x`.
  - Un morceau envoyé sort des listes tout de suite : `status_cause` à `binned`, que
    `SHOWN` (`bin.rs`) cache de la liste, du nombre de favoris et de celui des
    bibliothèques. Toute lecture qui montre des morceaux non présents passe par `SHOWN`.
    Il reste `KEEP_GONE_MS` dans l'index, puis en sort. Son fichier revenu (annulation,
    ou restauré à la main), le scan le remontre, même identifiant.
  - Choisi dans une liste ou illisible, il sort aussi de ses listes faites à la main ;
    sa place dans chacune va dans le journal (`Place`), et l'annulation l'y remet. Une
    liste supprimée ou devenue « par règle » depuis est laissée.
  - « Annuler » remet les fichiers de la dernière mise à la corbeille (`trash_journal`
    dans `settings`) et relit leurs dossiers. Le journal est écrit pendant l'envoi
    (toutes les 2 s au plus, `SAVE_EVERY`) et quelle que soit sa fin, une erreur
    comprise (KAN-83), dans la transaction qui change l'index et les listes.
  - Chaque envoi et chaque annulation dit `libraries-changed` : les listes se relisent
    là, aucune page ne le demande.
  - Un `.lrc` reste à côté : seul le fichier du morceau part.
  - Interface : `useBinning.ts` et `BinDialog.tsx`, montés par `TrackActions.tsx` comme le
    rangement ; `Trash.tsx` est commun aux pages Doublons et Santé. La fenêtre nomme les
    listes faites à la main que les morceaux quittent (`leavingText`). Tout est parti : un
    avis avec « Annuler » (KAN-176) ; sinon elle dit ce qui reste, et pourquoi.
- Liste en CSV (KAN-94, `src/lib/csv.ts`, `ListExport.tsx`, `tracks_save_csv`) :
  « Exporter en CSV… » à côté de « Colonnes », donc aussi dans Favoris et Listes.
  - Ce que le tableau montre : ses colonnes visibles, dans leur ordre, ses morceaux
    filtrés et triés. Pour un tableur en français : UTF-8 avec sa marque, `;`, virgule
    décimale, guillemets de la RFC 4180.
  - Une colonne dessinée, ou dont le texte a une unité, est donnée en nombre, l'unité
    dans l'en-tête (`FIELDS`). Une nouvelle colonne de ce genre s'y ajoute ; les autres
    donnent leur `text`.
  - Une cellule de texte qui commence par `=`, `+`, `-`, `@`, une tabulation ou un retour
    (pleine chasse comprise) reçoit une apostrophe : un titre vient de n'importe où, et un
    tableur l'exécuterait. Jamais un nombre fait par Kanade (un gain est négatif).
  - Rust ouvre le dialogue et écrit (`whole_file`), 256 Mo au plus. Mesuré sur 50 000
    morceaux, toutes les colonnes : 400 ms et 13 Mo.
- Lire avec un lecteur installé (KAN-45, `src-tauri/src/player/`, `src/lib/player.ts`) :
  - les lecteurs sont lus dans le registre (`player/registry.rs`, crate
    `windows-registry` en 0.101 ; le module de mise à jour amène aussi la 0.6, gardée
    par choix le 30/11/2026, aucune faille connue dans l'une ni l'autre) :
    `RegisteredApplications`, les
    « Ouvrir avec » des extensions audio, et le choix de Windows (`UserChoice`) ;
  - le registre et le lancement passent par des traits (`Registry`, `Launcher`),
    simulés dans les tests ; aucun vrai lecteur ne démarre en test ;
  - toujours un programme par son chemin complet (KAN-91) : un nom seul se chercherait
    dans le dossier courant, puis dans le `PATH`. Un lecteur dont le registre ne donne
    que le nom est laissé de côté ; ceux de Windows (`explorer.exe`, `rundll32.exe`)
    passent par `windows_program`, dans le dossier que donne l'API de Windows
    (`windows_folder`), jamais dans `%SystemRoot%` ni un `C:\Windows` écrit en dur ;
  - jamais proposé comme lecteur : un programme qui exécuterait le fichier (interpréteurs
    de scripts, `msiexec`…), la liste `NOT_PLAYERS` ;
  - Rust lance le programme lui-même, chaque fichier en argument séparé : jamais de
    `cmd /c`. Au-delà de 32 000 caractères, une liste M3U8 dans `cache\playlists` ;
  - les options des lecteurs connus (VLC, foobar2000, AIMP, MusicBee, Winamp) sont
    dans `KNOWN` (`player/mod.rs`), à vérifier sur le PC ;
  - une app du Store n'a pas de .exe : le premier morceau s'ouvre par l'Explorateur ;
  - icônes par la crate `file_icon_provider` (MIT) : le code `unsafe` reste dans la
    crate ;
  - l'interface désigne un lecteur par son `id` (jamais un chemin), un morceau par son
    identifiant. Le choix est gardé dans `settings` (`library/playback.rs`) ;
  - double clic : la ligne ; Entrée et le menu : la sélection. Des fichiers « en
    ligne uniquement » : l'interface demande avant (`allowOnline`).
- Lecteur intégré (KAN-8, `src-tauri/src/audio/`, `src/lib/audio.ts`, `NowPlaying.tsx`) :
  le choix par défaut de « Lire avec » (Réglages › Lecture, id `builtin`).
  - Son décodé par Symphonia et joué par rodio (cpal, WASAPI), sur ses propres fils :
    la lecture continue fenêtre réduite. Formats lus : MP3, FLAC, MP4 (AAC, ALAC), Ogg
    Vorbis, Opus (KAN-101), WAV, AIFF (`audio::reads`). L'APE, le WavPack, le Musepack
    et le WMA sont laissés de côté ; s'il n'y a qu'eux, le lecteur de Windows les lit.
  - Décodé en avance (KAN-65, `audio/ahead.rs`) : rodio tire le son sur le fil de la
    carte son, qui n'en garde qu'environ 50 ms ; une lecture lente du disque y coupait
    le son. Chaque morceau est donc lu et décodé par un fil à lui, 3 s avant d'être
    entendu, et la carte son ne prend que ce qui est prêt. En retard, elle attend
    500 ms au plus, puis prend du silence jusqu'au retour du son : rien n'est perdu,
    et la pause ou le volume répondent pendant qu'un disque ne répond pas. Un seek est
    fait par ce fil ; une panique du décodeur y termine le morceau.
    Un test qui lit le son l'ouvre par `Ahead::patient` (`Speaker::append` le fait) : il
    attend le son 60 s, sinon un runner chargé lui donne du silence (KAN-120).
    Un test qui va ailleurs dans un morceau passe par `seek_while_pulled` (KAN-160) : le
    son n'y est tiré que par petits bouts, sinon le morceau finit avant que le fil du
    saut ait demandé, ou repris la main.
  - Priorité du fil de la carte son (KAN-149) : celle que Windows garde à l'audio
    (classe « Audio »). En priorité normale, une compilation qui met le processeur à
    100 % le réveillait trop tard, et le son coupait.
    - Donnée par l'option `realtime` de cpal, que rodio n'active pas : d'où `cpal` dans
      `Cargo.toml`, à la version de celui de rodio (les monter ensemble). Kanade nomme
      `cpal`, jamais `rodio::cpal` : deux versions ne compilent pas. Le test
      `the_sound_card_is_served_with_the_audio_priority` échoue si l'option se perd.
    - Une priorité refusée n'arrête pas la lecture (`raise`, `PRIORITY_REFUSED`) : cpal
      en essaie deux, et la seconde refusée ne se reconnaît qu'à son message.
    - Ce fil passe donc avant tout le reste du PC : ce qui y tourne reste court, sans
      attente active. Celui qui décode garde la priorité normale, ses 3 s suffisent.
    - Mesuré en release (`late_turns`, à lancer à la main : du silence sur la vraie
      sortie, un seul cœur surchargé), 20 s par essai : jusqu'à 26 coupures et 552 ms de
      retard avant ; aucune et 10,6 ms après. 6 % d'un cœur au plus, égaliseur et
      conversion compris.
  - Fréquence de la sortie (KAN-134, `audio/convert.rs`) : Windows joue presque toujours
    en 48 kHz, la musique est surtout en 44,1 kHz. Kanade convertit lui-même, pour que
    rodio n'ait rien à convertir : rodio 0.23 le fait par interpolation linéaire, et
    repart de zéro à chaque bloc de son, d'où un clic 21 fois par seconde, entendu
    sous un début calme.
    - `Converted` entoure `Held`, juste avant le mélangeur de rodio (`plug`) : un seul
      filtre (sinus cardinal, fenêtre de Kaiser, 32 trames de chaque côté) du début à la
      fin, d'un morceau au suivant compris (sans blanc). À la même fréquence, le son
      passe sans être touché. Il donne aussi le nombre de canaux de la sortie.
    - Une fréquence ou des canaux se lisent après le premier échantillon d'une trame :
      la file de rodio dit ceux du son dont elle vient de sortir.
    - Mesuré en release (`conversion_cost`) : une minute de son en 0,6 s (1 % d'un
      cœur). Sur un vrai morceau, à −100 dB d'une conversion exacte, jusqu'à 20 kHz.
    - Le test `a_track_at_another_rate_than_the_output_has_no_crackle` passe par toute
      la chaîne ; sans `Converted`, il trouve les clics. La version suivante de rodio
      annonce une conversion de qualité (`Source::resample`) : à regarder alors.
  - Un seek est attendu 500 ms au plus (KAN-87) : rodio le demande sur le fil de la
    carte son, et le moteur attend rodio, verrou tenu. Passé ce délai, il est pris et
    du silence joue jusqu'à la réponse du décodeur ; le son d'avant est mis de côté,
    entendu seulement si le seek échoue (`awaited`, `before`).
  - `queue.rs` : la file par identifiant, aléatoire sans répétition avant d'avoir fait
    le tour, répéter (non, tout, un). `engine.rs` : la piste suivante est ajoutée à rodio
    5 s avant la fin de la courante, d'où l'enchaînement sans blanc ; un morceau
    introuvable ou illisible est passé, trois de suite arrêtent ; un format non lu est
    passé sans compter (KAN-101).
  - Le fichier du suivant est ouvert sur un fil à lui (`Output::open_apart`, KAN-87),
    hors du verrou du moteur, puis mis en file (`Sink::queue`) à un tic suivant : un
    disque endormi ne retient aucune commande. Un morceau qui arrive avant que son
    fichier soit ouvert l'attend alors, sans l'ouvrir deux fois (`Preparing`).
  - Une file se lit par paquets (`LibraryService::playables`, 500 par requête, la
    connexion des longues lectures verrouillée une fois, KAN-87 et KAN-103) : « Lire » sur 50 000 morceaux, les fichiers de
    l'Explorateur. Un seul morceau : `one_track`, requête préparée une fois.
  - `clear` et `try_seek` de rodio attendent la sortie : la file de rodio est jetée au
    lieu d'être vidée, et une sortie perdue n'attend plus de seek.
  - Pause et reprise en fondu (KAN-76, `audio/fade.rs`) : 250 ms (`FADE_MS`), au carré
    de l'avancée, frame par frame, sur le son qui va à la sortie (`Fading`, dans
    `Held`). La pause de rodio n'est plus utilisée pour la pause : fondu fini, `Held`
    retient le son (du silence, rien n'est tiré de rodio, la position ne bouge pas).
    - Un seek hors lecture met d'abord le lecteur de rodio en pause, dont le silence
      est tiré : `try_seek` attend ce tirage.
    - Un morceau lu depuis son début part à plein volume (`at_once`) ; après une pause
      ou un seek ailleurs qu'au début, il revient en fondu.
    - Un `Speaker` jeté lâche son son (`let_go`), sinon `Held` le retiendrait à jamais
      dans le mélangeur.
    - Un morceau rechargé en pause (la file change) n'est jamais lancé puis remis en
      pause (`load_current`, `play`) : il s'éteindrait en fondu, audible.
  - Sortie et bibliothèque derrière des traits (`Output`, `Library`) : faux dans les
    tests, `Speakers::silent()` pour les commandes. Aucun test ne sort de son du PC.
  - « Précédent » (`Engine::previous`, seul chemin de tous ses boutons et touches) :
    au-delà de 3 s (`RESTART_AFTER`), le début du morceau ; avec le réglage
    `always_previous` (KAN-145, `PreviousSettings.tsx`, désactivé par défaut, le même
    qu'Ongaku, ONG-99), toujours le morceau d'avant. Au premier de la file, son début, ou
    le dernier si elle se répète (`Queue::has_before`). Gardé dans `Moment`, et dans la
    sauvegarde des données, comme la file sans fin.
    - Un morceau d'avant qui ne peut pas être lu est passé en reculant (KAN-146,
      `Engine::pass`), par la fin si la file se répète. S'il n'y en a aucun, le morceau
      en cours reprend à son début. Mêmes arrêts qu'en avançant : trois introuvables ou
      illisibles de suite, un format non lu ne compte pas.
  - Commandes : `audio_add` (lire, ensuite, à la fin), `audio_control` (les boutons),
    `audio_state`, `audio_queue` (une fenêtre de la file, dans son ordre : 50 000
    morceaux joués depuis une liste), `audio_queue_ids` (les seuls identifiants de
    toute la file, pour « Enregistrer comme liste », KAN-87), `audio_coming` (les
    prochains dans l'ordre de
    lecture, chacun avec sa place dans la file : aléatoire compris, et le début de la file
    après sa fin quand elle se répète, KAN-71). Évènements : `player-state`, et `player-position` quatre fois par
    seconde, écouté par la seule barre de progression.
  - Une ligne de la file est sa place et son morceau (`QueueRow` : `jump`, `remove`,
    `removeAfter`, `move`) : Rust n'agit que s'il y est encore. Un second clic avant la
    nouvelle fenêtre de la file n'agit plus sur le morceau venu à sa place (KAN-89).
  - Ce qui sort de la file se défait (KAN-175, `refill`) : des lignes (`remove`), la suite
    d'une ligne (`removeAfter`, jamais le morceau en cours) ou tout (« Vider »).
    - Le moteur garde les retraits, le dernier rendu d'abord (`Removed`, `Taken` de
      `queue.rs`), jusqu'à ce qu'une autre file joue (`canRefill` de l'état), en mémoire
      seulement.
    - Les lignes reviennent parmi celles qui restent, là où elles étaient, même si la file
      a changé depuis. La musique ne s'arrête pas ; seul un morceau en cours parti
      reprend.
  - Panneau de la file (KAN-175, `QueuePanel.tsx`, `src/lib/queue.ts`) : un clic joue la
    ligne ; Ctrl ou Maj + clic, ou Ctrl+Espace, la choisit (`chooseRow`, des fonctions
    pures). Les lignes choisies se retirent (Suppr) et se déplacent ensemble (Alt+↑/↓,
    ou glissées).
    - Glisser (KAN-114) : par les évènements de pointeur, comme le tableau d'une liste
      (mêmes seuils, `DRAG_START` et `scrollAtEdge` de `drag.ts`). Le clic que fait le
      dépôt est avalé (il la jouerait). ↑, ↓ et ✕ restent pour le clavier.
    - Le clavier suit la ligne déplacée, ou celle qui prend la place d'une ligne retirée
      (`next`).
    - Clic droit (`QueueMenu.tsx`, un seul pour la fenêtre, par `useQueueMenu`) : ce qu'on
      fait de la ligne, puis le menu du morceau (`queued` de `TrackMenu`). Un morceau
      d'aucune liste n'a que les premières entrées.
    - Des morceaux ajoutés à la fin (KAN-184) : un avis avec « Annuler ». Rust dit leurs
      lignes (`added` d'`AudioOutcome`), que l'annulation retire (`addedGesture`).
    - « Ensuite » (`Coming` de `NowSide.tsx`) : un clic joue le morceau, le même menu, et
      « Voir la file » (`showQueue`, un évènement de la fenêtre).
  - S'abonner, puis lire : la fenêtre écoute `player-state` avant de demander
    `audio_state` (`followPlayer`), et laisse une lecture qui répond après un
    évènement. Sinon un morceau lancé pendant l'ouverture de la fenêtre (un fichier
    de l'Explorateur) n'est jamais vu. De même, `handed_unseen` n'est demandé qu'une
    fois `files-opened` écouté.
  - « Lire » d'une liste entière (KAN-123 : `PlayAll`, ou plusieurs morceaux choisis)
    n'envoie pas de morceau de départ (`start` absent) : Rust part du premier, ou en
    aléatoire d'un morceau tiré au hasard (`start_of`, `commands.rs`). Ni un introuvable
    ni un illisible ; un fichier seulement sur OneDrive ou disparu depuis, seulement
    faute d'un autre (200 regardés au plus). Un double clic envoie le sien, qui joue
    d'abord.
  - Double clic : la liste depuis la ligne ; seule la piste de départ, si elle n'est que
    sur OneDrive, fait poser la question. Un autre lecteur lancé met Kanade en pause.
  - File, position, volume, répétition et volume égalisé gardés dans `settings`,
    retrouvés en pause au lancement (`Memory`). Depuis KAN-87, en deux clés :
    - la file seule dans `player_queue`, écrite seulement quand elle change
      (`queue_version`, ou un nouveau tour remélangé) ; 100 000 morceaux font
      1,2 Mo ;
    - le reste dans `player_memory` (`Moment` : position, volume, réglages, et la
      place dans la file, `Place`), quelques centaines d'octets. Une
      `player_memory` d'avant KAN-87 tient aussi la file, relue là (`Former`) ;
    - écrites par un fil à lui (`audio/keeper.rs`, `Keeper`), jamais verrou du
      moteur tenu, une fois par seconde au plus (`EVERY`), et à la fermeture
      (`flush`). Le moteur remet son état (`Engine::keep`) verrou tenu : un état
      remis plus tard est toujours plus récent, et seul le dernier est écrit ;
    - la sauvegarde des données ne lit que `Moment` (`player_moment`).
  - Sortie changée (KAN-55, `Output::changed`, `Speakers` dans `audio/mod.rs`) : cpal
    signale que la sortie de Windows a changé ou que son appareil est parti (toute
    erreur sauf `Xrun` et une priorité refusée, KAN-149). Le son est retenu aussitôt
    (`Held` : du silence, la position ne bouge pas), puis le moteur, au tic suivant,
    demande ce qu'il en est (`Change`) :
    - l'appareil joué est toujours là (casque branché, Windows passe dessus) : en
      lecture, le morceau est rechargé là où il était, sur la nouvelle sortie
      (`reload`, une coupure de l'ordre du quart de seconde) ;
    - il est parti (casque débranché, Bluetooth coupé) : pause là où il en était,
      avis `output_gone` ; « Lecture » rouvre la sortie de Windows ;
    - perdue moins de 2 s après son ouverture : pause aussi, jamais rouverte en boucle.
    Un casque branché sur la même sortie que les haut-parleurs (Realtek à une seule
    sortie) ne change rien pour Windows : le son y passe sans pause.
  - Touches multimédia et pastille de Windows (KAN-55, `media.rs`, crate souvlaki,
    SMTC) : titre, artiste, album, pochette (le JPEG du cache, `cover_file` ; l'icône de
    Kanade sans pochette, sinon l'ancienne resterait), état et position. Un fil à part
    reçoit l'état (`Feed`, un `PlayerEvents` de plus, à côté de `TauriEvents`) et ne
    dit à Windows que ce qui change (`Bridge`) : la position toutes les 5 s, et tout de
    suite après un seek. Une touche ou un bouton devient une commande du moteur
    (`press`) ; avance et retour rapides de 10 s. Windows derrière le trait `System` :
    faux dans les tests. Si Windows refuse ses contrôles, le lecteur joue sans.
  - Boutons de la vignette de la barre des tâches : KAN-70, plus bas.
  - Mini-lecteur : KAN-78, plus bas.
  - Toujours là (KAN-183), dans chaque disposition : « Rien en cours », ce qui demande un
    morceau grisé, le volume, l'aléatoire, la répétition et la file en marche. La page garde donc
    sa hauteur au premier morceau : ce que le lecteur montre avec un morceau a sa place sans lui
    (la pochette, le cœur). Ce qui s'y ajoute se mesure avec et sans morceau, fenêtre étroite et
    texte à 130 % compris. Avec un autre lecteur choisi, il ne vient que pour une file.
    - Une file remplie sans rien en cours attend « Lecture », qui part de son premier morceau
      (`Queue::begin`) : dans la barre, le mini-lecteur, la vignette et les touches.
  - Volume (`Volume.tsx`) : la molette sur son bouton ou son curseur, 5 % par cran
    (`useVolumeWheel`). Un écouteur du navigateur, pas de React : lui seul empêche la colonne de
    défiler.
  - Un clic sur la pochette ouvre la Scène (`ToStage`, `.cover-btn`), sauf sur la Scène.
- Ce qui joue, marqué (KAN-96, `audio/origin.rs`, `src/lib/playing.ts`, `PlayingMark.tsx`,
  `PlayingFrom.tsx`) : le morceau du lecteur intégré et la liste d'où vient sa file.
  - Origine de la file (`Origin`) : une bibliothèque (ou toute la musique), les favoris,
    une liste, un groupe de listes, une liste automatique, un album (titre et artiste),
    un artiste, un genre (KAN-111), un dossier du disque (KAN-112, son nom seulement,
    jamais son chemin). Envoyée par `audio_add` (`origin`) avec « Lire »
    (`mode: play`) ;
    gardée avec la file (`Memory`, `PlayerState`) ; « Lire ensuite » et « Ajouter à la file
    d'attente » la gardent ; les fichiers de l'Explorateur (`Engine::play`) et « Vider »
    l'effacent. Un nom d'album, d'artiste, de genre ou de dossier est coupé comme un
    tag (1 024 caractères). Un groupe de listes se dit « le groupe de listes ».
  - Chaque page dit la liste qu'elle montre (`OriginContext`, par `TrackContexts`,
    `AlbumPage`, `ArtistPage`) ; `usePlayback` l'ajoute à `play` et `playFrom`.
  - `App` suit le lecteur une seule fois (`useFollowPlaying`, `PlayingContext`) : un
    nouvel état seulement quand le morceau, la lecture, l'origine ou la fin de la file
    changent.
  - Marques : le haut-parleur (`PlayingMark`, « En lecture » ou « En pause » pour un
    lecteur d'écran) sur la ligne du morceau, partout où il est listé (titre en couleur
    d'accent), file d'attente comprise, sur la pochette d'une liste illustrée, dans les
    pistes d'un album ; et sur l'entrée de la liste d'où vient la file (médiathèque,
    colonnes de la disposition classique, bouton « Favoris »). Dans le DOM après le
    titre (les tests lisent le premier enfant de la cellule), dessiné avant (`order`).
  - « Lire » de la liste qui joue (KAN-124, `PlayAll.tsx`, `playAllDoes`) : « Pause »,
    puis « Reprendre » là où la musique s'était arrêtée (`toggle` de `Playback`).
    Seulement quand la file vient de cette page et que le morceau en cours est parmi
    ceux qu'elle montre : deux dossiers « CD1 » ont la même origine, et une recherche
    garde celle de sa page. Une file finie : « Lire », toute la liste de nouveau.
    Avec un autre lecteur, toujours « Lire ».
  - « Depuis la liste « Rock » » dans la colonne « En cours » et la file d'attente :
    un clic y mène ; un album ou un artiste est seulement dit ; une liste supprimée
    depuis, rien.
- La liste suit le morceau en cours (KAN-163, `src/lib/follow.ts`, `FollowSettings.tsx`) :
  réglage `followPlaying` (Réglages › Lecture, activé par défaut, dans `Settings`), lu une
  fois par `App` et donné aux listes par `FollowContext`.
  - `TrackTable` : à chaque nouveau morceau (`playing.id`), et à l'ouverture de la liste,
    la ligne va au milieu si on ne la voit pas en entier. Une fois par morceau
    (`followed`) : entre deux, l'utilisateur défile comme il veut. Ni le choix ni le
    clavier ne changent, contrairement à « Montrer le morceau en cours ».
  - Attend la fin d'un glisser, d'un menu ouvert, ou que la bibliothèque repliée de
    Modules soit dépliée. Un morceau absent de la liste ne fait rien bouger ; il est
    montré dès qu'elle le contient (recherche vidée). Les résultats d'une recherche
    commencent au premier.
  - Une liste choisie s'ouvre sur lui ; retrouvée par « Précédent » ou par le bouton de
    sa page, elle est où on l'a laissée (KAN-167), sauf si un autre morceau joue depuis.
  - Quand la liste change, ce qui ne bouge pas à l'écran est le morceau en cours s'il est
    visible, sinon la première ligne (`anchor`) ; tout en haut, elle y reste. Une page
    s'ouvre avant que son tri soit lu : sans cela, le morceau partait avec lui.
  - Page d'un album : ses lignes sont toutes dessinées, `goToRow` trouve ce qui défile
    (pas le même élément sur le mur). 5 000 pistes dessinées au plus (`FOLLOWED`).
  - Sans animation : la liste saute à sa place, d'un bout à l'autre de 50 000 morceaux.
- Aller à l'album, à l'artiste, au morceau en cours (KAN-93, `src/lib/reveal.ts`,
  `GoToLink.tsx`) :
  - Une place peut montrer un morceau (`reveal` de `Place`, `navigation.ts`) : son
    album (onglet Albums, sa page), son artiste (onglet Artistes, celui sous lequel la
    liste le range : `trackArtistKey`, « A feat. B » sous A) ou le morceau lui-même,
    choisi et au milieu de la liste, la liste prise au clavier (`show` de `TrackTable`).
    Chaque morceau montré l'est une fois : la liste qui change ensuite ne bouge plus.
  - Deux places qui montrent un morceau lui-même ne sont jamais la même (`samePlace`) :
    chaque clic entre dans l'historique. Son album ou son artiste redemandé : la même.
    « Précédent » rend l'onglet, l'album ou l'artiste ouverts avant (KAN-167).
  - La recherche et les filtres de la page sont vidés : ils pourraient cacher le
    morceau. La bibliothèque montrée reste si le morceau y est, sinon toute la musique
    (`revealPlace`).
  - Sur la page d'un album, chacun de ses artistes ouvre sa page (KAN-166 : `name` de
    `Reveal`, l'artiste nommé plutôt que celui du morceau).
  - Où : « Aller à l'album » et « Aller à l'artiste » du menu d'un morceau ; le titre
    (son album), l'artiste et l'album de la barre du lecteur et de la colonne « En
    cours » (`GoToLink`, des boutons).
  - « Montrer le morceau en cours » (bouton de la barre du lecteur, Maj+J) : dans la
    liste d'où vient la file (`playingPlace` : bibliothèque, favoris, liste, liste
    automatique ; pour un groupe de listes, la première des siennes qui le tient),
    sinon dans la musique (un album, un artiste, les fichiers de l'Explorateur).
  - Un morceau lu de passage (identifiant négatif) n'est nulle part : texte simple, bouton
    grisé, pas de Maj+J (`listed`).
  - `useGoTo` regarde la liste des morceaux déjà lue (`TracksContext`), sans la faire
    lire, pour la bibliothèque du morceau : la page où il mène la lit en s'ouvrant.
- Ondes du son (KAN-79, `audio/scope.rs`, `src/lib/scope.ts`, `Waves.tsx`) : des lignes
  lumineuses cyan → violet → rose autour de la position du morceau, tirées du son que le
  lecteur intégré joue vraiment.
  - Leur place (KAN-211) : entre les deux temps (`.now-reach` de `Progress`), dans chaque
    disposition et le mini-lecteur. Aucun mot ni bouton n'est posé dessus (un test). Vives
    jusqu'où en est le morceau, pâles après (`--played`). Leur hauteur : `--waves`, prise
    sur la place qu'a chaque lecteur.
  - Le son qui part vers la sortie (`Held`) est entendu par un `Tap` : ramené en mono,
    par paquets de 256, dans les 2 048 derniers échantillons du `Scope`. Seulement
    pendant que la fenêtre regarde (`audio_scope`, `want`) ; le fil de la carte son
    n'attend jamais (un paquet qui trouve le `Scope` occupé est laissé) et n'alloue rien.
  - Un fil à part (`paint`) en fait le spectre 30 fois par seconde (fenêtre de Hann,
    transformée de Fourier écrite à la main : pas de crate), en 48 bandes espacées par
    octaves de 40 Hz à 16 kHz, de 0 à 255 (−60 dB sous une sinusoïde pleine échelle,
    +3 dB par octave au-dessus de 1 kHz), dites par `player-scope`. Pause, silence ou
    plus rien joué depuis 250 ms : une image plate, puis plus rien. Mesuré en release
    (`scope_cost`) : 78 µs par image.
  - L'interface amortit les niveaux (vite en montant, lentement en descendant, au même
    rythme quelle que soit la fréquence de l'écran), les basses au milieu, et ne dessine
    plus rien une fois immobile. Fenêtre masquée ou réduite : `audio_scope` à faux.
  - Réglage `waves` d'Apparence, activé par défaut ; rien avec « Réduire les
    animations », quand Windows en demande moins, ni en contraste élevé.
  - Le faux lecteur invente ses bandes dans l'aperçu (`wavesMs`), jamais dans les
    tests : un test de la barre envoie ses images lui-même, canvas et
    `requestAnimationFrame` simulés.
- Raccourcis clavier du lecteur (KAN-75, `src/lib/keys.ts`, `PlayerKeys.tsx`,
  `KeysSettings.tsx`, `src-tauri/src/hotkeys.rs`) : ceux de Winamp au départ, pour le
  lecteur intégré seulement. Les touches citées plus bas sont celles de départ.
  - Modifiables (KAN-216, `combos.ts`, `useKeys.ts`, `OwnKeys.tsx`) : une action
    (`ACTIONS` de `keys.ts`) a un `id`, ce qu'elle fait, et ses touches dans chaque jeu,
    « Winamp » et « Courant ». Une touche est un texte (`Combo` : « ctrl+shift+z »,
    « pad5 »), jamais deux fois dans un jeu (un test).
    - Les touches en usage : `useKeys()` (`map`, `hint` pour une infobulle, `all`).
      Jamais une touche écrite en dur dans un texte, une infobulle ou un menu, sauf
      celles des listes (`LIST_KEYS`), qui ne changent pas.
    - Ce qui diffère de Winamp est gardé dans `Settings` (`keys`, borné côté Rust), donc
      dans la sauvegarde des données, avec une copie dans le stockage du navigateur : elle
      sert dès le lancement, et au mini-lecteur, qui ne lit aucun réglage.
    - Une touche que Kanade prend déjà (`TAKEN` de `combos.ts` : Entrée, Origine, Ctrl+A…)
      est refusée, en disant à quoi elle sert. Un nouveau geste au clavier d'une liste s'y
      ajoute, et laisse Ctrl+flèche au lecteur (`isCtrlArrow`).
    - Une touche avec Ctrl que Kanade connaît n'atteint jamais le navigateur, même sans
      rien à faire (`held`) : Ctrl+R relirait la page.
  - Dans la fenêtre : un seul écouteur `keydown` sur le document (`PlayerKeys`). Il
    laisse la touche à un champ de texte, à un curseur (ses flèches), à une liste (↑ et
    ↓), à une fenêtre ou un menu ouverts (`windowOpen` : `aria-modal`, `role="menu"`) et
    à ce qui l'a déjà traitée (`defaultPrevented`). Ce que fait chaque touche :
    `keyAction`, une fonction pure. Les lettres par leur nom (`key`), le pavé par sa
    place (`code`), quel que soit Verr. num. Une touche tenue ne rebascule rien
    (`repeat`) ; Alt reste à l'historique. Dans un champ, seules F1, F11, la recherche et la
    palette répondent, par une touche qui n'y écrit rien.
  - Palette de commandes (KAN-214, Ctrl+K de partout, `src/lib/palette.ts`,
    `CommandPalette.tsx`) : les pages (`PAGES` de `pages.ts`), les sections de Réglages
    (`SETTINGS_GROUPS`), ce qu'on peut faire à l'instant, puis artistes, albums, listes et
    bibliothèques. Une page ou une section de plus y est donc d'elle-même ; une action de plus
    s'ajoute à `useCommands`.
    - Une action qui a une touche passe par `onDo`, le même chemin que la touche
      (`PlayerKeys`), et la montre par son `id` (`all` de `useKeys`).
    - Trouvé par le début des mots (`find`, une fonction pure), le nom avant le reste ; le
      groupe le plus proche d'abord. La hauteur ne change pas pendant la frappe.
    - Ce qui mène à une page quitte la Scène ; une action y reste.
    - Mesuré sur 50 000 morceaux : 10 à 40 ms par lettre, affichage compris.
  - Espace (KAN-180) : lecture et pause, partout sauf dans un champ, sur un curseur ou sur
    ce qu'il presse (un bouton, un onglet, une case : `focusOf` dit `button` ou `choice`).
    Tenu, il ne rebascule pas et ne fait rien défiler (`held`). Dans une liste, choisir une
    ligne au clavier est Ctrl+Espace.
  - Les chiffres du haut notent (KAN-32, par `event.code`), ceux du pavé sont au
    lecteur. Les lettres d'une liste aussi : « / » d'abord, elles vont à un titre
    (KAN-115, plus bas).
  - Avec un autre lecteur choisi (« Lire avec VLC »), seuls J, Ctrl+F, « / », Ctrl+T et
    F1 répondent. Le choix est relu à `PLAYER_CHOSEN` (évènement de la fenêtre, dit par
    Réglages › Lecture) et à `DATA_IMPORTED` (`useBuiltinChosen`).
  - J et Ctrl+F : `goToSearch` dit `kanade:search` (`SEARCH_KEY`) ; la barre de
    recherche le prend, sinon la page Musique s'ouvre, son champ pris.
  - Moteur : `play_current` (X, du début s'il joue), `stop` (V), `fade_out` (Maj+V, et
    la touche Stop du clavier : pause en fondu, puis stop), `stop_after` (Ctrl+V : le
    suivant attend à son début, une fois ; dit sur la barre du lecteur, que ✕ annule),
    `seek_by` (±5 s, ←/→).
  - F (KAN-182) : une liste prend la touche pour sa sélection (`useTrackRows`), sinon c'est le
    cœur du morceau en cours (`askFavorite`, un évènement que prend le premier cœur affiché).
    Ctrl+N : le nom d'une nouvelle liste (`useMakeLists`, `asked`).
  - Dans une liste (KAN-182) : Ctrl+Entrée lit la sélection ensuite, Maj+Entrée l'ajoute à la
    file, Suppr demande à la mettre à la corbeille, sauf dans une liste faite à la main, d'où
    elle la retire.
  - Maj+J : montrer le morceau en cours dans sa liste (KAN-93, plus bas). F11 : la Scène
    (KAN-158, plus bas).
  - Ctrl+J : aller à un temps (`parseTime` : « 83 », « 1:23 », « 1:02:03 »). Ctrl+T ou
    un clic sur le temps : temps restant ou durée, gardé dans le stockage du navigateur
    (`kanade.timeShown`, `timeShown.ts`).
  - L et pavé 0 : `files_open`, un sélecteur de fichiers audio ouvert côté Rust
    (`Dialogs::pick_audio`, extensions de `AUDIO_EXTENSIONS`) ; les fichiers choisis
    jouent comme ceux de l'Explorateur (`handed::opened`, KAN-74).
  - Raccourcis globaux, ceux de Winamp 5 (Ctrl+Alt+Inser, Origine, Fin, Page préc.,
    Page suiv., flèches, J, L) : désactivés par défaut, Réglages › Raccourcis clavier.
    - Plugin `tauri-plugin-global-shortcut`, derrière le trait `System` (`Taken` dans
      les tests : aucun vrai raccourci pris).
    - Une touche déjà prise par un autre programme lui est laissée, et Réglages le dit
      (`refused`) ; chaque activation réessaie.
    - Réglage `global_keys` dans `settings`, hors de `Settings` et de la sauvegarde des
      données : propre à ce PC.
    - Aucune capacité ne donne les commandes du plugin à la page (un test le vérifie) :
      tout se fait côté Rust, sur le fil principal. Ctrl+Alt+J ramène la fenêtre
      devant (`window::to_front`) et dit `hotkey-search` ; Ctrl+Alt+L ouvre le
      sélecteur sur un autre fil.
  - La liste des touches (`shortcutsOf`, `LIST_KEYS`, `GLOBAL_SHORTCUTS`) est montrée par
    F1 et dans Réglages › Raccourcis clavier : une action de plus s'ajoute à `ACTIONS`, et
    ce qu'elle fait à `doing` ; une touche qui n'est à aucune action (d'une liste, de la
    fenêtre), à `LIST_KEYS`. Son bouton la dit par `hint` (KAN-181).
- Aller à une ligne par ses premières lettres (KAN-115, `src/lib/jump.ts`, `JumpTo.tsx`) :
  « / », d'où que l'on soit sur la page hors d'un champ, ouvre une petite saisie sur la
  liste montrée (`TrackTable`, `AlbumGrid`, `CoverList`), choisi par l'utilisateur le
  13/12/2026 plutôt qu'un réglage.
  - `keyAction` dit `jump`, `PlayerKeys` l'évènement `JUMP_KEY`, que la liste montée
    prend. La saisie s'ouvre avant la fin de la touche (`flushSync`) : sinon la lettre
    tapée juste après irait au lecteur.
  - Chaque lettre : la première ligne qui commence ainsi, choisie et au milieu de la
    liste ; ↓ et ↑ : la suivante, la précédente, en boucle. Entrée, Échap : fermée, la
    ligne gardée, la liste reprend le clavier. Cliquer ailleurs la ferme aussi.
  - Le titre d'un morceau ou d'un album, le nom d'un artiste ou d'un genre, quel que soit
    le tri, comparés comme la recherche (`searchText`), avec ou sans leur article.
    Mesuré sur 50 000 morceaux : 7 ms au plus par lettre.
  - `scrollTo` des trois listes garde la place où le défilement s'est vraiment arrêté :
    en fin de liste, le navigateur ne dit rien quand rien n'a bougé.
- Fichiers remis par Windows (KAN-74, `src-tauri/src/handed.rs`, `library/handed.rs`,
  `library/passing.rs`, `src/lib/handed.ts`, `DropZone.tsx`) :
  - Ouverts depuis l'Explorateur (double clic, « Ouvrir avec ») : les arguments de la
    ligne de commande. Une seule instance (`tauri-plugin-single-instance`, le premier
    plugin) : un deuxième lancement passe ses fichiers au Kanade ouvert. Ils jouent à
    la place de la file. Ceux du lancement attendent que la fenêtre les demande
    (`handed_unseen`).
  - L'avis en bas à droite (`DropZone.tsx`, `unplayedLines`) ne dit que ce qui ne joue
    pas (KAN-142) : un format non lu, des éléments ignorés, rien à lire, une erreur.
    Quand tout joue, la barre du lecteur le montre : pas d'avis, ni « en lecture », ni
    « lu de passage ». La même règle que `Played::whole`, côté Rust.
  - Une sélection ouverte d'un coup (KAN-135) : l'Explorateur lance Kanade une fois par
    fichier. Ceux arrivés moins de 500 ms après les précédents (`TOGETHER`) s'ajoutent
    donc à la file (la remplacent, si aucun des précédents ne joue), et l'avis les dit
    ensemble (`mergeOpened`, gardé sans lignes quand tout joue). Deux doubles-clics à
    la suite sont plus espacés : chacun joue tout de suite.
    - Mesuré sur 15 fichiers : 5 à 32 ms d'une arrivée à l'autre, 216 ms au pire,
      processeur saturé. Compté à l'arrivée (`Handed::arrive`), avant toute lecture :
      un disque lent n'allonge pas le délai. Joués dans l'ordre des arrivées
      (`play_arrived`).
    - Kanade fermé, les suivants arrivent avant la fin de son démarrage : `Handed` est
      donné au `Builder`, avant les fenêtres, et les garde jusqu'à `started`. Tout ce
      qui arrive d'ici là est de la même sélection (le même fichier deux fois, un
      double-clic impatient, compte une fois).
  - La fenêtre ouverte reste où elle est (KAN-121) : derrière, réduite, ou cachée par
    le mini-lecteur. Un fichier qui ne joue pas (WMA, abîmé, base absente) fait
    clignoter le bouton de Kanade dans la barre des tâches : l'avis attend dans la
    fenêtre. Seul un lancement sans fichier la ramène devant. La fenêtre est derrière le
    trait `Attention` (`window.rs`) : celles des tests de Tauri ne disent rien. Kanade
    fermé, un fichier l'ouvre normalement.
  - Déposés sur la fenêtre : là où ils tombent dit ce qu'ils deviennent (`targetAt`,
    attribut `data-drop` de l'élément). La barre du lecteur, la colonne « En cours » et
    le bandeau du bas (`.drop-strip`, montré pendant le glisser) les jouent ; une liste
    ouverte reçoit ceux des bibliothèques ; ailleurs, leurs dossiers deviennent des
    bibliothèques. Une image reste à la fenêtre de pochette (KAN-33).
  - Les chemins restent côté Rust, en lots (`Handed`, les 8 derniers) : l'interface ne
    reçoit que le numéro du lot (`files-dropped`, `files-opened`) et le renvoie avec ce
    qu'elle veut en faire (`handed_play`, `handed_tracks`, `handed_libraries`) ; au-delà,
    `not_handed`.
  - Un fichier hors de toute bibliothèque est lu de passage (`Passing`) : tags lus à la
    volée, jamais dans l'index, un identifiant négatif propre au lancement. Ni favori, ni
    note, ni écoute comptée ; il sort de la file à la relance (`Queue::retain`).
  - Un format que le lecteur intégré ne lit pas (WMA…) est dit, avec « Ouvrir avec le
    lecteur de Windows » (`handed_open_windows`).
  - Installeurs : `src-tauri/windows/associations.wxs` (MSI, HKLM) et `hooks.nsh` (setup
    `.exe`) déclarent les formats de `audio::reads` : ProgId `Kanade.Audio`,
    `OpenWithProgids`, `Capabilities` et `RegisteredApplications`. Kanade ne prend jamais
    le choix par défaut, que Windows laisse à l'utilisateur. Icône et commande sur
    `kanade.exe` lui-même, jamais `ProductIcon` (KAN-68) ; dans le MSI par
    `[INSTALLDIR]kanade.exe`, car l'exe (`[#Path]`) est dans une autre feature du modèle
    de Tauri, ce que WiX refuse (ICE69). Le test
    `the_installers_associate_the_formats_the_player_reads` garde les deux fichiers
    pareils et d'accord avec le lecteur.
- Statistiques (KAN-36, page « Statistiques », `src/lib/stats.ts`) :
  - calculées dans l'interface, comme la Santé, sur les lignes de la liste : mêmes
    albums et artistes que les onglets. Les fichiers introuvables ne sont pas comptés ;
  - mesuré sur 50 000 morceaux : 160 à 200 ms (dont 77 ms pour les albums), lancé
    juste après l'affichage de la page ;
  - graphiques faits maison (`components/Charts.tsx`) : barres en HTML, colonnes en
    SVG, couleurs du thème ;
  - un chiffre qu'un filtre sait dire ouvre la liste filtrée (`TracksStart`, passé par
    `App`) ;
  - export : texte (copier, ou `stats_save_text`) et image. L'image est la carte SVG
    du résumé, ses styles recopiés sur chaque élément (`summaryImage.ts`), dessinée
    sur un canvas, puis envoyée en PNG à `stats_save_image`. Rust n'accepte qu'un
    texte de taille raisonnable ou un vrai PNG (`summary.rs`) ;
  - les statistiques d'écoute : onglet « Écoutes » (KAN-50, plus bas).
- Favoris et notes (KAN-32, `library/marks.rs`, `src/lib/marks.ts`) :
  - un cœur et une note de 0 à 5 étoiles, dans les colonnes `favorite` et `rating` de
    `tracks` : ils suivent le morceau renommé ou déplacé ;
  - la liste les montre tout de suite (`mark` de `useTracks`, donné aux listes par
    `MarksContext`), puis les envoie à `tracks_mark` ; un refus relit la liste ;
  - touches 0 à 5 du haut du clavier : la sélection, sinon le morceau qui a le focus. Le
    favori : F (KAN-182), le cœur ou le menu du morceau. Les autres lettres et le pavé sont
    au lecteur (KAN-75) ;
  - échange (`marks_export`, `marks_import`, Réglages › Favoris, notes et écoutes) : un
    JSON `kanade-marks` qui décrit chaque morceau par titre, artiste et album, avec ses
    écoutes (KAN-48). La sauvegarde d'Ongaku se lit aussi (ses favoris et ses
    `playCounts`). L'interface retrouve les morceaux comme Ongaku (même titre, artiste
    et album, sinon titre et artiste) et ajoute sans rien retirer ;
  - une colonne d'une nouvelle version se place après celle qu'elle suit par défaut
    (`completeView`) ;
  - lire et écrire les notes dans les fichiers : KAN-49, ci-dessous.
- Cœur du morceau en cours (KAN-162, `src/lib/favorite.ts`, `FavoriteButton.tsx`) : le
  même bouton dans le lecteur de chaque disposition, sur la Scène (parmi les boutons du
  lecteur, `children` de `PlayerButtons`) et dans le mini-lecteur.
  - `useFavorite` : `track_favorite` par identifiant, puis `tracks_mark`. Il suit
    `tracks-marked` (un cœur mis d'ailleurs) et relit à `libraries-changed` (un import, un
    doublon qui passe son favori). Une réponse plus ancienne qu'un changement est laissée.
  - Au morceau suivant, il montre le cœur d'avant jusqu'à la réponse, sans rien pouvoir y
    changer : désactivé un instant, il clignoterait et perdrait le clavier.
  - Grisé pour un morceau lu de passage (identifiant négatif), et sans base.
  - Dans la barre, rien de fixe à gauche (KAN-227) : seulement la pochette et les textes, qui
    changent avec le morceau. Le cœur et « Montrer le morceau en cours » (`.now-marks`) sont en
    tête du groupe de droite (`.now-side`) ; un bouton de plus va dans ce groupe. Dans une
    colonne ou un bloc, ils finissent la ligne du titre.
    - Aucun ne bouge d'un morceau à l'autre : un bouton qui ne sert pas est grisé, jamais
      retiré (un morceau lu de passage), et le nombre de la file est sous son icône, hors de la
      ligne. Sous 860 px, les deux se mettent l'un sur l'autre.
- Notes dans les fichiers (KAN-49, `library/rating.rs`, `docs/notes.md`) : les échelles
  par format et par programme sont dans `docs/notes.md`, et seul `rating.rs` les connaît.
  - Au scan, un morceau sans note dans Kanade prend celle de son fichier (`details`,
    `rating`), si elle a changé depuis la dernière lecture ; une note de Kanade n'est
    jamais remplacée (`update_tracks`, l'expression `CASE`).
  - lofty arrondit les notes de sa vue générique (`ItemKey::Popularimeter`) et en perd :
    Kanade lit chaque bloc lui-même (`track::read_typed`, trait `Rated`) et met les
    notes de côté pendant que lofty réécrit un bloc (`take`, `put_back`). Tags (KAN-7)
    et pochettes (KAN-33) les gardent octet pour octet ; leur vérification compare les
    étoiles.
  - Écrire : `tags_write_ratings` (des identifiants, ou toutes les notes), par le chemin
    sûr de KAN-7 (`Key::Rating`, le `Change` `Stars`), annulé comme une modification de
    tags, à l'étoile près. Un morceau sans note dans Kanade est laissé. Chaque note déjà
    là garde son échelle ; un bloc principal sans note reçoit celle par défaut (POPM de
    Windows, `RATING` sur 100…).
  - Interface : la fenêtre de l'éditeur de tags (`RatingsQuestion` de `TagEditor`),
    ouverte par `rate` de `useTagEditing` (menu, album, artiste, liste) et par
    `rateAll` (Réglages › Favoris, notes et écoutes).
- Écoutes (KAN-48, `audio/listening.rs`, `library/listens.rs`, `docs/ecoutes.md`) : le
  compteur d'écoutes, la dernière écoute, les passages et l'historique du lecteur
  intégré. Règles communes avec Ongaku (`CrossfadeRules`) dans `docs/ecoutes.md`, à
  garder pareilles.
  - Une écoute compte après 30 s entendues, ou la moitié d'un morceau plus court
    (`listening::counts`), une fois par lecture. Entendu = la position qui avance au
    plus du temps écoulé depuis le tic précédent, plus 2 s : un seek ne compte pas, un
    tic en retard ne perd rien (KAN-87). Répéter « un » = une nouvelle
    lecture ; pause, sortie changée et reprise au lancement gardent la même.
  - Passage : `next` avant que la lecture ait compté. Ni « Précédent », ni `jump`, ni
    `play`, ni `clear`.
  - Le moteur met ce qu'il entend dans une boîte (`Heard`, `take_heard`), vidée à chaque
    tic vers `PlayerEvents::heard`. `ListenLog` (un `PlayerEvents` de plus) l'envoie à
    son fil, qui écrit par `LibraryService::hear` et dit `track-heard` (`Counts`) :
    l'interface change la ligne (`useTracks`), sans relire la liste.
  - Sur `tracks` (étape 15) : `plays`, `played_ms`, `skips`, champs 30 à 32 de
    `TrackRow`, colonnes « Écoutes », « Dernière écoute », « Passages » (cachées au
    départ). Historique : table `listens`, une ligne ajoutée par écoute avec les tags
    du moment, jamais réécrite ; `track_id` à NULL quand le morceau sort de l'index.
    Temps écouté par heure UTC : `listening_hours`, dit toutes les minutes et à la
    pause ; l'interface regroupe en jours (pas de crate de dates côté Rust).
  - Doublons : le morceau gardé reçoit écoutes et passages additionnés, la plus récente
    des dernières écoutes, et l'historique (`let_go`).
  - Fichier d'échange : `count`, `last` (noms d'Ongaku) et `skips` sur chaque `Mark` ;
    `tracks_merge_counts` garde le plus grand de chaque, jamais une date future.
  - Sauvegarde des données : partie « Écoutes » (`Listens`) : compteurs au plus grand,
    historique sans doublon (même instant, même titre), heures au plus grand.
  - Mesuré en release, sur disque, avec 100 000 écoutes dans l'historique
    (`listens_cost`) : une écoute écrite en 84 µs, la base à 7,7 Mo. La liste avec ces
    trois champs, sur 50 000 morceaux (`list_cost`) : 135 à 140 ms et 15,9 Mo.
  - Statistiques d'écoute : KAN-50, ci-dessous ; listes par règle et automatiques
    (jamais écoutés, les moins écoutés…) : KAN-57.
- Statistiques d'écoute (KAN-50, `src/lib/listening.ts`, `useListening.ts`,
  `ListeningStats.tsx`, `StatsExport.tsx`) : onglet « Écoutes » de la page Statistiques,
  pour toutes les bibliothèques. Définitions d'Ongaku (ONG-33, ONG-58) dans
  `docs/ecoutes.md`, à garder pareilles.
  - `listening_history` (`library/listens.rs`) envoie tout l'historique d'un coup,
    compact : chaque texte une fois (`texts`, 0 pour aucun), les écoutes en tableaux
    de places, les heures avec du temps écouté. Relu à `track-heard` et
    `libraries-changed` ; une réponse plus ancienne qu'une autre demande est ignorée.
  - L'interface normalise chaque texte une fois (`prepare`), regroupe les heures en
    jours du PC (« 2026-12-06 », comparés comme du texte), puis calcule tout en
    mémoire, comme la Santé.
  - Mesuré : 100 100 écoutes et une année d'heures lues en 60 ms, 3,4 Mo de JSON
    (release, `listens_cost`) ; 20 000 ou 100 000 écoutes d'une année avec 50 000
    morceaux, préparées et calculées en 100 ms environ.
  - Filtre « Jamais écoutés » (`neverPlayed` de `search.ts`), ouvert par le chiffre de
    l'onglet.
  - Faux historique de l'aperçu (`src/dev/mockListening.ts`) : 400 jours tirés sans
    hasard des faux morceaux déjà écoutés, et ce que le faux lecteur compte.
- Page Favoris (KAN-52, `FavoritesPage.tsx`) : les favoris de toutes les bibliothèques,
  dans la liste de la Musique (mêmes colonnes et tri, `useTrackView`), avec sa recherche
  dans la barre du haut. Mesuré sur 50 000 morceaux dont 5 000 favoris : la liste en
  3 ms, le tri par titre en 12 ms.
  - Un cœur retiré sur la page garde sa ligne jusqu'à ce qu'on la quitte (`Kept` :
    chaque nouvelle liste ajoute ses favoris, aucun n'en sort).
  - Le nombre à côté de l'entrée vient de `favorites_count` (les favoris que la liste
    montre : pas ceux des exclusions), relu par `useFavoriteCount` à
    `libraries-changed`, `library-updated` et à `MARKS_CHANGED`. Ce dernier, un
    évènement de la fenêtre, est dit après chaque `tracks_mark` réussi
    (`announceMarks`) : tout nouvel appel à `tracks_mark` l'annonce aussi.
  - Rust dit aussi chaque `tracks_mark` à toutes les fenêtres (`tracks-marked`,
    `TRACKS_MARKED`, KAN-78) : la liste et le nombre suivent un cœur mis depuis le
    mini-lecteur.
- Sauvegarde des données (KAN-42, `library/backup.rs`, `src/lib/backup.ts`,
  `BackupSettings.tsx`, `BackupDialog.tsx`) : Réglages › Sauvegarde des données.
  - Un JSON lisible, format `kanade-data` numéroté (`VERSION`) : bibliothèques,
    réglages, listes, favoris et notes, écoutes (KAN-48), et l'historique des tags et
    des rangements (pour mémoire, jamais importé). Un fichier d'une version plus récente
    est refusé (`backup_too_new`). Ni l'image de fond ni la file du lecteur. Un nouveau
    contenu = monter `VERSION` si l'ancien Kanade le lirait mal : 2 depuis les dossiers
    d'une règle (KAN-129), qu'il laisserait de côté ; les écoutes n'en ont pas eu
    besoin, il les ignore.
  - Un morceau y est décrit par son chemin, ses tags, sa durée, sa taille et son format,
    avec l'identifiant qu'il avait : seulement ceux qu'un favori, une note, une écoute,
    une liste ou un signalement ignoré nomment (leurs clés sont traduites à l'import).
  - Retrouvé par son chemin, sinon titre, artiste et album, sinon titre et artiste, à 2 s
    de durée près, un présent d'abord. Introuvable mais sous une bibliothèque (d'ici ou
    ajoutée par l'import), à un chemin sans `..` : ajouté manquant avec ses tags ; le scan
    le retrouve par son chemin, ou comme fichier déplacé, même identifiant. Sinon dit
    introuvable.
  - Le fichier lu reste côté Rust (`StagedBackup`) : l'interface n'envoie que les parties
    cochées (`Sections`) et montre l'aperçu (`Preview`). L'import est une transaction ;
    les scans des bibliothèques qui reçoivent des morceaux attendent (`Scanner::hold`).
  - Rien n'est cru sur parole : tailles et textes bornés, une racine vérifiée comme une
    bibliothèque ajoutée à la main, chaque réglage par sa propre vérification, un lecteur
    seulement s'il est trouvé sur ce PC. Le volume égalisé passe par le lecteur intégré.
  - Dossiers des bibliothèques (KAN-82) : l'aperçu ne regarde aucun disque, il les prend
    tels que le fichier les écrit (`Roots::Written`). L'import les cherche, avant de
    verrouiller l'index (`find_roots`), et dit ceux qu'il laisse. Un chemin réseau ou de
    périphérique (`\…`) n'est jamais cherché : refusé sur son texte (`network_root`),
    sauf s'il est déjà une bibliothèque ici.
  - Après l'import, `DATA_IMPORTED` (évènement de la fenêtre) fait relire l'apparence,
    les réglages et le lecteur ; `libraries-changed` relit le reste.
- Listes de lecture (KAN-31, `library/playlists.rs`, `m3u.rs`, `ongaku.rs`,
  `src/lib/playlists.ts`, page « Listes ») :
  - une liste tient ses morceaux par identifiant, dans l'ordre, chacun une fois
    (100 000 au plus). Les groupes de listes (`folder` dans le code, KAN-190) n'ont qu'un
    niveau ; les noms sont uniques sans la casse (`name_key`), les listes d'un côté, les
    groupes de l'autre ;
  - tables `playlists`, `playlist_folders`, `playlist_tracks` (étape 12). Un changement
    est un `PlaylistEdit` (`playlists_edit`), tout ou rien, qui renvoie toutes les
    listes ;
  - un morceau d'une liste reste dans l'index au-delà de `KEEP_GONE_MS` (`Known::kept`) :
    la liste le montre grisé avec ses derniers tags, et le retrouve avec son fichier.
    Retiré avec sa bibliothèque, il quitte ses listes ;
  - l'interface : `usePlaylistsState` dans `App`, atteint par `PlaylistsContext` (menu
    d'un morceau, album, artiste, file d'attente). Ce qui est ajouté est dit par un avis ;
  - ce qu'un changement retire (des morceaux, une liste, un dossier), un ordre et la règle
    d'une liste figée se défont (KAN-176, `playlists/undo.rs`) : la réponse donne un numéro
    (`undo`), que l'interface renvoie (`PlaylistEdit::Undo`), rien d'autre. Les 50 derniers, en
    mémoire seulement, chacun une fois. Une liste revient avec son identifiant ; des morceaux reviennent à leur place,
    même si la liste a changé depuis ;
  - le tableau d'une liste (`ordered` de `TrackTable`) : pas de tri, Suppr retire,
    Alt+↑/↓ et le glisser déplacent ; seul un déplacement ramène la ligne choisie à
    l'écran, pas une relecture des listes ou des morceaux (KAN-89). Le glisser passe
    par les évènements de pointeur :
    le glisser-déposer HTML ne marche pas dans la fenêtre, que Tauri réserve aux
    dossiers déposés (`DropZone`) ;
  - export M3U8 et import (M3U, M3U8, sauvegarde d'Ongaku en ZIP ou en JSON) : les
    dialogues s'ouvrent côté Rust (`playlist_export`, `playlist_import`). Rust lit le
    fichier et le borne, l'interface retrouve les morceaux. Les règles sont communes
    avec Ongaku (`docs/listes.md`) : les garder pareilles. Un chemin relatif en `#`
    (un dossier `#1 Dads`) est écrit après `.\`, sinon tout lecteur le prendrait
    pour un commentaire (KAN-88) ;
  - la crate `zip`, déjà là par le module de mise à jour, lit la sauvegarde d'Ongaku
    (option `deflate-flate2` seulement) ; ses favoris aussi (KAN-32) ;
  - listes par règle, listes automatiques, copie des listes dans un dossier : KAN-57,
    ci-dessous.
- Listes par règle et listes automatiques (KAN-57, `library/rules.rs`,
  `playlist_folder.rs`, `src/lib/rules.ts`, `RuleEditor.tsx`, `playlistFolder.ts`,
  `PlaylistSettings.tsx`) : règles communes avec Ongaku dans `docs/listes.md`, à garder
  pareilles.
  - Une liste par règle garde sa règle (colonne `rule` de `playlists`, en JSON, étape
    17), jamais ses morceaux : `Index::playlists_at` les calcule à chaque lecture des
    listes, parmi les morceaux présents (`rule_tracks`, puis `rules::select`, pure).
    Ses dossiers (`folders`, KAN-129 : chacun avec sa bibliothèque ; l'ancien `folder`
    se relit comme un seul) sont gardés tels que tapés, `/` entre les noms, comparés sans
    casse. Les listes automatiques (`rules::automatic`) sont calculées au même moment,
    à la taille du réglage `autoListSize` (25, 50, 100 ou 200), choisie sur leur page.
  - Mesuré en release sur 50 000 morceaux, cinq règles et les sept listes
    automatiques (`playlists_cost`) : les listes lues en 120 à 160 ms, 149 Ko de JSON.
    Avec une sixième, toute la bibliothèque dans l'ordre des dossiers (KAN-129) : 200 à
    230 ms.
  - L'interface n'évalue jamais une règle : elle l'écrit (`ruleOf`, `formOf`), la dit
    (`ruleSummary`) et montre ce qui revient. L'aperçu de l'éditeur passe par
    `playlist_rule_preview` (250 ms de calme) ; le faux backend évalue les règles comme
    `rules.rs` (`src/dev/mockRules.ts`), pour l'aperçu et les tests.
  - Changements : `createRule`, `importRule`, `setRule` (dont « Remélanger », une autre
    `seed`), `freeze` (la liste garde ses morceaux du moment et perd sa règle). Une
    liste par règle refuse `add`, `remove`, `reorder` (`playlist_by_rule`) ; une règle
    refusée dit pourquoi (`invalid_rule`, `RuleProblem`). Ni dépôt de fichiers, ni
    glisser, ni tri : `fixedOrder` de `TrackTable`.
  - Suivre un dossier (KAN-129, `src/lib/following.ts`, `FollowFolder.tsx`) : un bouton
    sur chaque sous-dossier de l'onglet Dossiers, et « Suivre dans une liste… » dans
    « Plus » du dossier ouvert (`useFollowEntry`, pas sur la racine d'une bibliothèque). Une nouvelle liste,
    ou un dossier de plus à une liste qui ne suit que des dossiers (`followedFolders`) :
    ce sont `createRule` et `setRule`, l'interface lit les règles sans les évaluer.
    - Ordre `folder` (`Order::Folder`) : celui de `folderTracks` (`folders.ts`), refait
      en Rust par une clé de texte (`path_key`, `natural_key`) qui suit le collator de
      l'interface. Comparée à lui sur 5 500 noms tirés au hasard : aucun écart ; un
      test garde les cas qui comptent. Changer le collator = la changer aussi.
    - L'avis peut proposer d'ouvrir la liste (`sayOf` d'`usePlaylists.ts`).
  - Les listes sont relues à `libraries-changed`, et 500 ms après le calme de
    `library-updated`, `track-heard` et `tracks-marked` (`usePlaylistsState`).
  - Listes automatiques : dans la colonne (`PlaylistNav`) seulement quand elles
    tiennent des morceaux, ou qu'elles sont montrées ; choisies par `{ kind: "auto" }`
    (`navigation.ts`). « Copier en liste » en fait une liste ordinaire (`import`),
    « Envoyer vers un dossier… » les envoie comme une liste.
  - Sauvegarde d'Ongaku : ses `ruleLists` deviennent des listes par règle, chacune à
    part ; une règle refusée est dite dans le compte rendu. Sauvegarde des données
    (KAN-42) : la règle suit sa liste, sa bibliothèque par sa racine.
  - Copie des listes dans un dossier (Réglages › Listes de lecture) : choisi par le
    sélecteur côté Rust (`playlist_folder_pick`), gardé dans `playlist-folder.json` à
    côté de `kanade.db` (propre à ce PC, hors de la sauvegarde). Un fil à lui
    (`Keeper`) récrit les M3U8 des listes changées : quelques secondes après
    `playlists_edit` (`Keeper::edited`), une minute au plus après un autre changement
    de la base (`PRAGMA data_version`, `BETWEEN`), au moins tous les quarts d'heure. Il
    dit `playlist-folder` (`FolderState`). Cette minute compte (KAN-107) : le lecteur
    écrit sa place toutes les 10 s, et chaque fois toutes les règles sont recalculées
    (210 ms pour cinq sur 50 000 morceaux, 270 avec les listes automatiques, que le
    dossier n'écrit pas : `every_playlist`). Jamais par-dessus un fichier qu'il n'a pas
    écrit ou modifié depuis (nom et FNV-1a gardés) : `conflicts`, montrés dans
    Réglages. Un fichier vide, ce que laisse une écriture coupée, n'est pas un
    conflit. Le même dossier rechoisi garde ce que Kanade y a écrit (KAN-109).
  - Nom de fichier d'une liste (`playlists::file_name`) : nettoyé comme un nom du
    rangement (`naming::clean_name`, noms réservés compris : « Aux » donne
    `_Aux.m3u8`), place laissée pour `.m3u8`.
- Pochettes (`library/covers.rs`, `src/lib/covers.ts`) :
  - `track_cover` reçoit un identifiant de morceau et renvoie un JPEG de 400 ou 900 px,
    jamais l'image d'origine ni un chemin ;
  - l'image vient des tags (couverture avant d'abord), sinon de
    `cover/folder/front/albumart` du dossier ;
  - elle est gardée dans `cache\covers` (pas dans `kanade.db`), une fois par image
    (KAN-202, `p<empreinte>` : celle des `details`, vérifiée avant de la garder), donc une fois
    pour tout un album ; par morceau (`t<id>-<date>`) seulement si l'empreinte manque ou ne
    correspond plus. Purgées au lancement : celles des morceaux disparus ou modifiés, et toutes
    celles de plus de 90 jours ;
  - une image est bornée avant décodage (32 Mo, 8 000 px) et une panique est rattrapée ;
  - l'interface demande 6 pochettes à la fois et en garde 1 000 (plus que n'en montre un
    écran 4K rempli des plus petites, environ 40 Mo). Celles qui attendent leur tour
    alors que plus rien à l'écran ne les demande sont laissées (`wanted`, KAN-159) : un
    défilement rapide n'attend pas les tuiles déjà passées ;
  - pas de cache des albums sans pochette ni de limite aux décodages côté Rust (KAN-107) :
    redemander un album sans pochette coûte 0,2 ms (5 ms au pire, sur 1 660 vrais
    albums), et un cache tairait un `cover.jpg` ajouté depuis ;
  - une pochette demandée sans version (lecteur, colonne « En cours », listes, fond)
    est redemandée après une écriture de pochette et à `libraries-changed`
    (`forgetCovers`, KAN-89) ; les autres suivent la date du fichier ;
  - le faux backend les dessine en SVG.
- Changer la pochette d'un album (KAN-33, `library/cover_write.rs`, `cover_changes.rs`,
  `album_covers.rs`, `src/lib/coverEdit.ts`, `CoverWindow.tsx`) : « Plus › Voir et
  changer la pochette… » d'un album, « Pochette › Voir et changer la pochette… » du menu
  d'un morceau.
  - La fenêtre montre chaque image des pistes une fois, avec le nombre de pistes qui la
    portent, et l'image du dossier. La nouvelle vient d'un fichier choisi, d'une image
    déposée ou collée, d'une image de l'album, ou de Cover Art Archive (KAN-69, plus
    bas) (`CoverSource`).
  - L'interface ne donne jamais de chemin : une image déposée est préparée côté Rust
    (`StagedCover`, évènement `cover-dropped`, la fenêtre ouverte la prend à la place de
    `DropZone`), une image collée arrive en octets bruts (`cover_stage`).
  - Toute image est décodée puis réencodée (`covers::prepare`) : JPEG qualité 90,
    3 000 px au plus. Un GIF est refusé : Kanade ne lit que JPEG, PNG et WebP
    (`covers::reader`), même si une crate fait décoder le GIF à image (KAN-70).
  - Écrite par le chemin sûr des tags (`tag_write::Rewrite`, comme KAN-7) : la pochette
    va dans le bloc où le format lit ses images, les pochettes d'avant sortent de tous
    les blocs, les autres images et les tags restent (`check_cover`). Un MP4 ne type pas
    ses images : sa pochette est la première, remplacée sur place.
  - Annuler : les pochettes d'avant sont gardées dans `cache\cover-undo` (`journal.json`
    et les images), pour les 10 dernières modifications et 500 Mo au plus. Un fichier
    changé depuis reste tel quel.
  - Journal sûr (KAN-83) : l'image d'avant est mise de côté avant le renommage
    (`rewrite_keeping`) ; impossible à garder, le fichier est laissé tel quel. Le
    journal est écrit au fil des fichiers (toutes les 2 s au plus, `SAVE_EVERY`) et
    quelle que soit la fin du lot ; les images qu'aucune modification n'utilise sont
    effacées à la fin (`sweep`). À l'annulation, un fichier refusé pour un temps
    (ouvert ailleurs, disque débranché) reste à annuler ; changé depuis, ou son image
    perdue, il sort du journal.
  - Extraire : `cover.jpg` dans le dossier de l'album, jamais par-dessus un fichier.
  - Tags, rangement et pochettes : un seul à la fois (`file_job.rs`).
  - Alléger : KAN-58, ci-dessous.
- Alléger les pochettes (KAN-58, `library/cover_lighten.rs`, `cover_changes.rs`,
  `LightenCovers.tsx`) : « Alléger les pochettes… » de la fenêtre « Pochette… », du menu
  d'un morceau, de la page d'un artiste, et de la Santé (« Pochettes trop lourdes » :
  « Alléger… », ou tous les albums de la liste).
  - Réduire : une image des tags plus grande qu'une taille proposée (`SIZES`, de 800 à
    2 000 px, des deux côtés), ou de plus de 1 Mo (`HEAVY_BYTES`, la règle de la Santé),
    devient un JPEG qualité 90 (`covers::reduce`), gardé seulement s'il pèse moins.
    Retirer : les images autres que la pochette (la couverture avant, sinon la première,
    celle que Kanade montre), ou toutes.
  - Bloc par bloc (`Blocks`) : chaque bloc garde ses images dans leur ordre, avec leur
    type et leur description ; rien d'autre ne change (`check_pictures`). Par le chemin
    sûr de KAN-7 (`Rewrite`).
  - Un MP4 qui rapetisse : lofty comble la place libérée par un atome `free`, sauf quand
    le tag part. Kanade retire donc le tag, puis le réécrit sans remplissage
    (`mp4_pictures`). lofty y déplace le son et corrige ses tables : la copie doit se
    décoder comme l'original (`check_sound`, l'empreinte de KAN-41). Un original sans
    empreinte (son non décodé) est refusé : la copie ne serait pas vérifiée (KAN-98).
  - Aperçu avant d'écrire (`cover_lighten_preview`, rien n'est écrit) : fichiers, images
    réduites et retirées, poids des images avant et après (en base64 dans un Ogg :
    `in_file`). Les JPEG faits servent ensuite à l'écriture (`Lightening`, 256 Mo au
    plus). Un nouvel aperçu, ou la fenêtre fermée (`cover_lighten_stop`), arrête celui en
    cours ; l'interface attend 300 ms de calme et ignore une réponse plus ancienne.
  - Bilan : la taille des fichiers écrits, mesurée avant et après (`LightenReport`).
  - Annuler : le journal des pochettes garde les images d'avant bloc par bloc (`Kept`),
    chaque image une fois (`{fnv}-{taille}.img`), comptée une fois dans les 500 Mo. Une
    annulation remet à jour l'état des fichiers dans les modifications plus anciennes :
    plusieurs s'annulent de suite (KAN-33 compris).
  - Faux backend : `mockCovers.ts` allège ses fausses images (1 600 px et 1,85 Mo pour
    un album sur 29, `mockCover` de `mockHealth.ts`) ; la Santé suit (`coverOf`).
- Apparence (KAN-44, Réglages › Apparence) :
  - les choix et leur effet sur `<html>` sont dans `src/lib/appearance.ts` : attributs
    `data-theme`, `data-contrast`, `data-density`, `data-motion`, `data-backdrop`,
    `data-palette` (KAN-117), et variables CSS lues par les feuilles de style ;
  - `AppearanceProvider` lit l'apparence au lancement, applique chaque changement tout de
    suite et l'enregistre 300 ms plus tard. La dernière apparence est aussi dans le
    stockage du navigateur, appliquée avant le premier rendu (`main.tsx`), chaque
    champ vérifié comme Rust vérifie le sien (`checkedAppearance`, KAN-84) ;
  - côté Rust, un seul JSON dans `settings` (`library/appearance.rs`) ; une valeur
    inconnue redevient celle par défaut. Les listes (thèmes, polices, vitesses) existent
    des deux côtés : les garder pareilles ;
  - couleur principale : chaque couleur proposée a sa variante claire et sombre, une
    couleur libre est foncée ou éclaircie juste assez. Les tests vérifient le contraste
    AA (AAA en contraste élevé) des boutons, liens et lignes sélectionnées ;
  - sur une image ou le néon, le texte posé sur le fond a un halo ; les panneaux suivent
    la transparence choisie (KAN-116, plus bas). Changer ces nombres = refaire le calcul
    de `appearance.test.ts` ;
  - image de fond : un fichier `background.jpg` à côté de `kanade.db`, jamais dedans
    (`background.rs`). L'interface la réduit (2 560 px, JPEG) et envoie ses octets ; Rust
    refuse ce qui n'est pas un tel JPEG ;
  - la hauteur des lignes des listes virtualisées vient de `rowHeight` (`ROW_HEIGHTS`,
    la densité et la taille du texte), partagée avec la CSS (`--track-row-height`) ;
  - polices livrées (Atkinson Hyperlegible, Nunito) : paquets `@fontsource` sous OFL,
    importés dans `main.tsx` (latin et latin-ext seulement).
- Réglages › Apparence (KAN-179, KAN-171, `AppearanceSettings.tsx`) : le premier groupe de la
  page Réglages, en trois sections montrées une à la fois (`apart` de `SETTINGS_GROUPS`,
  `sectionsAt`), car chacune est longue comme une page :
  - « Thème » (`ThemeSettings.tsx`) : les thèmes tout faits, chacun une fenêtre dessinée dans
    ses couleurs et sa police, puis « Personnaliser », une partie repliée par choix (`Fold`),
    qui dit ce qui y est choisi. Une seule ouverte à la fois. Une palette y est montrée comme
    ce qu'elle est : une rangée de couleurs.
  - « Disposition » (`LayoutSettings.tsx`) : chaque disposition dessinée (`PICTURES`), le
    lecteur dans la couleur principale ; une nouvelle disposition y ajoute son dessin.
  - « Confort » (`ComfortSettings.tsx`) : taille du texte, zoom, lisibilité, animations.
  - Hauteur à 1 440 × 900 : 1 390 px au plus, 1 970 avec la partie « Fond d'écran » ouverte. La
    garder autour de deux écrans.
  - `Choices.tsx` : les blocs, cases et choix de ces trois sections. `Tabs` et `TabPanel`
    (`Tabs.tsx`) : les onglets de toutes les pages.
- Page Réglages (KAN-178, `src/lib/settingsSections.ts`, `SettingsPage.tsx`) : un sommaire à
  gauche, en sept groupes, un seul montré à la fois ; une recherche qui ne laisse que les
  sections trouvées.
  - Une nouvelle section : son titre et les mots par lesquels on la cherche dans
    `SETTINGS_GROUPS`, son composant dans `parts`. Le titre du sommaire est celui de la
    section (un test les compare).
  - La place garde le groupe ou la section (`section`).
  - Un texte qui dit « Réglages › Lecture » passe par `SettingsLinks` : le nom de la section
    devient un lien qui l'ouvre (`onGo` ferme la fenêtre où il est, la Scène est quittée
    d'abord). Un test refuse un nom qui n'est pas celui d'une section.
  - Quatre réglages sont là où ils agissent (`SettingBox`, `AutoSize`) : trier sans les
    articles dans « Colonnes », ranger « A feat. B » sous A sur l'onglet Artistes, la taille des
    listes automatiques sur leur page, la page d'ouverture au pied de l'accueil. « Réglés sur place » y mène depuis Réglages.
    `useListSettings` les relit à `SETTINGS_SAVED` : la liste suit tout de suite.
  - Dans une page étroite, le sommaire passe au-dessus (`@container settings-rail`). La
    requête est sur sa propre colonne, jamais sur la page : un conteneur deviendrait le coin
    d'où se placent les fenêtres ouvertes dedans.
- Feuilles de style (KAN-212, règles dans `docs/interface.md`) : une par zone dans `src/styles`,
  réunies par `src/App.css`, dont l'ordre compte (à poids égal, la dernière règle gagne) :
  `base.css` d'abord, puis les pages, puis les dispositions.
  - Une pièce (pastille, puce, lien, touche, ligne de menu, avis, carte) a une classe, écrite une
    fois dans `base.css` (« Small pieces ») : ailleurs, seulement sa marge. Un test le vérifie.
  - Un niveau (`z-index`) est une variable `--layer-*`, jamais un nombre (`src/scale.test.ts`).
  - Les tests les lisent ensemble par `src/dev/sheets.ts` : jsdom ne suit pas `@import`.
- Échelles de l'interface (KAN-195, « The scales » en tête de `base.css`, règles dans
  `docs/interface.md`) : tailles de texte, espaces, coins, ombres, durées, niveaux et
  hauteurs de contrôle en variables. Une nouvelle règle en prend une, jamais une valeur à
  elle : `src/scale.test.ts` la refuse.
  - Il tient aussi la liste des valeurs d'avant (`before`), avec leur nombre : elle ne fait
    que raccourcir. Une valeur qui a une raison de rester (le dessin d'une palette, la
    Scène) va dans `own`.
  - Espaces (KAN-209) : par les variables seulement. Trois rythmes : 8 px dans un contrôle, 12
    entre deux contrôles, 24 entre deux sections.
  - « Affichage compact » (KAN-210) : les mêmes variables un cran plus bas, jamais une règle par
    bloc.
  - `--hover` et `--raised` valent pour chaque disposition.
  - Ce qui flotte (KAN-201, « What floats » en tête de `base.css`) : menus, panneaux ouverts par un
    bouton, file, minuterie, avis. Son fond (`--surface-overlay`) remplace `--panel` pour tout
    ce qu'il contient, avec son gris, son rouge et sa couleur principale (`overlayAccent`
    d'`appearance.ts`) : 4,5:1, souris dessus comprise, dans chaque palette. La souris passe
    toujours par `--hover`, jamais par `--bg` (un test).
  - Texte (KAN-200) : six tailles et deux graisses, 400 et 600, vérifiées par le même test.
    Aucune valeur d'avant n'y reste. Pas d'italique : les polices livrées n'en ont pas.
- Contrôles (KAN-197, « Controls » en tête de `base.css`) : curseurs, listes déroulantes,
  cases et boutons radio sont ceux du navigateur, clavier compris, dessinés par Kanade dans
  la police de la page et la couleur principale, dans chaque palette et chaque disposition
  (`src/styles.test.ts`).
  - Un curseur est un `Slider` (`Slider.tsx`), jamais un `<input type="range">` : le
    navigateur ne dit pas jusqu'où remplir la piste, son style le dit (`--fill-from`,
    `--fill-to`). Un gain se remplit depuis 0 dB (`from`). Sa taille :
    `--slider-track` et `--slider-thumb`.
  - Les cases passent par `:where` : `sr-only` les cache toujours.
  - Champs et grisé (KAN-208) : un champ n'a d'autre bord que `--edge`, écrit une seule fois ; un
    texte ne se grise que par `--muted`, jamais par `opacity` (deux tests). Un nouveau genre de
    ligne grisée s'ajoute à la règle de `.track-row.dim`.
  - Avec un thème de contraste de Windows (`forced-colors`), ceux du navigateur reviennent.
- Boutons (KAN-199, « Buttons » en tête de `base.css`, règles dans `docs/interface.md`) : trois
  niveaux, `btn btn-primary` (un seul par zone), `btn`, `btn btn-quiet` (le texte seul) ;
  `btn-danger` pour ce qui retire, plein seulement dans la question (avec `btn-primary`) ;
  `btn-on` pour un filtre en marche. `btn-small` : 28 px au lieu de 32.
  - Aucune disposition ni palette ne les redessine : une règle de plus pour `.btn` va dans ce
    bloc. Leur fond est opaque, donc rien à prévoir sur un dessin ou une image.
  - Le trait de leur pied (`--edge`) est ce qui les détache, à 3:1 au moins
    (`appearance.test.ts`, qui lit les parts dans la feuille) : une nouvelle palette le vérifie
    seule.
  - `buttons.test.tsx` compte les principaux de chaque page, zone par zone (`ZONES`) ;
    `windows.test.tsx`, ceux des fenêtres.
- Barres de défilement (KAN-198, « Scroll bars » en tête de `base.css`, règles dans
  `docs/interface.md`) : celles du navigateur, fines, de la couleur du texte
  (`--scroll-thumb`), sans fond. Jamais `::-webkit-scrollbar` : Chromium l'ignore dès que les
  propriétés standard sont là.
  - Tout ce qui défile garde la place de la barre (`scrollbar-gutter: stable`) : rien ne se
    décale quand elle arrive. Un test de `src/styles.test.ts` lit chaque règle `overflow` et
    nomme les seuls menus sans place gardée : une nouvelle zone s'y plie.
  - La place vient d'une marge : `calc(… - var(--scroll-bar))`, `--side` quand la marge change
    d'une disposition à l'autre. `both-edges` (fenêtres, « En cours », panneaux qui flottent)
    garde les deux côtés pareils ; une palette qui change leur `padding` retire aussi la barre
    (Sashiko).
  - La médiathèque, la file et les colonnes de Modules ont la leur dans la marge ou l'espace
    d'à côté (marge négative) : dans Modules, une colonne est plus large que ses blocs, donc
    leur place se lit sur les blocs (`boxesOf`).
  - Vérifier une zone dans l'aperçu : sa `clientWidth` avec `overflow-y: hidden`, puis
    `scroll`, doit être la même.
- Fenêtres et questions (KAN-177, `Dialog.tsx`, `src/lib/useDialog.ts`, règles dans
  `docs/interface.md`) : `Dialog` (la fenêtre), `DialogActions` (ses boutons, toujours dans le
  même ordre), `Confirm` (une question). Rien d'autre n'écrit `aria-modal` ni ne gère Échap,
  Tab ou le focus d'une fenêtre : un test de `Dialog.test.tsx` le refuse.
  - `step` : ce que la fenêtre montre ; quand il change, le clavier va à la première réponse.
    `busy` : des fichiers s'écrivent, elle ne se ferme pas.
  - `data-first` : ce qui reçoit le clavier, quand ce n'est pas l'action. `data-unsaved` : une
    saisie qu'un clic à côté perdrait. `data-escape` : un panneau intérieur qui se ferme
    lui-même sur Échap.
  - Montée sur `document.body` (le verre d'une colonne déplacerait ce qui est `fixed`), donc
    hors de `.app-library` : une règle de cette disposition pour une liste déroulante ou un
    bouton ne l'atteint pas (`src/styles.test.ts` compare les deux).
  - `windows.test.tsx` ouvre chaque fenêtre et chaque question par l'app, et vérifie ses
    boutons et son focus : une nouvelle s'y ajoute.
- Avis (KAN-176, `src/lib/notices.ts`, `Notices.tsx`, règles dans `docs/interface.md`) : un
  seul endroit, en bas à droite au-dessus du lecteur, une seule durée (`NOTICE_MS`). Rien
  d'autre ne dit la suite d'un geste, ni ne tient sa propre minuterie.
  - `say` : un avis qui passe, dit de n'importe où (un module, pas un contexte). `key` : son
    sujet, un seul avis par sujet. `useStanding` : un avis qui dure, tant que son composant
    le donne (volume, téléphone, mise à jour, ce que la surveillance a trouvé).
    `playerRefused` : une commande du lecteur refusée. `useAction` : un bouton dont le
    travail finit par un mot (un export, un import).
  - Ce qui reste sur la page : une erreur qui dure (une liste qui ne se lit pas).
  - « Annuler » est le `gesture` de l'avis (KAN-215, ci-dessous). Il peut être pressé une
    fois la page quittée : ne rien y lire de la page, ou demander à `useAlive`.
  - Tags et rangement : tout écrit, la fenêtre se ferme et un avis le dit ; quelque chose
    laissé, elle reste et dit quoi (`isWhole`). Une annulation n'ouvre sa fenêtre que si
    elle dure (`useQuiet`, 400 ms).
  - Seul le texte est lu à voix haute (`.toast-text`, `role` `status` ou `alert`), pas les
    boutons : un test y trouve le texte seul.
  - Place : au-dessus de la barre du lecteur, de la pastille du mur, ou au pied de la Scène ;
    à côté de la file d'attente ouverte, jamais sur ses lignes (`--toasts-side`, KAN-175).
    Opaque sur le mur, comme tout ce qui y flotte.
- Annuler, rétablir (KAN-215, `src/lib/undo.ts`) : une pile pour la fenêtre, en mémoire (vidée
  à la fermeture), les 50 derniers gestes. Ctrl+Z (`takeBack`) annule le dernier, Ctrl+Maj+Z ou
  Ctrl+Y (`doAgain`) le refait, un à la fois et dans l'ordre demandé.
  - Un geste (`Gesture`) dit ce qu'il a fait (`done`), ce qu'on dit une fois annulé (`undone`),
    comment l'annuler et le refaire. `did` le met sur la pile, `say({ gesture })` donne
    « Annuler » à son avis. Un nouveau geste qui change quelque chose fait les deux.
  - Annulé d'ailleurs (un avis, un menu, l'historique des tags), il sort de la même pile :
    `takeBack(lastOf("tags", change))`, jamais la commande Rust directement, sauf pour un geste
    d'avant la relance, que Rust garde encore et que la pile n'a pas.
  - Listes (`playlistUndo.ts`) : chaque `edit` d'`usePlaylists` est un geste, sans rien à écrire.
    Ce qui l'annule est un autre changement (`inverse`), ou ce que Rust a gardé (`undo.rs`) ;
    chacun annule l'autre, donc une liste garde son identifiant. Un import passe par `editor` :
    un seul geste pour toutes ses listes. Une liste revenue se montre si la page Listes est là
    (`LIST_BACK`), sinon l'avis propose de l'ouvrir.
  - Favoris et notes (`markGesture`) : ce qu'avait chaque morceau changé, et lui seul.
  - File : le moteur garde ses retraits en pile (`removed`, `refill` rend le dernier). Une autre
    file jouée les oublie (`PlayerSays`, `forget("queue")`). Refaire ne retire que les lignes
    encore à leur place.
  - Tags, rangement, corbeille : refaits, ils font un nouveau geste (`renews`). Corbeille : le
    dernier envoi seulement, comme Rust. Pochettes et tags trouvés en ligne : annulés, jamais
    refaits. L'analyse du volume n'est pas sur la pile (elle peut finir des heures après) : le
    menu d'un morceau l'annule.
  - Ce qui ne se défait plus le dit et sort de la pile : les gestes d'avant restent annulables.
  - Le mini-lecteur n'a pas ces touches : le cœur qu'on y met n'est pas sur la pile de Kanade.
- Réponse au geste (KAN-196, « Answers to a gesture » en tête de `base.css`) : chaque contrôle
  a trois états à lui, sous la souris, pressé et sous le clavier, dans chaque palette et
  chaque disposition. `src/styles.test.ts` les compare (`CONTROLS`) : un nouveau genre de
  bouton s'y ajoute.
  - Trois durées et une courbe en variables : `--time-hover` (120 ms), `--time-menu` (180),
    `--time-panel` (240), `--ease`. Jamais une durée écrite à la main.
  - Sous la souris : `--wash` sur un bouton (une ombre intérieure, qui garde son fond),
    `--hover` sur une ligne ; `--accent-hover` et `--error-hover` s'éloignent de la couleur
    du texte, donc le contraste ne baisse jamais.
  - Pressé : un bouton rétrécit (`--press`), une ligne se marque (`--pressed`).
  - Ce qui s'ouvre (menu, file, fenêtre, avis) entre en fondu et de 4 px (`come-in`), par la
    propriété `translate` : `transform` sert déjà à placer certains.
  - « Réduire les animations » : ni transition ni entrée, `--press` et `--lift` à 1 ; les
    états restent, par leurs couleurs.
- Apparence, suite (KAN-46) :
  - taille du texte seule (`textSize`) : 90, 100, 115 ou 130 % (`TEXT_SIZES`, des deux
    côtés), la taille de `<html>` (`--text-scale`), d'où tout ce qui est en `rem`. Une
    taille en `px` ne suit pas : écrire les nouvelles en `rem`. Les lignes des listes
    suivent, arrondies au pixel ;
  - Mica de Windows 11 (`mica`) : fenêtre `transparent` (`tauri.conf.json`), effet posé
    par `window_mica` (`window.rs`), qui dit si Windows l'a (numéro de build ≥ 22000 dans
    le registre, par le trait `Registry`). La page ne devient transparente
    (`data-mica`) qu'après la réponse, et seulement sans image : sinon on verrait le
    bureau. Grisé sous Windows 10 ou avec une image de fond ;
  - pochette en fond (`coverBackground`) : celle du morceau chargé dans le lecteur, en
    lecture ou en pause (`audio_state`, puis `player-state`), floutée sous le voile, à
    la place de l'image ; sans morceau ou sans pochette, l'image revient.
- Teinte de la pochette (KAN-221, `coverTint` d'Apparence › Thème › Couleur principale, éteinte
  par défaut, `src/lib/coverTint.ts`, `CoverTint.tsx`, fin de `library.css`) : un dégradé de la
  couleur de la pochette en haut de la page d'un album, d'un artiste, d'un genre ou d'une liste, et
  de la colonne « En cours ». Les boutons gardent la couleur principale.
  - `mainColour` : la teinte la plus présente d'une image de 32 px, les pixels vifs comptant plus ;
    la moyenne d'une pochette grise. Calculée une fois par pochette (`coverColour`, les 500
    dernières).
  - `tintOf` : cette couleur, foncée ou éclaircie juste assez pour ce qui est écrit dessus, souris
    comprise, et pour les boutons, jusqu'au pied du dégradé (`coverTint.test.ts`, chaque palette
    et toute la roue des couleurs). Ses parts (`EDGE`, `HOVER`) sont comparées à `base.css`.
  - Posée sur `<html>` (`--page-tint`, `--now-tint`, déclarées par `@property` pour le fondu),
    retirée avec la page. Une nouvelle page à pochette donne `tint` à `GroupHeader`.
  - Rien sur une image, le néon ou Mica (`data-backdrop`), ni en contraste élevé.
- Transparence des panneaux (KAN-116, réglage `transparency` d'Apparence › Fond
  d'écran, `glassOf` de `appearance.ts`) : sur une image, la pochette en fond, le néon
  ou Mica.
  - « Légère » (`low`) : le panneau à 84 % (`--glass` de `base.css`), comme avant. Aussi
    en contraste élevé, quel que soit le choix.
  - « Verre » (`glass`, par défaut, même pour une apparence gardée avant) : du noir (du
    blanc en thème clair) juste assez pour que le texte, le texte gris, les erreurs et
    les succès (`surfacesOf`, ceux de la palette) gardent 4,5:1 sur la pire image : blanche sous le voile
    sombre, noire sous le voile clair, n'importe quoi avec le néon ou Mica. Calculé à
    chaque assombrissement : baisser le voile montre plus d'image entre les panneaux,
    jamais moins de lisibilité dedans. La couleur principale y est rendue lisible aussi
    (`accentColors` avec le verre), un peu éclaircie s'il le faut. Sous le voile par
    défaut : 61 % de noir en sombre, 76 % de blanc en clair.
  - « Forte » (`high`) : seulement le texte à 4,5:1 (29 % de noir sous le voile par
    défaut) ; le reste tient par un halo de la teinte (`text-shadow`, que les boutons
    n'héritent pas d'eux-mêmes).
  - 30 % (Verre) et 15 % (Forte) de teinte au moins : les panneaux restent visibles
    sous un voile fort.
  - Posé sur `<html>` : `data-glass`, `--glass`, `--glass-tint`. L'image sous le verre
    est saturée (`saturate(1.4)`, `GLASS_SATURATE`) : un test vérifie qu'elle ne
    dépasse jamais une image blanche (ni une noire). Les couleurs des palettes
    (`surfaces` de `PALETTES`) et la saturation sont comparées à `base.css` et
    `themes.css` par un test Rust (`the_glass_checks_the_colours_the_page_shows`) :
    vitest rend la CSS vide, sauf lue comme du texte (`?raw`, KAN-122).
  - Le vert des succès du thème clair est passé à `#166534` : `#1d7a3a` demandait un
    verre presque opaque.
  - Le verre (`backdrop-filter`) fait d'une colonne le coin d'où se place tout ce
    qui est en `position: fixed` dedans. Un menu ouvert à la souris est donc monté
    sur `document.body` (KAN-136, `Menu.tsx`, portail), placé par `placeMenu`
    (`src/lib/menuPlace.ts`) : à la souris, vers le haut ou la gauche quand la place
    manque, jamais hors de la fenêtre.
- Coins (KAN-150, KAN-205, réglage `corners` d'Apparence, `CORNERS` des deux côtés, règles dans
  `docs/interface.md`) : « Arrondis » (par défaut : ceux de la palette, droits dans Terminal)
  ou « Droits » (`data-corners="square"` sur `<html>`), dans toute l'interface, mini-lecteur
  compris.
  - Tous viennent de `--frame-radius`, que la palette donne : « Droits » le met à zéro, avec
    la pastille et le disque. Une règle prend `--round-small`, `--round`, `--round-panel`,
    `--round-pill` ou `--round-disc`, jamais une valeur (`src/scale.test.ts`).
  - Les coins dessinés à la main de Manga s'écartent par `:not([data-corners="square"])`.
- Icônes (KAN-206, `Icon.tsx`, « Icons » en tête de `base.css`, règles dans `docs/interface.md`) :
  toujours un dessin du jeu, jamais un caractère ni un emoji (`Icon.test.tsx` les cherche dans
  les sources), les mêmes dans chaque disposition. Trois tailles en `rem` (16, 20, 24). Dans une
  liste déroulante ou un graphique, où rien ne se dessine, une note se dit en mots
  (`ratingText`).
- Couleur principale (KAN-207, règles dans `docs/interface.md`) : ce qu'on vient faire, ce qui
  est actif, ce qui joue, jamais un décor (`src/styles.test.ts`). Une seule lueur, `--lamp`, et
  un seul habillage du bouton de lecture (`--play`, `--play-text`, `--play-glow`, « The button
  that plays » en tête de `base.css`) : un nouveau bouton de ce genre s'ajoute à sa règle.
- Cartes (KAN-205, « Cards » en tête de `base.css`) : une seule, la classe `card`, à côté de
  celle du bloc, qui ne donne que sa marge. Un nouveau bloc de ce genre la prend, et s'ajoute
  à `CARDS` de `src/styles.test.ts`. Le résumé des statistiques (un SVG) prend son fond et ses
  coins (`--card`), jusque dans l'image enregistrée (`rx` de `summaryImage.ts`).
- Palettes (KAN-117, réglage `palette` d'Apparence, `PALETTES` de `appearance.ts`,
  `src/themes.css`) : celles de Todoom, sauf Verre et Contraste élevé, que
  Kanade a déjà en réglages : Base (par défaut), Forêt, Néon, Manga, Papier, Terminal,
  Sakura, Océan ; puis celles de Kanade (KAN-130, KAN-151 à KAN-154, KAN-223 à KAN-226,
  plus bas) : Momiji, Shibuya, Matsuri, Hi-fi 70, Aurore, Kintsugi, Dernier train, Sentō,
  Kabuki et Sashiko.
  - Une palette a ses modes : Néon, Terminal et celles de Kanade sombres seulement (sauf
    Sentō et Sashiko), Papier clair seulement ; le thème choisi revient avec une autre (`themeOf`). Le mini-lecteur,
    toujours sombre, prend Base à la place de Papier (`alwaysDark`).
  - Chaque mode a ses couleurs (`surfaces` : fond, panneau, bordure, texte, texte gris,
    erreurs, succès…), écrites deux fois : dans `PALETTES`, d'où les tests calculent
    les contrastes, et dans `themes.css`, ce que la page montre. Le test Rust
    `the_glass_checks_the_colours_the_page_shows` les compare, et compte les modes
    (`checked`) : une palette de plus y ajoute les siens. Changer une couleur = la
    changer aux deux endroits, et refaire `appearance.test.ts`.
  - Lisibles comme le reste (`appearance.test.ts`) : texte, texte gris, erreurs et
    succès à 4,5:1 sur le panneau et le fond ; boutons, liens, ligne choisie, bandeau
    et barre du lecteur avec chaque couleur principale proposée et des couleurs libres
    difficiles ; sur une image, en Légère et en Verre.
  - La couleur principale : la palette propose la sienne (en tête des couleurs, avec
    sa variante claire et sombre, `offeredAccent`), qui reste modifiable. Terminal
    propose sa police (« Chasse fixe », `mono`), rendue quand on change de palette
    si on ne l'a pas changée (`choosePalette`).
  - Les thèmes tout faits choisissent aussi leur palette : Néon, Papier, Forêt, Momiji,
    Shibuya, Matsuri, Hi-fi 70, Aurore, Kintsugi, Dernier train, Sentō, Kabuki et
    Sashiko la leur, les autres Base.
  - `data-palette` sur `<html>` sauf pour Base, et jamais en contraste élevé, qui
    passe avant. `themes.css` vient après `App.css` (même spécificité, il gagne). Ses
    dessins passent par `--page-pattern`, `--panel-pattern` et `--decor` (le centre de
    la médiathèque), jamais sous une image de fond (`:not([data-backdrop])`) ; leur
    opacité garde le texte gris à 4,5:1 par-dessus. Les ondes du lecteur prennent les
    couleurs de la palette (`wavesOf`).
  - Ce que les feuilles de style donnent ensemble, pour chaque palette et chaque
    disposition (KAN-122, `src/styles.test.ts`) : jsdom applique les vraies feuilles,
    dans leur ordre. Y sont vérifiés les trois états (KAN-204, plus haut), le halo des onglets sur une image, et la fenêtre du mini-lecteur,
    transparente autour de sa carte (`!important` dans `mini.css`, sinon le fond de
    page d'une palette remplit ses coins), et les trois niveaux de boutons (KAN-199).
  - `data-font="mono"` sur `<html>` avec la chasse fixe : les noms des colonnes y sont
    resserrés pour tenir dans leur largeur. Une nouvelle colonne au nom trop long y
    fait échouer le même test.
- Momiji et Shibuya (KAN-130, d'après deux maquettes de l'utilisateur) : la
  disposition ne change pas, seulement couleurs, décor et détails. Les dessins sont
  des SVG de `src/assets`, faits par `draw.py` (Python seul, sans hasard d'une fois à
  l'autre) : `python src/assets/draw.py` après un changement.
  - Momiji, l'automne au Japon : page bordeaux plus sombre que ses panneaux (`--panel`
    de `.center-column`, vérifié par `appearance.test.ts`), branche d'érable en haut à
    droite de la page (`--decor`, à 60 % : le texte gris garde 4,5:1 sur chaque
    feuille, avec chaque couleur principale), la pochette en
    étiquette d'un disque vinyle (`.now-column-frame`, et un disque qui sort de la
    pochette de la barre du lecteur, `.now-cover-frame`).
  - Shibuya, une nuit de pluie vue d'un café : la rue est le décor de la palette
    (`scene` de `PALETTES`, `sceneOf`), montré comme une image de fond, voile et verre
    compris, quand il n'y en a pas d'autre : une image choisie ou la pochette en fond
    prennent sa place, et rien en contraste élevé. Le verre y prend sa teinte bleu
    nuit (`tint`), juste assez pour la couleur la plus claire du dessin (`brightest`,
    un gris) : 39 % sous le voile par défaut, contre 61 % de noir sur une image. Les
    tests vérifient le texte sur chaque couleur du SVG, saturée, sous chaque voile.
    Bord clair des panneaux, verre aussi sous la barre du lecteur (`::before` : sur la
    barre même, il ferait un contexte d'empilement). Pas de Mica avec cette palette.
  - Chaque palette de Kanade (`own` de `PALETTES`, `data-own` sur `<html>`) : les boutons de
    lecture luisent (`--play-glow`), sauf si la palette dit autre chose.
- Matsuri (KAN-152, un des aperçus choisis par l'utilisateur) : un soir de fête d'été au
  Japon. Deux dessins de `draw.py` dans `--decor`, sur la page :
  - des feux d'artifice en haut à droite (`matsuri-fireworks.svg`), sur un ciel plus
    sombre que les panneaux ;
  - une guirlande de lanternes en bas (`matsuri-lanterns.svg`), quatre par ruban,
    répétée depuis le milieu. Pas `background-repeat: round` : Chromium y place l'image
    d'après sa hauteur d'avant l'ajustement, et la coupe en bas ;
  - dans la disposition classique, ils s'écartent des deux barres (`--sky-top`,
    `--garland-foot`).

  Chaque couleur des dessins est opaque et assez sombre pour le texte gris et l'orange de
  la palette (4,5:1, `appearance.test.ts`) : pas de couleur plus vive sans revoir ce calcul.
- Hi-fi 70 (KAN-153, un des mêmes aperçus) : un ampli des années 70. Trois dessins de
  `draw.py` :
  - le noyer (`hifi-walnut.svg`), la page elle-même (`--page-pattern`), qui se répète.
    C'est la seule palette sombre dont la page est nettement plus claire que les
    panneaux. Sa couleur `bg` est la plus claire des veines : ce qui se lit sur elle se
    lit sur tout le bois. Pour elle, `accentColors` rend la couleur principale lisible
    aussi sur la page (les liens de la disposition classique), et le halo du texte posé
    sur une image prend la couleur des panneaux (`--halo`) ;
  - deux cadrans à aiguille en bas de la page de la médiathèque (`hifi-dials.svg`,
    `--decor`), assombris : les listes passent par-dessus ;
  - les mêmes allumés, crème comme dans l'aperçu (`hifi-dials-lit.svg`), au bout de la
    barre des pages en disposition classique. Aucun texte ne se lirait dessus : ils ont
    leur propre place (`.topbar::after`), et rien d'autre ne les montre. Fenêtre de
    1 250 px ou plus ; ils y rétrécissent avant le bouton de mise à jour.

  Les aiguilles sont fixes. Les faire bouger avec la musique serait une autre fonction (le
  son est déjà là, par `player-scope`).
  - Un dessin ajouté pendant que l'aperçu tourne : écrire le SVG avant la règle CSS qui le
    nomme, sinon Vite garde une adresse fausse jusqu'à sa relance.
- Aurore (KAN-154, un des mêmes aperçus) : une nuit polaire. Deux dessins de `draw.py` dans
  `--decor`, sur le ciel sombre de Matsuri (la même règle) :
  - l'aurore en haut à droite (`aurore-lights.svg`), deux voiles faits de rayons, violets
    puis verts vers le bas. Chaque voile sort du noir par sa gauche, sous le titre ;
  - des collines et des sapins en bas (`aurore-firs.svg`), répétés depuis le milieu. Le
    dessin finit par deux lignes vides, tenues hors de la page (`bottom -2px`) : Chromium
    mêle la dernière ligne d'une image répétée à sa première, et le sol se voyait en un fin
    trait au-dessus des sapins ;
  - en disposition classique, l'aurore commence sous la barre des pages (`--sky-top`), et
    une bande de la couleur de la colline continue le sol sous la barre du lecteur.

  Couleurs des dessins : la même règle que Matsuri (4,5:1 pour le texte gris et le vert).
  Le vert des succès tire sur le jaune, pour ne pas se confondre avec le vert principal.
  Rien ne bouge.
- Kintsugi (KAN-151, un des mêmes aperçus) : la laque japonaise réparée à l'or, la plus
  sobre. Une page vraiment noire (sans la lueur de la couleur principale) et des panneaux de
  laque, bordés d'un fil d'or ; sur le mur de pochettes, ils gardent leur ombre à la place.
  Deux dessins de `draw.py` dans `--decor`, sur le haut sombre de Matsuri :
  - une fissure en haut à droite (`kintsugi-corner.svg`), qui sépare un éclat du bord ;
  - une longue en bas (`kintsugi-long.svg`), depuis le bord droit, de plus en plus fine vers
    la gauche. Elle ne se répète pas : au-delà de 75 rem, elle s'arrête en pointe ;
  - en disposition classique, elles s'écartent des deux barres (`--crack-top`,
    `--crack-foot`).

  L'or des fissures (`#49300a`) est le plus clair que le texte gris permet (4,5:1) : elles
  passent sous des listes. L'or vif reste à la couleur principale et au fil des panneaux.
- Dernier train (KAN-223, une des quatre palettes choisies le 30/12/2026 sur aperçus) : un
  quai de gare la nuit. Ses dessins ne sont pas sous les listes mais sur le lecteur :
  - le morceau en cours est la gare : son titre sur un panneau blanc (`--sign`), souligné de
    la couleur principale, dans « En cours » et partout où le lecteur est une colonne
    (Platine, Modules). Il reste sur une image de fond : il est opaque ;
  - « Ensuite » est la ligne, chaque morceau un arrêt, dans la couleur principale ;
  - la bande à picots du bord du quai (`train-tactile.svg`, de `draw.py`) au-dessus de la barre
    du lecteur, toujours jaune. La barre en est plus haute d'autant (`--edge`) : la pochette
    d'« En cours » cède la place, pour que la ligne entière se voie ;
  - une lumière froide en haut de la page et de la fenêtre, à la place de la lueur de la
    couleur principale.
- Sentō (KAN-224, une des mêmes quatre) : le bain public japonais, de jour (clair) et de nuit
  (sombre). Deux dessins de `draw.py`, chacun dans ses deux modes :
  - le carrelage (`sento-tiles-*.svg`), la page elle-même ;
  - le mont Fuji peint sur les carreaux (`sento-mural-*.svg`), en haut de la page, qui
    s'efface vers les listes ; son côté droit reste à l'écran quelle que soit la largeur.
    En disposition classique, un bandeau sous la barre des pages, et une brume (`--steam`)
    sur le carrelage : le texte des pages y est posé.

  Chaque couleur des dessins garde 4,5:1 avec tous les textes, dans les deux modes
  (`appearance.test.ts`). Ce qui est posé dessus (barre du haut, onglets, boutons)
  a son propre fond : un nouvel élément sans fond s'y ajoute. Les
  boutons de lecture sont jaunes, comme le seau des bains, quelle que soit la couleur
  principale.
- Kabuki (KAN-225, une des mêmes quatre) : le rideau du théâtre, à bandes noires, orange et
  vertes, en plis derrière toute la fenêtre. Tout en CSS, sans dessin.
  - Rien ne se lit dessus : les panneaux sont devant, sobres, et ce qui est posé sur le
    rideau (la barre du haut) a son propre fond, par les mêmes règles que Sentō. Un nouvel
    élément posé hors des panneaux s'y ajoute, et au test de `src/styles.test.ts`.
  - En disposition classique, dont les listes sont posées sur la page, le rideau est levé :
    une bande de 7 px au pied de la barre des pages.
  - La page est sous une lumière chaude ; le texte y garde 4,5:1 (`appearance.test.ts`).
- Sashiko (KAN-226, la dernière des quatre) : la toile indigo des vêtements de travail
  japonais, renforcée au fil blanc ; en clair, une toile écrue au fil bleu.
  - Une couture le long de chaque panneau : un `outline` en pointillés, à 6 px du bord. Une
    bordure transparente de 7 px (la marge de couture) arrête avant lui ce qui défile, barre
    de défilement comprise. Un nouveau panneau s'ajoute aux deux règles, et au test de
    `src/styles.test.ts`.
  - Des feuilles de chanvre (`sashiko-*.svg`, de `draw.py`, un carreau qui se répète) dans le
    coin en haut à droite de la page, qui s'effacent vers les listes. La couleur de leur fil
    garde 4,5:1 avec tous les textes, dans les deux modes (`appearance.test.ts`).
- Disposition (KAN-66, réglage `layout` d'Apparence, `data-layout` sur `<html>`) : la
  médiathèque par défaut, Platine (KAN-156), Modules (KAN-157) et le Mur de pochettes
  (KAN-159), plus bas, et la classique (pages dans une barre en haut) en option. Thème
  sombre par défaut depuis.
  - Où en est la fenêtre : `src/lib/navigation.ts` (la page, la bibliothèque ou la liste
    choisie, un morceau à montrer, KAN-93), tenu par `App` avec l'historique :
    « Précédent », « Suivant », Alt+←/→, boutons latéraux de la souris, 50 places. Les
    pages Musique et Listes y lisent leur choix, dans chaque disposition.
  - Ce que retient une place (KAN-167, `Place`) : l'onglet, la recherche et les filtres
    (Musique et Favoris), l'album, l'artiste, le genre ou le dossier ouvert. Une page
    n'en garde rien dans un état à elle : elle lit la place et la change.
    - `turn` : une autre place (un onglet, un album ouvert). `close` : ferme ce qui est
      ouvert, d'un pas en arrière s'il a été ouvert de là. `search` : une recherche qui
      commence est une place, la suite de la frappe la change ; vidée, on revient à
      celle d'avant. `amend` : change la place sans rien ajouter (ce qui était ouvert a
      disparu d'un scan).
    - `placeFrom` : d'une bibliothèque à l'autre, l'onglet et la recherche restent, rien
      d'ouvert. `returnTo` : le bouton d'une page y revient comme on l'a laissée ; tout ce
      qui ouvre une page par son nom passe par `open` d'`useNavigation`, qui le fait.
    - L'album ouvert est désigné par un de ses morceaux (`albumAround`) : renommé, il
      reste ouvert, et une recherche en montre ce qu'elle laisse.
  - Chaque place a un numéro (`ids`), et ce qu'elle garde avec lui (`keep`, `kept`) : le
    défilement, le choix d'une liste, combien de tuiles sont dessinées. `TrackTable`,
    `AlbumGrid` et `CoverList` ont le leur ; toute autre page passe par `useKeptScroll`
    (`keptScroll.ts`), qui attend 2 s au plus qu'elle soit assez haute. Une nouvelle liste
    prend le numéro pour clé (`key={id}`).
  - `useKeptView` et `useListSettings` partent de leur dernière lecture (`lastRead`) :
    une liste retrouvée est tout de suite dans son ordre, sinon son défilement bougerait.
  - Colonne de gauche (KAN-171), en trois places : en haut, Accueil, Musique et
    Favoris (`LISTENING`) ; au milieu, sur toute la hauteur libre, la médiathèque ; en bas
    (`SideFoot.tsx`), « Entretien », replié au départ (Santé, Doublons, Statistiques,
    `UPKEEP`), et Réglages, dont Apparence. Une nouvelle page va dans l'un des deux groupes.
    - À 1 440 × 900, lecteur compris, au moins huit entrées de la médiathèque se voient sans
      défiler (huit mesurées) : ne rien ajouter au-dessus ni en dessous sans le revoir.
    - Ses deux titres, « Bibliothèques » et « Listes », ouvrent leur page. Ils sont là même
      quand la base ne répond pas : la page dit alors l'erreur. Chacun se replie.
    - Ce qui est replié est dans le stockage du navigateur (`useFold`, `kanade.folds`).
    - Fenêtre basse ou étroite (KAN-192, `lowWindow`, `narrowWindow`, `data-low` et `data-rail`
      sur `.app`) : les pages en une rangée d'icônes, ou un rail dont un bouton ouvre la
      médiathèque à côté (`bare` de `NavButton` et de `MediathequeButton`). Taille minimale de
      la fenêtre : 720 × 480. Règles dans `docs/interface.md`.
    - Platine, Modules et la classique gardent toutes les pages côte à côte ; le menu du mur
      a la médiathèque à côté, donc ni Listes ni Bibliothèques.
    - Tests : `openPage` (`src/dev/testPages.ts`), qui déplie « Entretien » s'il le faut.
  - La médiathèque (`Mediatheque.tsx`) liste avec `LibraryNav` et `PlaylistNav`
    (`SideLists.tsx`), les mêmes que les colonnes des pages en classique. Le nombre de morceaux d'une bibliothèque y vient de `libraries_list` :
    la liste des morceaux n'est lue que par les pages.
  - La recherche de la page Musique va dans la barre du haut (portail, `searchSlot`) ;
    ses filtres actifs restent sur la page. Ailleurs, la pilule y ramène, le champ pris.
  - Colonne « En cours » (`NowSide.tsx`) : le morceau et les trois suivants, tels qu'ils
    joueront (`audio_coming`, redemandés quand la file, l'aléatoire ou la répétition
    changent). Masquée par son ✕ ou le bouton du lecteur, gardé dans le stockage du
    navigateur (`kanade.nowColumn`) ; sous 1 100 px, elle laisse la place à la page.
    - Ses cartes (KAN-220, `NowCards.tsx`, `Coming.tsx`, `src/lib/nowCards.ts`) : « Ensuite »,
      « Sur cet album » (un clic saute au morceau dans la file, ou lit l'album s'il n'y est
      pas), « Du même artiste ». Les deux dernières viennent de la liste des morceaux, une
      fois qu'une page l'a lue.
    - `layOut` partage la hauteur, mesurée par `useSpace` : la pochette cède d'abord, puis les
      cartes sans place se replient, « Ensuite » en dernier. Il compte les lignes à la hauteur
      que leur donne `library.css` : changer l'une, c'est changer l'autre.
    - Repliée ou dépliée à la main, une carte le reste (`kanade.nowCards`) ; la dernière
      dépliée a sa place d'abord.
  - La barre du lecteur de la médiathèque (KAN-161) est 80 % plus haute que celle des
    autres dispositions (133 px contre 74), au choix de l'utilisateur. Tout y suit la
    taille de la pochette, `--player-size`, qui suit le texte et cède dans une fenêtre
    étroite ou basse, jusqu'aux 56 px d'avant. Ses règles sont les seules écrites
    `[data-layout="library"]`.
    Un bouton de plus dans la barre : revoir 800, 960 et 1 200 px de large, texte à 130 %
    compris (rien l'un sur l'autre, le titre lisible).
  - La fenêtre ne défile jamais, ce qu'elle contient défile (KAN-164, `overflow: hidden` sur
    `html` et `body`). Un texte caché pour les lecteurs d'écran (`.sr-only`, `.action-word`)
    reste dans ce qui le tient, par une règle sans poids de `base.css` : placé depuis la page, il
    étirait la fenêtre jusqu'où il serait dans la liste déroulée. Une autre façon de cacher un
    texte s'y ajoute. Dans une fenêtre étroite, une disposition replie ses rangées : ce qui
    dépasse ne s'atteint plus.
  - Place des blocs (KAN-155, `src/lib/arrangement.ts`, `ArrangementSettings.tsx`,
    `ColumnEdge.tsx`, champ `arrangement` de l'apparence) : le lecteur en bas (par
    défaut), en haut, ou en colonne à gauche ou à droite ; le menu à gauche ou à droite,
    « En cours » en face. La classique ne s'en sert pas.
    - `placesOf` et `columnsOf` disent l'ordre des colonnes, et `App` place les éléments
      dans cet ordre : le clavier les parcourt comme on les voit. La page garde sa place
      dans l'arbre de React (son défilement, le choix sous le clavier). La grille suit
      par `data-player`, `data-menu` et `data-now` sur `.app-library`. Un nouveau bloc,
      ou une nouvelle place : `src/styles.test.ts` vérifie que chacun a la sienne, pour
      chaque combinaison et trois largeurs de fenêtre.
    - Le lecteur en colonne (`tall` de `NowPlaying`, `.now-column.now-tall` : les palettes
      l'habillent comme « En cours ») montre la grande pochette et « Ensuite »
      (`BigCover` de `NowSide.tsx`, `Coming` de `Coming.tsx`), et remplace la colonne « En cours ». Sous
      960 px (`NO_ROOM_FOR_PLAYER`), il redevient une barre en bas.
    - La file d'attente et la minuterie s'ouvrent vers la page : sous la barre du haut, à
      côté de la colonne. Seul `.now-body` y défile, jamais `.now-tall`, qui les couperait.
    - Largeurs : tirer le bord d'une colonne, ←/→ dessus, double clic pour celle
      d'origine. Gardées en pixels (`WIDTHS`, les mêmes des deux côtés ; `null` : celle
      de la fenêtre), posées en `--menu-chosen` et `--now-chosen`, bornées par la CSS
      dans une fenêtre étroite.
  - Platine (KAN-156, `layout: "deck"`) : le lecteur en grande colonne à gauche, sur un
    tiers de la fenêtre et toute sa hauteur ; à droite, l'historique, le menu des
    bibliothèques et des listes, la recherche, les pages en onglets, puis la page.
    - Elle partage le cadre de la médiathèque (`.app-library`) : une règle pour les deux
      s'écrit `:not([data-layout="classic"])`, jamais `[data-layout="library"]`.
      `useLibraryLayout` veut dire « pas la classique ». Ses blocs ne se déplacent pas et
      sa colonne ne se tire pas (« Place des blocs » reste à la médiathèque).
    - Le lecteur (`deck` de `NowPlaying`, `.now-column.now-tall.now-deck`) est celui de
      KAN-155, en plus grand. La pochette prend la place que le reste lui laisse
      (`.now-cover-space`, mesurée par la CSS), et cède la sienne aux boutons, puis à deux
      morceaux d'« Ensuite » : aucun bouton ne sort d'une fenêtre basse ou au texte très
      grand. « Ensuite » demande 12 morceaux et ne montre que ceux qui tiennent entiers.
    - Avec un autre lecteur choisi, elle laisse sa place à la page.
    - Fenêtre étroite (`noRoomForDeck` : 860 px, plus tôt avec un texte plus grand) : le
      lecteur redevient la barre du bas.
    - Le menu (`MediathequeButton`) porte le nom de ce que la page montre et ouvre
      `Mediatheque`, la même que dans la colonne de gauche.
  - Modules (KAN-157, `layout: "modules"`, `src/lib/modules.ts`, `ModulesFrame.tsx`,
    `ModulesMenu.tsx`) : le lecteur, l'égaliseur, la file d'attente et la bibliothèque
    (les pages et la page) en blocs, dans une à trois colonnes. La barre du haut est
    celle de Platine, avec le menu « Modules » au bout.
    - Champ `modules` de l'apparence : les colonnes (chaque bloc une fois), les blocs
      repliés, les blocs cachés. Vérifié des deux côtés : abîmé, tout revient à la
      disposition d'origine. Tout ce qui décide d'une place est une fonction pure de
      `modules.ts`.
    - Un bloc se déplace par sa barre de titre (évènements de pointeur) : un trait dit où
      il irait, les autres ne bougent qu'au dépôt. Au clavier : les flèches sur sa poignée
      (`spotAfter`), et sa place est dite.
    - La bibliothèque est toujours montée, repliée ou cachée comprise, et React ne la
      déplace jamais (`column` met les autres blocs avant et après elle) : la page garde
      son défilement et ce qui y est choisi. Un seul `useAudio` pour les trois autres :
      déplacés, ils ne clignotent pas.
    - Ce qui mène à une page, à la recherche ou à « / » rouvre la bibliothèque
      (`useOpenLibrary`) : un nouveau chemin vers une page passe par `useNavigation`, qui
      le fait.
    - Dans une colonne, les listes (file, bibliothèque) prennent la hauteur qui reste,
      sinon le lecteur, dont la pochette grandit (`growing`) ; trop basse, la colonne
      défile. Fenêtre étroite : moins de colonnes (`fitted`), sans changer ce qui est
      gardé.
    - Un bloc coupe ce qui en sort : un menu ouvert dedans est monté sur `document.body`
      (`floating` de `SleepMenu`).
    - Les blocs s'habillent comme les panneaux de la médiathèque, dans `library.css` et chaque
      palette (`.module`, `.app-library .center-column` sans `>`) : une nouvelle palette
      les nomme aussi, sinon `src/styles.test.ts` échoue.
  - Mur de pochettes (KAN-159, `layout: "wall"`, `src/lib/wall.ts`, `Wall.tsx`,
    `WallPanel.tsx`, `WallMenu.tsx`) : les albums d'un bord à l'autre de la fenêtre, le
    lecteur en pastille par-dessus ; en haut à gauche, un bouton (pages, bibliothèques,
    listes, ordre et taille des pochettes) et la recherche.
    - Le mur est toujours monté : un album, une page ou les listes de la musique s'ouvrent
      par-dessus, dans un `WallPanel`, et le mur est `inert` derrière. Ce qui est ouvert
      vient de la place seule (`isWall`, `wallPlace` de `navigation.ts`), donc
      « Précédent » marche. « Musique » y est une page comme les autres (`listed`).
    - `AlbumTiles` (`AlbumGrid.tsx`) est la grille des deux : l'onglet Albums et le mur,
      chacun avec sa façon de ranger les tuiles (`tilingOf`) et de les dessiner (`draw`).
      Ordre et taille sont communs, suivis d'une vue à l'autre (`useKeptView`).
    - `useMusic` (bibliothèque, recherche, filtres) est commun à la page Musique et au
      mur, `NoMusic` aussi.
    - Rien ne se voit derrière le mur (`AppearanceProvider`) : ni image, ni pochette en
      fond, ni néon, ni Mica. Tout ce qui flotte sur les pochettes est donc opaque (le
      verre n'est calculé que pour une image sous le voile) : un test de
      `src/styles.test.ts` le vérifie pour chaque palette.
    - `.wall-panel` ne fait pas de contexte d'empilement (ni `z-index`, ni filtre) : les
      fenêtres ouvertes depuis une page sont dedans.
    - `--pill-room` : la place du lecteur en bas, laissée sous la dernière rangée. La
      grille la lit (`paddingBottom`) pour que la tuile prise au clavier ne soit jamais
      dessous.
    - Un album sans pochette a une couleur à lui (`tileColour`), son titre en blanc dessus
      (7:1, `wall.test.ts`).
  - Panneaux plus sombres (`#181818`), lueur de la couleur principale à 16 % (`--lamp`) :
    changer ces nombres = refaire les tests de contraste de `appearance.test.ts`.
  - Lignes : `ROW_HEIGHTS.airy` dans les listes, `covered` dans une liste de lecture et dans
    « Lignes avec pochette » (KAN-202).
- Base de données (`src-tauri/src/store`) : un seul fichier, `kanade.db`, dans
  `%LOCALAPPDATA%\fr.devsecopsforce.kanade` (jamais un dossier synchronisé), ouvert au
  lancement. Tout y est précieux (morceaux et leurs identifiants, puis données de
  l'utilisateur), donc tout est sauvegardé : une copie par jour dans `backups\`, les 30
  dernières gardées, plus une copie avant chaque changement de schéma.
  - **Changer le schéma = ajouter une étape** à `store/migrations.rs` (jamais modifier une
    étape publiée), avec un test qui part d'une base de la version précédente.
  - Base abîmée : mise de côté (`kanade-broken-<date>.db`), dernière sauvegarde lisible
    restaurée, l'interface le dit. Base d'une version plus récente : refusée, intacte.
  - WAL : une lecture (`store::open_reader`) n'attend pas une écriture en cours.
  - Quatre connexions (KAN-103, `store::Connections`, ouvertes par `store::connect`),
    chacune derrière son propre verrou ; aucune n'est prise pendant qu'une autre est
    tenue :
    - les commandes (`LibraryService::index`), et tout ce qu'elles écrivent ;
    - le fil des scans, qui écrit seul ;
    - les longues lectures, en lecture seule (`reads`) : la liste des morceaux,
      `health_details`, les listes (`playlists_at`, l'aperçu d'une règle),
      l'historique d'écoute, les candidats aux doublons, une file à lire
      (`playables`), le plan du rangement (KAN-104). Une commande ne les attend
      plus, ni elles une commande ;
    - le lecteur intégré, en lecture seule (`player`) : le morceau suivant, la
      minuterie en mode album, la mémoire au lancement. Ce qu'il garde (`remember`)
      s'écrit par les commandes, sur le fil du `Keeper`.
    - Une lecture voit ce qui était validé à son début, quelle que soit la connexion
      qui l'a écrit. Une lecture faite au milieu d'une transaction d'une commande
      reste sur la connexion des commandes (`edit_playlists` renvoie ses listes).
    - Mesuré en release sur 50 000 morceaux (`player_wait_cost`) : pendant une Santé
      de 265 ms, le lecteur attendait jusqu'à 267 ms un morceau ; après, 0,5 ms au
      plus. Les deux connexions de plus ont chacune leur cache de 16 Mo au plus.
  - Index (KAN-85) : les morceaux sous un dossier se lisent par l'index sur
    `lower(path)` (`paths::lower_range_under`, de `racine\` à `racine]`), jamais par
    `LIKE`, qui lit toute la table ; `is_under` décide ensuite. Chaque clé étrangère a
    son index : sans lui, retirer un morceau lit toute la table qui le cite.
    Chaque connexion a un cache de 16 Mo et ses tables temporaires en mémoire
    (`store::tune`) : 5 000 morceaux retirés en 130 ms au lieu de 420 ; `mmap_size`
    n'apportait rien.
  - Les données lourdes et reconstructibles (vignettes, empreintes) iront dans un cache à
    part, pas dans `kanade.db`.
- Fichiers écrits en entier (KAN-109, `library/whole_file.rs`) : un fichier voisin
  (`.kanade-<pid>-<n>.tmp`), `sync_all`, puis un renommage. Une écriture coupée
  (disque plein, clé retirée, Kanade fermé) laisse le fichier d'avant, jamais une
  moitié.
  - `Over::Replace` : l'état de Kanade (`playlist-folder.json`, journal des
    pochettes et ses images) et les exports, que le dialogue a déjà demandé de
    remplacer (sauvegarde des données, favoris et notes, erreurs d'un scan, liste
    M3U8, résumé des statistiques).
  - `Over::Never` : jamais par-dessus un fichier, même arrivé pendant l'écriture ; le
    nom est d'abord pris par un fichier vide. Un fichier vide déjà là ne compte pas
    (`whole_file::taken`). Pour le `cover.jpg` extrait et les listes que crée le
    dossier tenu à jour.
  - Une nouvelle écriture d'un fichier entier passe par `whole_file::write`. Les
    tests coupent une écriture en deux par `whole_file::cut_short`.
- Pas de code `unsafe` dans Kanade : `#![forbid(unsafe_code)]` en tête de `lib.rs` et
  `main.rs`. Il ne se contourne pas avec un `allow`.
- Chemins Windows (`library/paths.rs`) : jamais de `Path::starts_with` ni de `==` entre
  chemins.
  - Une racine passe par `normalize_root` : vrai chemin du disque, casse réelle,
    sans `\\?\`.
  - « Ce fichier est-il sous ce dossier » passe par `is_under`, insensible à la casse.
  - Un fichier s'ouvre par `for_io` (forme `\\?\`, qui atteint les chemins longs et les
    noms comme `NUL.mp3`).
  - Les fichiers « en ligne uniquement » (OneDrive…) ne sont pas lus : `is_online_only`.
  - Un renommage qui remplace (casse seule) compare les noms comme NTFS (`same_name`,
    KAN-108) : caractère par caractère, en majuscules simples. `compare_key` met tout
    en minuscules, et prend le signe kelvin pour « k ».
  - Un fichier écrit sous une bibliothèque n'y passe par aucun lien ni jonction
    (`through_link`, KAN-108) : un dossier OneDrive, autre point d'analyse, reste un
    dossier. Test : `paths::junction` (`mklink /J`).
  - Dans les tests, comparer un chemin à l'index via la forme normalisée : sur GitHub, le
    dossier temporaire a un nom court (`RUNNER~1`).
- Fichiers audio abîmés ou hostiles (`library/track.rs`) : la lecture d'un fichier ne fait
  jamais tomber Kanade. Une panique de lofty est rattrapée : **pas de `panic = "abort"`**
  dans le profil de publication. lofty est limité à 16 Mo par élément de tag (au-delà, les
  pochettes sont sautées), une valeur de tag est coupée à 1 024 caractères, un fichier de
  plus de 4 Go n'est pas lu. Une erreur est classée « access » (fichier verrouillé : relu à
  chaque scan) ou « content »/« panic » (abîmé : indexé illisible, relu seulement quand il
  change). Fuzzing : `KANADE_FUZZ_ITERATIONS=20000 cargo test --release --lib fuzzed`
  dans `src-tauri` ; la CI le lance chaque semaine (`fuzz.yml`). Une panique trouvée se
  signale à lofty, et le fichier en cause devient un test.
- Écriture des tags (KAN-7, `library/tag_write.rs`, `tag_changes.rs`, `tag_journal.rs`,
  `src/lib/tags.ts`, `TagEditor.tsx`) : « Modifier les tags… » du menu d'un morceau ou
  de la page d'un album.
  - Jamais sur place : une copie `.kanade-tags.tmp` dans le dossier du fichier, éditée par
    lofty bloc par bloc (`SplitTag`/`MergeTag` gardent ce qu'un `Tag` générique ne sait
    pas tenir), relue et comparée (même audio, autres éléments et pochettes intacts,
    nouvelles valeurs lues comme Kanade les lit), puis un seul `rename`. Un échec, à
    n'importe quelle étape, laisse l'original tel quel.
  - Lecture stricte de lofty : des tags abîmés ne sont pas réécrits (ce que lofty saute
    serait perdu). Deux exceptions, des blocs de la fin du fichier, laissés de côté
    (`Without`) pour vérifier strictement le reste, puis le fichier lu en entier en
    `BestAttempt` (`read_tagged`) :
    - un ID3v1 dont l'année est vide (lofty l'écrit en zéros) ;
    - un Lyrics3v2 dont le champ IND a deux caractères (KAN-138), la forme de la
      première version du format, que lofty 0.26 refuse en strict (il en veut trois).

    Et des dates d'un ID3v2.3 que lofty refuse seulement une fois changées en date
    complète (KAN-141, « 2015.03.25 », « 12/22/2011 ») : lu sans conversion, le bloc est
    strict, puis lu en `BestAttempt`, sinon en `Relaxed` (seules ces dates y sont
    laissées de côté). Kanade les remet telles qu'écrites (plus bas). Ces exceptions
    se cumulent (`read_tagged`, `leniently`) : un ID3v1 sans année avec une telle date.
  - Un bloc Lyrics3 n'est jamais réécrit (`save_with` le retire de ce que lofty
    écrit) : il reste octet pour octet. lofty récrirait son IND à sa façon et perdrait
    les champs qu'il ne connaît pas, comme `CRC`. Tags, notes, gains, pochettes et
    allègement passent tous par là.
  - Commentaire d'un ID3v1 de 29 ou 30 caractères (KAN-132) : lofty l'écrit toujours en
    28, suivis d'un zéro et du numéro de piste (ID3v1.1), et la vérification refusait
    le fichier. Kanade n'écrit jamais le commentaire : quand lofty l'a coupé, les 30
    octets d'origine sont remis (`keep_id3v1_comment`, dans `write_copy`), pour les
    tags, les notes, les gains, les pochettes et l'allègement. Un numéro de piste écrit
    alors ne va pas dans ce bloc (pas de place), les autres l'ont.
  - Ce que lofty lit à sa façon reste tel que le fichier l'a écrit (KAN-140, KAN-141,
    `tag_write/written.rs`). Juste avant d'enregistrer (`save_with`), Kanade relit le
    fichier sans conversion (`implicit_conversions(false)`) ; chaque champ que
    l'écriture ne touche pas (`touched` : aucun pour une pochette) y reprend le texte du
    fichier :
    - numéros de piste et de disque, et leurs totaux, en ID3v2, APE et Vorbis :
      « 01 », « 03/12 », que lofty réécrit « 1 » (7 % des MP3 d'une vraie
      bibliothèque), et ce qu'il ne lit pas comme un nombre (« /1 », « A1 », un nom de
      site). Un numéro tapé s'écrit comme lofty l'écrit ; un total qui n'est pas un
      nombre part alors avec lui (`goes_with_its_number`) ;
    - dates d'un ID3v2.3 (`TYER`, `TDAT`, `TIME`, `TORY`), que lofty change en cadres
      de l'ID3v2.4 à la lecture : une année écrite en date complète était perdue. Un
      `TDRC` à côté d'un `TYER` dans un ID3v2.3 (hors norme) part : lofty le
      changerait en un second `TYER` ;
    - genre d'un ID3v2 qui renvoie à la liste de l'ID3v1 : « (13) », que lofty réécrit
      « Pop », et « (36)Game », réécrit « (Game)Game » (10 % des MP3 essayés).
  - Un ID3v2.4 reste en ID3v2.4, avec les cadres que l'ID3v2.3 n'a pas (date de
    sortie `TDRL`, tris) ; tout autre ID3v2, ou aucun, s'écrit en ID3v2.3, que tout
    lecteur lit (KAN-141, choisi par l'utilisateur). Un ID3v2.3 qui tient des cadres
    de l'ID3v2.4 (tris `TSOP`, `TSOA`, `TSOT`) est donc refusé : lofty les laisserait
    de côté.
  - Langue d'un commentaire ou de paroles (`COMM`, `USLT`) qui n'est pas trois lettres
    (des zéros, des octets au hasard) : lofty la lit mais refuse de l'écrire. Kanade
    écrit « XXX », la langue inconnue de l'ID3v2, texte et description gardés
    (KAN-141, choisi par l'utilisateur) ; la vérification compare les langues ainsi
    (`same_items`).
  - Octets entre l'ID3v2 et le son (des zéros, la fin d'une image, un second bloc
    ID3v2) : lofty cherche le son sur 64 Kio pour reconnaître un MP3 à l'écriture
    (`JUNK_BEFORE_SOUND`), au lieu de 1 Kio. Il lit octet par octet : mesuré en
    release, 0,36 s de plus pour 60 Ko d'octets, rien pour un MP3 ordinaire. Deux blocs
    ID3v2 à la suite : lofty mêle leurs cadres à la lecture et n'écrit que le premier ;
    un champ que le second tient aussi reviendrait, et la vérification refuse le
    fichier.
  - Toujours refusé (`Damaged`) : un ID3v2.4 marqué désynchronisé dont les cadres ne
    l'ont pas été (une date en UTF-16 où un octet 0xFF précède un zéro). lofty retire
    ce zéro, et lirait mal ce qu'il réécrirait.
  - Un refus de la vérification est un `Differs` qui dit ce que la copie aurait changé
    (`Difference` : le son, la note, un bloc, des tags non modifiés, des images, les
    nouvelles valeurs, la pochette), mis en français par l'interface (`refusalText` de
    `tags.ts`). `Failed` reste aux erreurs du disque et de lofty.
  - Tags, notes, gains, pochettes et allègement passent tous par là.
  - Chaque bloc présent (ID3v2, ID3v1, APE…) reçoit les mêmes valeurs, aucun n'est
    retiré ; le bloc principal est fait depuis les autres s'il manque. La date de
    création du fichier est gardée, celle de modification change.
  - MP3 dans un en-tête WAV (KAN-125) : nommé `.mp3`, il reçoit un ID3v2 au début,
    devant le WAV, qui ne change pas (`save_with`). lofty seul l'aurait mis dans le WAV,
    où personne ne cherche les tags d'un MP3. Avec des tags de WAV, il s'écrit comme un
    WAV (`track::written_as`). Un `.wav` suivi d'un ID3v1 est refusé (`Damaged`).
  - Refusés, et dits dans le compte rendu : lecture seule, seulement sur OneDrive, WMA,
    fichier changé depuis la lecture de Kanade, ouvert par un autre programme.
  - Une modification à la fois, fichier par fichier sur le fil de la commande, avec sa
    progression (`tags-progress`) et un arrêt. Chaque fichier écrit va dans l'index et
    dans le journal (`tag_changes`, `tag_edits`) d'une seule transaction : la
    surveillance, qui voit le fichier changer, n'a rien à relire.
  - « Annuler la dernière modification » remet les valeurs d'avant, sauf sur un champ
    changé ailleurs depuis. Le journal garde les 100 dernières modifications.
  - Le fichier tel que l'index le garde est lu sur la copie vérifiée, avant le
    renommage (`track::read_track_at`) : une fois renommé, rien n'échoue, et un fichier
    écrit a toujours son entrée dans le journal (KAN-83).
  - lofty garde ses options par fil : `configure_lofty` les pose sur chaque fil qui lit.
  - Pochette : KAN-33.
- Historique des tags et corrections depuis la Santé (KAN-54, `tag_journal.rs`,
  `src/lib/tagHistory.ts`, `TagHistory.tsx`, `src/lib/healthFix.ts`) :
  - « Historique des tags… » du menu d'un morceau : les modifications du journal, la
    plus récente en haut (`tags_history`), avec leurs éléments (colonne `keys` de
    `tag_changes`, étape 16, tenue à la fin de chaque modification) ; leurs fichiers,
    avant et après, par pages de 100 (`tags_change_files`).
  - Annuler une modification plus ancienne que la dernière : `tags_undo` avec son
    identifiant, par le même chemin que la dernière. Un fichier qui ne porte plus ses
    valeurs (réécrit depuis, par Kanade ou ailleurs) est laissé, et le compte rendu le
    dit.
  - Santé : « Corriger… » ouvre l'éditeur sur les morceaux présents d'un signalement, la
    valeur proposée déjà dans le champ fautif de chacun (`fills` de `TagEditor`, posés
    par `withFills` comme ceux d'un outil de KAN-53) ; « Corriger les N signalements… »
    les prend tous. Règles par contrôle dans `docs/sante.md`. La page relit la liste
    après l'écriture.
  - Mesuré sur 50 000 morceaux : les 366 « Artistes écrits de plusieurs façons » (25 000
    morceaux) préparés en 11 ms.
- Outils de l'édition groupée (KAN-53, `src/lib/tagTools.ts`, `TagTools.tsx`) : quatre
  boutons de l'éditeur, qui remplissent son formulaire. Rien n'est écrit avant
  « Enregistrer ».
  - Numéroter les pistes dans l'ordre de la liste (celui de l'album depuis sa page), à
    partir d'un numéro choisi.
  - Majuscules et espaces (`capitalized`, `tidySpaces`) : une majuscule à chaque mot ;
    les petits mots français et anglais restent en minuscules dans le titre, jamais au
    début, à la fin ni après une coupure. Un mot avec des capitales après sa première
    lettre reste tel quel (AC/DC, McCartney) ; un titre de plusieurs mots tout en
    capitales passe d'abord en minuscules. « l' » et « d' » suivent la règle des petits
    mots, le mot après prend sa majuscule.
  - Artiste → artiste de l'album : sans les invités, coupés par `splitFeaturing`.
  - Depuis le nom du fichier : un modèle avec les champs du rangement (`{piste} -
    {titre}`) ; `{*}` saute une partie, `\` lit le dossier au-dessus. Espaces autour
    des séparateurs facultatifs, `_` lu comme une espace. Aperçu fichier par fichier.
  - Un outil donne à chaque morceau sa valeur (`EachValues`, à côté des valeurs tapées
    `TagValues`, jamais les deux pour un même champ). Les mêmes partout comptent comme
    tapées ; un champ que l'outil ne change pas reste intact. Un champ rempli par
    fichier est en lecture seule (↺ le libère), et un tableau dit ce que chaque fichier
    recevra.
  - Écriture par `tags_write_each` (un `TagEdit` par fichier, toutes les valeurs
    vérifiées avant le premier fichier) : le même chemin sûr, une seule modification,
    annulée comme les autres.
  - Le panneau d'un outil garde Entrée (il s'applique) et Échap (il se ferme) : le
    formulaire ne s'enregistre pas, l'éditeur ne se ferme pas.
  - Mesuré sur 50 000 morceaux : l'aperçu en 5 ms par touche tapée, sans rien créer par
    morceau ; les majuscules de 50 000 titres en 150 ms.
- Tags trouvés en ligne (KAN-30, `online.rs`, `library/musicbrainz.rs`, `lookup.rs`,
  `src/lib/online.ts`, `OnlineLookup.tsx`) : « Chercher les tags en ligne… » d'un album
  ou du menu d'un morceau.
  - Réglage `online_lookup` (Réglages › Recherche en ligne), désactivé par défaut : Rust
    refuse la recherche tant qu'il l'est (`online_off`), et la fenêtre dit alors ce qui
    part et à qui, avec « Activer et chercher ».
  - MusicBrainz reçoit le titre de l'album et l'artiste les plus fréquents des morceaux,
    ou l'identifiant de l'édition qu'ils portent déjà. Ses réponses sont des données :
    bornées (40 éditions, 30 disques, 300 pistes), textes coupés comme un tag.
  - Le réseau passe par le trait `Fetch` (`Web` pour de vrai, `FakeWeb` dans les tests) :
    aucun test ne sort du PC ; ceux de `online.rs` parlent à un serveur local.
  - Les éditions et leur comparaison restent côté Rust (`StagedLookup`) : l'interface
    choisit une édition par son identifiant et des champs, jamais une valeur.
  - Appariement (`lookup.rs`) : par numéro de disque et de piste, puis par titre
    normalisé, à 15 s de durée près ; un fichier sans piste reste tel quel.
  - Écrit par le chemin sûr de KAN-7 (`write_each`, un `Change` par fichier) : les champs
    cochés de l'éditeur (pas le genre), avec les totaux, et toujours les six
    identifiants MusicBrainz (`Key::MusicBrainz*`). « Annuler la dernière
    modification » les retire. Pochettes en ligne : KAN-69, ci-dessous.
- Pochettes trouvées en ligne (KAN-69, `library/coverart.rs`, `src/lib/coverEdit.ts`,
  `OnlineCovers.tsx`) : « Chercher en ligne… » de la fenêtre « Pochette… ».
  - Même réglage que les tags (`online_lookup`), même refus tant qu'il est désactivé.
  - Les éditions viennent de la recherche de KAN-30 (`search_covers`) : seules celles
    dont MusicBrainz dit que Cover Art Archive a des images (`cover-art-archive` du
    browse, sans celles masquées, `darkened`), comptées dans `EditionSummary::covers`.
  - Cover Art Archive reçoit l'identifiant de l'édition (`/release/{id}`, 404 = aucune
    image), puis ses fichiers viennent d'Internet Archive (redirections vers
    `archive.org`, puis un serveur `*.us.archive.org`). Sa liste est une donnée : 40
    images au plus, un identifiant fait de chiffres, une image mal écrite laissée seule.
  - Kanade fait chaque adresse lui-même, jamais celle que la réponse donne : vignette de
    250 px pour la liste, version de 1 200 px (500 si elle manque) pour la pochette ;
    l'original peut dépasser 4 Mo.
  - Tout reste côté Rust (`StagedCover`, partie `online`) : les éditions de la dernière
    recherche, les images listées, l'image choisie et ses octets. L'interface désigne
    une édition et une image par leurs identifiants ; `cover_set` avec
    `CoverSource::Online` écrit l'image choisie, décodée puis réencodée
    (`covers::prepare`), par le chemin de KAN-33 (progression, annulation).
  - Commandes : `cover_online_search`, `cover_online_images`, `cover_online_pick`
    (télécharge la grande version), `cover_online_view` (JPEG refait, 400 ou 900 px).
  - L'interface demande 4 vignettes à la fois (`inTurn`) ; une réponse pour une autre
    édition ou une autre image, arrivée trop tard, est ignorée.
- Ranger les fichiers d'après leurs tags (KAN-29, `library/naming.rs`, `tidy.rs`,
  `tidy_changes.rs`, `tidy_journal.rs`, `src/lib/tidy.ts`, `TidyDialog.tsx`) : « Ranger
  le fichier… » du menu d'un morceau.
  - Modèle : les champs en français entre accolades (`{artiste de l'album}`, `{année}`,
    `{piste}`, `{titre}`, `{nom du fichier}` : le sien, sans extension, KAN-61…). Un
    modèle sans `{titre}`, `{piste}` ni `{nom du fichier}` est refusé. `\` entre les dossiers, `[…]` disparaît quand un champ y
    est vide. Trois modèles proposés (`naming::TEMPLATES`) et un modèle libre ; le
    dernier utilisé est gardé dans `settings`. La liste des champs existe des deux
    côtés : un test Rust vérifie qu'elles restent pareilles.
  - Noms nettoyés pour Windows (caractères interdits, point ou espace final, noms
    réservés : `CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, `COM0` à `COM9` et
    `LPT0` à `LPT9`, avec ¹, ² et ³ aussi), 120 par nom, 200 sous la bibliothèque, comptés comme Windows : en unités
    UTF-16, où un émoji en vaut deux. Un tag `..\..` donne un nom, jamais une sortie :
    le chemin final est vérifié sous la racine.
  - Le plan est refait côté Rust depuis les identifiants et le modèle, à l'aperçu puis
    au rangement : l'interface ne donne aucun chemin. Restent en place, et le disent :
    deux fichiers vers un même nom, un nom déjà pris (sur le disque ou dans l'index),
    un fichier introuvable, illisible, modifié depuis sa lecture ou ouvert ailleurs, un
    dossier où Windows refuse d'écrire. Un fichier en lecture seule se range (seul son
    nom change, comme dans l'Explorateur) et garde son attribut.
  - Le plan ne lit que ce qu'il lui faut (KAN-104, `tidy::plan`) : les morceaux
    demandés (`tracks_by_id`), les albums de plusieurs disques, les noms pris dans
    l'index (`tracks_at`) et les morceaux des dossiers quittés (`tracks_under`), par
    l'index sur `lower(path)` : un chemin tout en ASCII tel quel, un autre par le début
    qui précède son premier accent (`paths::lower_start`), `compare_key` décide. Il
    prend la connexion des longues lectures le temps de chaque lecture, et la lâche
    avant de regarder le disque (`file_job::before_disk`, vérifié par les tests) :
    l'aperçu est refait à chaque touche tapée dans le modèle. Mesuré en release
    (`tidy_cost`) : l'aperçu d'un album parmi 50 000 morceaux en 14 ms, contre 240 à
    260 ms, index tenu, quand il lisait toute la table.
  - Voisins : un `.lrc` du même nom suit son morceau, renommé ; les autres fichiers du
    dossier de l'album (ou du dossier au-dessus de « CD1 », « CD2 ») suivent quand tous
    ses morceaux vont dans un même dossier, avec ses sous-dossiers sans musique. Un
    `.cue` garde son contenu : les noms de fichiers qu'il cite ne sont pas réécrits.
    La copie d'une écriture de tags coupée (`.kanade-tags.tmp`) n'est pas un voisin
    (KAN-108) : elle reste, et le scan ne l'efface pas (une écriture ne suspend pas
    les scans).
  - Un renommage, jamais une copie. Le nouveau nom est d'abord pris par un fichier vide
    de Kanade, que le renommage remplace : un fichier arrivé entre-temps n'est jamais
    écrasé. Une chaîne (a → b, b → c) se fait dans l'ordre ; un échange (a ↔ b) reste.
  - Rangement coupé (KAN-108) : un fichier vide au nom visé est une place libre, et son
    morceau illisible sort de l'index dans la transaction du déplacement
    (`Move::replaces`). Pas pour l'annulation : elle ne remplace rien.
  - Jonctions (KAN-108) : un rangement dont un dossier du chemin, sous la racine, est un
    lien ou une jonction reste en place (`Left::Link`), au plan puis au déplacement. Un
    dossier vidé n'est retiré que s'il est un vrai dossier : `remove_dir` retirerait une
    jonction quoi qu'elle contienne.
  - Les scans de la bibliothèque attendent (`Scanner::hold`, un scan arrêté est relancé
    après). Chaque fichier déplacé va dans l'index et le journal (`tidy_changes`,
    `tidy_moves`) d'une même transaction : l'identifiant du morceau ne change pas, la
    surveillance n'a rien à relire. Les dossiers vidés sont retirés, jamais la racine.
  - « Annuler le dernier rangement » remet tout, même après une relance, sauf un
    fichier déplacé depuis ou dont l'ancien nom est pris. Tags et rangement : un seul
    à la fois (`file_job.rs`).
  - Rien n'est remis hors d'une bibliothèque suivie (`Left::Outside`) ; une
    bibliothèque déplacée emmène ses rangements (`relocate_library` récrit
    `tidy_moves`). Le rangement est marqué annulé quand un fichier est revenu, ou
    qu'aucun ne le peut plus (disparu d'une bibliothèque présente) ; sinon la
    prochaine annulation réessaie (KAN-83).
  - Copier en rangeant vers un autre dossier ou un appareil : KAN-34, ci-dessous.
- Envoyer vers un dossier (KAN-34, `library/send.rs`, `src/lib/send.ts`, `SendDialog.tsx`) :
  « Envoyer vers un dossier… » d'un morceau ou d'une sélection, d'un album, d'un artiste,
  d'une liste.
  - Le dossier vient du sélecteur ouvert côté Rust et reste côté Rust (`SendFolder`).
    Celui d'une bibliothèque, ou qui en contient une, est refusé.
  - Noms donnés par les modèles du rangement (KAN-29). Le dernier utilisé est gardé à
    part (`send_template`), sinon celui du rangement.
  - Rien n'est écrasé :
    - un fichier déjà là est sauté s'il est le même (même taille et même date à 2 s
      près, sinon mêmes octets) ;
    - une date à une heure pile, à 2 s près, compte comme la même (`HOUR_MS`) : une
      clé FAT garde l'heure locale, et Windows décale toutes ses dates d'une heure au
      changement d'heure. Sans cela, l'envoi suivant relirait toute la clé ;
    - sinon il est signalé, comme deux morceaux vers un même nom.
  - L'index n'est tenu que pour lire ce que l'envoi demande (KAN-90, `wanted`) : ses
    morceaux par identifiant (`tracks_by_id`, 500 par requête), ses listes seulement
    (`playlists_of`), les albums de plusieurs disques (`tracks_past_disc_one`). Le
    disque se lit et s'écrit index relâché (`plan` ne reçoit pas l'index) : comparer ou
    copier prend des minutes, et toutes les commandes, le lecteur compris, attendaient.
    Les tests le vérifient avant chaque accès au disque (`BEFORE_DISK`).
  - Chaque copie s'écrit à côté de son nom (`.kanade-send`), est relue et comparée
    (FNV-1a), puis prend son nom, tenu entre-temps par un fichier vide de Kanade
    (`put_new`).
  - Reste d'un envoi coupé (KAN-88, `left_by_kanade`) : un fichier vide au nom visé,
    ou un fichier à côté de son `.kanade-send`, est à Kanade. L'envoi suivant le
    reprend ; sans cela il serait « nom pris » pour toujours.
  - Arrêt, reprise (ce qui est là est sauté), clé débranchée, disque plein ou protégé :
    arrêt propre et bilan. Fichier de plus de 4 Go sur FAT32 : laissé.
  - Un fichier source refusé ou ouvert ailleurs est laissé (`unreadable`), et l'envoi
    continue : seule une erreur du dossier d'arrivée peut l'arrêter (`CopyError`).
  - Listes en M3U8 à la racine, chemins relatifs, jamais par-dessus une autre liste ;
    écrites à côté puis renommées, comme une copie.
  - Place libre lue par la crate `fs4`.
  - Le `.lrc` d'un morceau envoyé le suit, sous son nouveau nom, par les mêmes règles
    (KAN-37).
  - Synchronisation, MTP et conversion : KAN-60, KAN-62. Le téléphone : KAN-61,
    ci-dessous.
- Envoyer vers le téléphone (KAN-61, `library/phone.rs`, `src/lib/phone.ts`,
  `usePhone.ts`, `SendToPhone.tsx`, `PhoneNotice.tsx`, `PhoneSettings.tsx`) : « Plus ›
  Envoyer vers le téléphone » des pages d'un album, d'un artiste (genre, dossier) ou d'une
  liste, et « Envoyer › Vers le téléphone » du menu d'un morceau ou d'une sélection
  (`usePhoneEntry`).
  - Le téléphone relié à Windows 11 par « Appareils mobiles » (app « Lien avec
    Windows ») : un dossier synchronisé, comme OneDrive,
    `%USERPROFILE%\CrossDevice\<téléphone>\storage\Music`. Un fichier écrit là reste
    d'abord sur le PC, puis Windows le passe au téléphone quand il est joignable,
    parfois des heures plus tard.
  - Kanade trouve les téléphones (`phone::phones` : ceux de `CrossDevice` qui ont ce
    dossier) et envoie au premier, sauf choix dans Réglages › Téléphone. L'interface
    renvoie un nom que Rust a listé (`phone_choose`), jamais un chemin. « Choisir un
    autre dossier… » (carte SD, dossier synchronisé) passe par le sélecteur côté Rust
    (`phone_pick_folder`) ; une bibliothèque, ou un dossier qui en contient une, est
    refusée (`outside_libraries`, comme l'envoi vers un dossier).
  - Réglage dans `phone.json`, à côté de `kanade.db` (propre à ce PC, hors de la
    sauvegarde) : la cible, le modèle des noms (par défaut `{nom du fichier}` : tout à
    plat dans Musique, le nom du PC), les listes en M3U8 ou non, et les fichiers suivis.
  - L'envoi est celui de KAN-34 (`send_to`, `Destination` avec `phone`) : rien
    d'écrasé, chaque copie vérifiée, un envoi coupé repris. Mais un fichier déjà là se
    reconnaît à son nom et sa taille seulement, jamais relu : le lire le ferait revenir
    du téléphone. Le modèle utilisé n'est pas gardé pour « Envoyer vers un dossier… ».
    Il part tout de suite, sans fenêtre (`phone_send`, progression `phone-progress`),
    arrêté par `send_cancel` ; un avis qui dure (`useStanding`, KAN-176) dit où il en est,
    puis son bilan.
  - Ensuite, chaque fichier copié vers un téléphone (pas vers un dossier choisi) est
    suivi par un fil à lui (`Follower`), toutes les 30 s, d'après ce que Windows en
    dit (trait `Cloud`, faux dans les tests), jamais en l'ouvrant :
    `System.StorageProviderState` lu par le Shell (winsafe) : 1 sur le téléphone
    seulement, 2 synchronisé, 3 épinglé ; un fichier sans point d'analyse n'est pas
    encore pris. Arrivé, Kanade demande à Windows de libérer sa place sur le PC
    (attribut `UNPINNED`, comme « Libérer de l'espace » de l'Explorateur). Pas arrivé
    après 7 jours : laissé (`lost`). Réglages › Téléphone dit « 12 sur 18 arrivés »
    (`phone-following`).
  - Ce qui ne se vérifie qu'avec le vrai téléphone, à refaire après un changement de
    Windows : la valeur « arrivé », la place libérée, et ce que Windows fait d'un
    téléphone qui n'est plus relié (le dossier disparaît : « n'est pas relié »).
  - Rien d'autre n'est écrit, changé ni supprimé sur le téléphone. Pas de place libre
    montrée pour lui (Windows ne la dit pas). MTP et Bluetooth : hors de Kanade.
- Volume égalisé, l'analyse (KAN-35, `library/loudness.rs`, `src/lib/loudness.ts`,
  `useLoudness.ts`, `LoudnessDialog.tsx`) : « Analyser le volume… » d'un morceau ou
  d'une sélection, d'un album, d'un artiste.
  - Le son décodé par rodio (Symphonia) est mesuré selon EBU R 128 par la crate
    `ebur128` (MIT ; son code `unsafe` reste dans la crate). ReplayGain 2.0 : le gain qui
    ramène à −18 LUFS (« -6.20 dB »), et le pic d'échantillon. Un fichier mono compte
    pour un canal (le défaut de libebur128).
  - Un album est mesuré en entier : l'interface, qui forme les albums, envoie tous ses
    morceaux présents (`loudnessGroups`). Un morceau sans album n'a que son propre gain.
    Un album dont tous les morceaux ont déjà leurs gains est sauté, sauf « Réanalyser ».
  - Écrit par le chemin sûr des tags (`tag_write`, clés `ReplayGain*` que l'éditeur ne
    propose pas, relues à l'identique), dans l'index et le journal : « Annuler la
    dernière modification des tags » les retire.
  - Mesure sur la moitié des fils du processeur (8 au plus), écriture album par album.
    L'analyse tient les fichiers jusqu'à sa fin (`Work::Loudness`) : tags, rangement,
    pochettes et envoi attendent. Arrêtée, ce qui est écrit reste, et la suivante
    reprend là.
  - En arrière-plan : l'état vit dans `App`, un avis en bas à droite dit où elle en est,
    et `libraries-changed` relit la liste à la fin.
  - APE, WavPack, Musepack et WMA ne sont pas décodés : laissés, et dits.
  - La liste reçoit les gains en centièmes de dB (champs 28 et 29 de `TrackRow`),
    découpés par SQLite dans `details` (`TRACK_GAIN_SQL`). Mesuré sur 50 000 morceaux :
    120 ms, 150 ms quand tous en ont. Colonne « ReplayGain », filtre « Sans
    ReplayGain ».
- Volume égalisé, la lecture (KAN-63, `audio/gain.rs`, `LevelingSettings.tsx`) :
  Réglages › Lecture › Volume égalisé. Règles communes avec Ongaku (ONG-27) :
  `docs/volume.md`, à garder pareilles.
  - Modes : désactivé, par morceau, par album, automatique (le défaut : l'album quand
    le morceau d'avant ou d'après, dans l'ordre de lecture, est du même album,
    `Queue::around`). Préamplification et gain des morceaux sans ReplayGain (−6 dB par
    défaut) entre ±12 dB ; jamais au-delà du pic, ni de +15 dB.
  - Les tags viennent de `details` (`Playable::gain`, lus par `Tags::read`), l'album de
    `album_key`. Le réglage est dans `Moment` (`player_memory`), envoyé par
    `audio_control` (`leveling`) ; l'interface attend 150 ms de calme avant de
    l'envoyer.
  - Chaque piste ajoutée à rodio porte son `Level` (un f32 partagé), relu toutes les
    20 ms par `periodic_access` : un réglage changé s'entend aussitôt, sur la piste en
    cours et la suivante déjà ajoutée, sans recharger. Le gain est posé au chargement :
    la file qui change ne le touche pas.
  - Le gain du morceau en cours (`PlayerState::gain`) s'affiche au survol du volume.
- Fondu enchaîné, minuterie et égaliseur (KAN-92, `audio/crossfade.rs`, `sleep.rs`,
  `equalizer.rs`, `fade.rs`, `src/lib/equalizer.ts`, `CrossfadeSettings.tsx`,
  `EqualizerSettings.tsx`, `SleepMenu.tsx`) : le fondu et l'égaliseur dans Réglages ›
  Lecture, gardés dans `Moment` (`player_memory`) et dans la sauvegarde des données
  (`crossfade`, `equalizer`, passés au lecteur par `tune`). Un réglage glissé part après
  150 ms de calme (`usePlayerSetting`, aussi pour le volume égalisé).
  - Fondu enchaîné : activé, 2 s par défaut (0 à 12 s), jamais plus du tiers d'un
    morceau. Deux morceaux qui se suivent dans leur album (même `album_key`, la piste
    suivante ou la première du disque suivant) restent sans blanc : case cochée par
    défaut.
  - La piste suivante est préparée en pause (`upcoming`) 5 s plus la durée du fondu avant
    la fin, puis les deux jouent ensemble, chacune sur son `Speaker`, à puissance égale
    (`Curve::Power`). Celle qui part (`leaving`) est jetée une fois finie.
  - « Suivant », « Précédent », `jump` et un morceau choisi : la piste quittée s'éteint en
    250 ms (`let_out`), sans coupure sèche, quel que soit le réglage.
  - Écoutes : au début du fondu, l'écoute de la piste quittée s'arrête sans `end()` : ni
    double compte, ni passage.
  - Minuterie : dans N minutes (1 à 720), à la fin du morceau, de l'album (dans l'ordre
    de lecture) ou de la file (même répétée). Le volume baisse sur la dernière minute
    (au carré), puis pause là (minutes) ou arrêt au début du suivant, comme « Arrêt après
    ce morceau ». Pas gardée : une relance l'oublie. Menu (lune) de la barre du lecteur,
    ce qui reste à côté des boutons (un clic l'annule), et dans l'en-tête du
    mini-lecteur.
  - Égaliseur : 10 bandes en octaves (31 Hz à 16 kHz), ±12 dB, filtres en cloche RBJ
    (Q = √2), après le volume égalisé et le fondu, avant les ondes. Préamplification
    négative de la plus haute bosse de la courbe (240 points) : pas de saturation.
  - « Son », à côté du volume (KAN-222, `SoundButton.tsx`) : l'égaliseur, la durée du fondu et le
    mode du volume égalisé, sans quitter la page, dans chaque disposition. Ce sont les contrôles de
    Réglages (`EqualizerBlock`, `CrossfadeLength`, `LevelingChoice`), sur le même état du lecteur :
    un réglage du son qui s'ajoute y va si on le règle à l'oreille. Le bouton est marqué actif
    quand l'égaliseur l'est. Ce qui s'ouvre ainsi d'un bouton du lecteur passe par `floating` de
    `PopoverButton` : monté sur `document.body`, placé par `placeUnder`.
  - Le fil de la carte son n'alloue rien et n'attend aucun verrou : réglage par atomiques
    avec un numéro de version (`Tone`), filtres refaits au début d'une trame quand il
    change (`Shaper`). Les préréglages existent des deux côtés (`PRESET_IDS`) : un test
    Rust les compare.
- Mix et file sans fin (KAN-95, `library/mix.rs`, `audio/engine.rs`, `MixButton.tsx`,
  `EndlessSettings.tsx`) : des morceaux proches d'un autre, calculés sur place. Règles
  d'Ongaku (ONG-57) dans `docs/mix.md`, à garder pareilles.
  - `close_to` est pure : les morceaux et les écoutes en entrée, les identifiants en
    sortie. Plusieurs départs possibles (un album, un artiste) ; un genre ou une décennie
    compte s'il est celui d'un départ sur quatre (`ONE_IN`).
  - « Lancer un mix » : `tracks_mix` donne les identifiants, que l'interface joue avec le
    lecteur choisi (`Playback::mix`) ; avec Kanade, `audio_add` en mode `mix` éteint
    l'aléatoire (`play_in_order`) et garde l'origine `Origin::Mix` (dite, sans page où
    aller).
  - File sans fin (`endless` de `Moment`, désactivée par défaut) : le moteur dit ce qu'il
    lui faut (`wants_more`, une fois par version de la file), un fil à lui le cherche
    (`Library::more_like`, jamais le verrou du moteur tenu : toute la bibliothèque est
    lue), puis `extend` l'ajoute si la file n'a pas changé. Le réglage suit la sauvegarde
    des données, comme le fondu.
  - « Continuer dans le même esprit » : `PlayerState::ended`, vrai quand la file est
    arrivée au bout seule ou par « Suivant », jamais par la minuterie ni « Arrêt après ce
    morceau » ; `audio_continue` ajoute et lit.
  - Ajouté sans geste, un fichier seulement sur OneDrive ou disparu est laissé (200
    regardés au plus, `LOOKED_AT`) ; après un geste, il passe comme dans toute liste.
  - Mesuré en release, 50 000 morceaux et 100 000 écoutes (`mix_cost`) : tout lu en 160 ms,
    le choix en 18 ms.
- Envoi des écoutes à ListenBrainz (KAN-95, `library/listenbrainz.rs`,
  `listenbrainz/sender.rs`, `secrets.rs`, `src/lib/listenbrainz.ts`,
  `ListenBrainzSettings.tsx`) : règles et ce qui part dans `docs/ecoutes.md`. Désactivé
  tant qu'un compte n'est pas connecté.
  - Le moteur dit `Heard::Half` une fois par lecture, à la moitié ou à 4 minutes
    (`listening::worth_sending`), après `Heard::Played`. `hear` met alors la dernière
    écoute du morceau en attente (`heard_half`), puis `wake_sending` réveille l'envoi.
  - La file d'envoi est la colonne `sending` de `listens` (étape 23, `way`) : une écoute
    écrite ailleurs (import d'une sauvegarde) y reste vide, donc gardée ici.
  - `Sender` : un fil à lui, qui ne tient aucun verrou pendant qu'il attend le réseau
    (`Worker::step`, une requête à la fois) et dit chaque état (`listenbrainz`, `Sending`). Un état dit
    après la question passe avant la réponse (`useListenBrainz`).
  - Compte (`Account`, clé `listenbrainz` de `settings`) : le nom et l'interrupteur
    seulement, hors de la sauvegarde des données. Le jeton, par `Secrets` : crates
    `windows-native-keyring-store` et `keyring-core` (MIT ou Apache-2.0, sans leurs
    options), relues avant d'être prises ; leur code `unsafe` reste dans la crate.
  - Tests : `FakeWeb` et `Drawer`, jamais le vrai réseau ni le vrai gestionnaire
    d'identifiants. Un seul l'essaie, à la main, avec une entrée de test :
    `cargo test --lib -- --ignored windows_keeps_and_gives_back`.
- Paroles retirées (KAN-130, au choix de l'utilisateur, qui ne s'en servait pas) : Kanade
  ne les montre, ne les filtre, ne les modifie ni ne les convertit plus (ni panneau, ni
  colonne, ni filtre, ni commandes).
  - Les fichiers ne changent pas : les paroles des tags et les `.lrc` restent. Un `.lrc`
    suit toujours son morceau au rangement (KAN-29) et à l'envoi (KAN-34,
    `scan::lyrics_path`) ; la corbeille le laisse.
  - Le scan et la surveillance ne regardent plus les `.lrc`. La colonne `lrc` de
    `tracks` (étape 14, publiée) reste, plus tenue ; `lyrics` des `details` déjà gardés
    est ignoré à la lecture.
  - Le journal des tags laisse de côté une clé qu'il ne connaît plus (`Key::named`) :
    une modification de paroles faite par une version de développement s'affiche et
    s'annule sans elles.
- Place de la fenêtre (KAN-67, `src-tauri/src/window.rs`), comme Todoom : la fenêtre
  principale rouvre à sa taille, à sa place (donc sur son écran), agrandie ou non.
  - Plugin `tauri-plugin-window-state`, pour les fenêtres `main` et `mini` (`kept`) :
    une autre fenêtre n'en hérite pas. Il se monte avec Tauri (2.5.1 pour Tauri 2.13).
  - Fichier `.window-state.json` dans `%APPDATA%\fr.devsecopsforce.kanade` : propre à
    ce PC, ni dans `kanade.db` ni dans la sauvegarde des données. L'enregistrement se
    fait à la fermeture normale de Kanade.
  - Aucune capacité ne donne ses commandes à la page (un test le vérifie) : la place se
    lit et s'écrit côté Rust.
  - Une fenêtre dont la barre de titre ne tombe sur aucun écran (au-dessus d'un écran,
    sur un écran débranché depuis) revient au centre de l'écran principal, à sa taille
    de départ (`FIRST_SIZE`, celle de `tauri.conf.json`) si elle n'y tient plus
    (`keep_in_view`, au lancement). Une fenêtre agrandie est laissée à Windows. Le
    mini-lecteur aussi, à chaque ouverture, à sa taille.
- Scène (KAN-158, `src/lib/stage.ts`, `Stage.tsx`, `src/stage.css`, `window.rs`) : la
  musique en plein écran. « Stage » dans le code, où `scene` est le décor d'une palette.
  - F11, le bouton de la barre du lecteur ; F11, Échap ou sa croix pour en sortir. Avec le
    lecteur intégré seulement.
  - Une page posée sur `.app`, qui reste montée derrière, cachée (`visibility`) et figée à
    sa taille : ses listes gardent leur place. `leave(suite)` attend que la fenêtre ait
    repris sa taille (600 ms au plus) avant de la remontrer, puis rend le clavier ou fait la
    suite. Ce qui mène à une page depuis la Scène passe par `leave` (la recherche, Maj+J).
    `.app` reste sans position : sinon le bandeau de dépôt passerait sous la Scène.
  - Sans `aria-modal` : les touches du lecteur s'arrêtent devant une fenêtre modale.
  - Le plein écran est une commande (`window_full_screen`), pas une permission de Tauri :
    celle-ci laisserait la page le faire à n'importe quelle fenêtre. Refusé, la Scène se
    montre dans la fenêtre.
  - Kanade fermé depuis la Scène : le plugin de la place des fenêtres garderait la taille de
    l'écran. `scene_plugin` quitte donc le plein écran avant, à la fermeture et à l'arrêt ;
    il est monté avant `place_plugin`, qui écrit après lui.
  - Fond : la pochette floutée sous le voile, et le verre de « Forte », quelle que soit la
    transparence choisie (`coverLook`). Tout le texte y a donc la couleur du texte, jamais le
    gris ; la couleur principale n'y dessine que des boutons et la barre (3:1). Sans
    pochette, le décor de la palette ou l'image choisie. En contraste élevé, rien.
  - Les boutons (`PlayerButtons.tsx`, ceux de la barre), la position, la bande basse et la
    souris s'effacent après 3 s sans rien bouger, sauf un bouton pris au clavier. Le morceau
    suivant est annoncé 15 s avant la fin, si le lecteur y va de lui-même.
  - Bande basse (KAN-218) : le volume (`Volume.tsx`, celui du lecteur) et les trois morceaux
    suivants, qu'un clic joue. L'annonce du suivant prend sa place quand elle s'efface : rien
    ne bouge. L'artiste et l'album mènent à leur page (`GoToLink`, qui quitte la Scène).
  - Une seule paire d'ondes à la fois par fenêtre (`audio_scope`) : celles de la barre
    s'arrêtent sur la Scène.
  - L'écran peut s'éteindre : Kanade n'empêche pas sa mise en veille.
- Mini-lecteur (KAN-78, `src-tauri/src/mini.rs`, `mini.html`, `src/mini.tsx`,
  `MiniPlayer.tsx`, `src/lib/mini.ts`, `src/mini.css`) : une petite fenêtre sans cadre,
  coins arrondis, qui pilote le lecteur intégré à la place de Kanade.
  - Ouvert par « Mini-lecteur » de la barre du lecteur (`mini_open`, une commande
    `async` : Windows ne crée pas de fenêtre sur le fil principal). Il cache la fenêtre
    principale ; quoi qui le ferme (« Ouvrir Kanade », Alt+F4), elle revient devant.
    Fermer la fenêtre principale le ferme aussi. Déjà ouvert : ramené devant.
  - La première fois, en bas à droite de l'écran de la fenêtre principale, au-dessus
    de la barre des tâches ; ensuite à sa place (plugin de la place des fenêtres).
  - 380 × 176 (`mini::SIZE`) avec le texte à 100 %, agrandie avec la taille du texte
    d'Apparence, que Rust lit dans la base (`size`) : tout y est en `rem`. Changée,
    elle compte à la prochaine ouverture.
  - Au-dessus des autres fenêtres sauf si on le désépingle : le choix est dans le
    stockage du navigateur (`kanade.miniOnTop`), commun aux deux fenêtres.
  - Une page à elle (`mini.html`, deuxième entrée de `vite.config.ts`), qui reprend
    l'apparence mise en cache par la fenêtre principale, toujours en sombre (son texte
    est sur un voile sombre). La pochette en fond, les ondes de KAN-79 (mêmes règles),
    titre, artiste, position, les boutons du lecteur et le cœur. L'avis du lecteur
    (morceau passé, sortie débranchée) prend la place de l'artiste.
  - Les ondes sont demandées par fenêtre (`SoundScope`, par libellé) : la fenêtre
    cachée ne les arrête pas pour l'autre.
  - Cœur : celui du lecteur (KAN-162). Un morceau lu de passage n'en a pas.
  - Volume (KAN-219) : celui du lecteur (`Volume.tsx`), ouvert au survol de son bouton, et
    la molette n'importe où sur la fenêtre (`useVolumeWheel` de `src/lib/volume.ts`, un cran
    vaut 5 %, comme la touche ; avec Ctrl, rien).
  - Les cinq morceaux suivants (KAN-219, `MiniNext`), dépliés par une flèche, gardés d'une
    fois à l'autre (`kanade.miniNext`). `mini_next` donne à la fenêtre la hauteur qu'il leur
    faut (`NEXT` de `mini.rs`, d'accord avec `mini.css`) : vers le bas, ou vers le haut quand
    l'écran n'a plus de place dessous. La suite est alors au-dessus du lecteur, qui ne bouge
    pas ; repliée, la fenêtre retrouve sa place.
  - Fichiers déposés dessus : joués tout de suite, côté Rust (`mini::dropped`,
    `handed::play_dropped`), sans évènement : `listen` de chaque fenêtre reçoit tous
    les évènements, la fenêtre principale cachée les aurait aussi.
  - Le déplacer : tout ce qui n'est pas un bouton (`data-tauri-drag-region`).
  - Clavier : les touches du lecteur qui passent par `audio_control` (`keyAction`), et celle
    du temps affiché ; rien d'autre (ni recherche, ni fichiers à ouvrir) : pas de commande
    de plus pour elles (KAN-89).
  - Limites du runtime de test de Tauri : `AppHandle::primary_monitor` y panique (le
    mini passe par l'écran de la fenêtre principale), et `destroy()` n'y dit pas
    `Destroyed` (les tests appellent `on_window_event` eux-mêmes).
- Boutons de la vignette (KAN-70, `src-tauri/src/thumbs.rs`) : « Précédent »,
  « Lecture » ou « Pause », « Suivant » au survol de Kanade dans la barre des tâches,
  pour le lecteur intégré.
  - Tauri ne les fait pas : crate `tauri-plugin-thumbar` (MIT), épinglée à `=0.3.0` et
    relue avant d'être prise (07/12/2026), avec l'accord de l'utilisateur ; son code
    `unsafe` (`ITaskbarList3`, la fenêtre sous-classée) reste dans la crate. La relire
    avant de la monter.
  - Aucune capacité ne donne ses commandes à la page (un test le vérifie) : son
    `set_cover` lit un chemin. Tout se fait côté Rust.
  - Icônes : `src-tauri/icons/thumbs/*.ico`, dessinées par `draw.py` (Pillow), blanches
    cerclées de gris foncé, lisibles sur une barre sombre ou claire. Ce sont des
    ressources de l'app (`bundle.resources`, dossier `thumbs/`), où le plugin les lit :
    un chemin absolu ne marche pas, Tauri le range sous `_root_`.
  - L'état arrive par `Thumbs` (un `PlayerEvents` de plus), qui ne dit que ce qui
    change (`Bridge`). Sans morceau, les trois sont grisés. Windows derrière le trait
    `Taskbar` : faux dans les tests.
  - La fenêtre principale les reçoit au lancement, le mini-lecteur à son ouverture
    (chacun a son bouton dans la barre) ; une fenêtre fermée les perd (`detach`). Une
    fenêtre cachée puis remontrée les retrouve : le plugin les remet quand Windows
    recrée son bouton.
  - `initialize` passe par `run_on_main_thread` : seul le fil de la fenêtre peut
    écouter ses clics. Un clic est la commande d'une touche multimédia (`media::press`),
    sur un fil à lui : le plugin l'appelle depuis celui de la fenêtre.
  - Le plugin fait décoder le GIF à `image` : un GIF reste refusé (`covers::reader`).
- Bandeau dans Claude Code (KAN-119, `claude-mod/`) : un « mod » de Claude Code, une
  ligne au-dessus de la saisie que `/kanade` montre ou cache : « Précédent », « Lecture »
  ou « Pause », « Suivant », le titre, l'artiste et la position. Ni dans l'app, ni dans
  l'installeur.
  - Pas un panneau, essayé d'abord : l'app de bureau l'ouvre dans une colonne de plus,
    et ignore un mod qui demande la petite forme (`placement: "widget"`, vu le
    16/12/2026).
  - Rien n'est ouvert dans Kanade pour lui (KAN-23) : il passe par les contrôles
    multimédia de Windows, que `media.rs` nourrit. Il ne sait donc que ce que Windows
    sait : ni cœur, ni note, ni file.
  - `hooks/media.ps1` : un PowerShell de Windows (5.1, le seul à atteindre WinRT sans
    rien installer) gardé ouvert avec le bandeau. Une ligne de JSON par changement, une
    commande par ligne reçue (`play`, `pause`, `next`, `previous`, rien d'autre). Il ne
    lit et ne pilote que la session de Kanade, trouvée par son identifiant
    (`fr.devsecopsforce.kanade`) ou son programme (`kanade.exe`) : changer l'un des deux
    = changer `-App`. Il s'arrête avec son entrée. Les évènements de WinRT ne
    s'écoutent pas depuis PowerShell : il regarde deux fois par seconde. Mesuré :
    0,7 % d'un cœur, 73 Mo, par session où le bandeau est montré.
  - `hooks/player.ts` : ce que disent ses lignes, en fonctions pures (textes coupés à
    300 caractères). Kanade dit sa position toutes les 5 s : entre deux, le bandeau la
    fait avancer.
  - `hooks/register.tsx` : le bandeau, et `/kanade`. Une fonction qui reçoit `$` doit
    être en tête de fichier, sinon Claude Code refuse le mod. Le choix de le montrer est
    gardé avec la conversation : une session relancée le retrouve.
  - Vérifier : `claude plugin validate claude-mod` et `claude plugin test claude-mod`
    (script simulé). Depuis l'app de bureau, `claude` est `$CLAUDE_CODE_EXECPATH`. La CI
    n'a pas Claude Code : elle ne passe que les tests de `player.ts` (par Vitest), le
    lint et le format. Typage : `npx tsc -p claude-mod`, une fois le mod chargé (Claude
    Code écrit ses types dans `claude-mod/.claude-plugin/types`, ignoré par git).
  - Essayer `media.ps1` sans toucher à la musique : `-App powershell`, sur un lecteur
    muet fait en PowerShell (`Windows.Media.Playback.MediaPlayer`, trois WAV vides).
- Épingle de la barre des tâches (KAN-68, `src-tauri/src/pins.rs`), comme Todoom
  (TOD-126) :
  - Le raccourci du menu Démarrer de l'installeur MSI de Tauri prend son icône dans
    `C:\Windows\Installer\{ProductCode}\ProductIcon`. Une épingle en est la copie.
  - Chaque version est un nouveau produit, et la mise à jour efface le dossier de
    l'ancien : l'épingle devenait blanche.
  - Kanade donne à ses épingles l'icône de son exe, qui ne bouge pas : au lancement
    (sur un fil à part), et avant l'installation d'une mise à jour
    (`backup_before_update`, attendu).
  - Seul un raccourci qui ouvre cet exe avec l'icône d'un autre fichier change ; ceux
    des autres apps sont seulement lus. Le raccourci garde le reste, dont
    l'identifiant d'app (`System.AppUserModel.ID`) qui range la fenêtre sous l'épingle.
  - COM par la crate winsafe (MIT, sans dépendance) : son code `unsafe` reste dans la
    crate. Elle n'a pas `SHChangeNotify` : l'Explorateur n'est pas prévenu, et une
    épingle déjà blanche n'est redessinée qu'à son prochain rafraîchissement.
  - Le dossier des épingles est l'état `Pins` : les tests de commandes lui donnent un
    dossier temporaire, jamais les vraies épingles.
- Icône : la source est `app-icon.png` (1 024 px, transparente autour du disque). Pour la
  changer, `npm run tauri icon app-icon.png`, puis supprimer `src-tauri/icons/android` et
  `src-tauri/icons/ios` (app Windows seulement). Cargo ne voit pas le changement d'icône :
  `cargo clean -p kanade` dans `src-tauri` avant de relancer, sinon la fenêtre garde
  l'ancienne.
  - Dessin (KAN-148) : l'enso (l'anneau au pinceau), un casque violet et une feuille
    d'érable, sur un disque blanc. Une des images données par l'utilisateur pour KAN-131
    (`src/assets/icons/enso-plain.ico`, sans fond) : seule, son casque disparaissait sur
    une barre des tâches sombre. Agrandie de 256 à 1 024 px, à 89 % du disque. Il n'y a
    pas de dessin vectoriel : un changement repart d'une image. Après un changement,
    regarder l'icône en 24 × 24, sur fond sombre et clair : c'est la taille de la barre
    des tâches à 100 % (on y lit l'anneau et la feuille).
  - Essayer des icônes sans toucher à Kanade : une petite app Windows par icône, qui la
    donne comme Tauri le fait (l'image de 256 px en petite icône, que Windows réduit).
  - Les icônes de l'essai de KAN-131 sont gardées dans `src/assets/icons`, au choix de
    l'utilisateur : `vinyl-round.png` (1 024 px, celle de Kanade de la 0.18 à la 0.21),
    `vinyl-square.ico`, `enso-square.ico` et `enso-plain.ico` (de 16 à 256 px). Rien ne
    les utilise, elles ne vont pas dans l'app : ne pas les supprimer. Les deux carrées
    ont un liseré clair dans les coins, à refaire avant de s'en servir.
  - L'icône sert aussi à la pastille de Windows quand un morceau n'a pas de pochette
    (`media.rs`, `128x128@2x.png`).
