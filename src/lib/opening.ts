// Where Kanade opens (KAN-213): on « Accueil », or on the music for who
// would rather. A setting, kept with the others by the Rust side; the
// browser's storage has a copy of it, so that the right page is there from
// the start.
import type { Layout } from "./appearance";
import type { Settings } from "./libraries";
import { MUSIC, placeOf, type Place } from "./navigation";
import { useSettingsRead } from "./useSettings";

const OPENS_HOME = "kanade.opensHome";

function keep({ opensHome }: Settings) {
  try {
    localStorage.setItem(OPENS_HOME, String(opensHome));
  } catch {
    // Not kept: the next launch is on « Accueil ».
  }
}

/** Keeps the setting for the next launch. */
export function useOpeningKept(): void {
  useSettingsRead(keep);
}

/** The first place of the window. The wall of covers is a welcome of its own. */
export function openingPlace(layout: Layout): Place {
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(OPENS_HOME);
  } catch {
    // As at the first launch.
  }
  return layout === "wall" || kept === "false" ? MUSIC : placeOf({ page: "home" });
}
