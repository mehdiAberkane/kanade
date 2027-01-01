// The player chosen, as the music's page uses it (KAN-45, KAN-8): what the
// menus call it, and the play itself, by Kanade's own player or another,
// which asks first when files are only in the cloud, and says what it did
// when there is something to say.
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { addedText, type AddMode, type AudioOutcome, type PlayOrigin } from "./audio";
import { DATA_IMPORTED } from "./backup";
import { sayPassed } from "./elsewhere";
import { errorText } from "./libraries";
import { hush, say } from "./notices";
import { outcomeText, playerInUse, type Outcome, type Playback, type Players } from "./player";
import { addedGesture } from "./queue";
import { did, type Gesture } from "./undo";

/**
 * Where a play goes: another player, or Kanade's own, with the list the
 * tracks come from (KAN-96). `start`, the place of the track to start with:
 * none for a whole list, whose start the Rust side draws when the player is
 * shuffled (KAN-123).
 */
type Play =
  | { to: "other"; enqueue: boolean }
  | { to: "kanade"; start?: number; mode: AddMode; origin?: PlayOrigin | null };

/** A play waiting for the go-ahead: these files would be downloaded. */
interface Asking {
  ids: number[];
  play: Play;
  online: number;
}

/** What a play did, when there is something to say, takes the last one's place. */
const KEY = "play";

function sayError(error: unknown) {
  say({ key: KEY, text: errorText(error), error: true });
}

export function usePlayer() {
  const players = usePlayers();
  const [asking, setAsking] = useState<Asking | null>(null);

  const run = useCallback(async (ids: number[], play: Play, allowOnline: boolean) => {
    hush(KEY);
    try {
      let online: number;
      let text: string | null;
      let leftOut: number[] = [];
      let gesture: Gesture | null = null;
      if (play.to === "kanade") {
        const outcome = await invoke<AudioOutcome>("audio_add", {
          ids,
          start: play.start ?? null,
          mode: play.mode,
          allowOnline,
          origin: play.origin ?? null,
        });
        online = outcome.windows?.launched ? 0 : outcome.online;
        text = addedText(outcome);
        leftOut = outcome.leftOut;
        if (outcome.added.length > 0) gesture = addedGesture(outcome.added);
      } else {
        const outcome = await invoke<Outcome>("tracks_play", {
          ids,
          enqueue: play.enqueue,
          allowOnline,
        });
        online = outcome.launched ? 0 : outcome.online;
        text = outcomeText(outcome);
      }
      if (online > 0) {
        setAsking({ ids, play, online });
        return;
      }
      if (gesture) did(gesture);
      const lines = [gesture?.done, text].filter((line) => typeof line === "string");
      if (lines.length === 0) return;
      // Offered to another player (KAN-101).
      if (leftOut.length > 0) await sayPassed(KEY, lines, leftOut, gesture);
      else say({ key: KEY, text: lines, gesture });
    } catch (e) {
      sayError(e);
    }
  }, []);

  const openWith = useCallback(async (id: number) => {
    hush(KEY);
    try {
      await invoke("track_open_with", { id });
    } catch (e) {
      sayError(e);
    }
  }, []);

  /** The state after it comes by its event, as from the player's bar. */
  const toggle = useCallback(() => {
    invoke("audio_control", { control: { action: "toggle" } }).catch(sayError);
  }, []);

  /** A mix of `ids` (KAN-95), worked out by the Rust side, then played. */
  const mix = useCallback(
    async (ids: number[], play: Play) => {
      hush(KEY);
      try {
        const close = await invoke<number[]>("tracks_mix", { ids });
        if (close.length > 0) await run(close, play, false);
        else say({ key: KEY, text: "Aucun morceau à lire pour ce mix." });
      } catch (e) {
        sayError(e);
      }
    },
    [run],
  );

  const { name, enqueue, builtin, other } = playerInUse(players);
  const playback = useMemo<Playback>(
    () => ({
      name,
      enqueue,
      builtin,
      play: (ids, more, origin) =>
        void run(
          ids,
          builtin
            ? { to: "kanade", mode: more ? "last" : "play", origin }
            : { to: "other", enqueue: more },
          false,
        ),
      playFrom: (ids, start, origin) =>
        void run(ids, { to: "kanade", start, mode: "play", origin }, false),
      toggle,
      playNext: (ids) => void run(ids, { to: "kanade", mode: "next" }, false),
      mix: (ids, of) =>
        void mix(
          ids,
          builtin
            ? { to: "kanade", mode: "mix", origin: { kind: "mix", name: of } }
            : { to: "other", enqueue: false },
        ),
      other,
      playWith: (ids) => void run(ids, { to: "other", enqueue: false }, false),
      openWith: (id) => void openWith(id),
    }),
    [name, enqueue, builtin, other, run, toggle, mix, openWith],
  );

  return {
    playback,
    /** A play waiting for the go-ahead, and the two answers. */
    asking: asking && {
      online: asking.online,
      /** Plays them anyway: the files will be downloaded. */
      confirm: () => {
        setAsking(null);
        void run(asking.ids, asking.play, true);
      },
      cancel: () => {
        setAsking(null);
      },
    },
  };
}

/** Said once another player is chosen in Réglages › Lecture: what plays follows. */
export const PLAYER_CHOSEN = "kanade:player-chosen";

/** The players, read again when another is chosen; null until told. */
function usePlayers(): Players | null {
  const [players, setPlayers] = useState<Players | null>(null);
  useEffect(() => {
    const read = () => {
      invoke<Players>("players_list").then(setPlayers, () => {
        // Not read: Kanade's own, which needs nothing.
      });
    };
    read();
    window.addEventListener(PLAYER_CHOSEN, read);
    window.addEventListener(DATA_IMPORTED, read);
    return () => {
      window.removeEventListener(PLAYER_CHOSEN, read);
      window.removeEventListener(DATA_IMPORTED, read);
    };
  }, []);
  return players;
}

/**
 * Whether Kanade's own player is the one chosen (KAN-75): its keys do
 * nothing with another. Kanade's own until told.
 */
export function useBuiltinChosen(): boolean {
  return playerInUse(usePlayers()).builtin;
}
