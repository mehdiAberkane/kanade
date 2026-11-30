// « Envoyer vers un dossier… » (KAN-34), opened from a track's menu, an
// album's or an artist's page, or a playlist, on what it sends.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { Track } from "./tracks";

export interface SendTarget {
  /** The tracks sent; a playlist's come with it. */
  tracks: Track[];
  playlists: number[];
  /** What is sent, for the window's title. */
  title: string;
}

export interface Sending {
  open: (target: SendTarget) => void;
}

export const SendingContext = createContext<Sending | null>(null);

/** The window to send music, null outside a page of tracks. */
export function useSending(): Sending | null {
  return useContext(SendingContext);
}

export function useSender() {
  const [target, setTarget] = useState<SendTarget | null>(null);
  const sending = useMemo<Sending>(() => ({ open: setTarget }), []);
  const close = useCallback(() => {
    setTarget(null);
  }, []);
  return { sending, target, close };
}
