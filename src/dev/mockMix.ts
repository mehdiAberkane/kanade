// A mix of the fake tracks (KAN-95), by the rules of library/mix.rs but for
// the history, and without its draw: always the same, the closest first.
import { splitFeaturing } from "../lib/featuring";
import { firstName, namesOf } from "../lib/names";
import { PLAYED_FORMATS } from "../lib/search";
import type { TrackRow } from "../lib/tracks";

/** As mix.rs: the tracks of a mix, after the one it starts with. */
const MIX_SIZE = 50;

const artistOf = (row: TrackRow) => {
  const artist = row[6] ?? row[7];
  return artist === null ? null : splitFeaturing(firstName(artist)).main.toLowerCase();
};
/** Kanade's player reads it, and it is there. */
const plays = (row: TrackRow) => row[2] === 0 && PLAYED_FORMATS.includes(row[13]);
const genresOf = (row: TrackRow) => namesOf(row[12]).map((genre) => genre.toLowerCase());
const decadeOf = (row: TrackRow) => (row[11] === null ? null : Math.floor(row[11] / 10));

/** `size` tracks of `rows` close to the `seeds`, but for those `without`. */
export function closeTo(
  rows: TrackRow[],
  seeds: number[],
  without: number[],
  size: number,
): number[] {
  const seeded = new Set(seeds);
  const taken = new Set(without);
  const from = rows.filter((row) => seeded.has(row[0]));
  const artists = new Set(from.map(artistOf));
  const genres = new Set(from.flatMap(genresOf));
  const decades = new Set(from.map(decadeOf));
  const score = (row: TrackRow) =>
    (artistOf(row) !== null && artists.has(artistOf(row)) ? 4 : 0) +
    (genresOf(row).some((genre) => genres.has(genre)) ? 3 : 0) +
    (decadeOf(row) !== null && decades.has(decadeOf(row)) ? 2 : 0);
  const left = rows
    .filter((row) => plays(row) && !taken.has(row[0]))
    .map((row) => ({ row, score: score(row) }))
    .sort((a, b) => b.score - a.score);
  const mix: number[] = [];
  let last = from.length > 0 ? artistOf(from[0]) : undefined;
  while (mix.length < size && left.length > 0) {
    const other = left.findIndex(({ row }) => artistOf(row) !== last);
    const [{ row }] = left.splice(Math.max(0, other), 1);
    last = artistOf(row);
    mix.push(row[0]);
  }
  return mix;
}

/** What tracks_mix answers: the first of `ids` that plays, then those close to them. */
export function mixFrom(rows: TrackRow[], ids: number[]): number[] {
  const asked = new Set(ids);
  const known = rows.filter((row) => asked.has(row[0]));
  if (known.length === 0) return [];
  const start = known
    .filter(plays)
    .slice(0, 1)
    .map((row) => row[0]);
  return [...start, ...closeTo(rows, ids, start, MIX_SIZE)];
}
