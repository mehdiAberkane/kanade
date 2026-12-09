import type { ReactNode } from "react";
import { TracksContext, useTrackStore } from "../lib/useTracks";

/** The window's tracks, held once for every page (KAN-86). */
export function TracksProvider({ children }: { children: ReactNode }) {
  const store = useTrackStore();
  return <TracksContext.Provider value={store}>{children}</TracksContext.Provider>;
}
