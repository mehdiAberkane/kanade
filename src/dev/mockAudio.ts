// The fake built-in player of the browser preview and the component tests
// (KAN-8): a queue of the fake tracks, a position that moves on while it
// plays, its state and position sent as the Rust side sends them. The
// tracks of library 2 (OneDrive) are kept online only. Its listens (KAN-48)
// go on the fake rows, told as `track-heard`. In the preview, its sound's
// bands (KAN-79) are made up as it plays, while the window looks. It keeps
// where its queue was played from (KAN-96), as the Rust side does, and
// its crossfade, equalizer and sleep timer (KAN-92): it does not blend
// nor shape anything, but its sleep timer stops it.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  counts,
  MAX_ADJUST_DB,
  MAX_CROSSFADE_SECONDS,
  PLAYER_EVENTS,
  type AddMode,
  type AppliedGain,
  type AudioOutcome,
  type Control,
  type Crossfade,
  type Leveling,
  type ListenCounts,
  type Playable,
  type PlayerState,
  type PlayOrigin,
  type Repeat,
  type Sleeping,
} from "../lib/audio";
import { EQ_MAX_DB, FLAT_EQUALIZER, PRESET_IDS, type Equalizer } from "../lib/equalizer";
import type { QueueRow } from "../lib/queue";
import { BANDS, SCOPE_EVENT } from "../lib/scope";
import { PLAYED_FORMATS } from "../lib/search";
import type { TrackRow } from "../lib/tracks";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a player command");

/** How often the fake moves on, in its time; `stepMs` scales it. */
const TICK_MS = 250;

function playable(row: TrackRow): Playable {
  return {
    id: row[0],
    title: row[5],
    artist: row[6],
    album: row[8],
    durationMs: row[14],
    hasCover: row[19],
    skip: row[2] === 2 ? "gone" : null,
  };
}

/** An album, for the automatic mode: its title and artist, without case. */
function albumOf(row: TrackRow | undefined): string | null {
  if (!row?.[8]) return null;
  return `${row[8]}|${row[7] ?? row[6] ?? ""}`.toLowerCase();
}

/**
 * The gain a fake track plays with, by the rules of audio/gain.rs: the fake
 * rows have gains but no peaks, so nothing is ever limited.
 */
function mockGain(
  leveling: Leveling,
  row: TrackRow,
  around: (TrackRow | undefined)[],
): AppliedGain {
  if (leveling.mode === "off") return { source: "off", db: 0, limited: false };
  const album = albumOf(row);
  const inAlbum =
    album !== null && around.some((other) => other?.[0] !== row[0] && albumOf(other) === album);
  const byAlbum = leveling.mode === "album" || (leveling.mode === "auto" && inAlbum);
  const track = row[28] === null ? null : { source: "track" as const, gain: row[28] };
  const own = row[29] === null ? null : { source: "album" as const, gain: row[29] };
  const chosen = byAlbum ? (own ?? track) : (track ?? own);
  if (!chosen) return { source: "fallback", db: leveling.fallbackDb, limited: false };
  return {
    source: chosen.source,
    db: Math.min(chosen.gain / 100 + leveling.preampDb, 15),
    limited: false,
  };
}

/**
 * Bands as music would give them (KAN-79), at `ms`: a beat in the low ones,
 * the others swaying slower, 0 to 255.
 */
function madeUpBands(ms: number): number[] {
  const beat = Math.max(0, Math.cos((ms / 500) * Math.PI)) ** 4;
  return Array.from({ length: BANDS }, (_, band) => {
    const low = 1 - band / BANDS;
    const sway = 0.5 + 0.5 * Math.sin(ms / (300 + band * 23) + band);
    const level = 0.2 + 0.45 * low * beat + 0.3 * sway * (0.4 + 0.6 * low);
    return Math.round(255 * Math.min(1, level));
  });
}

/** What the fake player tells the fake history (KAN-50) as it plays. */
export interface Listener {
  /** A playback counted, before it is told. */
  played?: (row: TrackRow, atMs: number) => void;
  /** Time played, as it goes. */
  listened?: (atMs: number, ms: number) => void;
}

/** `size` tracks close to these, but for those `without` (mockMix.ts). */
type CloseTo = (seeds: number[], without: number[], size: number) => number[];

/** As engine.rs: an endless queue asks for this many, with this many left. */
const ENDLESS = { batch: 10, left: 2 };
/** As mix.rs: what « Continuer dans le même esprit » adds. */
const MIX_SIZE = 50;

/**
 * `rowById` finds a track of the fake libraries; the position moves on by
 * `TICK_MS` every `tickMs` of real time while it plays. Its bands are told
 * every `wavesMs` while it plays (KAN-79): never with 0, the tests.
 * `closeTo` finds what an endless queue goes on with (KAN-95).
 */
export function createMockAudio(
  rowById: (id: unknown) => TrackRow | undefined,
  tickMs: number,
  wavesMs = 0,
  listener: Listener = {},
  closeTo: CloseTo = () => [],
) {
  let queue: number[] = [];
  let at: number | null = null;
  let playing = false;
  let positionMs = 0;
  let volume = 1;
  let muted = false;
  let repeat: Repeat = "off";
  let shuffle = false;
  let version = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let leveling: Leveling = { mode: "auto", preampDb: 0, fallbackDb: -6 };
  /** What was heard of this playback, a seek aside, and whether it counted. */
  let heardMs = 0;
  let counted = false;
  /** « Arrêt après ce morceau » (KAN-75). */
  let stopAfter = false;
  /** Where the queue was played from (KAN-96). */
  let origin: PlayOrigin | null = null;
  /** Settings › Lecture (KAN-92), and the sleep timer set. */
  let crossfade: Crossfade = { seconds: 2, albumsGapless: true };
  let equalizer: Equalizer = FLAT_EQUALIZER;
  let sleep: Sleeping | null = null;
  /** Settings › Lecture › File sans fin, and a queue that ended (KAN-95). */
  let endless = false;
  let ended = false;
  /** The rows taken out of the queue, the last at the end, for « Annuler » (KAN-175, KAN-215). */
  let removed: {
    rows: QueueRow[];
    origin: PlayOrigin | null;
    /** Where the track playing was, if it left with them. */
    at: number | null;
    positionMs: number;
    playing: boolean;
  }[] = [];
  /** Settings › Lecture › Bouton « Précédent » (KAN-145). */
  let alwaysPrevious = false;
  /** The clock of the bands while the window looks (KAN-79), and the flat frame told. */
  let waves: ReturnType<typeof setInterval> | null = null;
  let flatTold = false;

  function state(): PlayerState {
    const row = at === null ? undefined : rowById(queue[at]);
    const around = at === null ? [] : [queue[at - 1], queue[at + 1]].map(rowById);
    return {
      current: row ? playable(row) : null,
      playing,
      positionMs,
      volume,
      muted,
      repeat,
      shuffle,
      queueLength: queue.length,
      queueVersion: version,
      at,
      notice: null,
      leveling,
      // As on the Rust side: known once the track is loaded, as it plays.
      gain: row && playing ? mockGain(leveling, row, around) : null,
      stopAfter,
      origin,
      crossfade,
      equalizer,
      sleep,
      endless,
      ended: ended && !playing && at !== null && at === queue.length - 1,
      alwaysPrevious,
      canRefill: removed.length > 0,
    };
  }

  const told = () => {
    void emit(PLAYER_EVENTS.state, state());
  };

  /** An endless queue that runs out gets more, as engine.rs says (KAN-95). */
  function goOnEndless() {
    if (!endless || !playing || at === null || repeat !== "off" || stopAfter) return;
    if (sleep && sleep.kind !== "minutes") return;
    if (queue.length - at - 1 > ENDLESS.left) return;
    const more = closeTo([queue[queue.length - 1]], queue, ENDLESS.batch);
    if (more.length === 0) return;
    queue.push(...more);
    version += 1;
    told();
  }

  /** The track playing, a new playback of it. */
  function fresh() {
    positionMs = 0;
    heardMs = 0;
    counted = false;
  }

  /** Its listens changed: kept on its row, and told. */
  function heard(row: TrackRow, change: (row: TrackRow) => void) {
    change(row);
    const sent: ListenCounts = { id: row[0], plays: row[30], playedMs: row[31], skips: row[32] };
    void emit(PLAYER_EVENTS.heard, sent);
  }

  const current = () => (at === null ? undefined : rowById(queue[at]));

  /**
   * Whether the sleep timer stops the player at the end of the track
   * playing, as engine.rs says: the track's end, its album's (the next
   * track in the queue of another album), or the queue's.
   */
  function sleepsHere(): boolean {
    if (!sleep || sleep.kind === "minutes" || at === null) return false;
    const next = at + 1 < queue.length ? rowById(queue[at + 1]) : undefined;
    switch (sleep.kind) {
      case "track":
        return true;
      case "queue":
        return next === undefined;
      case "album": {
        const album = albumOf(current());
        return album === null || albumOf(next) !== album;
      }
    }
  }

  function run(on: boolean) {
    playing = on && at !== null;
    if (playing) ended = false;
    if (playing && timer === null) {
      timer = setInterval(() => {
        positionMs += TICK_MS;
        heardMs += TICK_MS;
        listener.listened?.(Date.now(), TICK_MS);
        const row = current();
        const duration = row?.[14] ?? 0;
        if (row && !counted && counts(heardMs, row[14])) {
          counted = true;
          listener.played?.(row, Date.now());
          heard(row, (r) => {
            r[30] += 1;
            r[31] = Date.now();
          });
        }
        if (sleep?.endsAtMs != null && Date.now() >= sleep.endsAtMs) {
          // The sleep timer's minutes are over: paused there.
          sleep = null;
          run(false);
          told();
        } else if (positionMs >= duration) {
          const sleeps = sleepsHere();
          if (stopAfter || sleeps) {
            // The next one waits at its start, once.
            stopAfter = false;
            if (sleeps) sleep = null;
            step(1, false);
            fresh();
            run(false);
          } else if (repeat === "one") fresh();
          else step(1, false);
          told();
        } else {
          void emit(PLAYER_EVENTS.position, positionMs);
        }
        goOnEndless();
      }, tickMs);
    } else if (!playing && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  /** The window shows the waves, or no longer does: as the Rust side, one flat frame once the sound stops. */
  function look(on: boolean) {
    if (on && wavesMs > 0 && waves === null) {
      flatTold = false;
      waves = setInterval(() => {
        if (playing) {
          flatTold = false;
          void emit(SCOPE_EVENT, madeUpBands(Date.now()));
        } else if (!flatTold) {
          flatTold = true;
          void emit(SCOPE_EVENT, new Array<number>(BANDS).fill(0));
        }
      }, wavesMs);
    } else if (!on && waves !== null) {
      clearInterval(waves);
      waves = null;
    }
  }

  /** Rows out of the queue, as engine.rs: the one playing gone, the next one left plays. */
  function takeOut(goes: (position: number) => boolean) {
    const rows = queue.flatMap((id, position) => (goes(position) ? [{ position, id }] : []));
    const places = new Set(rows.map((row) => row.position));
    const gone = (position: number) => places.has(position);
    if (rows.length === 0) return;
    const left = at !== null && gone(at);
    removed.push({ rows, origin, at: left ? at : null, positionMs, playing });
    version += 1;
    const next = queue.findIndex((_, position) => at !== null && position >= at && !gone(position));
    at = next < 0 ? null : next - rows.filter((row) => row.position < next).length;
    queue = queue.filter((_, position) => !gone(position));
    if (queue.length === 0) origin = null;
    if (left) fresh();
    if (at === null) run(false);
  }

  /** They come back where they were; the one that played too, with nothing playing since. */
  function putBack() {
    const last = removed.pop();
    if (!last) return;
    const { rows, at: played } = last;
    let here = at;
    for (const { position, id } of rows) {
      const place = Math.min(position, queue.length);
      queue.splice(place, 0, id);
      if (here !== null && place <= here) here += 1;
    }
    version += 1;
    origin ??= last.origin;
    if (at === null && played !== null) {
      at = played;
      fresh();
      ({ positionMs } = last);
      run(last.playing);
    } else at = here;
  }

  /** The rows still at their place: a click on one moved since does nothing (KAN-89). */
  const held = (rows: QueueRow[]) => rows.filter(({ position, id }) => queue[position] === id);

  /** The next or previous track; the end of the queue pauses on its last. */
  function step(by: number, byUser: boolean) {
    if (at === null) return;
    const next = at + by;
    if (next >= 0 && next < queue.length) {
      at = next;
    } else if (repeat === "all") {
      at = next < 0 ? queue.length - 1 : 0;
    } else if (next >= queue.length) {
      run(false);
      ended = true;
      if (!byUser) fresh();
      return;
    }
    fresh();
  }

  /**
   * Where « Lire » of a whole list starts, as in commands.rs (KAN-123): at
   * the first of `rows`, or shuffled at one drawn among those present, one
   * kept online only when there is no other.
   */
  function startOf(rows: TrackRow[]): number {
    const present = rows.flatMap((row, i) => (row[2] === 0 ? [i] : []));
    const here = present.filter((i) => rows[i][1] !== 2);
    const drawn = here.length > 0 ? here : present;
    return shuffle && drawn.length > 0 ? drawn[Math.floor(Math.random() * drawn.length)] : 0;
  }

  function add(args: {
    ids?: number[];
    start?: number | null;
    mode?: AddMode;
    allowOnline?: boolean;
    origin?: PlayOrigin | null;
  }) {
    const found = (args.ids ?? []).map(rowById).filter((row) => row !== undefined);
    const outcome: AudioOutcome = { online: 0, leftOut: [], windows: null, added: [] };
    // As on the Rust side (KAN-101): the formats it does not read left out,
    // the player starting with the track after; only those, Windows' player.
    const plays = (row: TrackRow) => PLAYED_FORMATS.includes(row[13]);
    const rows = found.filter(plays);
    const left = found.filter((row) => !plays(row)).map((row) => row[0]);
    if (rows.length === 0 && left.length > 0) return { ...outcome, windows: { launched: true } };
    outcome.leftOut = left;
    const from = args.start ?? null;
    const before = found.slice(0, from ?? 0).filter(plays).length;
    const chosen = before < rows.length ? before : 0;
    const first = from === null && args.mode === "play" ? startOf(rows) : chosen;
    // Only the track that starts is asked about.
    const start = rows[first] as TrackRow | undefined;
    const instead = args.mode === "play" || args.mode === "mix";
    if (args.allowOnline !== true && instead && start?.[1] === 2) {
      outcome.online = 1;
      return outcome;
    }
    const ids = rows.map((row) => row[0]);
    version += 1;
    if (args.mode === "next" && at !== null) {
      queue.splice(at + 1, 0, ...ids);
    } else if (instead) {
      if (args.mode === "mix") shuffle = false;
      removed = [];
      queue = ids;
      origin = args.origin ?? null;
      at = ids.length > 0 ? first : null;
      fresh();
      run(true);
    } else {
      outcome.added = ids.map((id, i) => ({ position: queue.length + i, id }));
      queue.push(...ids);
    }
    told();
    return outcome;
  }

  function control(sent: Control): PlayerState {
    switch (sent.action) {
      case "toggle":
        if (at === null && queue.length > 0) at = 0;
        run(!playing);
        break;
      case "next": {
        // Passed before it counted: a skip (KAN-48).
        const row = current();
        if (row && !counted) {
          heard(row, (r) => {
            r[32] += 1;
          });
        }
        step(1, true);
        break;
      }
      case "previous": {
        const before = at !== null && (at > 0 || (repeat === "all" && queue.length > 1));
        if (positionMs > 3000 && !(alwaysPrevious && before)) fresh();
        else step(-1, true);
        break;
      }
      case "seek":
        positionMs = sent.ms;
        break;
      case "seekBy": {
        // Never past the track's last second.
        const end = Math.max(0, (current()?.[14] ?? 0) - 1000);
        positionMs = Math.min(end, Math.max(0, positionMs + sent.ms));
        break;
      }
      case "play":
        // From its start while it plays; else as « Lecture » does.
        if (playing) positionMs = 0;
        else {
          if (at === null && queue.length > 0) at = 0;
          run(true);
        }
        break;
      case "stop":
      case "fadeOut":
        // The fake fades in no time.
        stopAfter = false;
        fresh();
        run(false);
        break;
      case "stopAfter":
        stopAfter = sent.on;
        break;
      case "jump":
        if (sent.id !== undefined && queue[sent.position] !== sent.id) break;
        at = sent.position;
        fresh();
        run(true);
        break;
      case "remove": {
        const places = new Set(held(sent.rows).map((row) => row.position));
        takeOut((position) => places.has(position));
        break;
      }
      case "removeAfter":
        // The one playing goes on.
        if (held([sent.row]).length > 0) {
          takeOut((position) => position > sent.row.position && position !== at);
        }
        break;
      case "move": {
        if (held(sent.rows).length < sent.rows.length) break;
        const places = sent.rows.map((row) => row.position);
        const stay = (position: number) => !places.includes(position);
        const all = queue.map((_, position) => position);
        const order = [
          ...all.slice(0, sent.before).filter(stay),
          ...places,
          ...all.slice(sent.before).filter(stay),
        ];
        queue = order.map((position) => queue[position]);
        if (at !== null) at = order.indexOf(at);
        version += 1;
        break;
      }
      case "clear":
        takeOut(() => true);
        break;
      case "refill":
        putBack();
        break;
      case "volume":
        volume = Math.min(1, Math.max(0, sent.volume));
        break;
      case "mute":
        muted = sent.muted;
        break;
      case "repeat":
        repeat = sent.repeat;
        break;
      case "shuffle":
        version += 1;
        shuffle = sent.shuffle;
        break;
      case "leveling": {
        const within = (db: number) => Math.min(MAX_ADJUST_DB, Math.max(-MAX_ADJUST_DB, db));
        leveling = {
          mode: sent.leveling.mode,
          preampDb: within(sent.leveling.preampDb),
          fallbackDb: within(sent.leveling.fallbackDb),
        };
        break;
      }
      case "crossfade": {
        const seconds = Math.min(MAX_CROSSFADE_SECONDS, Math.max(0, sent.crossfade.seconds));
        crossfade = {
          seconds: Math.round(seconds * 10) / 10,
          albumsGapless: sent.crossfade.albumsGapless,
        };
        break;
      }
      case "equalizer": {
        const within = (db: number) => Math.min(EQ_MAX_DB, Math.max(-EQ_MAX_DB, db));
        const known = (PRESET_IDS as readonly string[]).includes(sent.equalizer.preset);
        equalizer = {
          on: sent.equalizer.on,
          preset: known ? sent.equalizer.preset : "custom",
          gains: FLAT_EQUALIZER.gains.map((_, i) => within(sent.equalizer.gains[i] ?? 0)),
        };
        break;
      }
      case "sleep": {
        const wanted = sent.sleep;
        if (wanted === null) sleep = null;
        else if (wanted.kind === "minutes") {
          // As audio/sleep.rs: one minute to twelve hours, else none.
          sleep =
            wanted.minutes >= 1 && wanted.minutes <= 720
              ? { ...wanted, endsAtMs: Date.now() + wanted.minutes * 60_000 }
              : null;
        } else sleep = { kind: wanted.kind, endsAtMs: null };
        break;
      }
      case "endless":
        endless = sent.on;
        break;
      case "alwaysPrevious":
        alwaysPrevious = sent.on;
        break;
    }
    told();
    return state();
  }

  return {
    handle(cmd: string, args?: InvokeArgs): unknown {
      switch (cmd) {
        case "audio_state":
          return state();
        case "audio_add":
          return add(args as Parameters<typeof add>[0]);
        case "audio_control":
          return control((args as { control: Control }).control);
        case "audio_queue": {
          const { from = 0, count = queue.length } = (args ?? {}) as {
            from?: number;
            count?: number;
          };
          // Only tracks found are queued (add): each one is there.
          return queue.slice(from, from + count).map((id) => playable(rowById(id) as TrackRow));
        }
        case "audio_continue": {
          if (!state().ended) return 0;
          const more = closeTo([queue[queue.length - 1]], queue, MIX_SIZE);
          if (more.length === 0) return 0;
          queue.push(...more);
          version += 1;
          step(1, false);
          run(true);
          told();
          return more.length;
        }
        case "audio_queue_ids":
          return [...queue];
        case "audio_scope":
          look((args as { on: boolean }).on);
          return null;
        case "audio_coming": {
          // The fake plays in the queue's order, shuffled or not; repeated,
          // its start follows its end.
          const { count = queue.length } = (args ?? {}) as { count?: number };
          if (at === null) return [];
          const again = repeat === "all" ? queue.slice(0, at) : [];
          const from = at + 1;
          return [...queue.slice(from), ...again].slice(0, count).map((id, i) => ({
            ...playable(rowById(id) as TrackRow),
            position: (from + i) % queue.length,
          }));
        }
        default:
          return NOT_MINE;
      }
    },
    /** Stops its clocks (the tests, between two). */
    dispose() {
      run(false);
      look(false);
    },
  };
}
