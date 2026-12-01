// « Analyser le volume… » (KAN-35): the Rust side measures the loudness of
// the tracks (EBU R 128) and writes it into their tags as ReplayGain 2.0, the
// gain that brings each to -18 LUFS. The sound itself never changes; the
// player applies the gain (KAN-63). An album is measured whole, so that its
// own gain is right: the interface, which groups the albums, sends each one
// with all its tracks.
import { groupAlbums } from "./albums";
import { count, formatNumber } from "./libraries";
import { refusalText, type Refusal } from "./tags";
import { formatTotalDuration, type Track } from "./tracks";

/** Tracks measured together: an album's, or a track without an album. */
export interface LoudnessGroup {
  ids: number[];
  album: boolean;
}

export interface LoudnessRequest {
  groups: LoudnessGroup[];
  /** Measure again the albums that already have their gains. */
  redo: boolean;
}

/** Why a track gets no gain (library/loudness.rs, `Unmeasured`). */
type Unmeasured =
  | { kind: "gone" | "unsupported" | "online_only" | "undecodable" | "silent" }
  | { kind: "refused"; refusal: Refusal };

type Left = Unmeasured & { id: number; name: string };

export interface LoudnessPreview {
  albums: number;
  singles: number;
  files: number;
  durationMs: number;
  /** Files that already have their gains: left as they are. */
  done: number;
  left: Left[];
  moreLeft: number;
}

export interface LoudnessReport {
  written: number;
  /** Measured, and already holding these gains. */
  unchanged: number;
  done: number;
  left: Left[];
  moreLeft: number;
  cancelled: boolean;
}

export interface LoudnessProgress {
  done: number;
  total: number;
}

export const LOUDNESS_EVENTS = { progress: "loudness-progress" } as const;

/**
 * What to measure for the `chosen` tracks: the whole album of each (its
 * tracks found in `all`, the whole list), and each track without an album
 * on its own. Only the tracks there: a missing one cannot be measured.
 */
export function loudnessGroups(chosen: Track[], all: Track[]): LoudnessGroup[] {
  const wanted = new Set(chosen.map((t) => t.id));
  const grouped = new Set<number>();
  const groups: LoudnessGroup[] = [];
  for (const album of groupAlbums(all)) {
    if (!album.tracks.some((t) => wanted.has(t.track.id))) continue;
    const present = album.tracks.map((t) => t.track).filter((t) => t.status === "present");
    for (const t of album.tracks) grouped.add(t.track.id);
    if (album.noAlbum) {
      for (const t of present) {
        if (wanted.has(t.id)) groups.push({ ids: [t.id], album: false });
      }
    } else if (present.length > 0) {
      groups.push({ ids: present.map((t) => t.id), album: true });
    }
  }
  // Not in the list read (it changed meanwhile): asked as they are.
  for (const t of chosen) {
    if (!grouped.has(t.id)) groups.push({ ids: [t.id], album: false });
  }
  return groups;
}

export function leftReason(left: Unmeasured): string {
  switch (left.kind) {
    case "gone":
      return "introuvable ou illisible";
    case "unsupported":
      return "format dont Kanade ne lit pas le son (Opus, APE, WavPack, Musepack, WMA)";
    case "online_only":
      return "seulement sur OneDrive : l'analyser le téléchargerait";
    case "undecodable":
      return "son illisible : fichier abîmé";
    case "silent":
      return "silencieux, ou trop court pour être mesuré";
    case "refused":
      return refusalText(left.refusal);
  }
}

/** « « Titre » : silencieux… », the track named by its title when known. */
export function leftLine(left: Left, titles: Map<number, string>): string {
  const name = titles.get(left.id) ?? (left.name || `n° ${String(left.id)}`);
  return `« ${name} » : ${leftReason(left)}`;
}

/** What an analysis will do, line by line. */
export function previewLines(preview: LoudnessPreview): string[] {
  const lines: string[] = [];
  if (preview.files === 0) {
    lines.push("Rien à analyser.");
  } else {
    const what = [
      preview.albums > 0 ? count(preview.albums, "album", "albums") : "",
      preview.singles > 0
        ? count(preview.singles, "morceau sans album", "morceaux sans album")
        : "",
    ]
      .filter(Boolean)
      .join(" et ");
    const music =
      preview.durationMs > 0 ? `, ${formatTotalDuration(preview.durationMs)} de musique` : "";
    lines.push(`${count(preview.files, "fichier", "fichiers")} à analyser (${what}${music}).`);
  }
  if (preview.done > 0) {
    lines.push(
      preview.done > 1
        ? `${formatNumber(preview.done)} fichiers ont déjà leur ReplayGain : laissés tels quels.`
        : "1 fichier a déjà son ReplayGain : laissé tel quel.",
    );
  }
  const left = preview.left.length + preview.moreLeft;
  if (left > 0) lines.push(`${count(left, "fichier laissé", "fichiers laissés")} :`);
  return lines;
}

export function progressText(progress: LoudnessProgress): string {
  return `${formatNumber(progress.done)} sur ${count(progress.total, "fichier analysé", "fichiers analysés")}…`;
}

/** What an analysis did, line by line; `titles` names the tracks. */
export function reportLines(report: LoudnessReport, titles: Map<number, string>): string[] {
  const lines: string[] = [];
  if (report.cancelled) {
    lines.push("Analyse arrêtée : les albums écrits le restent, la suite se fera à la prochaine.");
  }
  lines.push(
    report.written === 0
      ? "Aucun fichier modifié."
      : `ReplayGain écrit dans ${count(report.written, "fichier", "fichiers")}.`,
  );
  if (report.unchanged > 0) {
    lines.push(
      report.unchanged > 1
        ? `${formatNumber(report.unchanged)} fichiers avaient déjà ces valeurs.`
        : "1 fichier avait déjà ces valeurs.",
    );
  }
  if (report.done > 0) {
    lines.push(
      report.done > 1
        ? `${formatNumber(report.done)} fichiers déjà analysés, laissés tels quels.`
        : "1 fichier déjà analysé, laissé tel quel.",
    );
  }
  for (const left of report.left) lines.push(`${leftLine(left, titles)}.`);
  if (report.moreLeft > 0) {
    lines.push(`… et ${count(report.moreLeft, "autre laissé", "autres laissés")}.`);
  }
  return lines;
}
