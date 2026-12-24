// The appearance as the components read it (KAN-44): given by
// AppearanceProvider, which loads, applies and saves it. Without the
// provider (a component tested alone), the default appearance.
import { createContext, useContext } from "react";
import {
  DEFAULT_APPEARANCE,
  rowHeight,
  ROW_HEIGHTS,
  type Appearance,
  type Theme,
} from "./appearance";

interface BackgroundState {
  /** An object URL of the image, or null without one. */
  url: string | null;
  busy: boolean;
  error: string | null;
  choose: (file: File) => Promise<void>;
  clear: () => Promise<void>;
}

export interface AppearanceState {
  appearance: Appearance;
  /** The theme shown: the one chosen, or Windows', or the palette's own. */
  theme: Theme;
  /** Whether Windows is in its dark mode, for the palettes' pictures. */
  systemDark: boolean;
  /** Read from the database; the page's controls wait for it. */
  loaded: boolean;
  /** Why the appearance could not be read or kept. */
  failure: string | null;
  /** Shown at once, kept a moment later (a slider sends many changes). */
  update: (change: Partial<Appearance>) => void;
  /** One zoom level up (1) or down (-1), shown briefly on screen. */
  zoomBy: (steps: number) => void;
  /** A zoom level, in percent, shown briefly on screen. */
  zoomTo: (zoom: number) => void;
  /** Everything back to the default, the background image removed. */
  reset: () => Promise<void>;
  background: BackgroundState;
  /** Whether Windows has Mica (Windows 11); null until the Rust side says. */
  micaSupported: boolean | null;
}

const nothing = () => Promise.resolve();

export const AppearanceContext = createContext<AppearanceState>({
  appearance: DEFAULT_APPEARANCE,
  theme: "light",
  systemDark: false,
  loaded: true,
  failure: null,
  update: () => undefined,
  zoomBy: () => undefined,
  zoomTo: () => undefined,
  reset: nothing,
  background: { url: null, busy: false, error: null, choose: nothing, clear: nothing },
  micaSupported: false,
});

export function useAppearance(): AppearanceState {
  return useContext(AppearanceContext);
}

/** The height of a virtualised list's rows, with the density and the text size. */
export function useRowHeight(list: keyof typeof ROW_HEIGHTS): number {
  return rowHeight(list, useAppearance().appearance);
}

/**
 * The médiathèque's layout (KAN-66), or Platine and Modules (KAN-156,
 * KAN-157), which have its look:
 * the lists chosen outside the page, the search in the top bar. Rather than
 * the classic one.
 */
export function useLibraryLayout(): boolean {
  return useAppearance().appearance.layout !== "classic";
}
