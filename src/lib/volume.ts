// The volume by the mouse's wheel (KAN-219): a notch is 5 %, as a press of its
// key. A touchpad turns by less at a time: what it turned adds up.
import { useRef } from "react";
import type { Control, PlayerState } from "./audio";

/** What the browser gives for one notch of a wheel, and what it changes. */
const NOTCH = 100;
const STEP = 0.05;
/** Turned fast, notches come together; a wheel set to go far gives as much for one. */
const MOST = 3;
/** Turned again within this time, it goes on from there: the player may not have answered. */
const SAME_TURN_MS = 400;

/** What is read of the wheel: React's event, or the browser's. */
type Turn = Pick<WheelEvent, "ctrlKey" | "deltaY" | "timeStamp">;

/** What a wheel over the volume listens to; with Ctrl, it is the zoom's. */
export function useVolumeWheel(
  state: PlayerState | null,
  control: (c: Control) => void,
): (event: Turn) => void {
  const last = useRef({ at: -SAME_TURN_MS, volume: 0 });
  return (event) => {
    if (!state || event.ctrlKey || event.deltaY === 0) return;
    const { at, volume } = last.current;
    const from = event.timeStamp - at < SAME_TURN_MS ? volume : state.volume;
    const turned = Math.max(-MOST, Math.min(MOST, event.deltaY / NOTCH));
    const next = Math.max(0, Math.min(1, from - turned * STEP));
    last.current = { at: event.timeStamp, volume: next };
    // To the hundredth, as the slider.
    const said = Math.round(next * 100) / 100;
    if (said !== Math.round(from * 100) / 100) control({ action: "volume", volume: said });
  };
}
