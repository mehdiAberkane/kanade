// The mini player (KAN-78): a small window of its own (mini.html,
// src-tauri/src/mini.rs) that drives the built-in player while the main
// window steps aside. Opened from the player's bar; above the other
// windows unless unpinned, a choice kept in the browser's storage.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const ON_TOP_KEY = "kanade.miniOnTop";
const NEXT_KEY = "kanade.miniNext";

/** Whether the mini player stays above the other windows: yes, unless unpinned. */
export function onTop(): boolean {
  try {
    return localStorage.getItem(ON_TOP_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Pins the mini player above the other windows, or not; kept for the next time. */
export async function pin(on: boolean): Promise<void> {
  try {
    localStorage.setItem(ON_TOP_KEY, String(on));
  } catch {
    // Not kept: pinned again the next time.
  }
  await getCurrentWindow().setAlwaysOnTop(on);
}

/**
 * Where what comes next is shown (KAN-219): under the player, or over it when
 * the screen has no room below. The player itself stays where it is.
 */
export type NextSide = "above" | "below";

/** Where it was last shown; null for a mini player that does not. */
export function nextShown(): NextSide | null {
  try {
    const side = localStorage.getItem(NEXT_KEY);
    return side === "above" || side === "below" ? side : null;
  } catch {
    return null;
  }
}

/**
 * Shows what comes next, or no more: the window takes the height it needs, on
 * the side it says. `from`: where it shows now. Kept for the next time.
 */
export async function turnNext(from: NextSide | null): Promise<NextSide | null> {
  const above = await invoke<boolean>("mini_next", {
    show: from === null,
    above: from === "above",
  });
  const side = from === null ? (above ? "above" : "below") : null;
  try {
    if (side) localStorage.setItem(NEXT_KEY, side);
    else localStorage.removeItem(NEXT_KEY);
  } catch {
    // Not kept: folded the next time.
  }
  return side;
}

/** Opens the mini player; the main window steps aside. */
export function openMini(): Promise<void> {
  return invoke("mini_open", { onTop: onTop(), next: nextShown() !== null });
}

/** Closes the mini player: the main window comes back (mini.rs). */
export function closeMini(): Promise<void> {
  return getCurrentWindow().close();
}
