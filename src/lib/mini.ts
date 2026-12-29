// The mini player (KAN-78): a small window of its own (mini.html,
// src-tauri/src/mini.rs) that drives the built-in player while the main
// window steps aside. Opened from the player's bar; above the other
// windows unless unpinned, a choice kept in the browser's storage.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const ON_TOP_KEY = "kanade.miniOnTop";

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

/** Opens the mini player; the main window steps aside. */
export function openMini(): Promise<void> {
  return invoke("mini_open", { onTop: onTop() });
}

/** Closes the mini player: the main window comes back (mini.rs). */
export function closeMini(): Promise<void> {
  return getCurrentWindow().close();
}
