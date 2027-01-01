import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GLOBAL_SHORTCUTS, LIST_KEYS, refusedText, type HotkeysState } from "../lib/keys";
import { errorText } from "../lib/libraries";
import { useKeys } from "../lib/useKeys";
import { OwnKeys } from "./OwnKeys";
import { ShortcutTable } from "./PlayerKeys";

/**
 * Réglages › Raccourcis clavier (KAN-75): the keys of the window, which the
 * user may change (KAN-216), and the global hotkeys, Winamp's, off by
 * default: while on, they take these keys from every other program. Kept for
 * this PC only.
 */
export function KeysSettings() {
  const keys = useKeys();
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
    <div className="card settings-section">
      <h2>Raccourcis clavier</h2>
      <p className="hint">
        Partout dans la fenêtre, sur la Scène et dans le mini-lecteur, hors d'un champ de texte.
        Clique sur une touche pour la changer.{" "}
        {keys.hint("La liste se montre aussi d'une touche", "help")}.
      </p>
      <OwnKeys />
      <h3>Listes et navigation</h3>
      <p className="hint">Ces touches ne se changent pas.</p>
      <ShortcutTable shortcuts={LIST_KEYS} label="Raccourcis des listes" />
      <h3>Dans tout Windows</h3>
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
      {refused && <p className="notice">{refused}</p>}
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      <ShortcutTable shortcuts={GLOBAL_SHORTCUTS} label="Raccourcis globaux" />
    </div>
  );
}
