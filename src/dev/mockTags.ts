// The fake writing of tags of the browser preview and the component tests
// (KAN-7): the fake tracks' rows changed in place, the progress sent as the
// Rust side sends it, and a journal to undo the last change. The tracks of
// library 2 (OneDrive) are refused: their files are only online. The
// ratings written into the files (KAN-49) are kept by track, as the files'.
// The journal shows as the history of the changes (KAN-54), each of which
// can be undone; the lyrics written into the tags (KAN-64, mockLyrics.ts)
// are changes of it.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
import {
  fieldError,
  TAGS_PROGRESS,
  type FileFields,
  type Refusal,
  type TagChange,
  type TagField,
  type TagReport,
  type TagValues,
} from "../lib/tags";
import {
  FILES_PAGE,
  type PastChange,
  type PastEdit,
  type PastFiles,
  type TagItems,
  type TagKey,
} from "../lib/tagHistory";
import type { TrackRow } from "../lib/tracks";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a tag command");

/** Where each field is in a row (listing.rs). */
const COLUMN: Record<TagField, number> = {
  title: 5,
  artist: 6,
  albumArtist: 7,
  album: 8,
  track: 9,
  disc: 10,
  year: 11,
  genre: 12,
};
const NUMBERS = new Set<TagField>(["track", "disc", "year"]);
/** The title and whether it is the file's name: what a change touches. */
const KEPT = [5, 6, 7, 8, 9, 10, 11, 12, 20];

type Kept = TrackRow[keyof TrackRow][];

interface Edit {
  row: TrackRow;
  before: Kept;
  after: Kept;
}

/** A rating written into a file: its stars before (null: none) and after. */
interface RatingEdit {
  row: TrackRow;
  stars: { before: number | null; after: number };
}

/** The lyrics in a track's tags, as the fake files hold them. */
export interface MockTagLyrics {
  of: (row: TrackRow) => string | null;
  put: (row: TrackRow, text: string | null) => void;
}

/** Lyrics written into a file's tags; null for none. */
export interface LyricsEdit {
  row: TrackRow;
  /** Where they are, to put back those before. */
  held: MockTagLyrics;
  lyrics: { before: string | null; after: string | null };
}

type AnyEdit = Edit | RatingEdit | LyricsEdit;

interface Change {
  id: number;
  doneMs: number;
  edits: AnyEdit[];
  undone: boolean;
  undoneMs?: number;
}

/** The item each kept column holds, in the Rust side's order; the last says untitled. */
const KEYS: TagKey[] = [
  "title",
  "artist",
  "albumArtist",
  "album",
  "track",
  "disc",
  "year",
  "genre",
];

/** What a file held, or holds, in its items: no title tag when untitled. */
function items(values: Kept, keys: TagKey[]): TagItems {
  const untitled = values[KEPT.length - 1] === true;
  return Object.fromEntries(
    keys.map((key) => {
      const value = values[KEYS.indexOf(key)];
      const none = value === null || (key === "title" && untitled);
      return [key, none ? [] : [String(value)]];
    }),
  );
}

/** The items an edit changed. */
function editKeys(edit: AnyEdit): TagKey[] {
  if ("stars" in edit) return ["rating"];
  if ("lyrics" in edit) return ["lyrics"];
  return KEYS.filter(
    (_, i) => edit.before[i] !== edit.after[i] || (i === 0 && edit.before[8] !== edit.after[8]),
  );
}

/** An edit as the history shows it. */
function pastEdit(edit: AnyEdit): PastEdit {
  const { row } = edit;
  const file = { id: row[0], name: fileName(row[4]), path: row[4] };
  if ("stars" in edit) {
    const { before, after } = edit.stars;
    return {
      ...file,
      before: { rating: before === null ? [] : [String(before)] },
      after: { rating: [String(after)] },
    };
  }
  if ("lyrics" in edit) {
    // Their length only, as the Rust side says them.
    const length = (text: string | null) =>
      text === null ? [] : [String(Array.from(text).length)];
    const { before, after } = edit.lyrics;
    return { ...file, before: { lyrics: length(before) }, after: { lyrics: length(after) } };
  }
  const keys = editKeys(edit);
  return { ...file, before: items(edit.before, keys), after: items(edit.after, keys) };
}

/** Kanade's rating of a track, as the list shows it, and every rated track. */
export interface MockRatings {
  of: (row: TrackRow) => number;
  all: () => TrackRow[];
}

const NO_RATINGS: MockRatings = { of: () => 0, all: () => [] };

/** The file's name, without its folder. */
export const fileName = (path: string) => path.slice(path.lastIndexOf("\\") + 1);

/** How many steps a change takes to write, whatever its size. */
const STEPS = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function refuse(error: LibraryError): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return Promise.reject(error);
}

const kept = (row: TrackRow): Kept => KEPT.map((i) => row[i]);
const same = (a: Kept, b: Kept) => a.every((value, i) => value === b[i]);
function put(row: TrackRow, values: Kept) {
  const writable = row as unknown as Kept;
  KEPT.forEach((column, i) => {
    writable[column] = values[i];
  });
}

/** The row with `values` written, as the index would read the file again. */
function written(row: TrackRow, values: TagValues): Kept {
  const copy = [...row] as unknown as Kept;
  for (const [field, raw] of Object.entries(values) as [TagField, string][]) {
    const value = raw.trim();
    if (field === "title") {
      // No title tag: the list shows the file's name.
      copy[5] = value === "" ? fileName(row[4]).replace(/\.[^.]*$/, "") : value;
      copy[20] = value === "";
    } else if (NUMBERS.has(field)) {
      copy[COLUMN[field]] = value === "" ? null : Number(value);
    } else {
      copy[COLUMN[field]] = value === "" ? null : value;
    }
  }
  return KEPT.map((i) => copy[i]);
}

export function refusalOf(row: TrackRow): Refusal | null {
  if (row[1] === 2) return { kind: "online_only" };
  if (row[2] === 2) return { kind: "gone" };
  if (row[13] === "WMA") return { kind: "unsupported" };
  return null;
}

export function createMockTags(
  rowById: (id: unknown) => TrackRow | undefined,
  stepMs: number,
  ratings: MockRatings = NO_RATINGS,
  /** The list changed: read it again. */
  changed: () => void = () => undefined,
) {
  const journal: Change[] = [];
  /** The stars each file holds, once Kanade wrote them. */
  const fileStars = new Map<unknown, number>();
  /** One change at a time, and whether it was asked to stop. */
  const job = { running: false, cancel: false };
  const stopped = () => job.cancel;
  let nextChange = 1;

  /** Writes `each` file after file, a few steps of progress, until asked to stop. */
  async function run<T>(
    files: T[],
    each: (file: T, report: TagReport) => void,
  ): Promise<TagReport> {
    if (job.running) return refuse({ code: "tags_busy" });
    job.running = true;
    job.cancel = false;
    const report: TagReport = {
      written: 0,
      unchanged: 0,
      refused: [],
      moreRefused: 0,
      cancelled: false,
    };
    const total = files.length;
    const step = Math.max(1, Math.ceil(total / STEPS));
    await emit(TAGS_PROGRESS, { done: 0, total });
    for (let done = 0; done < total; done += step) {
      await wait(stepMs / 4);
      // Asked meanwhile, by tags_cancel.
      if (stopped()) {
        report.cancelled = true;
        break;
      }
      for (const file of files.slice(done, done + step)) each(file, report);
      await emit(TAGS_PROGRESS, { done: Math.min(total, done + step), total });
    }
    job.running = false;
    return report;
  }

  function lastChange(): Change | undefined {
    return journal.filter((c) => !c.undone && c.edits.length > 0).pop();
  }

  async function write(ids: unknown[], values: TagValues): Promise<TagReport> {
    for (const [field, value] of Object.entries(values) as [TagField, string][]) {
      if (fieldError(field, value) !== null) return refuse({ code: "invalid_tag", field });
    }
    const rows = [...new Set(ids)].map(rowById).filter((row) => row !== undefined);
    return writeEach(rows.map((row) => ({ row, values })));
  }

  /** tags_write_each (KAN-53): each file its own fields, all checked first. */
  async function writeFiles(files: FileFields[]): Promise<TagReport> {
    for (const { fields } of files) {
      for (const [field, value] of Object.entries(fields) as [TagField, string][]) {
        if (fieldError(field, value) !== null) return refuse({ code: "invalid_tag", field });
      }
    }
    const seen = new Set<number>();
    const rows = files.flatMap(({ id, fields }) => {
      const row = seen.has(id) ? undefined : rowById(id);
      seen.add(id);
      return row ? [{ row, values: fields }] : [];
    });
    return writeEach(rows);
  }

  /** Writes each row's own values (the tags found online, KAN-30): one change. */
  async function writeEach(files: { row: TrackRow; values: TagValues }[]): Promise<TagReport> {
    const change: Change = { id: nextChange++, doneMs: Date.now(), edits: [], undone: false };
    const report = await run(files, ({ row, values }, report) => {
      const refusal = refusalOf(row);
      if (refusal) {
        report.refused.push({ ...refusal, id: row[0], name: fileName(row[4]) });
        return;
      }
      const before = kept(row);
      const after = written(row, values);
      if (same(before, after)) {
        report.unchanged += 1;
        return;
      }
      put(row, after);
      change.edits.push({ row, before, after });
      report.written += 1;
    });
    journal.push(change);
    return report;
  }

  /** tags_write_ratings: the ratings of `ids`, or of every rated track. */
  async function writeRatings(ids: unknown[] | undefined): Promise<TagReport> {
    const rows =
      ids === undefined
        ? ratings.all().filter((row) => row[2] === 0)
        : [...new Set(ids)]
            .map(rowById)
            .filter((row): row is TrackRow => row !== undefined && ratings.of(row) > 0);
    const change: Change = { id: nextChange++, doneMs: Date.now(), edits: [], undone: false };
    const report = await run(rows, (row, report) => {
      const refusal = refusalOf(row);
      if (refusal) {
        report.refused.push({ ...refusal, id: row[0], name: fileName(row[4]) });
        return;
      }
      const after = ratings.of(row);
      const before = fileStars.get(row[0]) ?? null;
      if (before === after) {
        report.unchanged += 1;
        return;
      }
      fileStars.set(row[0], after);
      change.edits.push({ row, stars: { before, after } });
      report.written += 1;
    });
    journal.push(change);
    return report;
  }

  /** Puts back the lyrics an edit found, unless they changed since. */
  function undoLyrics({ row, held, lyrics }: LyricsEdit, report: TagReport) {
    if (held.of(row) === lyrics.after) {
      held.put(row, lyrics.before);
      report.written += 1;
    } else {
      report.refused.push({ kind: "changed", id: row[0], name: fileName(row[4]) });
    }
  }

  /** Puts back the stars a rating edit found. */
  function undoRating({ row, stars }: RatingEdit, report: TagReport) {
    if (stars.before === null) fileStars.delete(row[0]);
    else fileStars.set(row[0], stars.before);
    report.written += 1;
  }

  /** The changes kept with files, the last one first (KAN-54). */
  function history(): PastChange[] {
    return journal
      .filter((c) => c.edits.length > 0)
      .reverse()
      .map((c) => {
        const keys = new Set(c.edits.flatMap(editKeys));
        return {
          id: c.id,
          doneMs: c.doneMs,
          undoneMs: c.undoneMs ?? null,
          files: c.edits.length,
          keys: [...KEYS, "rating" as const, "lyrics" as const].filter((key) => keys.has(key)),
        };
      });
  }

  /** A page of the files of a change. */
  function changeFiles(id: unknown, from: number): PastFiles {
    const edits = journal.find((c) => c.id === id)?.edits ?? [];
    return { files: edits.slice(from, from + FILES_PAGE).map(pastEdit), total: edits.length };
  }

  /** Undoes `id`, or the last change: a file whose items changed since is refused. */
  async function undo(id?: unknown): Promise<TagReport> {
    // As on the Rust side: busy before anything else.
    if (job.running) return refuse({ code: "tags_busy" });
    const change =
      id === undefined
        ? lastChange()
        : journal.find((c) => c.id === id && !c.undone && c.edits.length > 0);
    if (!change) return refuse({ code: "nothing_to_undo" });
    const report = await run(change.edits, (edit, report) => {
      if ("stars" in edit) {
        undoRating(edit, report);
        return;
      }
      if ("lyrics" in edit) {
        undoLyrics(edit, report);
        return;
      }
      // Only the items it wrote: a later change may have written others.
      const { row } = edit;
      const now = kept(row);
      const touched = KEPT.map((_, i) => i).filter((i) => edit.before[i] !== edit.after[i]);
      if (touched.every((i) => now[i] === edit.before[i])) {
        report.unchanged += 1;
      } else if (touched.every((i) => now[i] === edit.after[i])) {
        for (const i of touched) now[i] = edit.before[i];
        put(row, now);
        report.written += 1;
      } else {
        report.refused.push({
          kind: "changed",
          id: row[0],
          name: fileName(row[4]),
        });
      }
    });
    if (!report.cancelled) {
      change.undone = true;
      change.undoneMs = Date.now();
    }
    if (report.written > 0) changed();
    return report;
  }

  return {
    writeEach,
    /** Keeps a change of lyrics in the journal; its id, to undo it. */
    keepLyrics(edits: LyricsEdit[]): number {
      const id = nextChange++;
      journal.push({ id, doneMs: Date.now(), edits, undone: false });
      return id;
    },
    /** Answers a tag command, or NOT_MINE. */
    handle(cmd: string, args?: InvokeArgs): unknown {
      const given = (args ?? {}) as {
        ids?: unknown[];
        fields?: TagValues;
        files?: FileFields[];
        change?: unknown;
        from?: number;
      };
      switch (cmd) {
        case "tags_write":
          return write(given.ids ?? [], given.fields ?? {});
        case "tags_write_each":
          return writeFiles(given.files ?? []);
        case "tags_write_ratings":
          return writeRatings(given.ids);
        case "tags_undo":
          return undo(given.change);
        case "tags_history":
          return history();
        case "tags_change_files":
          return changeFiles(given.change, given.from ?? 0);
        case "tags_cancel":
          job.cancel = true;
          return null;
        case "tags_last_change": {
          const change = lastChange();
          return change
            ? ({
                id: change.id,
                doneMs: change.doneMs,
                files: change.edits.length,
              } satisfies TagChange)
            : null;
        }
        default:
          return NOT_MINE;
      }
    },
  };
}
