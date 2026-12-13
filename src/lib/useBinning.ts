// « Mettre à la corbeille… » (KAN-94), opened from a track's menu on the
// tracks chosen: what the window asks, then what Windows' recycle bin took,
// and the last sending, which the menu offers to undo.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { TrashChange } from "./duplicates";
import type { Track } from "./tracks";
import { useTrash } from "./useTrash";

export interface Binning {
  /** Asks before these tracks' files go to the bin. */
  open: (tracks: Track[]) => void;
  /** Puts back the files of the last sending; its report shows in the window. */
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

/** Asking, the files going (or coming back), then what it did. */
export type BinStage = "asking" | "sending" | "undoing" | "done";

export function useBin() {
  const trash = useTrash();
  const { last, tracks: send, undo: putBack } = trash;
  /** The tracks the window is about, null when it is closed. */
  const [target, setTarget] = useState<Track[] | null>(null);
  const [stage, setStage] = useState<BinStage>("asking");

  const open = useCallback((tracks: Track[]) => {
    setStage("asking");
    setTarget(withFile(tracks));
  }, []);
  const undo = useCallback(() => {
    setStage("undoing");
    setTarget([]);
    void putBack().then(() => {
      setStage("done");
    });
  }, [putBack]);
  const binning = useMemo<Binning>(() => ({ open, undo, last }), [open, undo, last]);

  return {
    binning,
    target,
    stage,
    notice: trash.notice,
    /** Whether the window's own sending can be undone. */
    last,
    send: (tracks: Track[]) => {
      setStage("sending");
      void send(tracks).then(() => {
        setStage("done");
      });
    },
    undo,
    close: () => {
      setTarget(null);
    },
  };
}
