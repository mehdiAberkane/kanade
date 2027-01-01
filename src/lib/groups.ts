// What a tile or a row stands for as a whole (KAN-174): an album, an artist,
// a genre, a folder. Its round button plays it without opening it, and a
// right click offers what is done to all of it (GroupMenu).
import { useContext } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { NO_ALBUM, type Album } from "./albums";
import type { PlayOrigin } from "./audio";
import { namesOf } from "./names";
import { PlayerContext } from "./player";
import { playAllDoes, playingFrom, usePlaying } from "./playing";

export interface Group {
  name: string;
  /** What is played of it comes from there (KAN-96), as from its page. */
  origin: PlayOrigin;
  /** Its tracks, in the order they play. */
  tracks: () => number[];
  /** Whose pages its menu goes to: an album's artists. */
  artists?: { label: string; name: string; track: number }[];
}

/** `make`'s answer, worked out the first time it is asked for only. */
export function lazily<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

/** An album; its menu goes to its artists, but the one of the page it is on. */
export function albumGroup(album: Album, on?: string): Group {
  const name = album.title || NO_ALBUM;
  const names = namesOf(album.artist);
  return {
    name,
    origin: { kind: "album", title: name, artist: album.artist },
    tracks: () => album.tracks.map((t) => t.track.id),
    artists: names
      .filter((artist) => artist !== on)
      .map((artist) => ({
        label: names.length > 1 ? `Aller à « ${artist} »` : "Aller à l'artiste",
        name: artist,
        track: album.tracks[0].track.id,
      })),
  };
}

/** What a group's button does, by its word. */
export const GROUP_WORDS = { play: "Lire", pause: "Pause", resume: "Reprendre" };

/**
 * What the button of a group does, as « Lire » of its page (KAN-124), and
 * the doing; null where nothing plays.
 */
export function useGroupPlay() {
  const playback = useContext(PlayerContext);
  const playing = usePlaying();
  if (!playback) return null;
  // Its tracks are only looked at while it is what plays.
  const does = (group: Group) =>
    playback.builtin && playingFrom(playing, group.origin)
      ? playAllDoes(playing, group.origin, group.tracks())
      : "play";
  return {
    does,
    play: (group: Group) => {
      if (does(group) === "play") playback.play(group.tracks(), false, group.origin);
      else playback.toggle();
    },
  };
}

/** A group's menu, asked for at a place of the window. */
export interface GroupMenuAsked {
  x: number;
  y: number;
  group: Group;
}

/** The menu's key, or Shift+F10. */
export function isMenuKey(event: KeyboardEvent): boolean {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

/** What a key asks of the group under the keyboard. */
export function groupKey(event: KeyboardEvent): "open" | "play" | "menu" | null {
  if (event.key === "Enter") return event.ctrlKey || event.metaKey ? "play" : "open";
  return isMenuKey(event) ? "menu" : null;
}

/**
 * What a button that opens something listens to besides its click: Ctrl+Enter
 * plays it, a right click or the menu's key asks for its menu there.
 */
export function thingButton(
  play: (() => void) | undefined,
  ask: (at: { x: number; y: number }) => void,
) {
  return {
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      ask({ x: event.clientX, y: event.clientY });
    },
    onKeyDown: (event: KeyboardEvent) => {
      const asked = groupKey(event);
      if (asked === null || asked === "open") return;
      event.preventDefault();
      if (asked === "play") {
        play?.();
        return;
      }
      const { left, top } = event.currentTarget.getBoundingClientRect();
      ask({ x: left + 24, y: top + 24 });
    },
  };
}

/** The same, for a button that opens `group`. */
export const groupButton = (
  group: Group,
  play: ((group: Group) => void) | undefined,
  ask: (menu: GroupMenuAsked) => void,
) =>
  thingButton(
    play &&
      (() => {
        play(group);
      }),
    (at) => {
      ask({ ...at, group });
    },
  );
