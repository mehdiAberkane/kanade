// The fake covers of the browser preview and the component tests
// (KAN-33): an album's pictures made up from its tracks (one front cover
// shared, another on the last track of a longer album, a back cover on the
// first, a cover.jpg in some folders), drawn in SVG, and changes of covers
// with their progress and their undo. The covers made lighter (KAN-58):
// estimated, written and undone as cover_lighten.rs does, the pictures of
// the tracks those of the fake Santé (mockHealth.ts).
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  COVER_EVENTS,
  FOLDER_KEY,
  lightens,
  type AlbumPictures,
  type CoverChange,
  type CoverSource,
  type LightenOptions,
  type LightenPreview,
  type LightenReport,
  type PictureInfo,
} from "../lib/coverEdit";
import type { LibraryError } from "../lib/libraries";
import type { TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { hex, mockCover, type FakeCover } from "./mockHealth";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a cover command");

function refuse(error: LibraryError): Promise<never> {
  // The Rust side rejects with the error itself, not an Error.
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function hash(text: string): number {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/** A picture drawn for `key`, with a word on it: the part before the first dash. */
export function draw(key: string): Uint8Array<ArrayBuffer> {
  const hue = hash(key) % 360;
  const word = key.split("-")[0].toUpperCase();
  return new TextEncoder().encode(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">',
      `<rect width="100" height="100" fill="hsl(${String(hue)} 55% 45%)"/>`,
      '<text x="50" y="58" font-family="Segoe UI, sans-serif" font-size="16"',
      ` text-anchor="middle" fill="white">${word}</text></svg>`,
    ].join(""),
  );
}

const idsOf = (args: InvokeArgs | undefined) => (args as { ids?: number[] } | undefined)?.ids ?? [];

/** A picture of a fake track's tags. */
interface Fake {
  key: string;
  kind: PictureInfo["kind"];
  front: boolean;
  width: number;
  height: number;
  bytes: number;
}

/** A picture heavier than this is made lighter at its size, as HEAVY_BYTES of cover_lighten.rs. */
const HEAVY_BYTES = 1_048_576;

/** A picture of `fake` brought down to `side`, or itself when small and light enough. */
function smaller(fake: Fake, side: number): Fake {
  const longest = Math.max(fake.width, fake.height);
  const big = longest > side || fake.bytes > HEAVY_BYTES;
  if (!big) return fake;
  const scale = Math.min(1, side / longest);
  const width = Math.round(fake.width * scale);
  const height = Math.round(fake.height * scale);
  // A JPEG of quality 90 of a photo: about a tenth of a byte per pixel.
  const bytes = Math.round(width * height * 0.11);
  return { ...fake, key: `${fake.key}@${String(Math.max(width, height))}`, width, height, bytes };
}

/** The pictures of a track made lighter as `options` say. */
function lighter(list: Fake[], options: LightenOptions): Fake[] {
  // A fake track's pictures always count a front cover among them.
  const stays = (p: Fake) => options.strip === "none" || (options.strip === "others" && p.front);
  return list.filter(stays).map((p) => (options.shrink === null ? p : smaller(p, options.shrink)));
}

const sameList = (a: Fake[], b: Fake[]) =>
  a.length === b.length && a.every((p, i) => p.key === b[i].key);

const weight = (list: Fake[]) => list.reduce((sum, p) => sum + p.bytes, 0);

/** `rowById` finds a fake track; `stepMs` paces the writing. */
export function createMockCovers(rowById: (id: unknown) => TrackRow | undefined, stepMs: number) {
  /** The cover each track was given since, by id. */
  const given = new Map<number, string | null>();
  /** The pictures of each track made lighter since, by id (KAN-58). */
  const light = new Map<number, Fake[]>();
  /** The changes an undo undoes, the last one last, as the journal of the Rust side. */
  const done: { change: CoverChange; undo: () => Promise<TagReport> }[] = [];
  /** The estimate running: a newer one, or the window closed, stops it. */
  let estimate = 0;
  let staged = false;
  let chosen = 0;
  /** Asked to stop, by another call while one writes. */
  const cancel = { asked: false };
  const stopped = () => cancel.asked;

  /** The fake tracks of `ids`, each once, as the Rust side takes them. */
  function rows(ids: number[]): TrackRow[] {
    return [...new Set(ids)].flatMap((id) => {
      const row = rowById(id);
      return row ? [row] : [];
    });
  }

  /** The front cover of the track at `index` of `all`, or null. */
  function frontOf(row: TrackRow, index: number, all: TrackRow[]): string | null {
    const set = given.get(row[0]);
    if (set !== undefined) return set;
    if (!row[19]) return null;
    const album = row[8] ?? row[5];
    // A longer album: its last track has another cover.
    return all.length > 3 && index === all.length - 1 ? `autre-${album}` : `pochette-${album}`;
  }

  /**
   * The pictures of the track at `index` of `all`: made lighter since, or
   * its front cover (one given since: 1 200 px; else the fake Santé's) and
   * a back cover on the first.
   */
  function picturesOf(row: TrackRow, index: number, all: TrackRow[]): Fake[] {
    const lightened = light.get(row[0]);
    if (lightened) return lightened;
    const list: Fake[] = [];
    const front = frontOf(row, index, all);
    if (front) {
      const cover = given.has(row[0]) ? null : mockCover(row);
      list.push({
        key: front,
        kind: "front",
        front: true,
        width: cover?.[0] ?? 1_200,
        height: cover?.[1] ?? 1_200,
        bytes: cover?.[2] ?? 180_000 + (hash(front) % 90_000),
      });
    }
    if (index === 0 && row[19]) {
      const key = `dos-${row[8] ?? row[5]}`;
      list.push({
        key,
        kind: "back",
        front: false,
        width: 600,
        height: 600,
        bytes: 180_000 + (hash(key) % 90_000),
      });
    }
    return list;
  }

  function pictures(ids: number[]): AlbumPictures {
    const all = rows(ids);
    const found = new Map<string, PictureInfo>();
    let without = 0;
    all.forEach((row, index) => {
      const list = picturesOf(row, index, all);
      if (!list.some((p) => p.front)) without += 1;
      for (const p of list) {
        const seen = found.get(p.key);
        if (seen) seen.tracks += 1;
        else {
          found.set(p.key, {
            key: p.key,
            kind: p.kind,
            mime: "image/jpeg",
            width: p.width,
            height: p.height,
            bytes: p.bytes,
            tracks: 1,
            front: p.front,
          });
        }
      }
    });
    const album = all[0]?.[8] ?? "";
    return {
      tracks: new Set(ids).size,
      read: all.length,
      without,
      pictures: [...found.values()].sort((a, b) => Number(b.front) - Number(a.front)),
      folder:
        all.length > 0 && hash(album) % 2 === 0
          ? { name: "cover.jpg", width: 1_400, height: 1_400, bytes: 312_000 }
          : null,
    };
  }

  /**
   * Gives the tracks of `ids` the cover `key` (null: none), step by step;
   * an undo is not `kept` as a change to undo.
   */
  async function write(
    ids: number[],
    covers: (id: number) => string | null,
    kept = true,
  ): Promise<TagReport> {
    const all = rows(ids);
    const total = all.length;
    cancel.asked = false;
    const before = new Map<number, string | null | undefined>();
    let written = 0;
    void emit(COVER_EVENTS.progress, { done: 0, total });
    const lightBefore = new Map<number, Fake[] | undefined>();
    for (const row of all) {
      await wait(stepMs);
      if (stopped()) break;
      before.set(row[0], given.get(row[0]));
      lightBefore.set(row[0], light.get(row[0]));
      given.set(row[0], covers(row[0]));
      light.delete(row[0]);
      written += 1;
      void emit(COVER_EVENTS.progress, { done: written, total });
    }
    if (written > 0 && kept) {
      done.push({
        change: { doneMs: Date.now(), files: written, lightened: false },
        undo: () =>
          write([...before.keys()], (id) => before.get(id) ?? null, false).then((report) => {
            for (const [id, cover] of before) {
              if (cover === undefined) given.delete(id);
              const was = lightBefore.get(id);
              if (was) light.set(id, was);
            }
            return report;
          }),
      });
    }
    return { written, unchanged: 0, refused: [], moreRefused: 0, cancelled: cancel.asked };
  }

  /** What making the covers of `ids` lighter does to each track that changes. */
  function lightening(ids: number[], options: LightenOptions) {
    const all = rows(ids);
    return all.map((row, index) => {
      const before = picturesOf(row, index, all);
      const after = lighter(before, options);
      return { row, before, after, same: sameList(before, after) };
    });
  }

  async function preview(ids: number[], options: LightenOptions): Promise<LightenPreview | null> {
    if (!lightens(options)) return refuse({ code: "invalid_lighten" });
    const run = ++estimate;
    const each = lightening(ids, options);
    const total = each.length;
    const found: LightenPreview = {
      tracks: total,
      files: 0,
      shrunk: 0,
      removed: 0,
      bytesBefore: 0,
      bytesAfter: 0,
      unchanged: 0,
      left: 0,
    };
    void emit(COVER_EVENTS.lightenProgress, { done: 0, total });
    for (const [read, change] of each.entries()) {
      // Read 25 files a step: a selection of thousands of files takes a while.
      if (read % 25 === 0) await wait(stepMs);
      if (run !== estimate) return null;
      if (change.same) found.unchanged += 1;
      else {
        found.files += 1;
        found.shrunk += change.after.filter(
          (p) => !change.before.some((b) => b.key === p.key),
        ).length;
        found.removed += change.before.length - change.after.length;
        found.bytesBefore += weight(change.before);
        found.bytesAfter += weight(change.after);
      }
      if (read % 25 === 24) void emit(COVER_EVENTS.lightenProgress, { done: read + 1, total });
    }
    void emit(COVER_EVENTS.lightenProgress, { done: total, total });
    return found;
  }

  async function lighten(ids: number[], options: LightenOptions): Promise<LightenReport> {
    if (!lightens(options)) return refuse({ code: "invalid_lighten" });
    estimate += 1;
    const each = lightening(ids, options);
    const total = each.length;
    cancel.asked = false;
    const before = new Map<number, Fake[] | undefined>();
    let [written, unchanged, sizeBefore, sizeAfter] = [0, 0, 0, 0];
    void emit(COVER_EVENTS.progress, { done: 0, total });
    for (const [at, change] of each.entries()) {
      await wait(stepMs);
      if (stopped()) break;
      if (change.same) unchanged += 1;
      else {
        const id = change.row[0];
        before.set(id, light.get(id));
        light.set(id, change.after);
        written += 1;
        sizeBefore += change.row[16];
        sizeAfter += change.row[16] - weight(change.before) + weight(change.after);
      }
      void emit(COVER_EVENTS.progress, { done: at + 1, total });
    }
    if (written > 0) {
      done.push({
        change: { doneMs: Date.now(), files: written, lightened: true },
        undo: async () => {
          let back = 0;
          void emit(COVER_EVENTS.progress, { done: 0, total: before.size });
          for (const [id, was] of before) {
            await wait(stepMs);
            if (was) light.set(id, was);
            else light.delete(id);
            back += 1;
            void emit(COVER_EVENTS.progress, { done: back, total: before.size });
          }
          return { written: back, unchanged: 0, refused: [], moreRefused: 0, cancelled: false };
        },
      });
    }
    return {
      written,
      unchanged,
      refused: [],
      moreRefused: 0,
      cancelled: cancel.asked,
      sizeBefore,
      sizeAfter,
    };
  }

  /**
   * A track's cover made lighter since, as the fake Santé reads it: null
   * when none is left, undefined when unchanged.
   */
  function coverOf(id: number): FakeCover | null | undefined {
    const list = light.get(id);
    if (!list) return undefined;
    // A fake track's pictures always count a front cover among them.
    const cover = list.find((p) => p.front);
    return cover ? [cover.width, cover.height, cover.bytes, hex(hash(cover.key))] : null;
  }

  function set(ids: number[], source: CoverSource): Promise<TagReport> | null {
    let key: string;
    switch (source.kind) {
      case "file":
        chosen += 1;
        key = `choisie-${String(chosen)}`;
        break;
      case "staged":
        if (!staged) return refuse({ code: "no_staged_cover" });
        staged = false;
        key = "collée";
        break;
      case "picture":
        key = source.key === FOLDER_KEY ? "dossier" : source.key;
        break;
      case "online":
        // The image picked, checked by the fake online (mockOnline.ts).
        key = `en ligne-${source.image}`;
        break;
    }
    return write(ids, () => key);
  }

  /** Answers a cover command, or NOT_MINE. */
  function handle(cmd: string, args?: InvokeArgs): unknown {
    switch (cmd) {
      case "cover_pictures":
        return pictures(idsOf(args));
      case "cover_picture":
        return draw((args as { key: string }).key);
      case "cover_stage":
        staged = true;
        return null;
      case "cover_set":
        return set(idsOf(args), (args as { source: CoverSource }).source);
      case "cover_extract": {
        const found = pictures(idsOf(args));
        const name = rows(idsOf(args))[0]?.[8] ?? "Musique";
        if (found.folder) return { written: [], kept: [name], without: [] };
        if (!found.pictures.some((p) => p.front)) return { written: [], kept: [], without: [name] };
        return { written: [name], kept: [], without: [] };
      }
      case "cover_undo": {
        const last = done.pop();
        return last ? last.undo() : refuse({ code: "no_cover_change" });
      }
      case "cover_lighten_preview":
        return preview(idsOf(args), (args as { options: LightenOptions }).options);
      case "cover_lighten":
        return lighten(idsOf(args), (args as { options: LightenOptions }).options);
      case "cover_lighten_stop":
        estimate += 1;
        return null;
      case "cover_last":
        return done.length > 0 ? done[done.length - 1].change : null;
      case "cover_cancel":
        cancel.asked = true;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle, coverOf };
}
