import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import { fromRow } from "./tracks";
import { countListens, markTracks, trackIndex } from "./useTracks";

const NOW = Date.UTC(2026, 11, 9);
const list = () =>
  mockTracks(1, "D:\\Musique", 5, NOW).map((row) => ({
    ...fromRow(row),
    favorite: false,
    rating: 0,
  }));

describe("marks changed on the tracks themselves (KAN-86)", () => {
  it("indexes each list once", () => {
    const tracks = list();
    expect(trackIndex(tracks)).toBe(trackIndex(tracks));
    expect(trackIndex(tracks).get(tracks[2].id)).toBe(tracks[2]);
    expect(trackIndex(list())).not.toBe(trackIndex(tracks));
  });

  it("sets favourites and ratings in place, saying whether one changed", () => {
    const tracks = list();
    const index = trackIndex(tracks);
    const [a, b] = tracks;
    expect(markTracks(index, [a.id, b.id, 999_999], true, null)).toBe(true);
    expect([a.favorite, b.favorite, a.rating]).toEqual([true, true, 0]);
    // The same again (the event of a mark of this window): nothing changes.
    expect(markTracks(index, [a.id], true, null)).toBe(false);
    expect(markTracks(index, [b.id], null, 4)).toBe(true);
    expect([b.favorite, b.rating]).toEqual([true, 4]);
    expect(markTracks(index, [999_999], false, 1)).toBe(false);
  });

  it("sets the listens the player counted, in place", () => {
    const tracks = list();
    const index = trackIndex(tracks);
    const t = tracks[3];
    const counts = { id: t.id, plays: 3, playedMs: NOW, skips: 1 };
    expect(countListens(index, counts)).toBe(true);
    expect([t.plays, t.playedMs, t.skips]).toEqual([3, NOW, 1]);
    expect(countListens(index, counts)).toBe(false);
    // A file played in passing (KAN-74) is in no list.
    expect(countListens(index, { ...counts, id: -5 })).toBe(false);
  });
});
