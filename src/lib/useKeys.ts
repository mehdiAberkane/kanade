// The keys in use (KAN-216): Winamp's, or those the user chose. Kept with the
// settings by the Rust side; the browser's storage has a copy of them, so that
// they answer from the start, in the mini player too, which reads no setting.
import { useSyncExternalStore } from "react";
import { comboText, type Combo } from "./combos";
import { changedIn, mapOf, type ActionId, type KeyMap } from "./keys";
import type { Settings } from "./libraries";
import { saveSettings, useSettingsRead } from "./useSettings";

const KEYS = "kanade.keys";

export interface Keys {
  map: KeyMap;
  /** Every key of an action: « J · Ctrl+F »; empty when it has none. */
  all: (id: ActionId) => string;
  /** The first, the one a button says. */
  one: (id: ActionId) => Combo | undefined;
  /** What a button does and its key: « Scène (F11) ». */
  hint: (words: string, id: ActionId) => string;
}

function keysOf(map: KeyMap): Keys {
  const one = (id: ActionId): Combo | undefined => map[id][0];
  return {
    map,
    all: (id) => map[id].map(comboText).join(" · "),
    one,
    hint: (words, id) => {
      const combo = one(id);
      return combo === undefined ? words : `${words} (${comboText(combo)})`;
    },
  };
}

function kept(): unknown {
  try {
    return JSON.parse(localStorage.getItem(KEYS) ?? "null");
  } catch {
    // Refused, or not written by Kanade: Winamp's.
    return null;
  }
}

let keys = keysOf(mapOf(kept()));
const watchers = new Set<() => void>();

function apply(map: KeyMap) {
  keys = keysOf(map);
  try {
    localStorage.setItem(KEYS, JSON.stringify(changedIn(map)));
  } catch {
    // Not kept there: the next launch waits for the settings.
  }
  for (const watcher of watchers) watcher();
}

const read = (settings: Settings) => {
  apply(mapOf(settings.keys));
};

/** Follows the settings: read at launch, and when a backup comes in. */
export function useKeysKept(): void {
  useSettingsRead(read);
}

/** Changes the keys: at once, then on the disk; refused, as they were. */
export async function setKeys(map: KeyMap): Promise<void> {
  const before = keys.map;
  apply(map);
  try {
    await saveSettings({ keys: changedIn(map) });
  } catch (e) {
    apply(before);
    throw e;
  }
}

/** The keys in use, and their names: for what answers them, and what says them. */
export function useKeys(): Keys {
  return useSyncExternalStore(
    (changed) => {
      watchers.add(changed);
      return () => watchers.delete(changed);
    },
    () => keys,
  );
}
