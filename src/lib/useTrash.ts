// Windows' recycle bin as the pages that send files to it use it: the
// Doublons page (KAN-9), the unreadable files of the Santé page (KAN-102),
// the tracks picked in a list (KAN-94). One sending at a time can be
// undone, the last, whichever page made it: the notice that says it offers
// to (KAN-176). The Rust side tells each sending and each undo
// (`libraries-changed`): the lists read it there.
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  restoreText,
  trashLines,
  type LetGo,
  type RestoreReport,
  type TrashChange,
  type TrashReport,
} from "./duplicates";
import { errorText, LIBRARY_EVENTS } from "./libraries";
import { say } from "./notices";
import type { Track } from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** The last sending said takes the place of the one before. */
const KEY = "trash";

export interface Trash {
  /** The last sending, while it can be undone. */
  last: TrashChange | null;
  /** Sends the duplicates let go; `tracks` names them in what is said. */
  letGo: (group: LetGo, tracks: Track[]) => Promise<void>;
  /** Sends a file Kanade could not read. */
  unreadable: (track: Track) => Promise<void>;
  /**
   * Sends the files of tracks picked in a list. Said only if all went: what
   * was left, and why, is the caller's to show.
   */
  tracks: (tracks: Track[]) => Promise<Sent>;
  undo: () => Promise<void>;
}

/** What a sending did, in lines. */
export interface Sent {
  lines: string[];
  /** Nothing went. */
  error: boolean;
  /** Every file went. */
  whole: boolean;
}

/** Puts back the files of the last sending, and says it. */
async function undo() {
  try {
    say({ key: KEY, text: restoreText(await invoke<RestoreReport>("duplicates_undo")) });
  } catch (e) {
    say({ key: KEY, text: errorText(e), error: true });
  }
}

function tell({ lines, error }: Sent) {
  say({
    key: KEY,
    text: lines,
    error,
    action: error ? undefined : { label: "Annuler", run: undo },
  });
}

async function send(tracks: Track[], asked: () => Promise<TrashReport>): Promise<Sent> {
  try {
    const report = await asked();
    const titles = new Map(tracks.map((t) => [t.id, t.title]));
    return {
      lines: trashLines(report, titles),
      error: report.trashed === 0,
      whole: report.refused.length === 0,
    };
  } catch (e) {
    return { lines: [errorText(e)], error: true, whole: false };
  }
}

export function useTrash(): Trash {
  const [last, setLast] = useState<TrashChange | null>(null);
  const readLast = useCallback(() => {
    invoke<TrashChange | null>("duplicates_last").then(setLast, () => {
      setLast(null);
    });
  }, []);
  useEffect(readLast, [readLast]);
  useTauriEvents(useCallback(() => [listen(LIBRARY_EVENTS.changed, readLast)], [readLast]));

  return useMemo(
    () => ({
      last,
      letGo: async (group, tracks) => {
        tell(
          await send(tracks, () => invoke<TrashReport>("duplicates_trash", { groups: [group] })),
        );
      },
      unreadable: async (track) => {
        tell(
          await send([track], () => invoke<TrashReport>("unreadable_trash", { ids: [track.id] })),
        );
      },
      tracks: async (chosen) => {
        const sent = await send(chosen, () =>
          invoke<TrashReport>("tracks_trash", { ids: chosen.map((t) => t.id) }),
        );
        if (sent.whole) tell(sent);
        return sent;
      },
      undo,
    }),
    [last],
  );
}
