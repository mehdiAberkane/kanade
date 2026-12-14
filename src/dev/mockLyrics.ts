// The fake lyrics (KAN-37): made up from the track's row, where the row says
// they are (its field 30: 1 in the tags, 2 a `.lrc`). Now and then the cases
// the Rust side tells: a `.lrc` too large, one read in an old Japanese
// encoding. Those written (KAN-64) are kept, and the row says so: one `.lrc`
// in 11 changes just before it is replaced, once, as another program would
// do it; a track of library 2 (OneDrive) is refused, and the tags of a WMA.
import type { InvokeArgs } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { LibraryError } from "../lib/libraries";
import { textOf, type Found, type TrackLyrics } from "../lib/lyrics";
import {
  LYRICS_PROGRESS,
  type LyricsPlace,
  type LyricsPreview,
  type LyricsRefusal,
  type LyricsReport,
  type LyricsSaved,
} from "../lib/lyricsEdit";
import { LYRICS_FILE, LYRICS_IN_TAGS, type TrackRow } from "../lib/tracks";
import { fileName, refusalOf, type LyricsEdit, type MockTagLyrics } from "./mockTags";

/** Commands this fake answers, or NOT_MINE. */
export const NOT_MINE = Symbol("not a lyrics command");

/** Lines made up for the samples. */
const VERSES = [
  [
    "Sous les néons bleus de la gare",
    "On attend un train qui ne vient pas",
    "Les heures glissent sur le quai",
    "Et la ville respire tout bas",
  ],
  [
    "Ta voix revient comme une marée",
    "Elle efface le sable et les noms",
    "Je garde un ticket froissé",
    "Au fond d'une poche, sans raison",
  ],
  [
    "Les fenêtres s'allument une à une",
    "Chacune avec son histoire",
    "On compte les étoiles de la lune",
    "Qu'on ne voit plus depuis le soir",
  ],
];
const CHORUS = ["Reste encore un peu", "Le jour peut attendre", "Reste encore un peu"];
const JAPANESE = ["夜の街を歩いて", "君の声を探してた", "遠い灯りが揺れて", "明日へと続く道"];

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
/** `[01:23.40]`. */
const stamp = (ms: number) =>
  `[${pad(ms / 60_000)}:${pad((ms / 1000) % 60)}.${pad((ms % 1000) / 10)}]`;

/** A `.lrc` of about one line every 5 s over the track, its chorus sung twice. */
function syncedLrc(row: TrackRow, words: string[][]): string {
  const duration = row[14] ?? 180_000;
  const lines = [`[ti:${row[5]}]`, `[ar:${row[6] ?? ""}]`, "[by:Kanade]"];
  let at = 8_000;
  let verse = 0;
  const chorusAt: number[] = [];
  while (at < duration - 15_000) {
    for (const line of words[verse % words.length]) {
      lines.push(`${stamp(at)}${line}`);
      at += 4_500 + ((row[0] * 7 + at) % 1500);
    }
    // An instrumental break, then the chorus.
    lines.push(stamp(at));
    at += 3_000;
    chorusAt.push(at);
    at += CHORUS.length * 4_000;
    verse += 1;
  }
  // Each chorus line once, with all its times: LRC's own way.
  CHORUS.forEach((line, i) => {
    lines.push(`${chorusAt.map((t) => stamp(t + i * 4_000)).join("")}${line}`);
  });
  return lines.join("\n");
}

/** Plain lyrics, as in the tags: verses, a blank line between. */
function plainLyrics(row: TrackRow): string {
  const start = row[0] % VERSES.length;
  return [VERSES[start], CHORUS, VERSES[(start + 1) % VERSES.length], CHORUS]
    .map((verse) => verse.join("\n"))
    .join("\n\n");
}

function lrcOf(row: TrackRow): Found {
  if ((row[30] & LYRICS_FILE) === 0) return { state: "none" };
  if (row[0] % 49 === 0) return { state: "tooLarge", bytes: 5_452_595 };
  if (row[0] % 13 === 0) {
    return { state: "text", text: syncedLrc(row, [JAPANESE]), encoding: "Shift_JIS" };
  }
  return { state: "text", text: syncedLrc(row, VERSES), encoding: null };
}

/** What `track_lyrics` answers for the track of `row`, nothing written yet. */
export function mockLyrics(row: TrackRow): TrackLyrics {
  const lrc = lrcOf(row);
  return {
    lrc,
    tags:
      (row[30] & LYRICS_IN_TAGS) === 0
        ? { state: "none" }
        : { state: "text", text: plainLyrics(row), encoding: null },
    lrcVersion: lrc.state === "text" ? "0" : null,
  };
}

const found = (text: string | null): Found =>
  text === null ? { state: "none" } : { state: "text", text, encoding: null };

function refuse(error: LibraryError): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the Rust side rejects with the error object
  return Promise.reject(error);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The tracks a preview or a report names at most (lyrics_write.rs). */
const NAMED = 200;
/** How many steps a conversion takes, whatever its size. */
const STEPS = 10;

/** The lyrics of the fake files, written and read. */
export function createMockLyrics() {
  const kept = new Map<number, TrackLyrics>();
  const read = (row: TrackRow) => kept.get(row[0]) ?? mockLyrics(row);
  let versions = 0;

  function putLrc(row: TrackRow, text: string) {
    versions += 1;
    kept.set(row[0], { ...read(row), lrc: found(text), lrcVersion: String(versions) });
    row[30] |= LYRICS_FILE;
  }

  const inTags: MockTagLyrics = {
    of: (row) => textOf(read(row), "tags"),
    put(row, text) {
      kept.set(row[0], { ...read(row), tags: found(text) });
      if (text === null) row[30] &= ~LYRICS_IN_TAGS;
      else row[30] |= LYRICS_IN_TAGS;
    },
  };
  return { read, putLrc, inTags };
}

export type MockLyrics = ReturnType<typeof createMockLyrics>;

/** The commands on them (KAN-64). `keep` puts a change in the tags' journal. */
export function createMockLyricsWriter(
  lyrics: MockLyrics,
  rowById: (id: unknown) => TrackRow | undefined,
  keep: (edits: LyricsEdit[]) => number,
  changed: () => void,
  stepMs: number,
) {
  const job = { running: false, cancel: false };
  const stopped = () => job.cancel;
  /** The `.lrc` another program already changed. */
  const meddled = new Set<number>();

  function saveLrc(row: TrackRow, text: string, seen: string | null): LyricsSaved {
    const refused = (why: LyricsRefusal): LyricsSaved => ({ state: "refused", why });
    if (text.trim() === "") return refused({ kind: "empty" });
    const before = lyrics.read(row);
    if (row[0] % 11 === 0 && before.lrc.state === "text" && !meddled.has(row[0])) {
      meddled.add(row[0]);
      lyrics.putLrc(row, `${before.lrc.text}\n[by:un autre programme]`);
    }
    const { lrc, lrcVersion } = lyrics.read(row);
    if (seen === null && lrc.state !== "none") return refused({ kind: "has_lrc" });
    if (seen !== lrcVersion) return refused({ kind: "lrc_changed" });
    lyrics.putLrc(row, text);
    return { state: "saved", change: null };
  }

  function saveTags(row: TrackRow, text: string): LyricsSaved {
    const refusal = refusalOf(row);
    if (refusal) return { state: "refused", why: { kind: "refused", refusal } };
    const after = text.trim() === "" ? null : text;
    const before = lyrics.inTags.of(row);
    if (before === after) return { state: "unchanged" };
    lyrics.inTags.put(row, after);
    const change = keep([{ row, held: lyrics.inTags, lyrics: { before, after } }]);
    return { state: "saved", change };
  }

  function save(args: { id: number; to: LyricsPlace; text: string; seen: string | null }) {
    if (job.running) return refuse({ code: "lyrics_busy" });
    const row = rowById(args.id);
    if (!row) return refuse({ code: "track_not_found" });
    const text = args.text.replace(/\r\n?/g, "\n");
    const saved = args.to === "lrc" ? saveLrc(row, text, args.seen) : saveTags(row, text);
    if (saved.state === "saved") changed();
    return saved;
  }

  /** What converting `ids` would write, and what it leaves. */
  function plan(ids: number[], to: LyricsPlace) {
    const from = to === "lrc" ? "tags" : "lrc";
    const rows: { row: TrackRow; text: string }[] = [];
    const aside = { without: 0, left: [] as LyricsReport["left"], moreLeft: 0 };
    for (const row of [...new Set(ids)].map(rowById).filter((r) => r !== undefined)) {
      const read = lyrics.read(row);
      const source = read[from];
      const leave = (why: LyricsRefusal) =>
        aside.left.push({ ...why, id: row[0], name: fileName(row[4]) });
      if (source.state === "none") {
        aside.without += 1;
        continue;
      }
      const refusal = refusalOf(row);
      if (source.state !== "text") leave({ kind: "too_large" });
      else if (read[to].state !== "none") leave({ kind: to === "lrc" ? "has_lrc" : "has_tags" });
      // A WMA's lyrics are read, its tags are not written.
      else if (refusal && (to === "tags" || refusal.kind !== "unsupported")) {
        leave({ kind: "refused", refusal });
      } else rows.push({ row, text: source.text });
    }
    aside.moreLeft = Math.max(0, aside.left.length - NAMED);
    aside.left.length -= aside.moreLeft;
    return { rows, aside };
  }

  function preview(ids: number[], to: LyricsPlace): LyricsPreview {
    const { rows, aside } = plan(ids, to);
    const names = rows.slice(0, NAMED).map(({ row }) => {
      const name = fileName(row[4]);
      return to === "lrc" ? name.replace(/\.[^.]*$/, ".lrc") : name;
    });
    return { files: rows.length, names, ...aside };
  }

  async function convert(ids: number[], to: LyricsPlace): Promise<LyricsReport> {
    if (job.running) return refuse({ code: "lyrics_busy" });
    job.running = true;
    job.cancel = false;
    const { rows, aside } = plan(ids, to);
    const total = rows.length;
    const report: LyricsReport = { written: 0, change: null, ...aside, cancelled: false };
    const edits: LyricsEdit[] = [];
    const step = Math.max(1, Math.ceil(total / STEPS));
    await emit(LYRICS_PROGRESS, { done: 0, total });
    for (let done = 0; done < total; done += step) {
      await wait(stepMs / 4);
      // Asked meanwhile, by lyrics_convert_cancel.
      if (stopped()) {
        report.cancelled = true;
        break;
      }
      for (const { row, text } of rows.slice(done, done + step)) {
        if (to === "lrc") {
          lyrics.putLrc(row, text);
        } else {
          lyrics.inTags.put(row, text);
          edits.push({ row, held: lyrics.inTags, lyrics: { before: null, after: text } });
        }
        report.written += 1;
      }
      await emit(LYRICS_PROGRESS, { done: Math.min(total, done + step), total });
    }
    job.running = false;
    if (edits.length > 0) report.change = keep(edits);
    if (report.written > 0) changed();
    return report;
  }

  return {
    handle(cmd: string, args: InvokeArgs | undefined): unknown {
      const given = (args ?? {}) as { id: number; ids: number[]; to: LyricsPlace };
      switch (cmd) {
        case "track_lyrics": {
          const row = rowById(given.id);
          return row ? lyrics.read(row) : refuse({ code: "track_not_found" });
        }
        case "lyrics_save":
          return save(args as { id: number; to: LyricsPlace; text: string; seen: string | null });
        case "lyrics_convert_preview":
          return preview(given.ids, given.to);
        case "lyrics_convert":
          return convert(given.ids, given.to);
        case "lyrics_convert_cancel":
          job.cancel = true;
          return null;
        default:
          return NOT_MINE;
      }
    },
  };
}
