// The built-in player (KAN-8): the Rust side plays (src-tauri/src/audio),
// the window shows its state and sends its buttons, tracks named by id only.
// Its state comes as `player-state`, its position as `player-position` a
// few times a second while it plays: only the progress bar listens to the
// latter, so that nothing else is drawn again for it.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Equalizer } from "./equalizer";
import { count, errorText } from "./libraries";
import type { QueueRow } from "./queue";
import type { AutoKind } from "./rules";
import { formatGain } from "./tracks";
import { useTauriEvents } from "./useLibraries";
import { told } from "./windowsError";

export const PLAYER_EVENTS = {
  state: "player-state",
  position: "player-position",
  /** A track's listens changed (KAN-48): `ListenCounts`. */
  heard: "track-heard",
} as const;

/** What the list shows of a track's listens, told once one changed (KAN-48). */
export interface ListenCounts {
  id: number;
  plays: number;
  /** When it was last played, in ms since 1970; null if never. */
  playedMs: number | null;
  skips: number;
}

/**
 * Whether a playback counts (audio/listening.rs, Ongaku's rule): 30 s
 * heard, or half of a shorter track.
 */
export function counts(heardMs: number, durationMs: number | null): boolean {
  const needed = durationMs === null ? 30_000 : Math.min(30_000, durationMs / 2);
  return heardMs >= needed;
}

export type Repeat = "off" | "all" | "one";

/** A track as the player shows it. */
export interface Playable {
  id: number;
  /** Empty for a track gone from Kanade. */
  title: string;
  artist: string | null;
  album: string | null;
  durationMs: number | null;
  hasCover: boolean;
  /** Why the player cannot play it: its file is gone, or its format. */
  skip: "gone" | "format" | null;
}

/** A track that plays next, and its place in the queue (audio_coming). */
export interface ComingTrack extends Playable {
  position: number;
}

export type Notice =
  | { kind: "skipped"; id: number; title: string; reason: "gone" | "format" | "unreadable" }
  | { kind: "stopped" }
  | { kind: "no_output"; message: string }
  | { kind: "output_gone" };

/**
 * Where the queue was played from (audio/origin.rs, KAN-96): what the
 * window marks as playing. A playlist, a folder and an automatic playlist
 * are named as the Listes page chooses them (`ChosenList`).
 */
export type PlayOrigin =
  /** The music's page: a library, or all of them (null). */
  | { kind: "library"; id: number | null }
  | { kind: "favorites" }
  | { kind: "playlist"; id: number }
  | { kind: "folder"; id: number }
  | { kind: "auto"; id: AutoKind }
  | { kind: "album"; title: string; artist: string | null }
  | { kind: "artist"; name: string }
  /** A genre's page (KAN-111). */
  | { kind: "genre"; name: string }
  /** A folder of a library (KAN-112): its name only, never its path. */
  | { kind: "directory"; name: string }
  /** A mix (KAN-95), by what it started from: a track, an album, an artist. */
  | { kind: "mix"; name: string };

export interface PlayerState {
  current: Playable | null;
  playing: boolean;
  positionMs: number;
  volume: number;
  muted: boolean;
  repeat: Repeat;
  shuffle: boolean;
  /** The queue's length; `at`, where the one playing is in it. The queue
   * itself is asked a window at a time (audio_queue), anew when
   * `queueVersion` changes. */
  queueLength: number;
  queueVersion: number;
  at: number | null;
  notice: Notice | null;
  leveling: Leveling;
  /** The gain the track playing has; none until it is loaded. */
  gain: AppliedGain | null;
  /** « Arrêt après ce morceau » (KAN-75): the next one waits at its start. */
  stopAfter: boolean;
  /** Where the queue was played from: none for files opened from the Explorer. */
  origin: PlayOrigin | null;
  /** Settings › Lecture › Fondu enchaîné (KAN-92). */
  crossfade: Crossfade;
  /** Settings › Lecture › Égaliseur (KAN-92). */
  equalizer: Equalizer;
  /** The sleep timer set (KAN-92), none when off. */
  sleep: Sleeping | null;
  /** Settings › Lecture › File sans fin (KAN-95). */
  endless: boolean;
  /** The queue played to its end: « Continuer dans le même esprit » (KAN-95). */
  ended: boolean;
  /** Settings › Lecture › Bouton « Précédent » (KAN-145). */
  alwaysPrevious: boolean;
  /** Rows left the queue, and « Annuler » can put them back (KAN-175). */
  canRefill: boolean;
}

/** Settings › Lecture › Fondu enchaîné (KAN-92; audio/crossfade.rs). */
export interface Crossfade {
  /** How long two tracks play together; 0 for none. */
  seconds: number;
  /** Two tracks of an album that follow each other in it stay gapless. */
  albumsGapless: boolean;
}

/** The longest crossfade, in seconds. */
export const MAX_CROSSFADE_SECONDS = 12;

/** When the player stops (KAN-92; audio/sleep.rs: Sleep). */
export type Sleep = { kind: "minutes"; minutes: number } | { kind: "track" | "album" | "queue" };

/** A sleep timer set: a timer of minutes ends at `endsAtMs` (ms since 1970). */
export type Sleeping =
  | { kind: "minutes"; minutes: number; endsAtMs: number }
  | { kind: "track" | "album" | "queue"; endsAtMs: null };

/** « 2 s », « 2,5 s », or « Désactivé » for no crossfade. */
export function crossfadeText(seconds: number): string {
  if (seconds === 0) return "Désactivé";
  return `${seconds.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`;
}

/** The sleep timers the player's menu offers. */
export const SLEEP_CHOICES: { sleep: Sleep; label: string }[] = [
  { sleep: { kind: "minutes", minutes: 15 }, label: "Dans 15 minutes" },
  { sleep: { kind: "minutes", minutes: 30 }, label: "Dans 30 minutes" },
  { sleep: { kind: "minutes", minutes: 45 }, label: "Dans 45 minutes" },
  { sleep: { kind: "minutes", minutes: 60 }, label: "Dans 1 heure" },
  { sleep: { kind: "minutes", minutes: 90 }, label: "Dans 1 h 30" },
  { sleep: { kind: "track" }, label: "À la fin du morceau" },
  { sleep: { kind: "album" }, label: "À la fin de l'album" },
  { sleep: { kind: "queue" }, label: "À la fin de la file d'attente" },
];

/** Whether the timer set is this choice. */
export function isSleep(set: Sleeping | null, choice: Sleep): boolean {
  if (!set || set.kind !== choice.kind) return false;
  return set.kind !== "minutes" || (choice.kind === "minutes" && set.minutes === choice.minutes);
}

/** What the player says of the timer set, at `nowMs`: « Arrêt dans 12:04 »… */
export function sleepText(set: Sleeping, nowMs: number): string {
  switch (set.kind) {
    case "minutes":
      return `Arrêt dans ${clock(Math.ceil((set.endsAtMs - nowMs) / 1000) * 1000)}`;
    case "track":
      return "Arrêt à la fin du morceau";
    case "album":
      return "Arrêt à la fin de l'album";
    case "queue":
      return "Arrêt à la fin de la file";
  }
}

/** Which ReplayGain a track gets (audio/gain.rs: Mode). */
export type LevelingMode = "auto" | "track" | "album" | "off";

/** Settings › Lecture › Volume égalisé (KAN-63; audio/gain.rs: Leveling). */
export interface Leveling {
  mode: LevelingMode;
  /** Added to the gain of every track that has one. */
  preampDb: number;
  /** The gain of a track without ReplayGain. */
  fallbackDb: number;
}

/** The gain a track plays with (audio/gain.rs: Applied). */
export interface AppliedGain {
  source: "off" | "track" | "album" | "fallback";
  db: number;
  /** Lowered below what was asked, to stay under the peak. */
  limited: boolean;
}

/** The pre-amplification and the gain without ReplayGain stay within ±12 dB. */
export const MAX_ADJUST_DB = 12;

export const LEVELING_MODES: { mode: LevelingMode; label: string; hint: string }[] = [
  {
    mode: "auto",
    label: "Automatique",
    hint: "Le gain de l'album quand un album s'écoute dans l'ordre, celui du morceau sinon",
  },
  {
    mode: "track",
    label: "Par morceau",
    hint: "Chaque morceau au même volume, même dans un album",
  },
  {
    mode: "album",
    label: "Par album",
    hint: "Les écarts voulus entre les morceaux d'un album restent",
  },
  { mode: "off", label: "Désactivé", hint: "Le son tel que le fichier l'a" },
];

/** « −6,20 dB » for a gain in dB. */
export function decibels(db: number): string {
  return formatGain(Math.round(db * 100));
}

/** What the player says of the gain of the track playing. */
export function appliedText(gain: AppliedGain): string {
  if (gain.source === "off") return "Volume égalisé désactivé";
  const from = {
    track: "gain du morceau",
    album: "gain de l'album",
    fallback: "morceau sans ReplayGain",
  }[gain.source];
  const limited = gain.limited ? ", réduit pour ne pas saturer" : "";
  return `Volume égalisé : ${decibels(gain.db)} (${from}${limited})`;
}

/** A button of the player (commands.rs: Control). */
export type Control =
  | { action: "toggle" | "next" | "previous" | "clear" }
  /** « Annuler » after « Vider » (KAN-176) or rows removed (KAN-175): they come back. */
  | { action: "refill" }
  /** « Lecture » (from the start while it plays), « Stop », and in a fade
   * (KAN-75). */
  | { action: "play" | "stop" | "fadeOut" }
  /** « Arrêt après ce morceau » (KAN-75). */
  | { action: "stopAfter"; on: boolean }
  | { action: "seek"; ms: number }
  /** Back (below zero) or forward in the track (KAN-75). */
  | { action: "seekBy"; ms: number }
  /** A row of the queue names its track: Rust acts only if it is still
   * there (KAN-89). The keys that jump by ten name none. */
  | { action: "jump"; position: number; id?: number }
  | { action: "remove"; rows: QueueRow[] }
  /** « Retirer la suite » (KAN-175): the rows under this one. */
  | { action: "removeAfter"; row: QueueRow }
  /** These rows, together, before the one at `before`; the queue's length: at its end. */
  | { action: "move"; rows: QueueRow[]; before: number }
  | { action: "volume"; volume: number }
  | { action: "mute"; muted: boolean }
  | { action: "repeat"; repeat: Repeat }
  | { action: "shuffle"; shuffle: boolean }
  | { action: "leveling"; leveling: Leveling }
  | { action: "crossfade"; crossfade: Crossfade }
  | { action: "equalizer"; equalizer: Equalizer }
  /** The sleep timer, null to turn it off (KAN-92). */
  | { action: "sleep"; sleep: Sleep | null }
  /** Tracks added as the queue runs out (KAN-95). */
  | { action: "endless"; on: boolean }
  /** « Précédent » always goes to the track before (KAN-145). */
  | { action: "alwaysPrevious"; on: boolean };

/**
 * Where tracks go: instead of the queue, after the track playing, at its
 * end; a mix (KAN-95), instead of the queue too, its order kept.
 */
export type AddMode = "play" | "next" | "last" | "mix";

/** 3:07, or 1:02:03 past an hour. */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${String(h)}:${String(m).padStart(2, "0")}:${s}` : `${String(m)}:${s}`;
}

const REPEATS: Repeat[] = ["off", "all", "one"];

/** The next repeat of the button: none, the queue, the track. */
export function nextRepeat(repeat: Repeat): Repeat {
  return REPEATS[(REPEATS.indexOf(repeat) + 1) % REPEATS.length];
}

export const REPEAT_LABELS: Record<Repeat, string> = {
  off: "Répéter : non",
  all: "Répéter : toute la file",
  one: "Répéter : ce morceau",
};

/** What the player says of its last problem. */
export function noticeText(notice: Notice): string {
  switch (notice.kind) {
    case "skipped": {
      const why = {
        gone: "fichier introuvable",
        format: "format non lu par le lecteur intégré",
        unreadable: "fichier illisible",
      }[notice.reason];
      return `« ${notice.title} » passé : ${why}.`;
    }
    case "stopped":
      return "Lecture arrêtée : plusieurs morceaux de suite ne se lisent pas.";
    case "no_output":
      return `Aucune sortie audio : ${told(notice.message)}`;
    case "output_gone":
      return "Sortie audio débranchée : lecture en pause.";
  }
}

/**
 * What the player shows as long as it lasts: it stopped, or has no output. A
 * track passed is said in passing (PlayerSays).
 */
export function lastingText({ notice }: PlayerState): string | null {
  return notice && notice.kind !== "skipped" ? noticeText(notice) : null;
}

/** What adding tracks to the player did (commands.rs: AudioOutcome). */
export interface AudioOutcome {
  /** The track to start is kept online only: nothing was added, the user is asked first. */
  online: number;
  /** In a format the player does not read: left out, offered to another (KAN-101). */
  leftOut: number[];
  /** None read by the player: what Windows' own player did with them. */
  windows: { launched: boolean } | null;
  /** Added at the end of the queue: their rows, for « Annuler » (KAN-184). */
  added: QueueRow[];
}

/** What to say once tracks went to the player, when there is something to say. */
export function addedText(outcome: AudioOutcome): string | null {
  if (outcome.windows) {
    return "Le lecteur intégré ne lit pas ce format : le lecteur de Windows s'en charge.";
  }
  const left = outcome.leftOut.length;
  if (left > 0) {
    return `${count(left, "morceau laissé", "morceaux laissés")} de côté : le lecteur intégré ne lit pas leur format (WMA, APE, WavPack…).`;
  }
  return null;
}

/**
 * Tells `heard` the player's state, then each change, until the returned
 * function is called. It listens first and reads after: a track played
 * while the window opens (a file opened from the Explorer, KAN-74) is never
 * missed. Once a change is heard, the read is older, and left. Nothing
 * without a player (no database).
 */
export function followPlayer(heard: (state: PlayerState) => void): () => void {
  let stopped = false;
  let told = false;
  const listening = listen<PlayerState>(PLAYER_EVENTS.state, (event) => {
    if (stopped) return;
    told = true;
    heard(event.payload);
  });
  void listening
    .catch(() => undefined)
    .then(() => invoke<PlayerState>("audio_state"))
    .then(
      (state) => {
        if (!stopped && !told) heard(state);
      },
      () => {
        // No database: no player.
      },
    );
  return () => {
    stopped = true;
    void listening.then(
      (stop) => {
        stop();
      },
      () => {},
    );
  };
}

/** What `useAudio` gives, for the parts that share one. */
export type Audio = ReturnType<typeof useAudio>;

/**
 * The player's state, and its buttons. Null without a player (no database).
 * A button that did not answer is in `error`, or said by `refused`, which
 * stays the same function.
 */
export function useAudio(refused?: (e: unknown) => void) {
  const [state, setState] = useState<PlayerState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => followPlayer(setState), []);

  const control = useCallback(
    (sent: Control) => {
      invoke<PlayerState>("audio_control", { control: sent }).then(
        (next) => {
          setState(next);
          setError(null);
        },
        (e: unknown) => {
          if (refused) refused(e);
          else setError(errorText(e));
        },
      );
    },
    [refused],
  );

  return { state, control, error };
}

/** Where the track playing is: the state's, then each `player-position`. */
export function usePosition(state: PlayerState): number {
  const [heard, setHeard] = useState<{ ms: number; from: PlayerState } | null>(null);
  // One listener for every state (KAN-86): not set again at each of them.
  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);
  useTauriEvents(
    useCallback(
      () => [
        listen<number>(PLAYER_EVENTS.position, (event) => {
          setHeard({ ms: event.payload, from: current.current });
        }),
      ],
      [],
    ),
  );
  // A new state (a seek, another track) says where it is itself.
  return heard?.from === state ? heard.ms : state.positionMs;
}
