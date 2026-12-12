import { useCallback } from "react";
import { useAudio } from "../lib/audio";
import {
  bandLabel,
  EQ_FREQUENCIES,
  EQ_MAX_DB,
  FLAT_EQUALIZER,
  gainLabel,
  PRESET_IDS,
  presetLabel,
  withBand,
  withPreset,
  type Equalizer,
  type Preset,
} from "../lib/equalizer";
import { usePlayerSetting } from "../lib/usePlayerSetting";

/** The presets to choose; « Personnalisé » is shown only once bands are set by hand. */
const CHOSEN = PRESET_IDS.filter(
  (preset): preset is Exclude<Preset, "custom"> => preset !== "custom",
);

/**
 * Settings › Lecture › Égaliseur (KAN-92): ten bands of the built-in
 * player, raised or lowered, and presets. Heard at once.
 */
export function EqualizerSettings() {
  const { state, control, error } = useAudio();
  const send = useCallback(
    (equalizer: Equalizer) => {
      control({ action: "equalizer", equalizer });
    },
    [control],
  );
  const [equalizer, set] = usePlayerSetting(state?.equalizer, send, same);
  // Until the player answers: its controls, greyed.
  const shown = equalizer ?? FLAT_EQUALIZER;

  return (
    <div className="settings-section">
      <h2>Égaliseur</h2>
      <p className="hint">
        Renforce ou atténue les basses, les médiums ou les aigus du lecteur intégré, après le volume
        égalisé. Le volume baisse d'autant qu'une bande monte : le son ne sature pas. Les fichiers
        ne changent pas.
      </p>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={shown.on}
          disabled={!equalizer}
          onChange={(event) => {
            set({ ...shown, on: event.target.checked });
          }}
        />
        Activer l'égaliseur
      </label>
      <label className="settings-row">
        Préréglage
        <select
          value={shown.preset}
          disabled={!equalizer}
          onChange={(event) => {
            // Only the presets are offered: « Personnalisé » is never chosen.
            set(withPreset(shown, event.target.value as Exclude<Preset, "custom">));
          }}
        >
          {CHOSEN.map((preset) => (
            <option key={preset} value={preset}>
              {presetLabel(preset)}
            </option>
          ))}
          {shown.preset === "custom" && <option value="custom">{presetLabel("custom")}</option>}
        </select>
      </label>
      <div
        className={`eq-bands${shown.on ? "" : " eq-off"}`}
        role="group"
        aria-label="Bandes de l'égaliseur"
      >
        {EQ_FREQUENCIES.map((hz, i) => {
          const db = shown.gains[i];
          return (
            <div key={hz} className="eq-band">
              <span className="eq-gain" aria-hidden="true">
                {gainLabel(db)}
              </span>
              <input
                type="range"
                className="eq-slider"
                aria-label={bandLabel(hz)}
                aria-valuetext={gainLabel(db)}
                min={-EQ_MAX_DB}
                max={EQ_MAX_DB}
                step={0.5}
                value={db}
                disabled={!equalizer}
                onChange={(event) => {
                  // A band moved turns the equalizer on.
                  set(withBand(shown, i, Number(event.target.value)));
                }}
              />
              <span className="eq-hz" aria-hidden="true">
                {bandLabel(hz)}
              </span>
            </div>
          );
        })}
      </div>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function same(a: Equalizer, b: Equalizer): boolean {
  return a.on === b.on && a.preset === b.preset && a.gains.every((gain, i) => gain === b.gains[i]);
}
