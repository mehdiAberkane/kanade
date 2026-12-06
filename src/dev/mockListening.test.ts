import { describe, expect, it } from "vitest";
import { createMockListening, HISTORY_DAYS, NOT_MINE, noListens } from "./mockListening";
import { mockTracks } from "./mockTracks";
import type { History } from "../lib/listening";
import type { TrackRow } from "../lib/tracks";

/** Half past midnight: today's listens are all still to come. */
const NOW = new Date(2026, 11, 6, 0, 30).getTime();
const HOUR = 3_600_000;

const history = (fake: ReturnType<typeof createMockListening>) =>
  fake.handle("listening_history") as History;

describe("the fake listening history", () => {
  it("draws some 400 days of listens from the tracks played, always the same", () => {
    const rows = mockTracks(1, "D:\\Musique", 2000, NOW);
    const made = history(createMockListening(() => rows, NOW));
    expect(made.listens.length).toBeGreaterThan(HISTORY_DAYS * 5);
    expect(history(createMockListening(() => rows, NOW))).toEqual(made);
    // Oldest first, none after now, each with its tags.
    const times = made.listens.map((l) => l[0]);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(Math.max(...times)).toBeLessThanOrEqual(NOW);
    expect(Math.min(...times)).toBeGreaterThan(NOW - (HISTORY_DAYS + 1) * 24 * HOUR);
    const [, id, title] = made.listens[0];
    const row = rows.find((r) => r[0] === id) as TrackRow;
    expect(made.texts[title]).toBe(row[5]);
    // Only tracks played, whose file is there.
    expect(made.listens.every(([, i]) => (rows.find((r) => r[0] === i) as TrackRow)[31] > 0)).toBe(
      true,
    );
    expect(made.hours.length).toBeGreaterThan(0);
  });

  it("adds what the fake player counts, and nothing for the other commands", () => {
    const rows = mockTracks(1, "D:\\Musique", 10, NOW).map((row): TrackRow => {
      const copy: TrackRow = [...row];
      // Never played: nothing to draw from.
      copy[31] = 0;
      return copy;
    });
    const fake = createMockListening(() => rows, NOW);
    expect(history(fake)).toEqual({ texts: [""], listens: [], hours: [] });
    const untagged: TrackRow = [...rows[0]];
    untagged[6] = null;
    untagged[7] = null;
    untagged[8] = null;
    fake.listener.played(untagged, NOW);
    fake.listener.played(rows[1], NOW + 1);
    fake.listener.listened(NOW, 1000);
    // An hour without time played is left out.
    fake.listener.listened(NOW + 2 * HOUR, 0);
    const after = history(fake);
    expect(after.listens.map(([at, id, , artist]) => [at, id, after.texts[artist]])).toEqual([
      [NOW, rows[0][0], ""],
      [NOW + 1, rows[1][0], rows[1][6]],
    ]);
    expect(after.hours).toEqual([[Math.floor(NOW / HOUR), 1000]]);
    expect(fake.handle("tracks_list")).toBe(NOT_MINE);
  });

  it("starts empty with ?listens=none, and a track without duration counts one", () => {
    expect(noListens("?listens=none")).toBe(true);
    expect(noListens("?listens=all")).toBe(false);
    const rows = mockTracks(1, "D:\\Musique", 50, NOW);
    expect(history(createMockListening(() => rows, NOW, { none: true })).listens).toEqual([]);
    const played = rows
      .filter((r) => r[31] > 0)
      .map((row): TrackRow => {
        const copy: TrackRow = [...row];
        copy[14] = null;
        return copy;
      });
    const made = history(createMockListening(() => played, NOW));
    // About 200,000 ms each, three in five of it to five in five.
    const listened = made.hours.reduce((sum, [, ms]) => sum + ms, 0);
    expect(listened).toBeGreaterThanOrEqual(made.listens.length * 120_000);
    expect(listened).toBeLessThanOrEqual(made.listens.length * 200_000);
  });
});
