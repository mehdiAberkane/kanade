import { useCallback } from "react";
import {
  decibels,
  LEVELING_MODES,
  MAX_ADJUST_DB,
  useAudio,
  type Audio,
  type Leveling,
  type LevelingMode,
  type PlayerState,
} from "../lib/audio";
import { usePlayerSetting } from "../lib/usePlayerSetting";
import { Slider } from "./Slider";

/**
 * Settings › Lecture › Volume égalisé (KAN-63): how the built-in player
 * evens out the loudness of the tracks by their ReplayGain tags (KAN-35).
 * A change is heard at once, on the track playing too.
 */
export function LevelingSettings() {
  const audio = useAudio();
  const [leveling, set] = useLeveling(audio.state?.leveling, audio.control);
  const { error } = audio;

  function change(next: Partial<Leveling>) {
    if (leveling) set({ ...leveling, ...next });
  }

  const off = leveling?.mode === "off";
  return (
    <div className="card settings-section">
      <h2>Volume égalisé</h2>
      <p className="hint">
        Le lecteur intégré corrige le volume de chaque morceau d'après ses tags ReplayGain, pour que
        les morceaux sonnent aussi fort les uns que les autres. Le son des fichiers ne change pas. «
        Analyser le volume… », dans le menu d'un morceau ou d'un album, écrit ces tags.
      </p>
      <div className="leveling-modes" role="radiogroup" aria-label="Volume égalisé">
        {LEVELING_MODES.map((choice) => (
          <label key={choice.mode} className="leveling-mode">
            <input
              type="radio"
              name="leveling"
              checked={leveling?.mode === choice.mode}
              disabled={!leveling}
              onChange={() => {
                change({ mode: choice.mode });
              }}
            />
            <span>{choice.label}</span>
            <span className="hint">{choice.hint}</span>
          </label>
        ))}
      </div>
      <label className="settings-row">
        Préamplification
        <Slider
          min={-MAX_ADJUST_DB}
          max={MAX_ADJUST_DB}
          from={0}
          step={0.5}
          value={leveling?.preampDb ?? 0}
          disabled={!leveling || off}
          onChange={(event) => {
            change({ preampDb: Number(event.target.value) });
          }}
        />
        <span>{decibels(leveling?.preampDb ?? 0)}</span>
      </label>
      <p className="hint">
        Ajoutée au gain de chaque morceau analysé. Un morceau n'est jamais monté au-delà de son pic
        enregistré : pas de saturation.
      </p>
      <label className="settings-row">
        Morceaux sans ReplayGain
        <Slider
          min={-MAX_ADJUST_DB}
          max={MAX_ADJUST_DB}
          from={0}
          step={0.5}
          value={leveling?.fallbackDb ?? 0}
          disabled={!leveling || off}
          onChange={(event) => {
            change({ fallbackDb: Number(event.target.value) });
          }}
        />
        <span>{decibels(leveling?.fallbackDb ?? 0)}</span>
      </label>
      <p className="hint">
        Leur gain tant qu'ils ne sont pas analysés : un peu en dessous de 0 dB, ils ne sonnent pas
        plus fort que les autres.
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Its mode alone, in the player's « Son » (KAN-222). */
export function LevelingChoice({
  state,
  control,
}: {
  state: PlayerState;
  control: Audio["control"];
}) {
  const [leveling, set] = useLeveling(state.leveling, control);
  return (
    <label className="settings-row">
      Volume égalisé
      <select
        value={leveling.mode}
        onChange={(event) => {
          set({ ...leveling, mode: event.target.value as LevelingMode });
        }}
      >
        {LEVELING_MODES.map(({ mode, label, hint }) => (
          <option key={mode} value={mode} title={hint}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function useLeveling<Said extends Leveling | undefined>(said: Said, control: Audio["control"]) {
  const send = useCallback(
    (leveling: Leveling) => {
      control({ action: "leveling", leveling });
    },
    [control],
  );
  return usePlayerSetting(said, send, same);
}

function same(a: Leveling, b: Leveling): boolean {
  return a.mode === b.mode && a.preampDb === b.preampDb && a.fallbackDb === b.fallbackDb;
}
