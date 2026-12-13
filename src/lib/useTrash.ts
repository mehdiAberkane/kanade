// Windows' recycle bin as the pages that send files to it use it: the
// Doublons page (KAN-9), the unreadable files of the Santé page (KAN-102),
// the tracks picked in a list (KAN-94). One sending at a time can be
// undone, the last, whichever page made it. The Rust side tells each
// sending and each undo (`libraries-changed`): the lists read it there.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  restoreText,
  trashLines,
  type LetGo,
  type RestoreReport,
  type TrashChange,
  type TrashReport,
} from "./duplicates";
import { errorText } from "./libraries";
import type { Track } from "./tracks";

/** What the page says of the last gesture. */
interface Notice {
  lines: string[];
  error: boolean;
}

export interface Trash {
  /** The last sending, while it can be undone. */
  last: TrashChange | null;
  notice: Notice | null;
  setNotice: (notice: Notice | null) => void;
  /** Sends the duplicates let go; `tracks` names them in the report. */
  letGo: (group: LetGo, tracks: Track[]) => Promise<void>;
  /** Sends a file Kanade could not read. */
  unreadable: (track: Track) => Promise<void>;
  /** Sends the files of tracks picked in a list. */
  tracks: (tracks: Track[]) => Promise<void>;
  undo: () => Promise<void>;
}

export function useTrash(): Trash {
  const [last, setLast] = useState<TrashChange | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const readLast = useCallback(() => {
    invoke<TrashChange | null>("duplicates_last").then(setLast, () => {
      setLast(null);
    });
  }, []);
  useEffect(readLast, [readLast]);

  const run = useCallback(
    async (work: () => Promise<Notice>) => {
      setNotice(null);
      try {
        setNotice(await work());
      } catch (e) {
        setNotice({ lines: [errorText(e)], error: true });
      } finally {
        readLast();
      }
    },
    [readLast],
  );

  const send = useCallback(
    (tracks: Track[], asked: () => Promise<TrashReport>) =>
      run(async () => {
        const report = await asked();
        const titles = new Map(tracks.map((t) => [t.id, t.title]));
        return { lines: trashLines(report, titles), error: report.trashed === 0 };
      }),
    [run],
  );
  const letGo = useCallback(
    (group: LetGo, tracks: Track[]) =>
      send(tracks, () => invoke<TrashReport>("duplicates_trash", { groups: [group] })),
    [send],
  );
  const unreadable = useCallback(
    (track: Track) =>
      send([track], () => invoke<TrashReport>("unreadable_trash", { ids: [track.id] })),
    [send],
  );
  const tracks = useCallback(
    (chosen: Track[]) =>
      send(chosen, () => invoke<TrashReport>("tracks_trash", { ids: chosen.map((t) => t.id) })),
    [send],
  );
  const undo = useCallback(
    () =>
      run(async () => ({
        lines: [restoreText(await invoke<RestoreReport>("duplicates_undo"))],
        error: false,
      })),
    [run],
  );

  return { last, notice, setNotice, letGo, unreadable, tracks, undo };
}
