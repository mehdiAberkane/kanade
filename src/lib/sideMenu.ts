// What a line of the left column stands for (KAN-185): a library, all the
// music, a playlist, a group of them, an automatic playlist. Each is played
// and changed from there, the page open left as it is (SideMenus.tsx).
import { createContext, useContext } from "react";
import type { PlayOrigin } from "./audio";
import { ALL_MUSIC, type LibraryView } from "./libraries";
import { playlistTracks, type Playlist, type PlaylistFolder } from "./playlists";
import type { AutoList } from "./rules";
import type { Track } from "./tracks";
import { libraryOrder, trackIndex } from "./useTracks";

export type SideThing =
  /** null: all the music. */
  | { kind: "library"; library: LibraryView | null }
  | { kind: "playlist"; playlist: Playlist }
  | { kind: "folder"; folder: PlaylistFolder; playlists: Playlist[] }
  | { kind: "auto"; list: AutoList };

/** Its menu, asked for at a place of the window. */
export interface SideMenuAsked {
  x: number;
  y: number;
  thing: SideThing;
  /** « Renommer… »: its line asks the name; none for what keeps its own. */
  onRename?: () => void;
}

interface SideMenuApi {
  ask: (asked: SideMenuAsked) => void;
  /** Plays it from its start, or goes on with it; `pauses`: what plays it is paused. */
  play: (thing: SideThing, pauses: boolean) => void;
}

export const SideMenuContext = createContext<SideMenuApi | null>(null);

/** App gives it, over every column. */
export const useSideMenu = (): SideMenuApi => useContext(SideMenuContext) as SideMenuApi;

/** What it is called, and where what is played of it comes from (KAN-96). */
export function sideOrigin(thing: SideThing): { name: string; origin: PlayOrigin } {
  switch (thing.kind) {
    case "library":
      return {
        name: thing.library?.name ?? ALL_MUSIC,
        origin: { kind: "library", id: thing.library?.id ?? null },
      };
    case "playlist":
      return {
        name: thing.playlist.name,
        origin: { kind: "playlist", id: thing.playlist.id },
      };
    case "folder":
      return { name: thing.folder.name, origin: { kind: "folder", id: thing.folder.id } };
    case "auto":
      return { name: thing.list.name, origin: { kind: "auto", id: thing.list.kind } };
  }
}

/** The playlists it is made of. */
function listsOf(thing: Exclude<SideThing, { kind: "library" }>): { tracks: number[] }[] {
  switch (thing.kind) {
    case "playlist":
      return [thing.playlist];
    case "folder":
      return thing.playlists;
    case "auto":
      return [thing.list];
  }
}

/** Whether it holds nothing to play. */
export function isEmpty(thing: SideThing): boolean {
  if (thing.kind === "library") return thing.library?.tracks === 0;
  return listsOf(thing).every((list) => list.tracks.length === 0);
}

/** What it plays, in the order of its page; a group, its playlists one after the other. */
export async function sideTracks(thing: SideThing, tracks: Track[]): Promise<number[]> {
  if (thing.kind === "library") return libraryOrder(thing.library, tracks);
  const index = trackIndex(tracks);
  const held = listsOf(thing).flatMap((list) =>
    playlistTracks(list, index).tracks.map((t) => t.id),
  );
  return [...new Set(held)];
}
