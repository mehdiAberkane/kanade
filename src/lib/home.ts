// What the « Accueil » page offers (KAN-213), from what Kanade already has:
// the lists played last, when each track came, the listening history, the
// favourites. Pure but for the lists played last, kept in the browser's
// storage of this PC.
import { NO_ALBUM, type Album } from "./albums";
import type { PlayOrigin } from "./audio";
import type { Play } from "./listening";
import { originKey } from "./playing";
import type { Playlists } from "./playlists";
import type { Track } from "./tracks";

/** What is played again as a whole: an album, a playlist, the favourites. */
export type Recent = Extract<PlayOrigin, { kind: "album" | "playlist" | "auto" | "favorites" }>;

const RECENTS = "kanade.recents";
/** As many as are kept: some may be gone by the time they are shown. */
const KEPT = 24;

export function isRecent(origin: PlayOrigin | null): origin is Recent {
  return origin !== null && /^(?:album|playlist|auto|favorites)$/.test(origin.kind);
}

/** What was played, the last first. What the storage holds is only looked up, never trusted. */
export function recents(): Recent[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENTS) ?? "[]");
    return Array.isArray(kept)
      ? kept.filter((origin: PlayOrigin | null) => typeof origin === "object" && isRecent(origin))
      : [];
  } catch {
    return [];
  }
}

/** Something played goes first. */
export function keepRecent(origin: Recent) {
  const others = recents().filter((known) => originKey(known) !== originKey(origin));
  try {
    localStorage.setItem(RECENTS, JSON.stringify([origin, ...others].slice(0, KEPT)));
  } catch {
    // Not kept: the page offers what it did before.
  }
}

/** Something to play again: an album, or a list and its tracks. */
export type Resumed =
  { album: Album } | { list: Exclude<Recent, { kind: "album" }>; name: string; tracks: number[] };

/** The favourites that can play, as their page lists them. */
const favouritesOf = (albums: Album[]) =>
  albums.flatMap((album) => album.tracks.filter((t) => t.track.favorite).map((t) => t.track.id));

/** One of the lists played, as it is now; undefined once it is gone, or empty. */
function found(origin: Recent, albums: Album[], lists: Playlists | null): Resumed | undefined {
  if (origin.kind === "album") {
    const album = albums.find(
      (a) => (a.title || NO_ALBUM) === origin.title && a.artist === origin.artist,
    );
    return album && { album };
  }
  const list =
    origin.kind === "favorites"
      ? { name: "Favoris", tracks: favouritesOf(albums) }
      : origin.kind === "playlist"
        ? lists?.playlists.find((p) => p.id === origin.id)
        : lists?.auto.find((a) => a.kind === origin.id);
  return list && list.tracks.length > 0
    ? { list: origin, name: list.name, tracks: list.tracks }
    : undefined;
}

/** Each track's album. */
function albumOf(albums: Album[]): Map<number, Album> {
  const of = new Map<number, Album>();
  for (const album of albums) for (const { track } of album.tracks) of.set(track.id, album);
  return of;
}

/**
 * « Reprendre »: the lists played last, then the albums of the last tracks
 * listened to, for a Kanade that has kept few of them yet.
 */
export function toResume(
  kept: Recent[],
  albums: Album[],
  lists: Playlists | null,
  plays: Play[],
  most: number,
): Resumed[] {
  const resumed = kept.flatMap((origin) => found(origin, albums, lists) ?? []).slice(0, most);
  const shown = new Set(resumed.map((one) => ("album" in one ? one.album : null)));
  const of = albumOf(albums);
  for (let i = plays.length - 1; i >= 0 && resumed.length < most; i--) {
    const { id } = plays[i];
    const album = id === null ? undefined : of.get(id);
    if (!album || shown.has(album)) continue;
    shown.add(album);
    resumed.push({ album });
  }
  return resumed;
}

/** « Ajoutés récemment »: the albums whose last track came last. */
export function lastAdded(albums: Album[], most: number): Album[] {
  return [...albums].sort((a, b) => (b.addedMs ?? 0) - (a.addedMs ?? 0)).slice(0, most);
}

/** The albums listened to most among these listens, and how many times; equal, the last one first. */
export function mostPlayed(
  albums: Album[],
  plays: Play[],
  most: number,
): { album: Album; plays: number }[] {
  const of = albumOf(albums);
  const counts = new Map<Album, { plays: number; last: number }>();
  for (const { id, at } of plays) {
    const album = id === null ? undefined : of.get(id);
    if (album) counts.set(album, { plays: (counts.get(album)?.plays ?? 0) + 1, last: at });
  }
  return [...counts]
    .sort(([, a], [, b]) => b.plays - a.plays || b.last - a.last)
    .slice(0, most)
    .map(([album, count]) => ({ album, plays: count.plays }));
}

/** A number drawn from a text and a seed (FNV-1a): the same one each time. */
function drawnNumber(text: string, seed: number): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  // Mixed once more: texts that end alike would stay side by side.
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  return (hash ^ (hash >>> 12)) >>> 0;
}

/**
 * « Favoris au hasard »: albums with a favourite, drawn by `seed`. A heart
 * given or taken moves none of the others.
 */
export function drawnFavourites(
  albums: Album[],
  seed: number,
  most: number,
): { album: Album; favourites: number }[] {
  return albums
    .map((album) => ({
      album,
      favourites: album.tracks.filter((t) => t.track.favorite).length,
      drawn: drawnNumber(album.key, seed),
    }))
    .filter(({ favourites }) => favourites > 0)
    .sort((a, b) => a.drawn - b.drawn)
    .slice(0, most)
    .map(({ album, favourites }) => ({ album, favourites }));
}

/** The albums with something to play: nothing else is offered. */
export function playableAlbums(albums: Album[], offline: Set<number>): Album[] {
  const plays = ({ status, libraryId }: Track) => status === "present" && !offline.has(libraryId);
  return albums.filter((album) => album.tracks.some(({ track }) => plays(track)));
}
