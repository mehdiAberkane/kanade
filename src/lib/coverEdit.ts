// The covers of an album as the cover window shows and changes them
// (KAN-33): every picture of its tracks' tags and their folder's image,
// read by the Rust side (album_covers.rs), and what a change did.
import { count, formatNumber, type LibraryError } from "./libraries";
import type { TagReport } from "./tags";
import { formatSize } from "./tracks";

export type PictureKind = "front" | "back" | "leaflet" | "media" | "artist" | "other";

export interface PictureInfo {
  /** A print of its bytes: the same picture in several tracks is one. */
  key: string;
  kind: PictureKind;
  mime: string | null;
  width: number | null;
  height: number | null;
  bytes: number;
  /** The tracks that hold it. */
  tracks: number;
  /** Taken for a front cover in one track at least. */
  front: boolean;
}

interface FolderInfo {
  name: string;
  width: number | null;
  height: number | null;
  bytes: number;
}

export interface AlbumPictures {
  /** The tracks asked about. */
  tracks: number;
  /** Those whose file was read. */
  read: number;
  /** Read, and without a front cover. */
  without: number;
  pictures: PictureInfo[];
  folder: FolderInfo | null;
}

/** The key of the folder's image among the pictures. */
export const FOLDER_KEY = "folder";

/**
 * Where a cover comes from: a file picked, the image dropped or pasted, a
 * picture of the tracks, or the image of Cover Art Archive picked last.
 */
export type CoverSource =
  | { kind: "file" }
  | { kind: "staged" }
  | { kind: "picture"; key: string }
  | { kind: "online"; release: string; image: string };

/** An image Cover Art Archive has of an edition (KAN-69): the front cover first. */
export interface OnlineImage {
  /** Cover Art Archive's identifier. */
  id: string;
  kind: PictureKind;
  /** What it shows, as its sender wrote it: « Digipak », « page 3 ». */
  comment: string | null;
}

/** The image picked, downloaded: the version a cover is made of. */
export interface PickedImage {
  width: number | null;
  height: number | null;
  bytes: number;
}

/** The change of covers an undo would undo. */
export interface CoverChange {
  doneMs: number;
  files: number;
}

/** What an extraction did, folder by folder (their names). */
export interface ExtractReport {
  written: string[];
  kept: string[];
  without: string[];
}

export const COVER_EVENTS = {
  progress: "covers-progress",
  /** An image dropped on the window, made into the cover to use. */
  dropped: "cover-dropped",
} as const;

export interface CoverDropped {
  error: LibraryError | null;
}

/**
 * Whether a cover window is open: an image dropped on Kanade goes to it,
 * and the drop zone (DropZone.tsx) says so.
 */
export const coverDrop = { open: false };

const KINDS: Record<PictureKind, string> = {
  front: "Pochette",
  back: "Dos",
  leaflet: "Livret",
  media: "Disque",
  artist: "Artiste",
  other: "Autre image",
};

export function kindText(kind: PictureKind): string {
  return KINDS[kind];
}

/** « Livret · page 3 ». */
export function onlineImageText(image: OnlineImage): string {
  return image.comment ? `${kindText(image.kind)} · ${image.comment}` : kindText(image.kind);
}

const MIMES: Record<string, string> = {
  "image/jpeg": "JPEG",
  "image/jpg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "image/gif": "GIF",
  "image/bmp": "BMP",
};

/** « 1 200 × 1 200 px · 245,1 Ko · JPEG ». */
export function pictureLine(picture: {
  width: number | null;
  height: number | null;
  bytes: number;
  mime?: string | null;
}): string {
  const parts: string[] = [];
  if (picture.width !== null && picture.height !== null) {
    parts.push(`${formatNumber(picture.width)} × ${formatNumber(picture.height)} px`);
  }
  parts.push(formatSize(picture.bytes));
  const mime = picture.mime ?? null;
  if (mime !== null) parts.push(MIMES[mime.toLowerCase()] ?? mime);
  return parts.join(" · ");
}

/** « dans les 12 pistes », « dans 3 pistes sur 12 », « dans la piste ». */
export function tracksText(picture: PictureInfo, read: number): string {
  if (picture.tracks === read) {
    return read > 1 ? `dans les ${formatNumber(read)} pistes` : "dans la piste";
  }
  return `dans ${count(picture.tracks, "piste", "pistes")} sur ${formatNumber(read)}`;
}

/** What the album's covers are, in a sentence or three. */
export function summaryText(found: AlbumPictures): string {
  if (found.read === 0) {
    return "Aucun fichier n'a pu être lu : introuvables, ou seulement sur OneDrive.";
  }
  const fronts = found.pictures.filter((p) => p.front).length;
  const parts: string[] = [];
  if (fronts === 0) parts.push("Aucune piste n'a de pochette.");
  else if (fronts > 1) {
    parts.push(
      `Les pistes n'ont pas toutes la même pochette : ${formatNumber(fronts)} différentes.`,
    );
  } else if (found.without === 0) {
    parts.push(
      found.read > 1 ? "Toutes les pistes ont la même pochette." : "La piste a sa pochette.",
    );
  }
  if (fronts > 0 && found.without > 0) {
    parts.push(`${count(found.without, "piste n'a", "pistes n'ont")} pas de pochette.`);
  }
  const unread = found.tracks - found.read;
  if (unread > 0) {
    parts.push(
      `${count(unread, "fichier n'a", "fichiers n'ont")} pas pu être lu${unread > 1 ? "s" : ""}.`,
    );
  }
  return parts.join(" ");
}

/** The report's title: what came of the change of covers. */
export function coverReportTitle(report: TagReport, undo: boolean): string {
  if (report.written > 0) return undo ? "Pochettes rétablies" : "Pochette enregistrée";
  if (report.refused.length + report.moreRefused > 0) {
    return undo ? "Rien n'a été rétabli" : "Aucun fichier modifié";
  }
  return report.cancelled ? "Arrêté" : "Rien à modifier";
}

/** « « Kind of Blue », « CD2 » ». */
function names(folders: string[]): string {
  return folders.map((name) => `« ${name} »`).join(", ");
}

/** What an extraction did, one line for each outcome. */
export function extractLines(report: ExtractReport): string[] {
  const lines: string[] = [];
  if (report.written.length > 0) {
    lines.push(`cover.jpg écrit dans ${names(report.written)}.`);
  }
  if (report.kept.length > 0) {
    lines.push(
      `${names(report.kept)} ${report.kept.length > 1 ? "ont" : "a"} déjà un cover.jpg : laissé tel quel.`,
    );
  }
  if (report.without.length > 0) {
    lines.push(`Aucune pochette dans les pistes de ${names(report.without)}.`);
  }
  return lines;
}
