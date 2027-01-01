// Favourites and ratings (KAN-32): what the user thinks of each track, kept
// by the Rust side on the track (library/marks.rs). The lists change them
// through useMarks(), which the music's page gives so that they show at
// once; an imported file's tracks are found again here, as Ongaku does.
// The file carries the listens too (KAN-48): merged, the larger count wins.
import { createContext, useContext } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ListenCounts } from "./audio";
import { count } from "./libraries";
import { firstName } from "./names";
import { fromRow, type Track, type TrackRow } from "./tracks";
import type { Gesture } from "./undo";

/** Stars a track may have; 0 is none. */
export const MAX_RATING = 5;

export interface MarkChange {
  favorite?: boolean;
  rating?: number;
}

/** What tracks_mark takes: a field left out stays as it is. */
export function markArgs(ids: number[], change: MarkChange) {
  return { ids, favorite: change.favorite ?? null, rating: change.rating ?? null };
}

export type Marker = (ids: number[], change: MarkChange) => void;

/** Said on the window once favourites or ratings were kept, from any page (KAN-52). */
export const MARKS_CHANGED = "kanade-marks-changed";

export function announceMarks() {
  window.dispatchEvent(new Event(MARKS_CHANGED));
}

/**
 * Told by the Rust side to every window once tracks are marked, by any of
 * them (KAN-78, commands.rs: Marked): the main window sees the heart set
 * from the mini player, and the other way round.
 */
export const TRACKS_MARKED = "tracks-marked";

/** The marks set, as `tracks_mark` received them: a field left out is null. */
export interface Marked {
  ids: number[];
  favorite: boolean | null;
  rating: number | null;
}

/** What is kept of a mark before it changes: what to set again, on which tracks. */
export type MarksBefore = { ids: number[]; change: MarkChange }[];

/** What `change` replaces on these tracks; those it leaves as they are are not in it. */
export function marksBefore(tracks: Track[], { favorite, rating }: MarkChange): MarksBefore {
  const before: MarksBefore = [];
  if (favorite !== undefined) {
    const ids = tracks.filter((t) => t.favorite !== favorite).map((t) => t.id);
    if (ids.length > 0) before.push({ ids, change: { favorite: !favorite } });
  }
  if (rating !== undefined) {
    const rated = new Map<number, number[]>();
    for (const t of tracks) {
      if (t.rating !== rating) rated.set(t.rating, [...(rated.get(t.rating) ?? []), t.id]);
    }
    for (const [was, ids] of rated) before.push({ ids, change: { rating: was } });
  }
  return before;
}

/**
 * What undoes a mark (KAN-215): each track's own set again, by `send`.
 * `title` names it when there is one track only.
 */
export function markGesture(
  change: MarkChange,
  before: MarksBefore,
  title: string,
  send: (ids: number[], change: MarkChange) => Promise<unknown>,
): Gesture {
  const ids = before.flatMap((b) => b.ids);
  const one = ids.length === 1;
  const tracks = one ? `« ${title} »` : count(ids.length, "morceau", "morceaux");
  const hearts = (on: boolean) =>
    `${tracks} ${on ? "ajouté" : "retiré"}${one ? "" : "s"} ${on ? "aux" : "des"} favoris.`;
  const stars = (rating: number) =>
    one
      ? `Note de ${tracks} : ${ratingText(rating).toLowerCase()}.`
      : `Notes de ${tracks} : ${ratingText(rating).toLowerCase()}.`;
  const say = ({ favorite, rating }: MarkChange) =>
    favorite === undefined ? stars(Number(rating)) : hearts(favorite);
  return {
    kind: "marks",
    done: say(change),
    undone: before.length === 1 ? say(before[0].change) : `Notes de ${tracks} remises comme avant.`,
    undo: async () => {
      for (const was of before) await send(was.ids, was.change);
    },
    redo: () => send(ids, change),
  };
}

/** Without the music's page (a list on its own): straight to the Rust side. */
export const MarksContext = createContext<Marker>((ids, change) => {
  invoke("tracks_mark", markArgs(ids, change)).then(announceMarks, () => undefined);
});

export function useMarks(): Marker {
  return useContext(MarksContext);
}

/** One track of an exchange file, as the Rust side reads it. */
export interface Mark {
  title: string;
  artist: string;
  album: string;
  favorite: boolean;
  rating: number;
  /** Times played (KAN-48), named as Ongaku's play counts name it. */
  count: number;
  /** When it was last played, in ms since 1970; 0 if never. */
  last: number;
  /** Times passed before it counted (Kanade only). */
  skips: number;
}

/** As Ongaku compares names (searchKey): no accents, no case, trimmed. */
export function matchKey(text: string | null): string {
  return (text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/**
 * Finds a track by its title, artist and album, else by its title and
 * artist. An artist tag of several names (KAN-59) is looked for whole, then
 * by its first one, the only one some files and players say. `keep` says
 * which of two tracks alike is found: the last one, unless told.
 */
export function trackFinder(
  tracks: Track[],
  keep: (a: Track | undefined, b: Track) => Track = (_, b) => b,
): (title: string | null, artist: string | null, album: string | null) => Track | undefined {
  const whole = new Map<string, Track>();
  // Those of several names, by the first: one name alone is in `whole`.
  const first = new Map<string, Track>();
  for (const t of tracks) {
    const title = matchKey(t.title);
    const artist = matchKey(t.artist);
    const name = matchKey(firstName(t.artist));
    const album = matchKey(t.album);
    const put = (map: Map<string, Track>, who: string) => {
      for (const key of [`${title}\u0000${who}\u0000${album}`, `${title}\u0000${who}`]) {
        map.set(key, keep(map.get(key), t));
      }
    };
    put(whole, artist);
    if (name !== artist) put(first, name);
  }
  return (title, artist, album) => {
    const byAll = `${matchKey(title)}\u0000${matchKey(artist)}`;
    const byName = `${matchKey(title)}\u0000${matchKey(firstName(artist))}`;
    const look = (end: string) =>
      whole.get(byAll + end) ?? first.get(byName + end) ?? whole.get(byName + end);
    return look(`\u0000${matchKey(album)}`) ?? look("");
  };
}

export interface Found {
  /** Tracks to make favourites. */
  favorites: number[];
  /** Tracks to rate, by number of stars. */
  ratings: Map<number, number[]>;
  /** Listens to merge (KAN-48). */
  counts: ListenCounts[];
  found: number;
  missing: number;
}

/**
 * The tracks of an imported file found again, as Ongaku finds them: same
 * title, artist and album, else same title and artist. A favourite or a
 * rating is added; none is taken away. Listens go with them, for the Rust
 * side to keep the larger of each count.
 */
export function findMarks(tracks: Track[], marks: Mark[]): Found {
  const find = trackFinder(tracks.filter((t) => t.status !== "missing"));
  const result: Found = { favorites: [], ratings: new Map(), counts: [], found: 0, missing: 0 };
  for (const mark of marks) {
    const track = find(mark.title, mark.artist, mark.album);
    if (!track) {
      result.missing += 1;
      continue;
    }
    result.found += 1;
    if (mark.favorite) result.favorites.push(track.id);
    if (mark.rating > 0) {
      const rated = result.ratings.get(mark.rating);
      if (rated) rated.push(track.id);
      else result.ratings.set(mark.rating, [track.id]);
    }
    if (mark.count > 0 || mark.skips > 0) {
      result.counts.push({
        id: track.id,
        plays: mark.count,
        playedMs: mark.last > 0 ? mark.last : null,
        skips: mark.skips,
      });
    }
  }
  return result;
}

/** « 4 étoiles », « 1 étoile », « Pas de note ». */
export function ratingText(rating: number): string {
  if (rating === 0) return "Pas de note";
  return `${String(rating)} étoile${rating > 1 ? "s" : ""}`;
}

/** What marks_export says: how many tracks went in the file. */
interface Exported {
  tracks: number;
}

export function exportedText(tracks: number): string {
  if (tracks === 0) {
    return "Aucun favori, aucune note ni aucune écoute pour l'instant : le fichier est vide.";
  }
  return `${count(tracks, "morceau enregistré", "morceaux enregistrés")} dans le fichier.`;
}

export function importedText(marks: number, found: Found): string {
  if (marks === 0) return "Ce fichier ne contient aucun favori, aucune note ni aucune écoute.";
  const missing =
    found.missing > 0
      ? ` ; ${count(found.missing, "introuvable", "introuvables")} dans tes bibliothèques`
      : "";
  return `${count(found.found, "morceau retrouvé", "morceaux retrouvés")} sur ${String(marks)}${missing}.`;
}

/**
 * Exports the favourites, ratings and listens to a file the user picks;
 * what to say, or null when the dialog was closed.
 */
export async function exportMarks(): Promise<string | null> {
  const done = await invoke<Exported | null>("marks_export");
  return done && exportedText(done.tracks);
}

/**
 * Reads a file the user picks, finds its tracks in the libraries and adds
 * their favourites and ratings, and merges their listens; what to say, or
 * null when the dialog was closed.
 */
export async function importMarks(): Promise<string | null> {
  const marks = await invoke<Mark[] | null>("marks_import");
  if (!marks) return null;
  const rows = await invoke<TrackRow[]>("tracks_list");
  const found = findMarks(rows.map(fromRow), marks);
  if (found.favorites.length > 0) {
    await invoke("tracks_mark", markArgs(found.favorites, { favorite: true }));
    announceMarks();
  }
  for (const [rating, ids] of found.ratings) {
    await invoke("tracks_mark", markArgs(ids, { rating }));
  }
  if (found.counts.length > 0) {
    await invoke("tracks_merge_counts", { counts: found.counts });
  }
  return importedText(marks.length, found);
}
