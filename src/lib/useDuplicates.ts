// The duplicates (KAN-9) as the Doublons page and the Santé page use them:
// what the Rust side found, the probable ones found here, the groups the
// user said are not duplicates (kept with the health reports ignored), and
// the sending to the bin with its undo.
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { duplicateGroups, type DuplicateGroup, type Found } from "./duplicates";
import { errorText } from "./libraries";
import { whileLive } from "./live";
import { useIgnored } from "./useIgnored";
import { useTracks } from "./useTracks";
import { useTrash } from "./useTrash";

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

  const trash = useTrash(refresh);

  return {
    tracks,
    groups,
    unprinted: found?.unprinted ?? 0,
    ignored,
    toggleIgnored,
    trash,
    error: failure ?? error,
  };
}
