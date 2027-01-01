import { appliedText, type Control, type PlayerState } from "../lib/audio";
import { Icon } from "./Icon";
import { Slider } from "./Slider";

/**
 * The sound cut or given back, and how loud it is: in the player of each
 * layout, and on the Scène (KAN-218).
 */
export function Volume({ state, control }: { state: PlayerState; control: (c: Control) => void }) {
  const mute = state.muted ? "Remettre le son" : "Couper le son";
  return (
    <>
      <button
        type="button"
        className="now-btn"
        aria-label={mute}
        aria-pressed={state.muted}
        title={mute}
        onClick={() => {
          control({ action: "mute", muted: !state.muted });
        }}
      >
        <Icon name={state.muted || state.volume === 0 ? "mute" : "volume"} />
      </button>
      <Slider
        className="now-volume"
        aria-label="Volume"
        title={state.gain ? appliedText(state.gain) : undefined}
        min={0}
        max={100}
        value={Math.round(state.volume * 100)}
        onChange={(event) => {
          control({ action: "volume", volume: Number(event.target.value) / 100 });
        }}
      />
    </>
  );
}
