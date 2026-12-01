import { describe, expect, it } from "vitest";
import { parseLrc } from "../lib/lyrics";
import type { TrackRow } from "../lib/tracks";
import { mockLyrics } from "./mockLyrics";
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
    expect(mockLyrics(row(1, 0))).toEqual({ lrc: { state: "none" }, tags: { state: "none" } });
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
