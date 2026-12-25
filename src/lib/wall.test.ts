import { describe, expect, it } from "vitest";
import { TILE_SIZES } from "./albums";
import { contrast } from "./color";
import { TILE_COLOURS, tileColour, wallTiling } from "./wall";

describe("the tiles of the wall (KAN-159)", () => {
  it("fill the width exactly, near the size chosen", () => {
    for (const width of [320, 640, 1185, 1400, 1919, 3840]) {
      for (const wanted of [TILE_SIZES.min, 180, TILE_SIZES.max]) {
        const { columns, tile, gap, rowHeight } = wallTiling(width, wanted);
        expect(columns * tile + (columns - 1) * gap).toBeCloseTo(width, 6);
        expect(rowHeight).toBeCloseTo(tile + gap, 6);
        // A third more or less at most, but for a window of a tile or two.
        if (columns > 2) expect(Math.abs(tile / wanted - 1)).toBeLessThan(1 / 3);
      }
    }
  });

  it("take one column in a window narrower than a tile", () => {
    expect(wallTiling(100, 320)).toMatchObject({ columns: 1, tile: 100 });
    // As when nothing is laid out yet.
    expect(wallTiling(0, 180).columns).toBe(1);
  });
});

describe("the tile of an album without a cover", () => {
  it("has the same colour each time, not the same as every other", () => {
    expect(tileColour("a\u0000b")).toBe(tileColour("a\u0000b"));
    const seen = new Set(Array.from({ length: 200 }, (_, i) => tileColour(`album ${i}`)));
    expect(seen).toEqual(new Set(TILE_COLOURS));
  });

  // AAA: the title is all there is to see.
  it.each(TILE_COLOURS)("is readable, white on %s", (colour) => {
    expect(contrast("#ffffff", colour)).toBeGreaterThanOrEqual(7);
  });
});
