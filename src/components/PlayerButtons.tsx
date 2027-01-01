// The built-in player's buttons, the same in its bar or column (KAN-8) and
// on the Scène (KAN-158), and what is said beside them: the stop after the
// track, the sleep timer, « Continuer dans le même esprit ».
import type { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { nextRepeat, REPEAT_LABELS, type Control, type PlayerState } from "../lib/audio";
import { PLAYER, playerRefused, say } from "../lib/notices";
import { Icon } from "./Icon";
import { SleepLeft } from "./SleepMenu";
import { useKeys } from "../lib/useKeys";

/** « Continuer dans le même esprit » (KAN-95): why nothing follows is said. */
export function goOn(): void {
  invoke<number>("audio_continue").then((added) => {
    if (added === 0) say({ key: PLAYER, text: "Aucun autre morceau à ajouter." });
  }, playerRefused);
}

export function PlayerButtons({
  state,
  control,
  onGoOn,
  children,
}: {
  state: PlayerState;
  control: (sent: Control) => void;
  onGoOn: () => void;
  /** One more button after them: the Scène's heart (KAN-162). */
  children?: ReactNode;
}) {
  const keys = useKeys();
  // None to go from; one the player stopped on is, even gone from Kanade.
  const nowhere = state.at === null;
  return (
    <div className="now-buttons">
      <button
        type="button"
        className="now-btn"
        aria-label="Lecture aléatoire"
        aria-pressed={state.shuffle}
        title={keys.hint("Lecture aléatoire", "shuffle")}
        onClick={() => {
          control({ action: "shuffle", shuffle: !state.shuffle });
        }}
      >
        <Icon name="shuffle" />
      </button>
      <button
        type="button"
        className="now-btn"
        aria-label="Précédent"
        title={keys.hint("Précédent", "previous")}
        disabled={nowhere}
        onClick={() => {
          control({ action: "previous" });
        }}
      >
        <Icon name="previous" />
      </button>
      <button
        type="button"
        className="now-btn now-play"
        aria-label={state.playing ? "Pause" : "Lecture"}
        title={keys.hint(state.playing ? "Pause" : "Lecture", "toggle")}
        disabled={state.queueLength === 0}
        onClick={() => {
          control({ action: "toggle" });
        }}
      >
        <Icon name={state.playing ? "pause" : "play"} />
      </button>
      <button
        type="button"
        className="now-btn"
        aria-label="Suivant"
        title={keys.hint("Suivant", "next")}
        disabled={nowhere}
        onClick={() => {
          control({ action: "next" });
        }}
      >
        <Icon name="next" />
      </button>
      <button
        type="button"
        className={`now-btn${state.repeat === "one" ? " now-repeat-one" : ""}`}
        aria-label={REPEAT_LABELS[state.repeat]}
        aria-pressed={state.repeat !== "off"}
        title={keys.hint(REPEAT_LABELS[state.repeat], "repeat")}
        onClick={() => {
          control({ action: "repeat", repeat: nextRepeat(state.repeat) });
        }}
      >
        <Icon name={state.repeat === "one" ? "repeatOne" : "repeat"} />
      </button>
      {children}
      {state.stopAfter && (
        // Ctrl+V (KAN-75): said, and undone here.
        <button
          type="button"
          className="chip now-stop-after"
          title={keys.hint("Ne plus s'arrêter après ce morceau", "stopAfter")}
          onClick={() => {
            control({ action: "stopAfter", on: false });
          }}
        >
          Arrêt après ce morceau
          <Icon name="close" size={16} />
        </button>
      )}
      {state.sleep && <SleepLeft sleep={state.sleep} control={control} />}
      {state.ended && (
        <button
          type="button"
          className="chip now-stop-after"
          title="Ajouter des morceaux proches du dernier, et les lire"
          onClick={onGoOn}
        >
          Continuer dans le même esprit
        </button>
      )}
    </div>
  );
}
