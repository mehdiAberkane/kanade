import { useCallback } from "react";
import {
  crossfadeText,
  MAX_CROSSFADE_SECONDS,
  useAudio,
  type Audio,
  type Crossfade,
} from "../lib/audio";
import { usePlayerSetting } from "../lib/usePlayerSetting";
import { Slider } from "./Slider";

/**
 * Settings › Lecture › Fondu enchaîné (KAN-92): how long the end of a
 * track and the start of the next one play together in the built-in
 * player, and whether an album's tracks stay gapless. Heard from the next
 * track on.
 */
export function CrossfadeSettings() {
  const audio = useAudio();
  const [crossfade, set] = useCrossfade(audio);
  const shown = crossfade ?? NONE;
  const { error } = audio;

  return (
    <div className="card settings-section">
      <h2>Fondu enchaîné</h2>
      <p className="hint">
        La fin d'un morceau et le début du suivant se jouent ensemble : l'un baisse pendant que
        l'autre monte, sans silence entre les deux. « Suivant », « Précédent » ou un morceau choisi
        passent toujours par un fondu court, sans coupure sèche.
      </p>
      <Length name="Durée" crossfade={crossfade} set={set} />
      <label className="settings-row">
        <input
          type="checkbox"
          checked={shown.albumsGapless}
          disabled={!crossfade || shown.seconds === 0}
          onChange={(event) => {
            set({ ...shown, albumsGapless: event.target.checked });
          }}
        />
        Enchaîner sans fondu les morceaux qui se suivent dans leur album
      </label>
      <p className="hint">
        Un album live, ou dont les morceaux s'enchaînent, reste tel qu'il a été enregistré.
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** How long it is, alone: in the player's « Son » (KAN-222). */
export function CrossfadeLength({ audio }: { audio: Audio }) {
  const [crossfade, set] = useCrossfade(audio);
  return <Length name="Fondu enchaîné" crossfade={crossfade} set={set} />;
}

function useCrossfade({ state, control }: Audio) {
  const send = useCallback(
    (crossfade: Crossfade) => {
      control({ action: "crossfade", crossfade });
    },
    [control],
  );
  return usePlayerSetting(state?.crossfade, send, same);
}

function Length({
  name,
  crossfade,
  set,
}: {
  name: string;
  crossfade: Crossfade | undefined;
  set: (next: Crossfade) => void;
}) {
  // Until the player answers: greyed.
  const shown = crossfade ?? NONE;
  return (
    <label className="settings-row">
      {name}
      <Slider
        min={0}
        max={MAX_CROSSFADE_SECONDS}
        step={0.5}
        value={shown.seconds}
        aria-valuetext={crossfadeText(shown.seconds)}
        disabled={!crossfade}
        onChange={(event) => {
          set({ ...shown, seconds: Number(event.target.value) });
        }}
      />
      <span>{crossfadeText(shown.seconds)}</span>
    </label>
  );
}

const NONE: Crossfade = { seconds: 0, albumsGapless: false };

function same(a: Crossfade, b: Crossfade): boolean {
  return a.seconds === b.seconds && a.albumsGapless === b.albumsGapless;
}
