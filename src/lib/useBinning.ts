// « Mettre à la corbeille… » (KAN-94), opened from a track's menu on the
// tracks chosen: what the window asks, then the files left, if any, and the
// last sending, which the menu and the notice offer to undo.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { TrashChange } from "./duplicates";
import type { Track } from "./tracks";
import { useTrash, type Sent } from "./useTrash";

export interface Binning {
  /** Asks before these tracks' files go to the bin. */
  open: (tracks: Track[]) => void;
  /** Puts back the files of the last sending, and says it. */
  undo: () => void;
  /** The sending an undo would undo, null when there is none. */
  last: TrashChange | null;
}

export const BinningContext = createContext<Binning | null>(null);

/** The way to the bin, null outside a page of tracks. */
export function useBinning(): Binning | null {
  return useContext(BinningContext);
}

/** The tracks whose file may go: one missing already has none. */
export function withFile(tracks: Track[]): Track[] {
  return tracks.filter((t) => t.status !== "missing");
}

/** Asking, the files going, then those left and why. */
export type BinStage = { kind: "asking" } | { kind: "sending" } | { kind: "left"; sent: Sent };

export function useBin() {
  const { last, tracks: send, undo: putBack } = useTrash();
  /** The tracks the window is about, null when it is closed. */
  const [target, setTarget] = useState<Track[] | null>(null);
  const [stage, setStage] = useState<BinStage>({ kind: "asking" });

  const open = useCallback((tracks: Track[]) => {
    setStage({ kind: "asking" });
    setTarget(withFile(tracks));
  }, []);
  const undo = useCallback(() => {
    setTarget(null);
    void putBack();
  }, [putBack]);
  const binning = useMemo<Binning>(() => ({ open, undo, last }), [open, undo, last]);

  return {
    binning,
    target,
    stage,
    send: async (tracks: Track[]) => {
      setStage({ kind: "sending" });
      const sent = await send(tracks);
      if (sent.whole) setTarget(null);
      else setStage({ kind: "left", sent });
    },
    undo,
    close: () => {
      setTarget(null);
    },
  };
}
