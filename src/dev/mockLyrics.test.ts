// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { parseLrc, type TrackLyrics } from "../lib/lyrics";
import {
  LYRICS_PROGRESS,
  type LyricsPreview,
  type LyricsProgress,
  type LyricsReport,
} from "../lib/lyricsEdit";
import type { PastChange, PastFiles } from "../lib/tagHistory";
import type { TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { createMockLyrics, createMockLyricsWriter, mockLyrics, NOT_MINE } from "./mockLyrics";
import { createMockTags } from "./mockTags";
import { mockTracks } from "./mockTracks";

const NOW = Date.UTC(2026, 11, 1);

/** A row of the fake list, its lyrics where `lyrics` says. */
function row(id: number, lyrics: number, durationMs: number | null = 200_000): TrackRow {
  const r = [...mockTracks(1, "D:\\Musique", 1, NOW)[0]] as TrackRow;
  r[0] = id;
  r[14] = durationMs;
  r[30] = lyrics;
  return r;
}

describe("the fake lyrics (KAN-37)", () => {
  it("are where the row says, synced in a .lrc, plain in the tags", () => {
    expect(mockLyrics(row(1, 0))).toEqual({
      lrc: { state: "none" },
      tags: { state: "none" },
      lrcVersion: null,
    });
    const both = mockLyrics(row(2, 3));
    expect(both.lrc.state === "text" && parseLrc(both.lrc.text)?.synced).toBe(true);
    expect(both.tags.state === "text" && parseLrc(both.tags.text)?.synced).toBe(false);
    // A track without duration has lyrics all the same.
    const timeless = mockLyrics(row(3, 2, null)).lrc;
    expect(timeless.state === "text" && (parseLrc(timeless.text)?.lines.length ?? 0) > 10).toBe(
      true,
    );
  });

  it("name the artist in the .lrc, when the row has one", () => {
    const loose = row(4, 2);
    loose[6] = null;
    const found = mockLyrics(loose).lrc;
    expect(found.state === "text" && found.text.includes("[ar:]")).toBe(true);
  });

  it("now and then are too large, or in an old encoding", () => {
    expect(mockLyrics(row(49, 2)).lrc).toEqual({ state: "tooLarge", bytes: 5_452_595 });
    const japanese = mockLyrics(row(26, 2)).lrc;
    expect(japanese.state === "text" && japanese.encoding).toBe("Shift_JIS");
  });

  it("come with about a fifth of the fake tracks", () => {
    const rows = mockTracks(1, "D:\\Musique", 5_000, NOW);
    const share = rows.filter((r) => r[30] !== 0).length / rows.length;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.3);
  });
});

describe("the fake writing of lyrics (KAN-64)", () => {
  async function setup(rows: TrackRow[], stepMs = 0) {
    const rowById = (id: unknown) => rows.find((r) => r[0] === id);
    const changed = vi.fn();
    const lyrics = createMockLyrics();
    const tags = createMockTags(rowById, 0, undefined, changed);
    const writer = createMockLyricsWriter(
      lyrics,
      rowById,
      (edits) => tags.keepLyrics(edits),
      changed,
      stepMs,
    );
    mockIPC(() => null, { shouldMockEvents: true });
    const heard: LyricsProgress[] = [];
    await listen<LyricsProgress>(LYRICS_PROGRESS, (event) => {
      heard.push(event.payload);
    });
    const read = (id: number) => writer.handle("track_lyrics", { id }) as TrackLyrics;
    const save = (id: number, to: string, text: string, seen: string | null = null) =>
      writer.handle("lyrics_save", { id, to, text, seen });
    const convert = (ids: number[], to: string) =>
      writer.handle("lyrics_convert", { ids, to }) as Promise<LyricsReport>;
    const preview = (ids: number[], to: string) =>
      writer.handle("lyrics_convert_preview", { ids, to }) as LyricsPreview;
    const undo = (change: number | null) =>
      tags.handle("tags_undo", { change }) as Promise<TagReport>;
    return { writer, tags, changed, heard, read, save, convert, preview, undo };
  }

  afterEach(() => {
    clearMocks();
  });

  it("creates a .lrc, replaces the one read, never another", async () => {
    const tracks = [row(1, 0), row(22, 2)];
    const { writer, changed, read, save } = await setup(tracks);
    expect(writer.handle("tracks_list", undefined)).toBe(NOT_MINE);
    await expect(writer.handle("track_lyrics", undefined)).rejects.toEqual({
      code: "track_not_found",
    });
    expect(save(1, "lrc", " \n")).toEqual({ state: "refused", why: { kind: "empty" } });
    expect(save(1, "lrc", "A\r\nB")).toEqual({ state: "saved", change: null });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(tracks[0][30]).toBe(2);
    const first = read(1);
    expect(first.lrc).toEqual({ state: "text", text: "A\nB", encoding: null });
    expect(save(1, "lrc", "C")).toEqual({ state: "refused", why: { kind: "has_lrc" } });
    expect(save(1, "lrc", "C", "old")).toEqual({
      state: "refused",
      why: { kind: "lrc_changed" },
    });
    expect(save(1, "lrc", "C", first.lrcVersion)).toEqual({ state: "saved", change: null });

    // One in 11: another program writes it first, once.
    const before = read(22).lrcVersion;
    expect(save(22, "lrc", "C", before)).toEqual({
      state: "refused",
      why: { kind: "lrc_changed" },
    });
    expect(save(22, "lrc", "C", read(22).lrcVersion)).toEqual({ state: "saved", change: null });
    await expect(save(99, "lrc", "A")).rejects.toEqual({ code: "track_not_found" });
  });

  it("writes the tags, kept in their history and undone", async () => {
    const wma = row(2, 0);
    wma[13] = "WMA";
    const tracks = [row(1, 0), wma];
    const { tags, read, save, undo } = await setup(tracks);
    const saved = save(1, "tags", "Un vers") as { change: number };
    expect(saved).toMatchObject({ state: "saved" });
    expect(tracks[0][30]).toBe(1);
    expect(save(1, "tags", "Un vers")).toEqual({ state: "unchanged" });
    expect(save(2, "tags", "Un vers")).toMatchObject({
      state: "refused",
      why: { kind: "refused" },
    });
    const [past] = tags.handle("tags_history") as PastChange[];
    expect(past.keys).toEqual(["lyrics"]);
    const files = tags.handle("tags_change_files", { change: past.id, offset: 0 }) as PastFiles;
    expect(files.files[0]).toMatchObject({ before: { lyrics: [] }, after: { lyrics: ["7"] } });

    // Blank takes them out; undone, they are back. Changed since: left.
    const gone = save(1, "tags", "") as { change: number };
    expect(read(1).tags).toEqual({ state: "none" });
    expect(tracks[0][30]).toBe(0);
    expect((await undo(gone.change)).written).toBe(1);
    expect(read(1).tags).toMatchObject({ text: "Un vers" });
    save(1, "tags", "Un autre vers");
    expect((await undo(saved.change)).refused).toMatchObject([{ kind: "changed", id: 1 }]);
  });

  it("converts many, and leaves what it would write over", async () => {
    const wma = row(5, 1);
    wma[13] = "WMA";
    const offline = row(6, 1);
    offline[1] = 2;
    // Tags only, none, both, a `.lrc` too large, a WMA, one on OneDrive.
    const tracks = [row(1, 1), row(2, 0), row(3, 3), row(49, 2), wma, offline];
    const ids = [...tracks.map((r) => r[0]), 1, 99];
    const { preview, convert, read, undo, heard, changed } = await setup(tracks);
    const planned = preview(ids, "lrc");
    expect(planned).toMatchObject({ files: 2, without: 2, moreLeft: 0 });
    expect(planned.names.every((name) => name.endsWith(".lrc"))).toBe(true);
    expect(planned.left.map((t) => [t.id, t.kind])).toEqual([
      [3, "has_lrc"],
      [6, "refused"],
    ]);
    const done = await convert(ids, "lrc");
    expect(done).toMatchObject({ written: 2, change: null, cancelled: false });
    expect(read(1).lrc).toEqual(read(1).tags);
    expect(heard[heard.length - 1]).toEqual({ done: 2, total: 2 });

    // The other way: a track that only has a `.lrc`.
    const other = row(7, 2);
    tracks.push(other);
    expect(preview([1, 7, 49], "tags")).toMatchObject({
      files: 1,
      left: [
        { id: 1, kind: "has_tags" },
        { id: 49, kind: "too_large" },
      ],
    });
    changed.mockClear();
    const written = await convert([7], "tags");
    expect(written.written).toBe(1);
    expect(other[30]).toBe(3);
    expect(changed).toHaveBeenCalledTimes(1);
    expect((await undo(written.change)).written).toBe(1);
    expect(other[30]).toBe(2);
    // Nothing to write: nothing said, nothing to undo.
    changed.mockClear();
    expect(await convert([2], "tags")).toMatchObject({ written: 0, change: null, without: 1 });
    expect(changed).not.toHaveBeenCalled();
  });

  it("names the first tracks left, and counts the others", async () => {
    const tracks = Array.from({ length: 203 }, (_, i) => row(1000 + i, 1));
    for (const track of tracks) track[1] = 2;
    const { preview } = await setup(tracks);
    const planned = preview(
      tracks.map((r) => r[0]),
      "lrc",
    );
    expect([planned.left.length, planned.moreLeft]).toEqual([200, 3]);
  });

  it("runs alone, and stops when asked", async () => {
    const tracks = Array.from({ length: 30 }, (_, i) => row(i + 1, 1));
    const ids = tracks.map((r) => r[0]);
    const { writer, convert, save } = await setup(tracks, 40);
    const running = convert(ids, "lrc");
    await expect(convert(ids, "lrc")).rejects.toEqual({ code: "lyrics_busy" });
    await expect(save(1, "tags", "A")).rejects.toEqual({ code: "lyrics_busy" });
    expect(writer.handle("lyrics_convert_cancel", undefined)).toBeNull();
    const report = await running;
    expect(report.cancelled).toBe(true);
    expect(report.written).toBeLessThan(30);
    expect(save(1, "tags", "A")).toMatchObject({ state: "saved" });
  });
});
