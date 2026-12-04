// What the player's bar shows on the right of its progress (KAN-75): the
// time left, or the track's length. Ctrl+T or a click on it switches, as in
// Winamp; kept in the browser's storage, from one launch to the next.
import { useSyncExternalStore } from "react";

export type TimeShown = "left" | "length";

const KEY = "kanade.timeShown";

function stored(): TimeShown {
  try {
    return localStorage.getItem(KEY) === "length" ? "length" : "left";
  } catch {
    return "left";
  }
}

let shown: TimeShown = stored();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimeShown(): TimeShown {
  return useSyncExternalStore(subscribe, () => shown);
}

/** The time left, or the length: the other one. */
export function switchTimeShown() {
  shown = shown === "left" ? "length" : "left";
  try {
    localStorage.setItem(KEY, shown);
  } catch {
    // Not kept: the time left again at the next launch.
  }
  for (const listener of listeners) listener();
}
