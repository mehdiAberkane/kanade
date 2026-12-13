import { describe, expect, it } from "vitest";
import type { TrackRow } from "../lib/tracks";
import { closeTo, mixFrom } from "./mockMix";

function row(
  id: number,
  artist: string | null,
  fields: { genre?: string; year?: number; format?: string; status?: number; by?: string } = {},
): TrackRow {
  const r = new Array(34).fill(null) as unknown as TrackRow;
  r[0] = id;
  r[2] = fields.status ?? 0;
  r[6] = artist;
  r[7] = fields.by ?? null;
  r[11] = fields.year ?? null;
  r[12] = fields.genre ?? null;
  r[13] = fields.format ?? "FLAC";
  return r;
}

describe("The fake mix (KAN-95)", () => {
  const rows = [
    row(1, "Camille", { genre: "Rock", year: 1994 }),
    row(2, "Autre"),
    row(3, "Camille feat. Zoé", { year: 1999 }),
    row(4, "Zoé", { genre: "Pop; rock", year: 1990 }),
    row(5, "Yann", { genre: "Rock" }),
    row(6, null, { by: "Camille", format: "Opus" }),
    row(7, "Camille", { status: 1 }),
  ];

  it("takes the closest first, never the same artist twice in a row", () => {
    expect(closeTo(rows, [1], [1], 50)).toEqual([4, 3, 5, 2]);
    expect(closeTo(rows, [1], [1, 4], 1)).toEqual([5]);
    // From no track known: in their order, each artist apart.
    expect(closeTo(rows, [99], [], 3)).toEqual([1, 2, 3]);
    // No known artist is close to no one, nor two of them to each other.
    expect(closeTo([row(8, null), row(9, null), rows[1]], [8], [8], 50)).toEqual([2, 9]);
    // Only one artist left: twice in a row.
    expect(closeTo([rows[0], rows[2]], [1], [1], 50)).toEqual([3]);
  });

  it("starts with a track that plays", () => {
    expect(mixFrom(rows, [7, 3])).toEqual([3, 4, 1, 2, 5]);
    // An Opus, which does not play: what is close to it, by its album's artist.
    expect(mixFrom(rows, [6])).toEqual([2, 1, 4, 3, 5]);
    expect(mixFrom(rows, [99])).toEqual([]);
  });
});
