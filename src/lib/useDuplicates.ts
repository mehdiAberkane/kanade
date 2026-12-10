// The duplicates (KAN-9) as the Doublons page and the Santé page use them:
// what the Rust side found, the probable ones found here, the groups the
// user said are not duplicates (kept with the health reports ignored), and
// the sending to the bin with its undo.
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  duplicateGroups,
  type DuplicateGroup,
  type Found,
  type LetGo,
  type RestoreReport,
  type TrashChange,
  type TrashReport,
} from "./duplicates";
import { errorText } from "./libraries";
import { whileLive } from "./live";
import { useIgnored } from "./useIgnored";
import { useTracks } from "./useTracks";

export function useDuplicates() {
  const { tracks, error, refresh } = useTracks();
  const [found, setFound] = useState<Found | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // Asked again whenever the list changes: a scan, a sending to the bin.
  useEffect(() => {
    if (!tracks) return;
    // An answer for an older list, come after a newer one, is left (KAN-89).
    return whileLive(invoke<Found>("duplicates_find"), setFound, (e) => {
      setFailure(errorText(e));
    });
  }, [tracks]);

  const groups: DuplicateGroup[] | null = useMemo(
    () => (found && tracks ? duplicateGroups(found, tracks) : null),
    [found, tracks],
  );

  /** « Ce ne sont pas des doublons », or shown again; kept in the database. */
  const { ignored, toggle: toggleIgnored } = useIgnored(setFailure);

  const [last, setLast] = useState<TrashChange | null>(null);
  const readLast = useCallback(() => {
    invoke<TrashChange | null>("duplicates_last").then(setLast, () => {
      setLast(null);
    });
  }, []);
  useEffect(readLast, [readLast]);

  /** Sends the files to the bin; the list is read again after it. */
  const trash = useCallback(
    async (groups: LetGo[]): Promise<TrashReport> => {
      try {
        return await invoke<TrashReport>("duplicates_trash", { groups });
      } finally {
        readLast();
        void refresh();
      }
    },
    [readLast, refresh],
  );

  const undo = useCallback(async (): Promise<RestoreReport> => {
    try {
      return await invoke<RestoreReport>("duplicates_undo");
    } finally {
      readLast();
      void refresh();
    }
  }, [readLast, refresh]);

  return {
    tracks,
    groups,
    unprinted: found?.unprinted ?? 0,
    ignored,
    toggleIgnored,
    last,
    trash,
    undo,
    error: failure ?? error,
  };
}
