// The lyrics panel (KAN-37), the same on every page: opened from the
// player's bar, where it follows the track playing, or from a track's menu,
// for that track.
import { createContext, useCallback, useContext, useMemo, useState } from "react";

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
}

export function useLyricsState(): LyricsApi {
  const [target, setTarget] = useState<LyricsTarget | null>(null);
  const close = useCallback(() => {
    setTarget(null);
  }, []);
  return useMemo(() => ({ target, open: setTarget, close }), [target, close]);
}

export const LyricsContext = createContext<LyricsApi | null>(null);

/** The panel's api; null outside the app (a page tested alone). */
export function useLyrics(): LyricsApi | null {
  return useContext(LyricsContext);
}
