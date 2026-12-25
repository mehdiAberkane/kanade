// The wall of covers (KAN-159): how its tiles fill the window from edge to
// edge, and the colour of an album that has no cover.
import type { Tiling } from "./albums";

/** Almost nothing between two covers. */
const GAP = 2;

/**
 * Tiles as close to the size chosen as fills the width exactly: the wall
 * leaves no band at its right.
 */
export function wallTiling(width: number, wanted: number): Tiling {
  const columns = Math.max(1, Math.round((width + GAP) / (wanted + GAP)));
  const tile = (width - GAP * (columns - 1)) / columns;
  return { columns, tile, gap: GAP, rowHeight: tile + GAP };
}

/** Deep enough for white text on each, in high contrast too (wall.test.ts). */
export const TILE_COLOURS = [
  "#5e2438",
  "#3d2d6b",
  "#1d4660",
  "#1f4d3b",
  "#574015",
  "#6b301f",
  "#52265f",
  "#28407a",
  "#434a1c",
  "#354152",
];

/** The colour of an album's tile: always the same one for the same album. */
export function tileColour(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return TILE_COLOURS[hash % TILE_COLOURS.length];
}
