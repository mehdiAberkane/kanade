import { useCallback } from "react";
import { useAudio, type Audio } from "../lib/audio";
import {
  bandLabel,
  EQ_FREQUENCIES,
  EQ_MAX_DB,
  FLAT_EQUALIZER,
  gainLabel,
  PRESET_IDS,
  presetLabel,
  shortBand,
  shortGain,
  withBand,
  withPreset,
  type Equalizer,
  type Preset,
} from "../lib/equalizer";
import { usePlayerSetting } from "../lib/usePlayerSetting";
import { Slider } from "./Slider";

/** The presets to choose; « Personnalisé » is shown only once bands are set by hand. */
const CHOSEN = PRESET_IDS.filter(
  (preset): preset is Exclude<Preset, "custom"> => preset !== "custom",
);

/**
 * Settings › Lecture › Égaliseur (KAN-92): ten bands of the built-in
 * player, raised or lowered, and presets. Heard at once.
 */
export function EqualizerSettings() {
  return (
    <div className="card settings-section">
      <h2>Égaliseur</h2>
      <p className="hint">
        Renforce ou atténue les basses, les médiums ou les aigus du lecteur intégré, après le volume
        égalisé. Le volume baisse d'autant qu'une bande monte : le son ne sature pas. Les fichiers
        ne changent pas.
      </p>
      <Controls audio={useAudio()} />
    </div>
  );
}

/** The same as a block of the Modules layout (KAN-157), in a narrow column. */
export function EqualizerBlock({ audio }: { audio: Audio }) {
  return (
    <div className="eq-block">
      <Controls audio={audio} narrow />
    </div>
  );
}

function Controls({
  audio: { state, control, error },
  narrow = false,
}: {
  audio: Audio;
  /** Fewer words: a screen reader still says them, and the bands' units. */
  narrow?: boolean;
}) {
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
    <>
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
        {/* Beside the switch in a block, where the presets speak for themselves. */}
        <span className={narrow ? "sr-only" : undefined}>Préréglage</span>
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
                {narrow ? shortGain(db) : gainLabel(db)}
              </span>
              <Slider
                className="eq-slider"
                aria-label={bandLabel(hz)}
                aria-valuetext={gainLabel(db)}
                min={-EQ_MAX_DB}
                max={EQ_MAX_DB}
                from={0}
                step={0.5}
                value={db}
                disabled={!equalizer}
                onChange={(event) => {
                  // A band moved turns the equalizer on.
                  set(withBand(shown, i, Number(event.target.value)));
                }}
              />
              <span className="eq-hz" aria-hidden="true">
                {narrow ? shortBand(hz) : bandLabel(hz)}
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
    </>
  );
}

function same(a: Equalizer, b: Equalizer): boolean {
  return a.on === b.on && a.preset === b.preset && a.gains.every((gain, i) => gain === b.gains[i]);
}
