// The history of the changes of tags (KAN-54), as the Rust side keeps it
// (tag_journal.rs): the last changes, each with the tag items it wrote, and
// the files of one with their values before and after, in words.

import { count } from "./libraries";

/** A tag item the journal names (tag_write::Key). */
export type TagKey =
  | "title"
  | "artist"
  | "albumArtist"
  | "album"
  | "track"
  | "disc"
  | "date"
  | "year"
  | "genre"
  | "replayGainTrackGain"
  | "replayGainTrackPeak"
  | "replayGainAlbumGain"
  | "replayGainAlbumPeak"
  | "rating"
  | "trackTotal"
  | "discTotal"
  | "musicBrainzRecording"
  | "musicBrainzTrack"
  | "musicBrainzRelease"
  | "musicBrainzReleaseGroup"
  | "musicBrainzArtist"
  | "musicBrainzReleaseArtist"
  | "lyrics";

/** A change of tags, the last one first. */
export interface PastChange {
  id: number;
  doneMs: number;
  /** When it was undone; null while it can be. */
  undoneMs: number | null;
  /** Files it wrote, still in the index. */
  files: number;
  keys: TagKey[];
}

/** Items and their values; an empty list for none. */
export type TagItems = Partial<Record<TagKey, string[]>>;

/** A file a change wrote. */
export interface PastEdit {
  id: number;
  /** The file's name, without its folder. */
  name: string;
  /** Shown only, never sent back. */
  path: string;
  before: TagItems;
  after: TagItems;
}

/** A page of the files of a change, and how many it wrote. */
export interface PastFiles {
  files: PastEdit[];
  total: number;
}

/** The files the Rust side sends at once (tag_journal::FILES_PAGE). */
export const FILES_PAGE = 100;

/** Each item, in the Rust side's order, with its name. */
const KEYS: [TagKey, string][] = [
  ["title", "Titre"],
  ["artist", "Artiste"],
  ["albumArtist", "Artiste de l'album"],
  ["album", "Album"],
  ["track", "N° de piste"],
  ["disc", "N° de disque"],
  ["date", "Date"],
  ["year", "Année"],
  ["genre", "Genre"],
  ["replayGainTrackGain", "ReplayGain du morceau"],
  ["replayGainTrackPeak", "Crête du morceau"],
  ["replayGainAlbumGain", "ReplayGain de l'album"],
  ["replayGainAlbumPeak", "Crête de l'album"],
  ["rating", "Note"],
  ["trackTotal", "Nombre de pistes"],
  ["discTotal", "Nombre de disques"],
  ["musicBrainzRecording", "MusicBrainz : enregistrement"],
  ["musicBrainzTrack", "MusicBrainz : piste"],
  ["musicBrainzRelease", "MusicBrainz : édition"],
  ["musicBrainzReleaseGroup", "MusicBrainz : groupe d'éditions"],
  ["musicBrainzArtist", "MusicBrainz : artiste"],
  ["musicBrainzReleaseArtist", "MusicBrainz : artiste de l'édition"],
  ["lyrics", "Paroles"],
];

const LABELS = new Map(KEYS);

const isReplayGain = (key: TagKey) => key.startsWith("replayGain");
const isMusicBrainz = (key: TagKey) => key.startsWith("musicBrainz");

/** The item's name in a change's summary: the year's two items are one. */
function shortLabel(key: TagKey): string {
  if (key === "date") return "Année";
  if (isReplayGain(key)) return "ReplayGain";
  if (isMusicBrainz(key)) return "identifiants MusicBrainz";
  return LABELS.get(key) as string;
}

/** What made a change, from the items it wrote. */
export function changeKind(keys: TagKey[]): string {
  if (keys.length > 0 && keys.every((key) => key === "rating")) {
    return "Notes écrites dans les fichiers";
  }
  if (keys.length > 0 && keys.every(isReplayGain)) return "Volume analysé (ReplayGain)";
  if (keys.length > 0 && keys.every((key) => key === "lyrics")) {
    return "Paroles enregistrées dans les tags";
  }
  if (keys.some(isMusicBrainz)) return "Tags trouvés sur MusicBrainz";
  return "Tags modifiés";
}

/** « Titre, N° de piste »: the items a change wrote, each name once. */
export function keysText(keys: TagKey[]): string {
  return [...new Set(keys.map(shortLabel))].join(", ");
}

/** An item of a file, before and after: "" for none. */
export interface EditLine {
  key: TagKey;
  label: string;
  before: string;
  after: string;
}

function valueText(key: TagKey, values: string[] | undefined): string {
  const text = (values ?? []).join(" ; ");
  // Their length only: the Rust side does not send them whole (KAN-64).
  if (key === "lyrics" && text !== "") return count(Number(text), "caractère", "caractères");
  if (key !== "rating" || text === "") return text;
  return text === "1" ? "1 étoile" : `${text} étoiles`;
}

/** The items a file had changed, in the Rust side's order. */
export function editLines(edit: PastEdit): EditLine[] {
  return KEYS.filter(([key]) => key in edit.before || key in edit.after).map(([key, label]) => ({
    key,
    label,
    before: valueText(key, edit.before[key]),
    after: valueText(key, edit.after[key]),
  }));
}
