import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BANDS, drawWaves, ease, SCOPE_EVENT, WAVE_COLOURS } from "../lib/scope";

/**
 * The sound's waves around the position of the player (KAN-79), or large on the Scène
 * (KAN-158), `thickness` times as thick: the Rust side
 * measures the sound while they are shown and the window is seen; they are
 * drawn at the screen's pace while the sound moves them, and no more once
 * they are still.
 */
export function Waves({
  colours = WAVE_COLOURS,
  thickness = 1,
}: {
  colours?: readonly string[];
  thickness?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The palette's colours (KAN-117), read by the next frame: a new palette
  // does not start the measure again.
  const shades = useRef(colours);
  shades.current = colours;

  useEffect(() => {
    let heard: readonly number[] = new Array<number>(BANDS).fill(0);
    let shown: readonly number[] = heard;
    let frame: number | null = null;
    /** When the last frame was drawn, while they follow each other. */
    let last: number | null = null;

    const draw = (time: number) => {
      frame = null;
      const element = canvas.current;
      const context = element?.getContext("2d");
      if (!element || !context) return;
      shown = ease(shown, heard, last === null ? undefined : time - last);
      last = time;
      const ratio = window.devicePixelRatio;
      const width = Math.round(element.clientWidth * ratio);
      const height = Math.round(element.clientHeight * ratio);
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      const size = { width, height, ratio: ratio * thickness };
      drawWaves(context, shown, size, time / 1000, shades.current);
      // Still: nothing more to draw until the sound comes back.
      if (shown.some((level) => level > 0)) frame = requestAnimationFrame(draw);
      else last = null;
    };

    const look = (on: boolean) => {
      invoke("audio_scope", { on }).catch(() => {
        // No player: no waves, nothing to say.
      });
    };
    // Minimised or hidden: nothing is measured.
    const seen = () => {
      look(!document.hidden);
    };
    const unlisten = listen<number[]>(SCOPE_EVENT, (event) => {
      heard = event.payload;
      frame ??= requestAnimationFrame(draw);
    });
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      void unlisten.then((stop) => {
        stop();
      });
      if (frame !== null) cancelAnimationFrame(frame);
      look(false);
    };
  }, [thickness]);

  return <canvas ref={canvas} className="now-waves" aria-hidden="true" />;
}
