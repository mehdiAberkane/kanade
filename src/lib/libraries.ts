// The libraries (Rust: library::LibraryView and the commands of
// commands.rs) and what the interface says about them.
import type { Exclusions } from "./exclusions";
import type { ChangedKeys } from "./keys";
import { problemText, type RuleProblem } from "./rules";
import type { TagField } from "./tags";
import type { TemplateProblem } from "./tidy";
import { awayText, told } from "./windowsError";

export interface ScanProgress {
  /** Audio files met so far. */
  seen: number;
  added: number;
  /** Files read again, and moved files. */
  updated: number;
  /** Tracks marked missing or gone from the index. */
  removed: number;
  errors: number;
  /** The folder being walked. */
  folder: string;
}

export type ScanOutcome =
  | { kind: "done" }
  /** Stopped by the user: what was read is kept. */
  | { kind: "cancelled" }
  /** The folder could not be reached: the library is offline. */
  | { kind: "unavailable"; message: string }
  | { kind: "failed"; message: string };

export interface LastScan {
  endedMs: number;
  outcome: ScanOutcome;
  added: number;
  updated: number;
  moved: number;
  unchanged: number;
  unreadable: number;
  missing: number;
  removed: number;
  errors: number;
  /** Files kept online only (OneDrive...), not read. */
  onlineOnly: number;
  /** Unchanged files read again once, for what a newer Kanade reads (KAN-26). */
  reread: number;
}

type ScanState =
  { state: "idle" } | { state: "queued" } | { state: "scanning"; progress: ScanProgress };

export interface Library {
  id: number;
  name: string;
  root: string;
  addedMs: number;
  lastScan: LastScan | null;
  /** Its folder is watched while Kanade is open (KAN-27). */
  watch: boolean;
  /** What its scans leave out (KAN-43). */
  exclusions: Exclusions;
}

/** How a library's folder is watched (Rust: library::WatchState). */
export type WatcherState =
  | { state: "watching" }
  /** Turned off: read again every 30 minutes. */
  | { state: "off" }
  /** Windows cannot watch it: read again every 30 minutes. */
  | { state: "failed"; reason: string };

export interface LibraryView extends Library {
  /** Tracks in the index under its folder. */
  tracks: number;
  scan: ScanState;
  watcher: WatcherState;
}

export type LibraryError =
  | { code: "root_unavailable"; root: string; message: string }
  | { code: "not_a_folder"; path: string }
  | { code: "too_broad"; root: string }
  | { code: "already_added"; name: string }
  | { code: "inside_library"; name: string }
  | { code: "contains_library"; name: string }
  // KAN-82: a backup's network folder, never looked for.
  | { code: "network_root"; root: string }
  | { code: "not_found" }
  | { code: "empty_name" }
  | { code: "track_not_found" }
  | { code: "not_an_image" }
  | { code: "not_marks_file" }
  | { code: "not_in_library"; name: string }
  | { code: "not_a_summary" }
  | { code: "file_gone"; name: string }
  | { code: "path_too_long"; name: string }
  | { code: "player_not_found" }
  | { code: "not_a_program" }
  | { code: "launch_failed"; message: string }
  | { code: "invalid_tag"; field: TagField }
  | { code: "tags_busy" }
  | { code: "nothing_to_undo" }
  | { code: "tidy_busy" }
  | { code: "nothing_to_tidy_back" }
  | { code: "nothing_to_put_back" }
  | { code: "invalid_template"; problem: TemplateProblem }
  | { code: "playlist_not_found" }
  | { code: "playlist_name_taken"; name: string }
  | { code: "playlist_name_empty" }
  | { code: "playlist_full"; max: number }
  | { code: "invalid_rule"; problem: RuleProblem }
  | { code: "playlist_by_rule" }
  | { code: "playlist_by_hand" }
  | { code: "not_playlist_file" }
  | { code: "not_backup_file" }
  | { code: "backup_too_new"; version: number }
  | { code: "no_backup_read" }
  | { code: "not_a_cover" }
  | { code: "no_folder_image" }
  | { code: "no_staged_cover" }
  | { code: "covers_busy" }
  | { code: "no_cover_change" }
  | { code: "invalid_lighten" }
  | { code: "trash_busy" }
  | { code: "no_trash_change" }
  | { code: "duplicates_outdated" }
  | { code: "send_busy" }
  | { code: "no_send_folder" }
  | { code: "send_into_library"; name: string }
  | { code: "no_phone" }
  | { code: "phone_away"; name: string }
  | { code: "unknown_phone" }
  | { code: "loudness_busy" }
  | { code: "online_off" }
  | { code: "online"; error: NetError }
  | { code: "nothing_to_search" }
  | { code: "unknown_edition" }
  | { code: "listenbrainz"; error: NetError }
  | { code: "listenbrainz_token" }
  | { code: "secret_not_kept"; message: string }
  | { code: "not_handed" }
  | { code: "io"; message: string }
  | { code: "database"; message: string };

/** Why a service online gave nothing back (online.rs, KAN-30). */
export type NetError =
  | { kind: "offline" }
  | { kind: "timed_out" }
  | { kind: "too_big" }
  | { kind: "not_allowed" }
  | { kind: "status"; code: number }
  | { kind: "rate_limited"; waitS: number }
  | { kind: "bad_response" };

/** What went wrong with `service`, in words. */
export function netErrorText(error: NetError, service = "MusicBrainz"): string {
  switch (error.kind) {
    case "offline":
      return `${service} ne répond pas : vérifie la connexion à Internet, puis réessaie.`;
    case "timed_out":
      return `${service} a mis trop de temps à répondre : réessaie dans un moment.`;
    case "too_big":
      return `La réponse de ${service} était trop grande : Kanade l'a laissée de côté.`;
    case "not_allowed":
      return `${service} a renvoyé vers une autre adresse : Kanade ne l'a pas suivie.`;
    case "status":
      return error.code === 503
        ? `${service} est très demandé en ce moment : réessaie dans un moment.`
        : `${service} a répondu par une erreur (${String(error.code)}).`;
    case "rate_limited":
      return `${service} reçoit trop de demandes : réessaie dans ${count(error.waitS, "seconde", "secondes")}.`;
    case "bad_response":
      return `Kanade n'a pas compris la réponse de ${service}.`;
  }
}

export interface ScanErrors {
  errors: { path: string; message: string }[];
  /** Errors only counted, beyond the 1,000 kept. */
  omitted: number;
}

/** Folders dropped on the window: added, or refused with the reason. */
export interface DropReport {
  added: Library[];
  refused: { path: string; error: LibraryError }[];
}

export interface Settings {
  scanOnStartup: boolean;
  /** « The Beatles » sorted under B. */
  ignoreArticles: boolean;
  /** Look for a new version after launch, then every 6 hours. */
  checkUpdates: boolean;
  /** « A feat. B » filed under A, with B as a guest. */
  groupFeaturing: boolean;
  /** Search tags on MusicBrainz when asked (KAN-30): off until turned on. */
  onlineLookup: boolean;
  /** The tracks of each automatic playlist (KAN-57): 25, 50, 100 or 200. */
  autoListSize: number;
  /** The list on the page goes to each new track of the player (KAN-163). */
  followPlaying: boolean;
  /** Kanade opens on « Accueil » (KAN-213), rather than on the music. */
  opensHome: boolean;
  /** The keys that differ from Winamp's (KAN-216, keys.ts). */
  keys: ChangedKeys;
}

/** The events the Rust side sends (commands.rs). */
export const LIBRARY_EVENTS = {
  changed: "libraries-changed",
  progress: "library-scan-progress",
  dropped: "library-dropped",
  /** What the watch of a folder changed (KAN-27). */
  updated: "library-updated",
} as const;

/** What a watch update changed in a library. */
export interface UpdatedEvent {
  libraryId: number;
  added: number;
  /** Files read again, and files moved. */
  updated: number;
  /** Tracks whose file is gone. */
  removed: number;
}

/** « 12 morceaux ajoutés · 1 mis à jour ». */
export function updateLine(update: Omit<UpdatedEvent, "libraryId">): string {
  const parts = [
    update.added > 0 && count(update.added, "morceau ajouté", "morceaux ajoutés"),
    update.updated > 0 && count(update.updated, "morceau mis à jour", "morceaux mis à jour"),
    update.removed > 0 && count(update.removed, "morceau retiré", "morceaux retirés"),
  ];
  return parts.filter(Boolean).join(" · ");
}

/** What a library card says of the watch of its folder; `offline`: it is not there. */
export function watchLine(watcher: WatcherState, offline = false): string {
  switch (watcher.state) {
    case "watching":
      return "Surveillé : ce qui change dans le dossier, hors de Kanade, s'affiche tout de suite.";
    case "off":
      return "Pas surveillé : Kanade relit le dossier toutes les 30 minutes.";
    case "failed":
      return offline
        ? "La surveillance reprendra d'elle-même quand le dossier sera de retour."
        : `Windows ne peut pas surveiller ce dossier (${told(watcher.reason)}) : Kanade le ` +
            "relit toutes les 30 minutes, et réessaie de le surveiller.";
  }
}

export interface ProgressEvent {
  libraryId: number;
  progress: ScanProgress;
}

export function isLibraryError(error: unknown): error is LibraryError {
  return typeof error === "object" && error !== null && "code" in error;
}

/**
 * What went wrong, in words: an Error already says it (a playlist's edit,
 * usePlaylists.ts), an error of the Rust side is told.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : errorText(error);
}

/** What to tell about a refused folder or a failed command. */
export function errorText(error: unknown): string {
  if (!isLibraryError(error)) return `Erreur inattendue : ${String(error)}`;
  switch (error.code) {
    case "root_unavailable":
      return `Dossier introuvable ou injoignable : ${error.root}`;
    case "not_a_folder":
      return `Ce n'est pas un dossier : ${error.path}`;
    case "too_broad":
      return (
        `${error.root} est trop large pour une bibliothèque (tout le disque système ou ` +
        "tout le profil) : choisis le dossier de ta musique."
      );
    case "already_added":
      return `Ce dossier est déjà la bibliothèque « ${error.name} ».`;
    case "inside_library":
      return `Ce dossier est dans la bibliothèque « ${error.name} » : ses morceaux y sont déjà.`;
    case "network_root":
      return (
        `Dossier réseau : ${error.root}. Une sauvegarde n'ajoute pas de dossier réseau : ` +
        "s'il est à toi, ajoute-le depuis la page Bibliothèques."
      );
    case "contains_library":
      return (
        `Ce dossier contient la bibliothèque « ${error.name} » : ses morceaux seraient ` +
        "comptés deux fois."
      );
    case "not_found":
      return "Cette bibliothèque n'existe plus.";
    case "empty_name":
      return "Une bibliothèque a besoin d'un nom.";
    case "track_not_found":
      return "Ce morceau n'est plus dans Kanade.";
    case "not_an_image":
      return "Cette image ne peut pas servir de fond : choisis une photo JPEG, PNG ou WebP.";
    case "not_marks_file":
      return (
        "Ce fichier ne contient pas de favoris ni de notes : choisis un fichier exporté par " +
        "Kanade, ou une sauvegarde d'Ongaku."
      );
    case "not_a_summary":
      return "Kanade ne peut pas enregistrer ce contenu : il n'est pas celui qu'il attend.";
    case "file_gone":
      return `Ce fichier n'est plus sur le disque : ${error.name}. Rien n'a été lancé.`;
    case "path_too_long":
      return (
        `Le chemin de ${error.name} est trop long pour la plupart des lecteurs : ` +
        "raccourcis le nom de son dossier."
      );
    case "player_not_found":
      return "Ce lecteur est introuvable : il a peut-être été désinstallé ou déplacé.";
    case "not_a_program":
      return "Ce fichier n'est pas un programme : choisis le .exe d'un lecteur.";
    case "launch_failed":
      return `Le lecteur n'a pas démarré : ${told(error.message)}`;
    case "invalid_tag":
      // The editor checks first: only a value it let through by mistake.
      return "Une des valeurs ne peut pas être écrite dans un tag : rien n'a été modifié.";
    case "tags_busy":
      return "Des tags sont déjà en cours d'écriture : attends la fin, ou arrête-la.";
    case "nothing_to_undo":
      return "Aucune modification des tags à annuler.";
    case "tidy_busy":
      return "Des fichiers sont déjà en cours de rangement : attends la fin, ou arrête-le.";
    case "nothing_to_put_back":
      return "Cette suppression ne peut plus être annulée.";
    case "nothing_to_tidy_back":
      return "Aucun rangement à annuler.";
    case "invalid_template":
      // The tidying's window says why, under the template.
      return "Ce modèle de nom ne peut pas servir.";
    case "playlist_not_found":
      return "Cette liste de lecture, ou ce groupe, n'existe plus.";
    case "playlist_name_taken":
      return `Le nom « ${error.name} » est déjà pris : choisis-en un autre.`;
    case "playlist_name_empty":
      return "Il faut un nom.";
    case "playlist_full":
      return `Une liste de lecture contient au plus ${formatNumber(error.max)} morceaux.`;
    case "invalid_rule":
      return problemText(error.problem);
    case "playlist_by_rule":
      return "Une liste par règle prend ses morceaux de sa règle : change la règle, ou fige la liste.";
    case "playlist_by_hand":
      return "Cette liste n'a pas de règle : elle a peut-être été figée entre-temps.";
    case "not_playlist_file":
      return (
        "Ce fichier n'est pas une liste de lecture : choisis un fichier M3U ou M3U8, ou une " +
        "sauvegarde d'Ongaku."
      );
    case "not_backup_file":
      return (
        "Ce fichier n'est pas une sauvegarde de Kanade : choisis un fichier exporté depuis " +
        "Réglages › Sauvegarde des données."
      );
    case "backup_too_new":
      return (
        `Cette sauvegarde vient d'une version plus récente de Kanade (format ${String(error.version)}) : ` +
        "mets Kanade à jour pour l'importer."
      );
    case "no_backup_read":
      return "Aucune sauvegarde à importer : choisis de nouveau le fichier.";
    case "not_a_cover":
      return (
        "Cette image ne peut pas servir de pochette : choisis une image JPEG, PNG ou WebP " +
        "de moins de 32 Mo et de 8 000 pixels de côté."
      );
    case "no_folder_image":
      return "Le dossier de l'album n'a pas d'image de pochette (cover.jpg, folder.jpg…).";
    case "no_staged_cover":
      return "Aucune image à utiliser : dépose-la de nouveau, ou colle-la.";
    case "covers_busy":
      return "Des pochettes sont déjà en cours d'écriture : attends la fin, ou arrête-la.";
    case "trash_busy":
      return "Des fichiers partent déjà à la corbeille : attends la fin.";
    case "no_trash_change":
      return "Aucune mise à la corbeille à annuler.";
    case "duplicates_outdated":
      return "Une recherche plus récente des doublons a pris sa place.";
    case "send_busy":
      return "De la musique est déjà en cours d'envoi : attends la fin, ou arrête-la.";
    case "no_send_folder":
      return "Choisis d'abord le dossier où envoyer la musique.";
    case "send_into_library":
      return `Ce dossier fait partie de la bibliothèque « ${error.name} » : choisis-en un autre (une clé, une carte, un dossier à part).`;
    case "no_phone":
      return "Aucun téléphone relié à Windows : relie-le par « Appareils mobiles », ou choisis un dossier dans Réglages › Téléphone.";
    case "phone_away":
      return `« ${error.name} » n'est plus là : relie de nouveau le téléphone, ou rebranche la carte.`;
    case "unknown_phone":
      return "Ce téléphone n'est plus relié à Windows.";
    case "loudness_busy":
      return "Le volume de morceaux est en cours d'analyse : attends la fin, ou arrête-la.";
    case "no_cover_change":
      return "Aucune modification des pochettes à annuler.";
    case "invalid_lighten":
      return "Choisis une taille proposée, ou des images à retirer.";
    case "online_off":
      return "La recherche en ligne est désactivée : active-la dans Réglages › Recherche en ligne.";
    case "online":
      return netErrorText(error.error);
    case "listenbrainz":
      return netErrorText(error.error, "ListenBrainz");
    case "listenbrainz_token":
      return "ListenBrainz ne connaît pas ce jeton : copie-le de nouveau depuis listenbrainz.org/settings.";
    case "secret_not_kept":
      return `Le gestionnaire d'identifiants de Windows a refusé : ${told(error.message)}`;
    case "nothing_to_search":
      return "Ces morceaux n'ont pas de titre d'album : Kanade ne sait pas quoi chercher.";
    case "unknown_edition":
      return "Cette édition n'est plus en mémoire : relance la recherche.";
    case "not_handed":
      return "Ces fichiers ne sont plus en mémoire : dépose-les à nouveau.";
    case "not_in_library":
      return `Ce dossier n'est pas dans la bibliothèque « ${error.name} » : choisis un de ses sous-dossiers.`;
    case "io":
      // Written (an export) or read (an import).
      return `Erreur de fichier : ${told(error.message)}`;
    case "database":
      return `Erreur de la base de Kanade : ${told(error.message)}`;
  }
}

const numbers = new Intl.NumberFormat("fr-FR");

/** "12 480", with the French thousands separator. */
/** The music's page with no library chosen, and its line in the columns. */
export const ALL_MUSIC = "Toute la musique";

export function formatNumber(n: number): string {
  return numbers.format(n);
}

/** "1 morceau", "12 480 morceaux". */
export function count(n: number, one: string, many: string): string {
  return `${numbers.format(n)} ${n > 1 ? many : one}`;
}

/** What a library card shows first. */
export type CardState = "scanning" | "queued" | "offline" | "idle";

export function cardState(library: LibraryView): CardState {
  if (library.scan.state !== "idle") return library.scan.state;
  return library.lastScan?.outcome.kind === "unavailable" ? "offline" : "idle";
}

/** The date of a scan, short ("24 nov. 2026, 15:30"). */
export function scanDate(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(ms);
}

/** What a scan changed: "3 ajoutés, 1 mis à jour", or "aucun changement". */
function changes(last: LastScan): string {
  const parts = [
    last.added && count(last.added, "ajouté", "ajoutés"),
    last.updated + last.moved && `${numbers.format(last.updated + last.moved)} mis à jour`,
    last.missing && count(last.missing, "introuvable", "introuvables"),
    last.removed && count(last.removed, "retiré", "retirés"),
    last.errors && `${numbers.format(last.errors)} en erreur`,
    last.reread &&
      count(
        last.reread,
        "relu une fois pour la qualité du son et le compositeur",
        "relus une fois pour la qualité du son et le compositeur",
      ),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "aucun changement";
}

/** One line about the last scan of a library. */
export function lastScanLine(last: LastScan | null, timeZone?: string): string {
  if (!last) return "Pas encore scannée.";
  const when = scanDate(last.endedMs, timeZone);
  switch (last.outcome.kind) {
    case "done":
      return `Dernier scan le ${when} : ${changes(last)}.`;
    case "cancelled":
      return `Scan arrêté le ${when} : ${changes(last)}. Le prochain scan reprendra.`;
    case "unavailable":
      return (
        `Hors ligne depuis le ${when} : ${awayText(last.outcome.message)} ` +
        "Ses morceaux restent dans Kanade, grisés."
      );
    case "failed":
      return `Le scan du ${when} a échoué : ${told(last.outcome.message)}`;
  }
}

/** Where a running scan stands, in one line. */
export function progressLine(progress: ScanProgress): string {
  return [
    count(progress.seen, "fichier vu", "fichiers vus"),
    count(progress.added, "ajouté", "ajoutés"),
    `${numbers.format(progress.updated)} mis à jour`,
    count(progress.removed, "retiré", "retirés"),
    `${numbers.format(progress.errors)} en erreur`,
  ].join(" · ");
}

/** The notice about the files kept online only, or null. */
export function onlineOnlyLine(last: LastScan | null): string | null {
  if (!last?.onlineOnly) return null;
  return last.onlineOnly > 1
    ? `${numbers.format(last.onlineOnly)} fichiers sont en ligne uniquement : non lus.`
    : "1 fichier est en ligne uniquement : non lu.";
}

/** What became of the folders dropped on the window, one line each. */
export function dropLines(report: DropReport): string[] {
  return [
    ...report.added.map((library) => `Bibliothèque « ${library.name} » ajoutée.`),
    ...report.refused.map(({ path, error }) => {
      // The path once: some reasons already give it.
      const reason = errorText(error);
      return reason.includes(path) ? reason : `${path} : ${reason}`;
    }),
  ];
}
