// The lyrics panel (KAN-37), the same on every page: opened from the
// player's bar, where it follows the track playing, or from a track's menu,
// for that track.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createDraftStore, typedSomething, type DraftStore } from "./lyricsEdit";

/** The track whose lyrics are shown, as the list or the queue knows it. */
export interface LyricsTrack {
  id: number;
  title: string;
  artist: string | null;
}

/** The track playing, whichever it is; or one track. */
export type LyricsTarget = { follow: true } | { follow: false; track: LyricsTrack };

export interface LyricsApi {
  target: LyricsTarget | null;
  open: (target: LyricsTarget) => void;
  close: () => void;
  /** The lyrics being written (KAN-64): what is typed outlives the panel. */
  draft: DraftStore;
}

export function useLyricsState(): LyricsApi {
  const [target, setTarget] = useState<LyricsTarget | null>(null);
  const [draft] = useState(createDraftStore);
  // The panel leaves an editor where nothing was typed; otherwise it shows
  // it again, whatever track it is opened on.
  const show = useCallback(
    (next: LyricsTarget | null) => {
      const writing = draft.get();
      if (writing && !typedSomething(writing)) draft.set(null);
      setTarget(next);
    },
    [draft],
  );
  const close = useCallback(() => {
    show(null);
  }, [show]);
  return useMemo(() => ({ target, open: show, close, draft }), [target, show, close, draft]);
}

export const LyricsContext = createContext<LyricsApi | null>(null);

/** The panel's api; null outside the app (a page tested alone). */
export function useLyrics(): LyricsApi | null {
  return useContext(LyricsContext);
}
