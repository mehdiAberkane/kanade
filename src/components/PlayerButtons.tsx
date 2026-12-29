// The built-in player's buttons, the same in its bar or column (KAN-8) and
// on the Scène (KAN-158), and what is said beside them: the stop after the
// track, the sleep timer, « Continuer dans le même esprit ».
import { useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { nextRepeat, REPEAT_LABELS, type Control, type PlayerState } from "../lib/audio";
import { errorText } from "../lib/libraries";
import type { IconName } from "./Icon";
import { SleepLeft } from "./SleepMenu";

/**
 * « Continuer dans le même esprit » (KAN-95): the queue is over; tracks
 * close to its last one go on. `problem`: it found nothing, for this queue.
 */
export function useGoOn(state: PlayerState | null): { goOn: () => void; problem: string | null } {
  const [notFound, setNotFound] = useState<{ version: number; text: string } | null>(null);
  const version = state?.queueVersion ?? 0;
  const goOn = () => {
    setNotFound(null);
    invoke<number>("audio_continue").then(
      (added) => {
        if (added === 0) setNotFound({ version, text: "Aucun autre morceau à ajouter." });
      },
      (e: unknown) => {
        setNotFound({ version, text: errorText(e) });
      },
    );
  };
  // Said of the queue it was asked for only.
  const unchanged = state?.ended === true && notFound?.version === version;
  return { goOn, problem: unchanged ? notFound.text : null };
}

export function PlayerButtons({
  state,
  control,
  glyph,
  onGoOn,
  children,
}: {
  state: PlayerState;
  control: (sent: Control) => void;
  /** What a button shows: an icon, or a character in the classic layout. */
  glyph: (name: IconName, text: string) => ReactNode;
  onGoOn: () => void;
  /** One more button after them: the Scène's heart (KAN-162). */
  children?: ReactNode;
}) {
  return (
    <div className="now-buttons">
      <button
        type="button"
        className="now-btn"
        aria-label="Lecture aléatoire"
        aria-pressed={state.shuffle}
        title="Lecture aléatoire"
        onClick={() => {
          control({ action: "shuffle", shuffle: !state.shuffle });
        }}
      >
        {glyph("shuffle", "⤮")}
      </button>
      <button
        type="button"
        className="now-btn"
        aria-label="Précédent"
        title="Précédent"
        onClick={() => {
          control({ action: "previous" });
        }}
      >
        {glyph("previous", "⏮")}
      </button>
      <button
        type="button"
        className="now-btn now-play"
        aria-label={state.playing ? "Pause" : "Lecture"}
        title={state.playing ? "Pause" : "Lecture"}
        disabled={state.current === null}
        onClick={() => {
          control({ action: "toggle" });
        }}
      >
        {state.playing ? glyph("pause", "⏸") : glyph("play", "▶")}
      </button>
      <button
        type="button"
        className="now-btn"
        aria-label="Suivant"
        title="Suivant"
        onClick={() => {
          control({ action: "next" });
        }}
      >
        {glyph("next", "⏭")}
      </button>
      <button
        type="button"
        className={`now-btn${state.repeat === "one" ? " now-repeat-one" : ""}`}
        aria-label={REPEAT_LABELS[state.repeat]}
        aria-pressed={state.repeat !== "off"}
        title={REPEAT_LABELS[state.repeat]}
        onClick={() => {
          control({ action: "repeat", repeat: nextRepeat(state.repeat) });
        }}
      >
        {state.repeat === "one" ? glyph("repeatOne", "🔂") : glyph("repeat", "🔁")}
      </button>
      {children}
      {state.stopAfter && (
        // Ctrl+V (KAN-75): said, and undone here.
        <button
          type="button"
          className="now-stop-after"
          title="Ne plus s'arrêter après ce morceau (Ctrl+V)"
          onClick={() => {
            control({ action: "stopAfter", on: false });
          }}
        >
          Arrêt après ce morceau <span aria-hidden="true">✕</span>
        </button>
      )}
      {state.sleep && <SleepLeft sleep={state.sleep} control={control} />}
      {state.ended && (
        <button
          type="button"
          className="now-stop-after"
          title="Ajouter des morceaux proches du dernier, et les lire"
          onClick={onGoOn}
        >
          Continuer dans le même esprit
        </button>
      )}
    </div>
  );
}
