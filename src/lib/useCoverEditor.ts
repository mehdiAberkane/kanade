// The cover window (KAN-33), opened from an album's page or a track's menu
// on the tracks whose cover it changes.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Track } from "./tracks";

export interface CoverEditing {
  /** Opens the cover window on these tracks; `title` names them. */
  open: (tracks: Track[], title: string) => void;
}

export const CoverEditingContext = createContext<CoverEditing | null>(null);

/** The cover window of the page, null outside a page of tracks. */
export function useCoverEditing(): CoverEditing | null {
  return useContext(CoverEditingContext);
}

export function useCoverEditor() {
  /** The tracks the window is open on, null when it is closed. */
  const [target, setTarget] = useState<{ tracks: Track[]; title: string } | null>(null);
  const editing = useMemo<CoverEditing>(
    () => ({
      open: (tracks, title) => {
        setTarget({ tracks, title });
      },
    }),
    [],
  );
  const close = useCallback(() => {
    setTarget(null);
  }, []);
  return { editing, target, close };
}
