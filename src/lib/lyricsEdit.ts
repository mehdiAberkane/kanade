// Writing lyrics (KAN-64), as the Rust side does it (library/lyrics_write.rs):
// those typed or pasted in the panel, saved in the `.lrc` beside the track or
// in its tags; and those of many tracks taken from one place to the other.
// What is said of both, in words, and the draft the panel edits.
import { count, formatNumber } from "./libraries";
import { encodingName, textOf, type Found, type LyricsSource, type TrackLyrics } from "./lyrics";
import { refusalText, type Refusal } from "./tags";
import type { LyricsTrack } from "./useLyrics";

/** Where lyrics are written: the places they are read from. */
export type LyricsPlace = LyricsSource;

/** Why the lyrics of a track were not written (`LyricsRefusal`). */
export type LyricsRefusal =
  | { kind: "has_lrc" }
  | { kind: "has_tags" }
  | { kind: "empty" }
  | { kind: "too_large" }
  | { kind: "lrc_changed" }
  | { kind: "lrc_read_only" }
  | { kind: "lrc_online" }
  | { kind: "lrc_unreadable"; message: string }
  | { kind: "lrc_not_written"; message: string }
  | { kind: "link" }
  | { kind: "refused"; refusal: Refusal };

/** What became of the lyrics of one track. */
export type LyricsSaved =
  /** `change` undoes it; null for a `.lrc`, whose old text is not kept. */
  | { state: "saved"; change: number | null }
  | { state: "unchanged" }
  | { state: "refused"; why: LyricsRefusal };

/** What a conversion does not write. */
export interface LyricsAside {
  /** Tracks without lyrics where they are taken from. */
  without: number;
  left: (LyricsRefusal & { id: number; name: string })[];
  moreLeft: number;
}

/** What a conversion would do; `names`, the first files to write. */
export interface LyricsPreview extends LyricsAside {
  files: number;
  names: string[];
}

export interface LyricsReport extends LyricsAside {
  written: number;
  /** The change of tags that undoes it, when tags were written. */
  change: number | null;
  cancelled: boolean;
}

export interface LyricsProgress {
  done: number;
  total: number;
}

export const LYRICS_PROGRESS = "lyrics-progress";

/** Why lyrics were not written, after the track's name or « Pas enregistré : ». */
export function lyricsRefusalText(why: LyricsRefusal): string {
  switch (why.kind) {
    case "has_lrc":
      return "un fichier .lrc est déjà là, laissé tel quel";
    case "has_tags":
      return "ses tags ont déjà des paroles, laissées telles quelles";
    case "empty":
      return "aucune parole à écrire";
    case "too_large":
      return "paroles trop longues (plus de 512 Ko)";
    case "lrc_changed":
      return "le fichier .lrc a changé depuis que Kanade l'a lu";
    case "lrc_read_only":
      return "le fichier .lrc est en lecture seule";
    case "lrc_online":
      return "son fichier .lrc n'est que sur OneDrive : le lire le téléchargerait";
    case "lrc_unreadable":
      return `son fichier .lrc n'a pas pu être lu (${why.message})`;
    case "lrc_not_written":
      return `le fichier .lrc n'a pas pu être écrit (${why.message})`;
    case "link":
      return "son dossier passe par un lien, qui mènerait hors de la bibliothèque";
    case "refused":
      return refusalText(why.refusal);
  }
}

// --- The panel's editor --------------------------------------------------

/** The lyrics being written in the panel: kept while it is closed. */
export interface LyricsDraft {
  track: LyricsTrack;
  /** What was read of the track's lyrics, with the version of its `.lrc`. */
  lyrics: TrackLyrics;
  /** The text it started from. */
  start: string;
  text: string;
  to: LyricsPlace;
  /** Why it was not saved, until it is tried again. */
  refused: LyricsRefusal | null;
}

/** Holds the draft; only who shows it is drawn again as it is typed. */
export interface DraftStore {
  get: () => LyricsDraft | null;
  set: (draft: LyricsDraft | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createDraftStore(): DraftStore {
  let draft: LyricsDraft | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => draft,
    set(next) {
      draft = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Whether leaving the draft would lose something typed. */
export function typedSomething(draft: LyricsDraft): boolean {
  return draft.text !== draft.start;
}

/** A text as a text area gives it back: its lines ended the same way. */
const lines = (text: string) => text.replace(/\r\n?/g, "\n");

/** Whether lyrics can be put there: nothing yet, or lyrics Kanade read. */
export function canWriteTo(found: Found): boolean {
  return found.state === "none" || found.state === "text";
}

/** Whether the track's lyrics can be written anywhere; not one only passing through the player. */
export function editable(track: LyricsTrack, lyrics: TrackLyrics): boolean {
  return track.id >= 0 && (canWriteTo(lyrics.lrc) || canWriteTo(lyrics.tags));
}

/** The editor opened on the lyrics shown: saved where they are, a new one in a `.lrc`. */
export function newDraft(
  track: LyricsTrack,
  lyrics: TrackLyrics,
  source: LyricsSource | null,
): LyricsDraft {
  const start = lines((source && textOf(lyrics, source)) ?? "");
  const to = source ?? (canWriteTo(lyrics.lrc) ? "lrc" : "tags");
  return { track, lyrics, start, text: start, to, refused: null };
}

/** The `.lrc` came or changed under the editor: what it holds now; null otherwise. */
export function theirText({ lyrics, refused }: LyricsDraft): string | null {
  const changed = refused?.kind === "lrc_changed" || refused?.kind === "has_lrc";
  return changed ? textOf(lyrics, "lrc") : null;
}

/** Whether saving the draft would do something. */
export function savable({ lyrics, text, to }: LyricsDraft): boolean {
  const found = lyrics[to];
  if (!canWriteTo(found)) return false;
  const there = textOf(lyrics, to);
  // Blank, it takes the lyrics of the tags out; a `.lrc` of nothing is no use.
  if (text.trim() === "") return to === "tags" && there !== null;
  const reencoded = found.state === "text" && found.encoding !== null;
  return there === null || reencoded || lines(there) !== text;
}

/** What saving the draft would do, below the choice of the place. */
export function savingText({ lyrics, text, to }: LyricsDraft): string {
  const found = lyrics[to];
  const there = found.state === "text";
  const blank = text.trim() === "";
  if (to === "lrc") {
    if (blank) return "Un fichier .lrc vide ne servirait à rien : écris des paroles.";
    if (!there) return "Crée un fichier .lrc à côté du morceau, du même nom.";
    const encoding =
      found.encoding === null
        ? ""
        : ` Il était en ${encodingName(found.encoding)} : il passe en UTF-8.`;
    return `Remplace le fichier .lrc. L'ancien n'est pas gardé.${encoding}`;
  }
  if (blank) {
    return there ? "Retire les paroles des tags. Annulable." : "Écris des paroles à enregistrer.";
  }
  return there
    ? "Remplace les paroles qui sont dans les tags. Annulable."
    : "Ajoute les paroles dans les tags du fichier. Annulable.";
}

/** What was saved, once the editor is closed. */
export function savedText(to: LyricsPlace, text: string, saved: LyricsSaved): string {
  if (saved.state === "unchanged") return "Les tags avaient déjà ces paroles.";
  if (to === "lrc") return "Paroles enregistrées dans le fichier .lrc.";
  return text.trim() === "" ? "Paroles retirées des tags." : "Paroles enregistrées dans les tags.";
}

// --- The conversion of many ----------------------------------------------

/** What the preview says first. */
export function previewText(to: LyricsPlace, preview: LyricsPreview): string {
  if (to === "lrc") {
    return preview.files === 0
      ? "Aucun fichier .lrc à créer."
      : `${count(preview.files, "fichier .lrc à créer", "fichiers .lrc à créer")}.`;
  }
  if (preview.files === 0) return "Aucun morceau à compléter.";
  return preview.files === 1
    ? "1 morceau reçoit dans ses tags les paroles de son fichier .lrc."
    : `${formatNumber(preview.files)} morceaux reçoivent dans leurs tags les paroles de leur fichier .lrc.`;
}

/** The tracks with nothing to convert; null when there are none. */
export function withoutText(to: LyricsPlace, { without }: LyricsAside): string | null {
  if (without === 0) return null;
  return to === "lrc"
    ? `${count(without, "morceau sans paroles dans ses tags", "morceaux sans paroles dans leurs tags")}.`
    : `${count(without, "morceau sans fichier .lrc à côté", "morceaux sans fichier .lrc à côté")}.`;
}

/** The tracks left, named with why, and how many more. */
export function leftLines({ left, moreLeft }: LyricsAside): string[] {
  const lines = left.map((track) => `${track.name} : ${lyricsRefusalText(track)}`);
  if (moreLeft > 0) lines.push(`… et ${formatNumber(moreLeft)} de plus`);
  return lines;
}

/** What the conversion did. */
export function reportText(to: LyricsPlace, report: LyricsReport): string {
  const { written } = report;
  const done =
    to === "lrc"
      ? written === 0
        ? "Aucun fichier .lrc créé."
        : `${count(written, "fichier .lrc créé", "fichiers .lrc créés")}.`
      : written === 0
        ? "Aucun morceau modifié."
        : `${count(written, "morceau a", "morceaux ont")} maintenant des paroles dans les tags.`;
  return report.cancelled ? `Arrêté avant la fin. ${done}` : done;
}
