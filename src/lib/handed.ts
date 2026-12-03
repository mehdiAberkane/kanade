// Files Windows hands to Kanade (KAN-74, src-tauri/src/handed.rs): dropped
// on the window, or opened from the Explorer. Windows gives the paths to
// the Rust side, which keeps them as a batch: the window only says where
// they fell, and never sends a path back (KAN-23).
import { count } from "./libraries";

export const HANDED_EVENTS = {
  /** Files dropped on the window: `Dropped`. */
  dropped: "files-dropped",
  /** Files opened from the Explorer, played: `Opened`. */
  opened: "files-opened",
} as const;

export interface Dropped {
  batch: number;
}

/** What playing handed files did (Rust: handed::Played). */
export interface Played {
  /** Tracks the built-in player plays now, instead of its queue. */
  played: number;
  /** Of them, files out of every library: played in passing. */
  passing: number;
  /** Audio files the built-in player does not read (Opus, APE, WMA…). */
  unread: number;
  firstUnread: string | null;
  /** Neither an audio file nor a folder, or no longer there. */
  ignored: number;
  /** Added after files opened just before (a selection), not instead. */
  added: boolean;
}

/** Files opened from the Explorer, and what playing them did. */
export interface Opened extends Played {
  batch: number;
}

/** The tracks of handed files, for a playlist (Rust: handed::HandedTracks). */
export interface HandedTracks {
  ids: number[];
  /** Audio files out of every library: a playlist holds none. */
  outside: number;
  ignored: number;
}

/** Where files fell on the window, and so what becomes of them. */
export type DropTarget =
  { kind: "play" } | { kind: "playlist"; id: number; name: string } | { kind: "library" };

/** What the Rust side counts as images: dropped, they become a cover (KAN-33). */
export function allImages(paths: readonly string[]): boolean {
  return paths.length > 0 && paths.every((path) => /\.(jpe?g|png|webp)$/i.test(path));
}

/** Where a drop falls, and the box of the playlist it falls on. */
export interface Aim {
  target: DropTarget;
  box: DOMRect | null;
}

/**
 * Where a drop at `x`, `y` (CSS pixels) falls: the player's bar or column,
 * a playlist open, or elsewhere. An element says what it takes with
 * `data-drop` ("play", or "playlist" with `data-drop-id` and
 * `data-drop-name`); `strip` is the band the window shows at its bottom
 * while files are dragged, to play them.
 */
export function targetAt(x: number, y: number, strip: Element | null): Aim {
  const band = strip?.getBoundingClientRect();
  if (
    band &&
    band.width > 0 &&
    x >= band.left &&
    x <= band.right &&
    y >= band.top &&
    y <= band.bottom
  ) {
    return { target: { kind: "play" }, box: null };
  }
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
  if (element?.dataset.drop === "play") return { target: { kind: "play" }, box: null };
  if (element?.dataset.drop === "playlist") {
    const id = Number(element.dataset.dropId);
    if (Number.isInteger(id)) {
      const name = element.dataset.dropName ?? "";
      return { target: { kind: "playlist", id, name }, box: element.getBoundingClientRect() };
    }
  }
  return { target: { kind: "library" }, box: null };
}

/** What the veil says a drop there will do. */
export function targetText(target: DropTarget): string {
  switch (target.kind) {
    case "play":
      return "Dépose ici pour écouter tout de suite";
    case "playlist":
      return `Dépose ici pour ajouter à « ${target.name} »`;
    case "library":
      return "Dépose un dossier pour l'ajouter comme bibliothèque";
  }
}

/** Files opened together, said as one (as handed.rs merges them). */
export function mergeOpened(kept: Opened, more: Opened): Opened {
  return {
    // The batch whose files Windows' player can open, if any.
    batch: kept.unread === 0 ? more.batch : kept.batch,
    played: kept.played + more.played,
    passing: kept.passing + more.passing,
    unread: kept.unread + more.unread,
    firstUnread: kept.firstUnread ?? more.firstUnread,
    ignored: kept.ignored + more.ignored,
    added: kept.added,
  };
}

function ignoredLine(ignored: number): string[] {
  return ignored > 0
    ? [
        `${count(ignored, "élément ignoré", "éléments ignorés")} : ni un fichier audio, ni un dossier.`,
      ]
    : [];
}

/** What playing handed files did, in a few lines. */
export function playedLines(played: Played): string[] {
  const lines: string[] = [];
  if (played.played > 0) {
    lines.push(
      played.added
        ? `${count(played.played, "morceau ajouté", "morceaux ajoutés")} à la file d'attente.`
        : `${count(played.played, "morceau", "morceaux")} en lecture.`,
    );
  }
  if (played.passing > 0) {
    lines.push(
      `${count(
        played.passing,
        "fichier hors des bibliothèques, lu de passage",
        "fichiers hors des bibliothèques, lus de passage",
      )} : ni favori, ni note, ni écoute comptée.`,
    );
  }
  if (played.unread > 0) {
    const first = played.firstUnread;
    const which =
      first === null
        ? count(played.unread, "fichier est", "fichiers sont")
        : played.unread === 1
          ? `« ${first} » est`
          : `${String(played.unread)} fichiers, dont « ${first} », sont`;
    lines.push(`${which} dans un format que le lecteur de Kanade ne lit pas.`);
  }
  lines.push(...ignoredLine(played.ignored));
  if (lines.length === 0) lines.push("Aucun fichier audio à lire.");
  return lines;
}

/** What could not go into a playlist dropped on. */
export function outsideLines(found: HandedTracks): string[] {
  const lines: string[] = [];
  if (found.outside > 0) {
    lines.push(
      `${count(found.outside, "fichier hors des bibliothèques", "fichiers hors des bibliothèques")} : une liste ne tient que les morceaux des bibliothèques.`,
    );
  }
  lines.push(...ignoredLine(found.ignored));
  return lines;
}
