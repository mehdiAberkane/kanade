// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import {
  PLAYER_EVENTS,
  type Control,
  type Leveling,
  type ListenCounts,
  type Playable,
  type PlayerState,
} from "../lib/audio";
import { FLAT_EQUALIZER, type Preset } from "../lib/equalizer";
import { BANDS, SCOPE_EVENT } from "../lib/scope";
import type { TrackRow } from "../lib/tracks";
import { createMockAudio, NOT_MINE } from "./mockAudio";

function row(
  id: number,
  fields: {
    library?: number;
    status?: number;
    durationMs?: number | null;
    format?: string;
  } = {},
) {
  const r: TrackRow = [
    id,
    fields.library ?? 1,
    fields.status ?? 0,
    null,
    `D:\\Musique\\${String(id)}.flac`,
    `Track ${String(id)}`,
    "Artist",
    "Artist",
    "Album",
    id,
    1,
    1959,
    "Jazz",
    fields.format ?? "FLAC",
    fields.durationMs === undefined ? 1000 : fields.durationMs,
    900,
    1,
    null,
    0,
    true,
    false,
    false,
    0,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    0,
    null,
    0,
  ];
  return r;
}

let audio: ReturnType<typeof createMockAudio> | undefined;

async function setup(rows: TrackRow[]) {
  audio = createMockAudio((id) => rows.find((r) => r[0] === id), 1);
  mockIPC(() => null, { shouldMockEvents: true });
  const states: PlayerState[] = [];
  const positions: number[] = [];
  await listen<PlayerState>(PLAYER_EVENTS.state, (e) => {
    states.push(e.payload);
  });
  await listen<number>(PLAYER_EVENTS.position, (e) => {
    positions.push(e.payload);
  });
  const player = audio;
  const control = (c: Control) => player.handle("audio_control", { control: c }) as PlayerState;
  const state = () => player.handle("audio_state") as PlayerState;
  return { player, control, state, states, positions };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  audio?.dispose();
  clearMocks();
});

describe("the fake built-in player", () => {
  it("tells its made-up bands while the window looks, flat once paused (KAN-79)", async () => {
    const rows = [row(1, { durationMs: 600_000 })];
    audio = createMockAudio((id) => rows.find((r) => r[0] === id), 1000, 2);
    mockIPC(() => null, { shouldMockEvents: true });
    const frames: number[][] = [];
    await listen<number[]>(SCOPE_EVENT, (e) => {
      frames.push(e.payload);
    });
    const player = audio;
    const look = (on: boolean) => player.handle("audio_scope", { on });
    player.handle("audio_add", { ids: [1], mode: "play" });
    await wait(20);
    expect(frames).toEqual([]);
    expect(look(true)).toBeNull();
    look(true);
    for (let i = 0; i < 100 && frames.length < 3; i++) await wait(2);
    expect(frames[0]).toHaveLength(BANDS);
    expect(frames.flat().every((level) => level >= 0 && level <= 255)).toBe(true);
    expect(frames.flat().some((level) => level > 0)).toBe(true);
    // Paused: one flat frame, then nothing.
    player.handle("audio_control", { control: { action: "toggle" } });
    const flat = new Array<number>(BANDS).fill(0);
    for (let i = 0; i < 100 && !frames.some((f) => f.every((l) => l === 0)); i++) await wait(2);
    await wait(20);
    expect(frames.filter((f) => f.every((l) => l === 0))).toEqual([flat]);
    // Playing again: the bands come back; turned away, they stop.
    player.handle("audio_control", { control: { action: "toggle" } });
    const before = frames.length;
    for (let i = 0; i < 100 && frames.length === before; i++) await wait(2);
    expect(frames[frames.length - 1].some((level) => level > 0)).toBe(true);
    look(false);
    look(false);
    const seen = frames.length;
    await wait(20);
    expect(frames.length).toBe(seen);
  });

  it("tells no bands in the tests", async () => {
    const rows = [row(1, { durationMs: 600_000 })];
    const { player } = await setup(rows);
    const frames: unknown[] = [];
    await listen(SCOPE_EVENT, (e) => {
      frames.push(e.payload);
    });
    player.handle("audio_add", { ids: [1], mode: "play" });
    player.handle("audio_scope", { on: true });
    await wait(20);
    expect(frames).toEqual([]);
  });

  it("plays the tracks added, moves on by itself, and says so", async () => {
    // The last one says no duration: it ends at once.
    const rows = [row(1), row(2, { durationMs: 250 }), row(3, { durationMs: null })];
    const { player, control, state, states, positions } = await setup(rows);
    expect(player.handle("tracks_list")).toBe(NOT_MINE);
    expect(state()).toMatchObject({ current: null, queueLength: 0, playing: false });
    // Nothing played: play does nothing.
    expect(control({ action: "toggle" }).playing).toBe(false);

    expect(player.handle("audio_add", { ids: [1, 2, 3, 9], start: 1, mode: "play" })).toEqual({
      online: 0,
      leftOut: [],
      windows: null,
      added: [],
    });
    expect(state()).toMatchObject({ queueLength: 3, at: 1, playing: true });
    expect(state().current?.title).toBe("Track 2");
    // The track ends: the next one.
    for (let i = 0; i < 50 && state().at !== 2; i++) await wait(2);
    expect(state().at).toBe(2);
    expect(states.length).toBeGreaterThan(0);
    // A track of a second: its position heard as it plays.
    player.handle("audio_add", { ids: [1, 2, 3], start: 0, mode: "play" });
    for (let i = 0; i < 50 && positions.length === 0; i++) await wait(2);
    expect(positions.length).toBeGreaterThan(0);
    // The end of the queue: paused on its last.
    for (let i = 0; i < 200 && state().playing; i++) await wait(2);
    expect(state()).toMatchObject({ at: 2, playing: false, positionMs: 0 });
  });

  it("leaves out the formats it does not read, as the Rust side does (KAN-101)", async () => {
    const wma = { format: "WMA" };
    const { player, state } = await setup([row(1), row(2, wma), row(3), row(4, wma)]);
    const add = (ids: number[], start: number) =>
      player.handle("audio_add", { ids, start, mode: "play" });
    // From a WMA: the track after it.
    expect(add([1, 2, 3, 4], 1)).toEqual({ online: 0, leftOut: [2, 4], windows: null, added: [] });
    expect(state()).toMatchObject({ at: 1, queueLength: 2 });
    expect(state().current?.id).toBe(3);
    // Nothing read after it: from the first.
    add([1, 3, 4], 2);
    expect(state().current?.id).toBe(1);
    // Only those: Windows' own player, the queue as it was.
    expect(add([2, 4], 0)).toEqual({
      online: 0,
      leftOut: [],
      windows: { launched: true },
      added: [],
    });
    expect(state().queueLength).toBe(2);
  });

  it("starts a whole list at random when shuffled, as the Rust side does (KAN-123)", async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((id) => row(id));
    rows[0][2] = 1; // Unreadable.
    rows[1][2] = 2; // Gone.
    rows[2][1] = 2; // Only on OneDrive.
    const { player, control, state } = await setup(rows);
    const starts = (ids: number[], more = {}) => {
      const seen = new Set<number | undefined>();
      for (let i = 0; i < 200; i++) {
        expect(player.handle("audio_add", { ids, mode: "play", ...more })).toMatchObject({
          online: 0,
        });
        seen.add(state().current?.id);
      }
      return [...seen].sort();
    };
    expect(starts([1, 2, 3, 4, 5, 6])).toEqual([1]);
    control({ action: "shuffle", shuffle: true });
    expect(starts([1, 2, 3, 4, 5, 6])).toEqual([4, 5, 6]);
    // A row double clicked plays first; a mix, its closest track.
    expect(starts([4, 5, 6], { start: 1 })).toEqual([5]);
    // Only one on OneDrive to play: asked. None known to play: the first.
    expect(player.handle("audio_add", { ids: [1, 3], mode: "play" })).toMatchObject({ online: 1 });
    expect(starts([1, 2])).toEqual([1]);
    expect(starts([4, 5, 6], { mode: "mix" })).toEqual([4]);
  });

  it("keeps where its queue was played from, as the Rust side does (KAN-96)", async () => {
    const { player, control, state } = await setup([row(1), row(2)]);
    const list = { kind: "playlist", id: 4 };
    player.handle("audio_add", { ids: [1], start: 0, mode: "play", origin: list });
    expect(state().origin).toEqual(list);
    // Added to it: still that list's queue.
    player.handle("audio_add", { ids: [2], mode: "last", origin: { kind: "favorites" } });
    expect(state().origin).toEqual(list);
    // Played from no list (a file of the Explorer), then emptied.
    player.handle("audio_add", { ids: [2], start: 0, mode: "play" });
    expect(state().origin).toBeNull();
    player.handle("audio_add", { ids: [1], start: 0, mode: "play", origin: list });
    expect(control({ action: "clear" }).origin).toBeNull();
  });

  it("answers each button", async () => {
    const rows = [row(1, { durationMs: 600_000 }), row(2), row(3), row(4, { status: 2 })];
    const { player, control } = await setup(rows);
    // Nothing playing: next and back do nothing.
    expect(control({ action: "next" }).at).toBeNull();
    player.handle("audio_add", { ids: [1, 2], mode: "play" });
    player.handle("audio_add", { ids: [3], mode: "next" });
    player.handle("audio_add", { ids: [4], mode: "last" });
    const queue = () => (player.handle("audio_queue", { from: 0 }) as Playable[]).map((p) => p.id);
    expect(queue()).toEqual([1, 3, 2, 4]);
    expect(player.handle("audio_queue_ids")).toEqual([1, 3, 2, 4]);
    expect((player.handle("audio_queue", { from: 3, count: 1 }) as Playable[])[0].skip).toBe(
      "gone",
    );
    // What plays next (KAN-71): the fake plays in the queue's order.
    const coming = (args?: { count: number }) =>
      (player.handle("audio_coming", args) as Playable[]).map((p) => p.id);
    expect(coming({ count: 2 })).toEqual([3, 2]);
    expect(player.handle("audio_coming", { count: 1 })).toMatchObject([{ id: 3, position: 1 }]);
    expect(coming()).toEqual([3, 2, 4]);

    expect(control({ action: "toggle" }).playing).toBe(false);
    expect(control({ action: "seek", ms: 5000 }).positionMs).toBe(5000);
    // Past three seconds: the start again; then the track before.
    expect(control({ action: "previous" })).toMatchObject({ at: 0, positionMs: 0 });
    expect(control({ action: "next" }).at).toBe(1);
    expect(control({ action: "previous" }).at).toBe(0);
    expect(control({ action: "previous" }).at).toBe(0);
    expect(control({ action: "jump", position: 2 })).toMatchObject({ at: 2, playing: true });
    const at = (...places: number[]) =>
      places.map((position) => ({ position, id: queue()[position] }));
    const move = (places: number[], before: number) =>
      control({ action: "move", rows: at(...places), before }).at;
    expect(move([2], 0)).toBe(0);
    expect(queue()).toEqual([2, 1, 3, 4]);
    expect(move([1], 4)).toBe(0);
    expect(move([3], 0)).toBe(1);
    // Several, together and in their order.
    expect(move([1, 3], 0)).toBe(0);
    expect(queue()).toEqual([2, 4, 1, 3]);
    // A row whose track moved since: nothing (KAN-89).
    const stale = { position: 0, id: 3 };
    expect(control({ action: "move", rows: [stale], before: 4 }).at).toBe(0);
    expect(control({ action: "jump", ...stale }).at).toBe(0);
    control({ action: "remove", rows: [stale] });
    control({ action: "removeAfter", row: stale });
    expect(queue()).toEqual([2, 4, 1, 3]);
    expect(control({ action: "remove", rows: at(0) }).at).toBe(0);
    expect(control({ action: "volume", volume: 2 }).volume).toBe(1);
    expect(control({ action: "mute", muted: true }).muted).toBe(true);
    expect(control({ action: "repeat", repeat: "all" }).repeat).toBe("all");
    expect(control({ action: "shuffle", shuffle: true }).shuffle).toBe(true);
    // Round again: the end goes back to the first, the start to the last.
    control({ action: "jump", position: 2 });
    expect(coming()).toEqual(queue().slice(0, 2));
    expect(control({ action: "next" }).at).toBe(0);
    expect(control({ action: "previous" }).at).toBe(2);
    expect(control({ action: "remove", rows: at(2) })).toMatchObject({
      at: null,
      playing: false,
    });
    const cleared = control({ action: "clear" });
    expect(cleared).toMatchObject({ queueLength: 0, at: null, playing: false });
    // Played from the start again, once tracks are there.
    player.handle("audio_add", { ids: [2], mode: "last" });
    expect(control({ action: "toggle" })).toMatchObject({ at: 0, playing: true });
    // Repeat one: the track again.
    control({ action: "repeat", repeat: "one" });
    expect(control({ action: "next" }).at).toBe(0);
  });

  it("puts back the rows taken out, as engine.rs (KAN-175)", async () => {
    const { player, control, state } = await setup([1, 2, 3, 4, 5].map((id) => row(id)));
    const ids = () => player.handle("audio_queue_ids");
    const rows = (...places: number[]) =>
      places.map((position) => ({ position, id: (ids() as number[])[position] }));
    // Nothing left the queue yet.
    expect(control({ action: "refill" })).toMatchObject({ queueLength: 0, canRefill: false });
    const origin = { kind: "favorites" };
    player.handle("audio_add", { ids: [1, 2, 3, 4, 5], start: 2, mode: "play", origin });
    control({ action: "seek", ms: 2000 });
    // « Retirer la suite »: the track playing goes on.
    const short = control({ action: "removeAfter", row: rows(0)[0] });
    expect(short).toMatchObject({ queueLength: 2, at: 1, positionMs: 2000, canRefill: true });
    expect(control({ action: "refill" })).toMatchObject({ at: 2, playing: true, canRefill: false });
    expect(ids()).toEqual([1, 2, 3, 4, 5]);
    // The one playing gone, the next one plays, and goes on.
    expect(control({ action: "remove", rows: rows(0, 2) })).toMatchObject({ at: 1, positionMs: 0 });
    expect(control({ action: "refill" })).toMatchObject({ at: 3, playing: true });
    // Emptied: back where it was.
    control({ action: "seek", ms: 1000 });
    expect(control({ action: "clear" })).toMatchObject({ origin: null, playing: false });
    expect(control({ action: "refill" })).toMatchObject({ at: 3, positionMs: 1000, origin });
    // Another queue: nothing comes back.
    control({ action: "clear" });
    player.handle("audio_add", { ids: [2], mode: "play" });
    expect(state().canRefill).toBe(false);
  });

  it("always goes to the track before once set, as engine.rs (KAN-145)", async () => {
    const { player, control } = await setup([row(1), row(2), row(3)]);
    player.handle("audio_add", { ids: [1, 2, 3], start: 2, mode: "play" });
    control({ action: "seek", ms: 9000 });
    expect(control({ action: "alwaysPrevious", on: true }).alwaysPrevious).toBe(true);
    expect(control({ action: "previous" })).toMatchObject({ at: 1, positionMs: 0 });
    expect(control({ action: "previous" }).at).toBe(0);
    // The first one: its start, or the last when the queue repeats.
    control({ action: "seek", ms: 9000 });
    expect(control({ action: "previous" })).toMatchObject({ at: 0, positionMs: 0 });
    control({ action: "repeat", repeat: "all" });
    control({ action: "seek", ms: 9000 });
    expect(control({ action: "previous" }).at).toBe(2);
  });

  it("plays from the start, stops, and stops after the track (KAN-75)", async () => {
    const rows = [row(1, { durationMs: 600_000 }), row(2, { durationMs: 250 }), row(3)];
    const { player, control, state } = await setup(rows);
    // Nothing playing: nowhere to move.
    expect(control({ action: "seekBy", ms: 5000 }).positionMs).toBe(0);
    // Nothing chosen yet: « Lecture » starts the queue's first.
    player.handle("audio_add", { ids: [1, 2, 3], mode: "last" });
    expect(control({ action: "play" })).toMatchObject({ at: 0, playing: true });
    expect(control({ action: "seekBy", ms: 5000 }).positionMs).toBe(5000);
    // Playing: from its start.
    expect(control({ action: "play" }).positionMs).toBe(0);
    expect(control({ action: "seekBy", ms: -5000 }).positionMs).toBe(0);
    expect(control({ action: "seekBy", ms: 900_000 }).positionMs).toBe(599_000);
    expect(control({ action: "stop" })).toMatchObject({ at: 0, playing: false, positionMs: 0 });
    control({ action: "play" });
    expect(control({ action: "fadeOut" })).toMatchObject({ playing: false, positionMs: 0 });
    // Stop after this one: the next waits at its start, once.
    control({ action: "jump", position: 1 });
    expect(control({ action: "stopAfter", on: true }).stopAfter).toBe(true);
    for (let i = 0; i < 200 && state().playing; i++) await wait(5);
    expect(state()).toMatchObject({ at: 2, playing: false, positionMs: 0, stopAfter: false });
    // A stop undoes it too.
    control({ action: "stopAfter", on: true });
    expect(control({ action: "stop" }).stopAfter).toBe(false);
  });

  it("plays one track again when it repeats it", async () => {
    const rows = [row(1, { durationMs: 250 }), row(2)];
    const { player, control, state } = await setup(rows);
    control({ action: "repeat", repeat: "one" });
    player.handle("audio_add", { ids: [1, 2], start: 0, mode: "play" });
    // Each time again is a playback of its own (KAN-48). Waited for, up to
    // a second: the timers run late on a busy machine.
    for (let i = 0; i < 50 && rows[0][30] <= 1; i++) await wait(20);
    expect(state()).toMatchObject({ at: 0, playing: true });
    expect(rows[0][30]).toBeGreaterThan(1);
  });

  it("counts a playback once, and a track passed before it counted (KAN-48)", async () => {
    const long = 600_000;
    const rows = [row(1), row(2, { durationMs: long }), row(3, { durationMs: long })];
    const { player, control, state } = await setup(rows);
    const heard: ListenCounts[] = [];
    await listen<ListenCounts>(PLAYER_EVENTS.heard, (e) => {
      heard.push(e.payload);
    });
    player.handle("audio_add", { ids: [1, 2, 3], mode: "play" });
    // Half of a track of a second heard: counted, once; then the next one.
    for (let i = 0; i < 100 && state().at !== 1; i++) await wait(2);
    for (let i = 0; i < 50 && heard.length === 0; i++) await wait(2);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ id: 1, plays: 1, skips: 0 });
    expect(heard[0].playedMs).toBe(rows[0][31]);
    expect(rows[0][30]).toBe(1);
    // Passed long before 30 s: a skip, not a play.
    control({ action: "next" });
    for (let i = 0; i < 50 && heard.length === 1; i++) await wait(2);
    expect(heard[1]).toEqual({ id: 2, plays: 0, playedMs: null, skips: 1 });
    expect(rows[1][32]).toBe(1);
  });

  it("plays each track at its gain, by the rules of the Rust side (KAN-63)", async () => {
    const tagged = (
      r: TrackRow,
      album: string | null,
      gain: number | null,
      albumGain: number | null,
    ) => {
      r[8] = album;
      r[28] = gain;
      r[29] = albumGain;
      return r;
    };
    // The album's artist, else the track's: 1 and 2 are of one album.
    const noAlbumArtist = (r: TrackRow) => {
      r[7] = null;
      return r;
    };
    const noArtist = (r: TrackRow) => {
      r[6] = null;
      return noAlbumArtist(r);
    };
    const rows = [
      tagged(row(1), "A", -800, -600),
      noAlbumArtist(tagged(row(2), "A", -700, -600)),
      tagged(row(3), "B", -900, -400),
      noArtist(tagged(row(4), "C", null, null)),
    ];
    const { player, control, state } = await setup(rows);
    expect(state()).toMatchObject({
      gain: null,
      leveling: { mode: "auto", preampDb: 0, fallbackDb: -6 },
    });
    player.handle("audio_add", { ids: [1, 2, 3, 4], start: 0, mode: "play" });
    // Automatic: an album in order at the album's gain, a track alone at its own.
    expect(state().gain).toEqual({ source: "album", db: -6, limited: false });
    control({ action: "jump", position: 2 });
    expect(state().gain).toMatchObject({ source: "track", db: -9 });
    control({ action: "jump", position: 3 });
    expect(state().gain).toMatchObject({ source: "fallback", db: -6 });

    const set = (leveling: Leveling) => control({ action: "leveling", leveling });
    expect(set({ mode: "track", preampDb: 40, fallbackDb: -3 }).leveling).toEqual({
      mode: "track",
      preampDb: 12,
      fallbackDb: -3,
    });
    expect(state().gain).toMatchObject({ source: "fallback", db: -3 });
    control({ action: "jump", position: 0 });
    expect(state().gain).toMatchObject({ source: "track", db: 4 });
    set({ mode: "album", preampDb: 0, fallbackDb: -6 });
    control({ action: "jump", position: 2 });
    expect(state().gain).toMatchObject({ source: "album", db: -4 });
    expect(set({ mode: "off", preampDb: 0, fallbackDb: -20 })).toMatchObject({
      leveling: { fallbackDb: -12 },
      gain: { source: "off", db: 0 },
    });
  });

  it("keeps its crossfade and equalizer, and stops on its sleep timer (KAN-92)", async () => {
    const of = (r: TrackRow, album: string) => {
      r[8] = album;
      return r;
    };
    const short = { durationMs: 250 };
    const rows = [
      of(row(1, short), "A"),
      of(row(2, short), "A"),
      of(row(3, short), "B"),
      of(row(4, short), "C"),
      row(5, { durationMs: 600_000 }),
    ];
    const { player, control, state } = await setup(rows);
    expect(state()).toMatchObject({
      crossfade: { seconds: 2, albumsGapless: true },
      equalizer: FLAT_EQUALIZER,
      sleep: null,
    });
    // As the Rust side, within bounds.
    const crossfade = { seconds: 20.04, albumsGapless: false };
    expect(control({ action: "crossfade", crossfade }).crossfade).toEqual({
      seconds: 12,
      albumsGapless: false,
    });
    const equalizer = { on: true, preset: "loud" as Preset, gains: [40, -40, 3] };
    expect(control({ action: "equalizer", equalizer }).equalizer).toEqual({
      on: true,
      preset: "custom",
      gains: [12, -12, 3, 0, 0, 0, 0, 0, 0, 0],
    });
    const stopped = async () => {
      for (let i = 0; i < 200 && state().playing; i++) await wait(5);
      return state();
    };

    // The end of the album: its last track plays on to its end, the next waits.
    player.handle("audio_add", { ids: [1, 2, 3, 4], start: 0, mode: "play" });
    expect(control({ action: "sleep", sleep: { kind: "album" } }).sleep).toEqual({
      kind: "album",
      endsAtMs: null,
    });
    expect(await stopped()).toMatchObject({ at: 2, playing: false, positionMs: 0, sleep: null });
    // The end of the queue, even repeated.
    control({ action: "repeat", repeat: "all" });
    control({ action: "sleep", sleep: { kind: "queue" } });
    control({ action: "toggle" });
    expect(await stopped()).toMatchObject({ at: 0, playing: false, sleep: null });
    // The end of the track.
    control({ action: "sleep", sleep: { kind: "track" } });
    control({ action: "toggle" });
    expect(await stopped()).toMatchObject({ at: 1, playing: false, sleep: null });

    // Minutes: one to twelve hours, paused where it is once over.
    expect(control({ action: "sleep", sleep: { kind: "minutes", minutes: 0 } }).sleep).toBeNull();
    player.handle("audio_add", { ids: [5], start: 0, mode: "play" });
    const set = control({ action: "sleep", sleep: { kind: "minutes", minutes: 15 } }).sleep;
    expect(set).toMatchObject({ kind: "minutes", minutes: 15 });
    const ends = set?.endsAtMs ?? 0;
    expect(ends - Date.now()).toBeGreaterThan(899_000);
    expect(control({ action: "sleep", sleep: null }).sleep).toBeNull();
    control({ action: "sleep", sleep: { kind: "minutes", minutes: 1 } });
    await wait(20);
    const later = vi.spyOn(Date, "now").mockReturnValue(ends);
    try {
      const paused = await stopped();
      expect(paused).toMatchObject({ at: 0, playing: false, sleep: null });
      expect(paused.positionMs).toBeGreaterThan(0);
    } finally {
      later.mockRestore();
    }
  });

  it("asks before a track to start that is only on OneDrive", async () => {
    const rows = [row(1, { library: 2 }), row(2)];
    const { player, state } = await setup(rows);
    expect(player.handle("audio_add", { ids: [1, 2], start: 0, mode: "play" })).toMatchObject({
      online: 1,
    });
    expect(state().queueLength).toBe(0);
    player.handle("audio_add", { ids: [1, 2], start: 0, mode: "play", allowOnline: true });
    expect(state().queueLength).toBe(2);
    // Added to the queue: not asked.
    player.handle("audio_add", { ids: [1], mode: "last" });
    expect(state().queueLength).toBe(3);
    // Nothing given.
    player.handle("audio_add", { mode: "play" });
    expect(state()).toMatchObject({ queueLength: 0, at: null });
    expect(player.handle("audio_queue")).toEqual([]);
    expect(player.handle("audio_queue_ids")).toEqual([]);
    expect(player.handle("audio_coming")).toEqual([]);
  });

  it("goes on by itself with an endless queue, or once asked as it ended (KAN-95)", async () => {
    const rows = [1, 2, 3, 4, 5, 6].map((id) => row(id));
    const { player, control, state } = await setup(rows);
    const close = vi.fn((_: number[], without: number[], size: number) =>
      [4, 5, 6].filter((id) => !without.includes(id)).slice(0, size),
    );
    audio = createMockAudio((id) => rows.find((r) => r[0] === id), 1, 0, {}, close);
    const fake = audio;
    const send = (c: Control) => fake.handle("audio_control", { control: c }) as PlayerState;
    const now = () => fake.handle("audio_state") as PlayerState;

    // Off: the queue ends, and says so.
    fake.handle("audio_add", { ids: [1, 2], start: 1, mode: "play" });
    expect(fake.handle("audio_continue")).toBe(0);
    expect(send({ action: "next" })).toMatchObject({ playing: false, ended: true });
    expect(close).not.toHaveBeenCalled();
    expect(fake.handle("audio_continue")).toBe(3);
    expect(close).toHaveBeenCalledWith([2], [1, 2, 4, 5, 6], 50);
    expect(now()).toMatchObject({ at: 2, playing: true, ended: false, queueLength: 5 });
    // Everything is in the queue: nothing to add.
    send({ action: "jump", position: 4 });
    send({ action: "next" });
    expect(fake.handle("audio_continue")).toBe(0);

    // On: more tracks before its end, but for a queue that stops anyway.
    expect(send({ action: "endless", on: true }).endless).toBe(true);
    for (const stop of [
      { action: "repeat", repeat: "all" },
      { action: "stopAfter", on: true },
      { action: "sleep", sleep: { kind: "queue" } },
    ] satisfies Control[]) {
      fake.handle("audio_add", { ids: [1, 2, 3], start: 0, mode: "mix" });
      send(stop);
      await wait(8);
      send({ action: "toggle" });
      expect(now().queueLength).toBe(3);
      send({ action: "repeat", repeat: "off" });
      send({ action: "stopAfter", on: false });
      send({ action: "sleep", sleep: null });
    }
    fake.handle("audio_add", { ids: [1, 2, 3], start: 0, mode: "mix" });
    send({ action: "sleep", sleep: { kind: "minutes", minutes: 30 } });
    close.mockClear();
    await vi.waitFor(() => {
      expect(now().queueLength).toBe(6);
    });
    // The first call: on a slow PC, it has played on and asked again.
    expect(close.mock.calls[0]).toEqual([[3], expect.anything(), 10]);

    // Without a library to look in: the queue ends as before.
    player.handle("audio_add", { ids: [1], start: 0, mode: "play" });
    control({ action: "endless", on: true });
    await wait(5);
    expect(state().queueLength).toBe(1);
    player.dispose();
  });
});
