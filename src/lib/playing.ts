// What the lists mark of the built-in player (KAN-96): the track it has,
// playing or paused, and where its queue was played from (a library, the
// favourites, a playlist, an album…). Followed once, in App; the lists read
// it from the context, drawn again only when one of these changes, not at
// each move of the volume.
import { createContext, useContext, useEffect, useState } from "react";
import { followPlayer, type PlayOrigin, type PlayerState } from "./audio";
import { ALL_MUSIC } from "./libraries";
import type { Destination } from "./navigation";
import type { Playlists } from "./playlists";

export interface Playing {
  /** The track the player has, playing or paused; null without one. */
  id: number | null;
  playing: boolean;
  /** Where its queue was played from, while it has a track. */
  origin: PlayOrigin | null;
  /** Its queue played to its end, and waits on its last track. */
  ended: boolean;
}

export const NOTHING_PLAYING: Playing = { id: null, playing: false, origin: null, ended: false };

/** What the lists mark of the player's state. */
export function playingOf(state: PlayerState): Playing {
  const id = state.current?.id ?? null;
  if (id === null) return NOTHING_PLAYING;
  return { id, playing: state.playing, origin: state.origin, ended: state.ended };
}

/** An origin as a text, equal for the same list: null for none. */
export function originKey(origin: PlayOrigin | null): string {
  if (origin === null) return "";
  switch (origin.kind) {
    case "favorites":
      return "favorites";
    case "album":
      return `album:${JSON.stringify([origin.title, origin.artist])}`;
    case "artist":
      return `artist:${origin.name}`;
    case "genre":
      return `genre:${origin.name}`;
    case "directory":
      return `directory:${origin.name}`;
    case "mix":
      return `mix:${origin.name}`;
    default:
      return `${origin.kind}:${String(origin.id)}`;
  }
}

const samePlaying = (a: Playing, b: Playing) =>
  a.id === b.id &&
  a.playing === b.playing &&
  a.ended === b.ended &&
  originKey(a.origin) === originKey(b.origin);

/** Outside App (a component tested alone): nothing plays. */
export const PlayingContext = createContext<Playing>(NOTHING_PLAYING);

export function usePlaying(): Playing {
  return useContext(PlayingContext);
}

/**
 * The player followed, for PlayingContext: a new value only when the track,
 * its playing, the queue's origin or its end changes.
 */
export function useFollowPlaying(): Playing {
  const [playing, setPlaying] = useState(NOTHING_PLAYING);
  useEffect(
    () =>
      followPlayer((state) => {
        const next = playingOf(state);
        setPlaying((last) => (samePlaying(last, next) ? last : next));
      }),
    [],
  );
  return playing;
}

/**
 * Whether the queue plays from `origin`, and how: null when not. For the
 * marks of the lists (`PlayingMark`).
 */
export function playingFrom(playing: Playing, origin: PlayOrigin): "playing" | "paused" | null {
  if (playing.origin === null || originKey(playing.origin) !== originKey(origin)) return null;
  return playing.playing ? "playing" : "paused";
}

/**
 * What « Lire » of a list does (KAN-124): pauses or resumes the player when
 * it plays from `origin` a track of `ids`, what the page shows; plays the
 * list otherwise, and again once its queue ended. The origin alone would not
 * do: two folders « CD1 » have the same, and a search keeps its page's.
 */
export function playAllDoes(
  playing: Playing,
  origin: PlayOrigin | null,
  ids: number[],
): "play" | "pause" | "resume" {
  const { id, ended } = playing;
  const how = origin && playingFrom(playing, origin);
  if (!how || ended || id === null || !ids.includes(id)) return "play";
  return how === "playing" ? "pause" : "resume";
}

/** The names the origins are said with: the libraries and the playlists, once read. */
export interface OriginNames {
  libraries: { id: number; name: string }[] | null;
  playlists: Playlists | null;
}

/**
 * « la liste « Rock » », said after « Depuis »; null when the list is not
 * known (removed since, or not read yet).
 */
export function originText(origin: PlayOrigin, names: OriginNames): string | null {
  const { libraries, playlists } = names;
  /** `what` « its name », when it is known. */
  const named = (what: string, name: string | undefined) =>
    name === undefined ? null : `${what} « ${name} »`;
  switch (origin.kind) {
    case "library":
      return origin.id === null
        ? `« ${ALL_MUSIC} »`
        : named("la bibliothèque", libraries?.find((l) => l.id === origin.id)?.name);
    case "favorites":
      return "les favoris";
    case "playlist":
      return named("la liste", playlists?.playlists.find((p) => p.id === origin.id)?.name);
    case "folder":
      return named(
        "le dossier de listes",
        playlists?.folders.find((f) => f.id === origin.id)?.name,
      );
    case "auto":
      return named("la liste", playlists?.auto.find((a) => a.kind === origin.id)?.name);
    case "album":
      return named("l'album", origin.title);
    case "artist":
      return named("l'artiste", origin.name);
    case "genre":
      return named("le genre", origin.name);
    case "directory":
      return named("le dossier", origin.name);
    case "mix":
      return named("le mix de", origin.name);
  }
}

/** Where a click on the origin goes: its page; none for an album, an artist, a genre, a folder or a mix. */
export function originPlace(origin: PlayOrigin): Destination | null {
  switch (origin.kind) {
    case "library":
      return { page: "tracks", library: origin.id };
    case "favorites":
      return { page: "favorites" };
    case "playlist":
    case "folder":
    case "auto":
      return { page: "playlists", list: origin };
    case "album":
    case "artist":
    case "genre":
    case "directory":
    case "mix":
      return null;
  }
}
