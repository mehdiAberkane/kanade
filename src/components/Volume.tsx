import type { ComponentProps } from "react";
import { appliedText, type Control, type PlayerState } from "../lib/audio";
import { Icon } from "./Icon";
import { Slider } from "./Slider";
import { useKeys } from "../lib/useKeys";

/**
 * The sound cut or given back, and how loud it is: in the player of each
 * layout, on the Scène (KAN-218) and in the mini player (KAN-219), whose
 * buttons are its own.
 */
export function Volume({
  state,
  control,
  button = "now-btn",
  icon,
}: {
  state: PlayerState;
  control: (c: Control) => void;
  button?: string;
  icon?: ComponentProps<typeof Icon>["size"];
}) {
  const keys = useKeys();
  const mute = state.muted ? "Remettre le son" : "Couper le son";
  return (
    <>
      <button
        type="button"
        className={button}
        aria-label={mute}
        aria-pressed={state.muted}
        title={keys.hint(mute, "mute")}
        onClick={() => {
          control({ action: "mute", muted: !state.muted });
        }}
      >
        <Icon name={state.muted || state.volume === 0 ? "mute" : "volume"} size={icon} />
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
