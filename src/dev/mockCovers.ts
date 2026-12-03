// The fake covers of the browser preview and the component tests
// (KAN-33): an album's pictures made up from its tracks (one front cover
// shared, another on the last track of a longer album, a back cover on the
// first, a cover.jpg in some folders), drawn in SVG, and changes of covers
// with their progress and their undo.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  COVER_EVENTS,
  FOLDER_KEY,
  type AlbumPictures,
  type CoverChange,
  type CoverSource,
  type PictureInfo,
} from "../lib/coverEdit";
import type { LibraryError } from "../lib/libraries";
import type { TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";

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

/** `rowById` finds a fake track; `stepMs` paces the writing. */
export function createMockCovers(rowById: (id: unknown) => TrackRow | undefined, stepMs: number) {
  /** The cover each track was given since, by id. */
  const given = new Map<number, string | null>();
  let last: { change: CoverChange; before: Map<number, string | null | undefined> } | null = null;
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

  function pictures(ids: number[]): AlbumPictures {
    const all = rows(ids);
    const found = new Map<string, PictureInfo>();
    const add = (key: string, front: boolean, kind: PictureInfo["kind"]) => {
      const seen = found.get(key);
      if (seen) seen.tracks += 1;
      else {
        found.set(key, {
          key,
          kind,
          mime: "image/jpeg",
          width: front ? 1_200 : 600,
          height: front ? 1_200 : 600,
          bytes: 180_000 + (hash(key) % 90_000),
          tracks: 1,
          front,
        });
      }
    };
    let without = 0;
    all.forEach((row, index) => {
      const front = frontOf(row, index, all);
      if (front) add(front, true, "front");
      else without += 1;
      if (index === 0 && row[19]) add(`dos-${row[8] ?? row[5]}`, false, "back");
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

  /** Gives the tracks of `ids` the cover `key` (null: none), step by step. */
  async function write(ids: number[], covers: (id: number) => string | null): Promise<TagReport> {
    const all = rows(ids);
    const total = all.length;
    cancel.asked = false;
    const before = new Map<number, string | null | undefined>();
    let written = 0;
    void emit(COVER_EVENTS.progress, { done: 0, total });
    for (const row of all) {
      await wait(stepMs);
      if (stopped()) break;
      before.set(row[0], given.get(row[0]));
      given.set(row[0], covers(row[0]));
      written += 1;
      void emit(COVER_EVENTS.progress, { done: written, total });
    }
    if (written > 0) last = { change: { doneMs: Date.now(), files: written }, before };
    return { written, unchanged: 0, refused: [], moreRefused: 0, cancelled: cancel.asked };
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
        if (!last) return refuse({ code: "no_cover_change" });
        const { before } = last;
        last = null;
        return write([...before.keys()], (id) => before.get(id) ?? null).then((report) => {
          for (const [id, cover] of before) {
            if (cover === undefined) given.delete(id);
          }
          last = null;
          return report;
        });
      }
      case "cover_last":
        return last?.change ?? null;
      case "cover_cancel":
        cancel.asked = true;
        return null;
      default:
        return NOT_MINE;
    }
  }

  return { handle };
}
