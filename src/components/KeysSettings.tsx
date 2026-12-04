import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GLOBAL_SHORTCUTS, refusedText, SHORTCUTS, type HotkeysState } from "../lib/keys";
import { errorText } from "../lib/libraries";
import { ShortcutTable } from "./PlayerKeys";

/**
 * Settings › Lecture › Raccourcis clavier (KAN-75): Winamp's keys of the
 * window, and its global hotkeys, off by default: while on, they take
 * these keys from every other program. Kept for this PC only.
 */
export function KeysSettings() {
  const [hotkeys, setHotkeys] = useState<HotkeysState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<HotkeysState>("hotkeys_get").then(setHotkeys, (e: unknown) => {
      setError(errorText(e));
    });
  }, []);

  function turn(on: boolean) {
    setError(null);
    invoke<HotkeysState>("hotkeys_set", { on }).then(setHotkeys, (e: unknown) => {
      setError(errorText(e));
    });
  }

  const refused = hotkeys && refusedText(hotkeys.refused);
  return (
    <div className="settings-section">
      <h2>Raccourcis clavier</h2>
      <p className="hint">
        Ceux de Winamp, pour le lecteur intégré de Kanade : partout dans la fenêtre, hors d'un champ
        de texte. F1 les montre aussi.
      </p>
      <ShortcutTable shortcuts={SHORTCUTS} label="Raccourcis de la fenêtre" />
      <label className="settings-row">
        <input
          type="checkbox"
          checked={hotkeys?.on ?? false}
          disabled={!hotkeys}
          onChange={(event) => {
            turn(event.target.checked);
          }}
        />
        Raccourcis globaux : commander le lecteur depuis n'importe quel programme
      </label>
      <p className="hint">
        Tant que Kanade est ouvert, ces touches ne vont plus aux autres programmes. Propre à ce PC :
        la sauvegarde des données ne les emporte pas.
      </p>
      <ShortcutTable shortcuts={GLOBAL_SHORTCUTS} label="Raccourcis globaux" />
      {refused && <p className="notice">{refused}</p>}
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
