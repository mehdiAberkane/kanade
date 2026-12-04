// The fake files Windows hands to Kanade (KAN-74), for the browser preview
// and the component tests. Every batch holds two tracks of the first
// library, a file out of every library (played in passing, below zero) and
// an Opus the built-in player does not read. `?handed=opened`: such files
// opened from the Explorer at launch.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { HANDED_EVENTS, type HandedTracks, type Opened, type Played } from "../lib/handed";
import type { DropReport, Library, LibraryError } from "../lib/libraries";
import type { Outcome } from "../lib/player";
import type { TrackRow } from "../lib/tracks";

/** Answer of `handle` for a command that is not about handed files. */
export const NOT_MINE = Symbol("not a handed command");

/** `?handed=opened`: files opened from the Explorer at launch. */
export function openedAtLaunch(search: string): boolean {
  return new URLSearchParams(search).get("handed") === "opened";
}

/** The file of each batch played in passing, and its title. */
export const PASSING = { id: -1, title: "Démo du salon" };
/** The file of each batch the built-in player does not read. */
export const UNREAD = "Session live";

interface Needs {
  /** The tracks of the first library, as listed. */
  tracks: () => TrackRow[];
  /** A track played in passing, made known to the other fakes. */
  pass: (row: TrackRow) => void;
  /** The fake player plays these instead of its queue. */
  play: (ids: number[]) => void;
  /** A folder dropped elsewhere: the next one the picker would give. */
  addLibrary: () => Promise<Library>;
  openedAtLaunch: boolean;
}

export function createMockHanded(needs: Needs) {
  let launching = needs.openedAtLaunch;
  let unseen: Opened | null = null;
  /** The batch of the next files chosen in the picker (KAN-75). */
  let picked = 100;

  /** The tracks of the library in batch `batch`: two, a little further each time. */
  function ofLibrary(batch: number): TrackRow[] {
    const rows = needs.tracks().filter((row) => row[2] === 0);
    if (rows.length === 0) return [];
    const at = (batch * 2) % Math.max(1, rows.length - 1);
    return rows.slice(at, at + 2);
  }

  /** The file out of every library, read as the Rust side reads it. */
  function passing(): TrackRow | null {
    const like = needs.tracks()[0] as TrackRow | undefined;
    if (!like) return null;
    const row: TrackRow = [...like];
    row[0] = PASSING.id;
    row[1] = 0;
    row[4] = String.raw`C:\Users\you\Downloads\Démo du salon.flac`;
    row[5] = PASSING.title;
    row[6] = "Les Voisins";
    row[7] = null;
    row[8] = null;
    row[21] = false;
    row[22] = 0;
    needs.pass(row);
    return row;
  }

  function play(batch: number): Played {
    const rows = ofLibrary(batch);
    const extra = passing();
    const ids = [...(extra ? [extra[0]] : []), ...rows.map((row) => row[0])];
    if (ids.length > 0) needs.play(ids);
    return {
      played: ids.length,
      passing: extra ? 1 : 0,
      unread: 1,
      firstUnread: UNREAD,
      ignored: 0,
      added: false,
    };
  }

  async function libraries(): Promise<DropReport> {
    try {
      return { added: [await needs.addLibrary()], refused: [] };
    } catch (error) {
      const path = String.raw`D:\Musique déposée`;
      return { added: [], refused: [{ path, error: error as LibraryError }] };
    }
  }

  /**
   * Files opened at launch play before the window asks anything, as on the
   * Rust side: at the first command.
   */
  function launch() {
    if (!launching) return;
    launching = false;
    unseen = { batch: 1, ...play(1) };
  }

  const batchOf = (args?: InvokeArgs) => (args as { batch: number }).batch;

  return {
    handle(cmd: string, args?: InvokeArgs): unknown {
      launch();
      switch (cmd) {
        case "handed_play":
          return play(batchOf(args));
        case "handed_tracks": {
          const found: HandedTracks = {
            ids: ofLibrary(batchOf(args)).map((row) => row[0]),
            outside: 2,
            ignored: 0,
          };
          return found;
        }
        case "handed_libraries":
          return libraries();
        case "handed_open_windows": {
          const outcome: Outcome = {
            launched: true,
            player: "",
            online: 0,
            playlist: false,
            onlyFirst: false,
            fellBack: false,
          };
          return outcome;
        }
        case "files_open": {
          // The picker gives the files of a batch, played at once and told
          // as files opened from the Explorer.
          picked += 1;
          const opened: Opened = { batch: picked, ...play(picked) };
          void emit(HANDED_EVENTS.opened, opened);
          return true;
        }
        case "handed_unseen": {
          const opened = unseen;
          unseen = null;
          return opened;
        }
        default:
          return NOT_MINE;
      }
    },
  };
}
