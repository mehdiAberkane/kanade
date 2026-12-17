# Kanade

Gestionnaire de bibliothèque musicale pour Windows (Tauri 2 + React) : lister ses
fichiers MP3, FLAC, MP4/M4A, OGG…, parcourir ses bibliothèques, albums et artistes.

## Installer et lancer

Il faut Node 22, Rust (rustup), les Build Tools de Visual Studio (C++) et CMake, qui
compile libopus, le décodeur de l'Opus. CMake vient avec les Build Tools (composant
« Outils CMake C++ pour Windows »), ou seul (`winget install Kitware.CMake`).

Si le build dit « is `cmake` not installed? », CMake n'est pas dans le `PATH`. Le plus
simple est de dire où il est dans `.cargo/config.toml`, à la racine du dépôt (ignoré par
git, car le chemin dépend du PC) :

```toml
[env]
CMAKE = 'C:\Program Files\CMake\bin\cmake.exe'
```

```bash
npm install
npm run tauri dev      # l'app de bureau
```

Un installeur local (.msi / .exe), sans la clé de signature des mises à jour :

```bash
npm run tauri build -- --config src-tauri/tauri.unsigned.conf.json
```

Sans rien compiler : après chaque fusion sur `main`, la CI joint au run un MSI et un
setup `.exe` (artefact `kanade-windows-<commit>`, gardé 30 jours). Pour récupérer ceux du
dernier run de `main` :

```powershell
gh run download (gh run list -R mehdiAberkane/kanade -w CI -b main -e push -s success -L 1 --json databaseId -q '.[0].databaseId') -R mehdiAberkane/kanade -D "$env:TEMP\kanade-ci"
```

La fenêtre rouvre où elle a été fermée : taille, place, écran, agrandie ou non. C'est
retenu par ordinateur, hors de la base, dans `.window-state.json`
(`%APPDATA%\fr.devsecopsforce.kanade`). Pour revenir à la taille de départ, supprimer
ce fichier, Kanade fermé. Une fenêtre qui tomberait hors de vue, par exemple sur un
écran débranché, revient au centre de l'écran principal.

### Piloter la musique depuis Claude Code

`claude-mod/` ajoute à [Claude Code](https://code.claude.com) une ligne au-dessus de la
saisie : le morceau que joue Kanade, et les boutons « Précédent », « Lecture » ou
« Pause », « Suivant ». `/kanade` la montre ou la cache. Elle passe par les contrôles
multimédia de Windows, et ne pilote que Kanade.

Pour l'avoir dans chaque nouvelle session, ajouter le dossier `claude-mod` de ce dépôt,
en chemin complet, à la variable d'environnement `CLAUDE_CODE_PLUGIN_DIRS` (un `;` entre
deux dossiers), puis relancer Claude Code. Pour une seule session, dans un terminal :
`claude --plugin-dir claude-mod`.

## Tester

```bash
npm run typecheck && npm run lint && npm run format:check && npm test
npm run build          # Rust embarque l'interface construite
cd src-tauri && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked
cargo deny --locked check   # failles, licences et sources des crates (deny.toml)
cargo machete               # crates déclarées mais inutilisées
cd .. && npm run knip       # code, exports et paquets npm inutilisés
```

La CI mesure aussi la couverture et échoue si elle baisse sous un seuil :

```bash
npm run test:coverage                              # seuils : vitest.config.ts
cd src-tauri && cargo llvm-cov --locked --fail-under-lines 95
```

Outils : `cargo install cargo-deny --locked --version 0.22.0`,
`cargo install cargo-machete --locked --version 0.10.1`,
`rustup component add llvm-tools-preview` et
`cargo install cargo-llvm-cov --locked --version 0.9.2`.

### De bout en bout

```bash
npm run test:e2e
```

Construit l'app avec l'option `e2e` (`npm run build:e2e`), puis la pilote par WebDriver
(`e2e/`) : une fenêtre Kanade s'ouvre quelques secondes, ajoute une bibliothèque de
fichiers d'exemple, vérifie la liste, se relance et la retrouve. Ce build de test range
sa base dans un dossier temporaire : la vraie base n'est jamais touchée. Il n'est jamais
publié.

Outil : `cargo install tauri-driver --locked --version 2.1.0`. Le pilote d'Edge
(msedgedriver) qui correspond à la version de WebView2 se télécharge tout seul depuis
Microsoft, signature vérifiée, dans `src-tauri/target/edgedriver`. Quand un test échoue,
une capture de la fenêtre va dans `src-tauri/target/e2e-screenshots` (et dans les
artefacts du run, en CI).

## Sécurité

Kanade lit des fichiers venus de n'importe où, et le traite comme tel :
- un fichier abîmé ou piégé ne le fait pas tomber : il est marqué illisible ;
- une image est bornée avant d'être décodée, puis réencodée ;
- un texte de tag n'est jamais lu comme du code.

L'interface ne passe jamais de chemin à la partie Rust : elle désigne un morceau ou une
bibliothèque par son identifiant, et un test le vérifie pour chaque commande. Kanade ne
touche qu'aux fichiers de tes bibliothèques, et à ceux que tu enregistres toi-même
(exports). Les tags et les pochettes sont écrits sur une copie, vérifiée avant de
remplacer l'original. Kanade ne se connecte à rien, sauf aux Releases GitHub pour les
mises à jour, et aux deux services que tu peux activer, en HTTPS :

- MusicBrainz (musicbrainz.org), quand tu cherches les tags d'un album en ligne, et Cover
  Art Archive pour sa pochette (Réglages › Recherche en ligne). Kanade envoie le titre de
  l'album et son artiste, une question par seconde au plus, et rien n'est écrit avant que
  tu choisisses l'édition et les champs.
- ListenBrainz (listenbrainz.org), si tu y connectes ton compte (Réglages › Envoi des
  écoutes à ListenBrainz) : l'artiste, le titre, l'album et l'heure de chaque morceau
  écouté, publics sur ce site. Le jeton de ton compte est gardé par le gestionnaire
  d'identifiants de Windows, jamais dans la base de Kanade ni dans ses sauvegardes.

## Mises à jour

Kanade cherche une nouvelle version sur les Releases GitHub du dépôt : au lancement, puis
toutes les heures (une case de Réglages › Mises à jour le coupe), ou avec le bouton
« Vérifier les mises à jour ». Quand il en trouve une, il montre ce qu'elle apporte et
attend ton accord. Il sauvegarde alors la base (`backups\kanade-<date>-update.db`), puis
télécharge, installe et redémarre. Il n'installe qu'une version plus récente, signée
avec la clé de Kanade, et dont la signature porte le numéro annoncé
(`requireSignedVersion`).

L'installeur ferme Kanade. Si la nouvelle version ne s'installe pas (demande de Windows
refusée, installation annulée ou bloquée), Kanade le dit à son lancement suivant et
propose de réessayer. L'installeur ne demande pas de point de restauration à Windows : il
l'attendait sans fin sur un PC où ce service était bloqué.

`npm run release` (ou `minor`, `major`, `x.y.z`) monte la version, puis crée et pousse le
tag. GitHub Actions vérifie le code, construit et signe l'installeur MSI, puis publie la
Release que Kanade propose d'installer. Ses notes sont les titres des pull requests
fusionnées depuis la version précédente.

La Release reste un brouillon, que Kanade ne voit pas, jusqu'à ce que tous ses fichiers et
leur attestation soient prêts. Une fois publiée, GitHub la verrouille : ni ses fichiers ni
son tag ne changent plus (versions publiées après la 0.19.0).

- **La publication échoue avant la fin** : relancer les jobs ratés (« Re-run failed
  jobs »). Le brouillon reprend là où il en était, et Kanade propose toujours la version
  d'avant. Si cela ne suffit pas : supprimer le brouillon, corriger, puis publier une
  autre version.
- **La version publiée a un défaut** : en publier une autre. Elle ne se corrige pas sur
  place.

La clé de signature (dans l'environnement GitHub
`release`), sa sauvegarde et son remplacement sont décrits dans
[`docs/cle-de-signature.md`](docs/cle-de-signature.md).

Chaque Release joint aussi son SBOM (`Kanade_x.y.z_sbom.cdx.json`, au format CycloneDX) :
la liste des paquets npm, des crates Rust et des actions dont cette version est faite, avec
leurs versions. Quand une faille est annoncée sur l'un d'eux, on voit tout de suite si une
version installée est touchée. Il est produit par la CI (job `sbom`, avec Syft) à chaque
pull request, et la Release joint celui de son propre run.

### Vérifier l'installeur

L'installeur n'a pas de signature de code Windows : SmartScreen affiche donc une alerte
quand on lance pour la première fois l'installeur téléchargé depuis GitHub (« Informations
complémentaires », puis « Exécuter quand même »). Les mises à jour faites depuis Kanade
n'ont pas cette alerte, et leur signature est vérifiée par Kanade.

Deux façons de s'assurer que le fichier téléchargé est bien celui que GitHub Actions a
construit. Dans les deux cas, remplace `0.18.0` par ta version, et n'installe pas le
fichier si la vérification échoue.

**Par son attestation de provenance**, la plus sûre, pour les versions publiées après la
0.17.0. Elle prouve que le fichier a été construit par ce dépôt, depuis le tag de cette
version : qui remplacerait l'installeur sur la page de la Release, et l'empreinte écrite à
côté, ne pourrait pas en faire une. Elle est inscrite dans le registre public de Sigstore.
Il faut [GitHub CLI](https://cli.github.com), connecté à un compte GitHub
(`gh auth login`) :

```powershell
gh attestation verify "$env:USERPROFILE\Downloads\Kanade_0.18.0_x64_en-US.msi" --repo mehdiAberkane/kanade --source-ref refs/tags/v0.18.0
```

Elle se vérifie de la même façon pour le SBOM (`Kanade_0.18.0_sbom.cdx.json`).

**Par son empreinte SHA-256**, à comparer avec celle donnée dans les notes de la Release
(GitHub l'affiche aussi à côté du fichier) :

```powershell
(Get-FileHash "$env:USERPROFILE\Downloads\Kanade_0.18.0_x64_en-US.msi" -Algorithm SHA256).Hash.ToLower()
```

Les deux doivent être identiques.

**La Release elle-même** porte aussi une attestation, signée par GitHub quand il la
verrouille (versions publiées après la 0.19.0). Elle dit de quels fichiers et de quel
commit la version est faite, et se vérifie sans rien télécharger :

```powershell
gh release verify v0.20.0 --repo mehdiAberkane/kanade
```
