// Kanade's settings, for the Réglages page and the boxes kept elsewhere
// (SettingBox, KAN-178): read once, and again after a
// backup was brought in (KAN-42); saved at each change. A change the Rust
// side refuses is undone, and the reason is kept to show.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DATA_IMPORTED } from "./backup";
import { errorText, type Settings } from "./libraries";

/** The settings were saved: whoever keeps one of them reads it again (KAN-163). */
export const SETTINGS_SAVED = "kanade:settings";

/**
 * `apply`, given the settings once they are read, then each time they are
 * saved or come in a backup. Not read: nothing changes.
 */
export function useSettingsRead(apply: (settings: Settings) => void): void {
  useEffect(() => {
    const read = () => {
      invoke<Settings>("settings_get").then(apply, () => undefined);
    };
    read();
    window.addEventListener(SETTINGS_SAVED, read);
    window.addEventListener(DATA_IMPORTED, read);
    return () => {
      window.removeEventListener(SETTINGS_SAVED, read);
      window.removeEventListener(DATA_IMPORTED, read);
    };
  }, [apply]);
}

/** What was last read or saved: a box shown again is right at once. */
let last: Settings | null = null;

export function useSettings() {
  const [settings, setSettings] = useState(last);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const read = () => {
      invoke<Settings>("settings_get").then(
        (now) => {
          last = now;
          setSettings(now);
        },
        (e: unknown) => {
          setFailure(errorText(e));
        },
      );
    };
    read();
    window.addEventListener(DATA_IMPORTED, read);
    return () => {
      window.removeEventListener(DATA_IMPORTED, read);
    };
  }, []);

  async function save(change: Partial<Settings>) {
    // The boxes stay disabled until the settings are read.
    const before = settings as Settings;
    const next = { ...before, ...change };
    setSettings(next);
    setFailure(null);
    try {
      await invoke("settings_set", { settings: next });
      last = next;
      window.dispatchEvent(new Event(SETTINGS_SAVED));
    } catch (e) {
      setSettings(before);
      setFailure(errorText(e));
    }
  }

  return { settings, failure, save };
}
