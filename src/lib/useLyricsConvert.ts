// « Convertir les paroles… » (KAN-64), opened from a track's menu, an
// album's page, an artist's, a genre's or a folder's, on their tracks.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Track } from "./tracks";

export interface ConvertTarget {
  tracks: Track[];
  /** What is converted, for the window's title. */
  title: string;
}

export interface LyricsConverting {
  open: (target: ConvertTarget) => void;
}

export const LyricsConvertingContext = createContext<LyricsConverting | null>(null);

/**
 * The window that converts the lyrics of `tracks`; null outside a page of
 * tracks, or when none has lyrics anywhere: nothing to convert.
 */
export function useLyricsConverting(tracks: Track[]): LyricsConverting | null {
  const converting = useContext(LyricsConvertingContext);
  return tracks.some((t) => t.lyrics !== 0) ? converting : null;
}

export function useLyricsConverter() {
  const [target, setTarget] = useState<ConvertTarget | null>(null);
  const converting = useMemo<LyricsConverting>(() => ({ open: setTarget }), []);
  const close = useCallback(() => {
    setTarget(null);
  }, []);
  return { converting, target, close };
}
