// Sending music to a folder (KAN-34): a USB key, an SD card, a synced
// folder. The folder is chosen in a dialog of the Rust side, which keeps it;
// the files are named by a tidying template (KAN-29), and the playlists go
// along as M3U8 files at the folder's root.
import { formatNumber } from "./libraries";
import { formatSize } from "./tracks";
import { told } from "./windowsError";

/** What to send: tracks, and playlists with their tracks. */
export interface SendRequest {
  ids: number[];
  playlists: number[];
  template: string;
}

export type ItemState = "copy" | "there" | "taken" | "twice" | "gone" | "online";

interface SendItem {
  id: number;
  /** Its place in the folder. */
  to: string;
  size: number;
  state: ItemState;
}

export interface SendPreview {
  items: SendItem[];
  copyFiles: number;
  copyBytes: number;
  there: number;
  free: number | null;
  playlists: string[];
  /** The `.lrc` files going along with their track (KAN-37). */
  lyrics: number;
}

export interface SendTarget {
  folder: string;
  free: number | null;
}

export interface SendState {
  template: string;
  templates: string[];
}

type Failure =
  | { code: "taken" | "twice" | "gone" | "online" | "too_big" }
  /** Its own file could not be read: refused, held by another program (KAN-88). */
  | { code: "unreadable" | "failed"; message: string };

export interface SendReport {
  copied: number;
  copiedBytes: number;
  there: number;
  left: { id: number; failure: Failure }[];
  playlists: string[];
  playlistsTaken: string[];
  /** The `.lrc` files copied with their track (KAN-37). */
  lyrics: number;
  /** The `.lrc` files left: another file has their name, or the copy failed. */
  lyricsLeft: number;
  stopped: "unplugged" | "full" | "protected" | null;
  cancelled: boolean;
}

export interface SendProgress {
  done: number;
  total: number;
}

export const SEND_EVENTS = { progress: "send-progress" } as const;

const files = (n: number) => (n > 1 ? `${formatNumber(n)} fichiers` : `${String(n)} fichier`);
const lyricsFiles = (n: number) => `${files(n)} de paroles (.lrc)`;

/** « 12 fichiers à copier (240 Mo), 3 déjà là. », and the lyrics going along. */
export function previewLine(preview: SendPreview): string {
  const parts = [
    preview.copyFiles === 0
      ? "Rien à copier"
      : `${files(preview.copyFiles)} à copier (${formatSize(preview.copyBytes)})`,
  ];
  if (preview.there > 0) parts.push(`${formatNumber(preview.there)} déjà là`);
  const left = preview.items.length - preview.copyFiles - preview.there;
  if (left > 0) parts.push(`${formatNumber(left)} ${left > 1 ? "laissés" : "laissé"}`);
  const lyrics = preview.lyrics > 0 ? ` Avec leurs paroles : ${lyricsFiles(preview.lyrics)}.` : "";
  return `${parts.join(", ")}.${lyrics}`;
}

/** The free space, and whether the copy fits; null when Windows does not tell it. */
export function spaceLine(preview: SendPreview): { text: string; short: boolean } | null {
  if (preview.free === null) return null;
  const short = preview.copyBytes > preview.free;
  return {
    text: short
      ? `Pas assez de place : ${formatSize(preview.free)} libres pour ${formatSize(preview.copyBytes)}.`
      : `${formatSize(preview.free)} libres.`,
    short,
  };
}

const STATES: Record<Exclude<ItemState, "copy" | "there">, string> = {
  taken: "un autre fichier porte déjà ce nom",
  twice: "un autre morceau envoyé prend le même nom",
  gone: "introuvable ou illisible",
  online: "seulement sur OneDrive",
};

/** Why an item of the preview stays where it is; null when it goes or is there. */
export function itemReason(state: ItemState): string | null {
  return state === "copy" || state === "there" ? null : STATES[state];
}

const FAILURES: Record<Failure["code"], string> = {
  ...STATES,
  too_big: "trop gros pour ce disque (FAT32 : 4 Go par fichier)",
  unreadable: "son fichier n'a pas pu être lu",
  failed: "la copie a échoué",
};

const STOPS: Record<NonNullable<SendReport["stopped"]>, string> = {
  unplugged: "Le dossier n'est plus là (clé débranchée ?) : l'envoi s'est arrêté.",
  full: "Le disque est plein : l'envoi s'est arrêté.",
  protected:
    "Windows refuse d'écrire dans ce dossier (protégé en écriture ?) : l'envoi s'est arrêté.",
};

/** What a sending did, line by line; `titles` names the tracks. */
export function reportLines(report: SendReport, titles: Map<number, string>): string[] {
  const lines: string[] = [];
  if (report.stopped) lines.push(STOPS[report.stopped]);
  if (report.cancelled) lines.push("Envoi arrêté : la suite se fera au prochain envoi.");
  const size = formatSize(report.copiedBytes);
  lines.push(
    report.copied === 0
      ? "Aucun fichier copié."
      : report.copied > 1
        ? `${files(report.copied)} copiés (${size}).`
        : `1 fichier copié (${size}).`,
  );
  if (report.there > 1) lines.push(`${files(report.there)} déjà là, laissés tels quels.`);
  else if (report.there === 1) lines.push("1 fichier déjà là, laissé tel quel.");
  if (report.lyrics > 0) {
    lines.push(
      report.lyrics > 1
        ? `${lyricsFiles(report.lyrics)} copiés avec leurs morceaux.`
        : "1 fichier de paroles (.lrc) copié avec son morceau.",
    );
  }
  if (report.lyricsLeft > 0) {
    lines.push(
      report.lyricsLeft > 1
        ? `${lyricsFiles(report.lyricsLeft)} laissés : un autre fichier porte déjà leur nom, ou la copie a échoué. Leurs morceaux sont envoyés.`
        : "1 fichier de paroles (.lrc) laissé : un autre fichier porte déjà son nom, ou la copie a échoué. Son morceau est envoyé.",
    );
  }
  for (const name of report.playlists) lines.push(`Liste « ${name} » écrite.`);
  for (const name of report.playlistsTaken) {
    lines.push(`Liste « ${name} » laissée : un autre fichier porte ce nom.`);
  }
  for (const { id, failure } of report.left) {
    const why =
      failure.code === "failed" || failure.code === "unreadable"
        ? `${FAILURES[failure.code]} (${told(failure.message)})`
        : FAILURES[failure.code];
    lines.push(`« ${titles.get(id) ?? `n° ${String(id)}`} » laissé : ${why}.`);
  }
  return lines;
}
