import { describe, expect, it } from "vitest";
import type { Rule } from "../lib/rules";
import { MAX_LIMIT } from "../lib/rules";
import type { TrackRow } from "../lib/tracks";
import { automatic, preview, problemOf, selectRows } from "./mockRules";

const NOW = 1_800_000_000_000;
const DAY_MS = 86_400_000;
const ROOTS = new Map([
  [1, "D:\\Musique"],
  [2, "E:\\Concerts"],
]);

interface Fields {
  library?: number;
  status?: number;
  folder?: string;
  title?: string;
  artist?: string | null;
  albumArtist?: string | null;
  album?: string | null;
  track?: number | null;
  disc?: number | null;
  year?: number | null;
  genre?: string | null;
  format?: string;
  durationMs?: number | null;
  size?: number;
  addedMs?: number | null;
  favorite?: boolean;
  rating?: number;
  lossless?: boolean | null;
  plays?: number;
  lastPlayed?: number | null;
}

/** A present track of library 1, played never, with what `fields` change. */
function row(id: number, fields: Fields = {}): TrackRow {
  const r = new Array<unknown>(33).fill(null) as unknown as TrackRow;
  const library = fields.library ?? 1;
  r[0] = id;
  r[1] = library;
  r[2] = fields.status ?? 0;
  r[4] = `${ROOTS.get(library) ?? "Z:"}\\${fields.folder ?? "Divers"}\\${String(id)}.flac`;
  r[5] = fields.title ?? `Titre ${String(id)}`;
  r[6] = fields.artist === undefined ? "Artiste" : fields.artist;
  r[7] = fields.albumArtist ?? null;
  r[8] = fields.album ?? null;
  r[9] = fields.track ?? null;
  r[10] = fields.disc ?? null;
  r[11] = fields.year ?? null;
  r[12] = fields.genre ?? null;
  r[13] = fields.format ?? "FLAC";
  r[14] = fields.durationMs === undefined ? 180_000 : fields.durationMs;
  r[16] = fields.size ?? 1024 * 1024;
  r[17] = fields.addedMs === undefined ? NOW - 100 * DAY_MS : fields.addedMs;
  r[21] = fields.favorite ?? false;
  r[22] = fields.rating ?? 0;
  r[27] = fields.lossless ?? null;
  r[30] = fields.plays ?? 0;
  r[31] = fields.lastPlayed ?? null;
  r[32] = 0;
  return r;
}

const ids = (rows: TrackRow[]) => rows.map((r) => r[0]);
const held = (rule: Omit<Rule, "order"> & { order?: Rule["order"] }, rows: TrackRow[]) =>
  ids(selectRows({ order: "library", ...rule }, rows, ROOTS, NOW));

describe("the fake rules", () => {
  it("keeps the tracks that meet every condition", () => {
    const rows = [
      row(1, { genre: "Rock;Pop", artist: "Queen feat. David Bowie", year: 1981 }),
      row(2, { genre: "Électro", artist: "Daft Punk", albumArtist: "Various Artists" }),
      row(3, { genre: null, artist: null, year: null }),
      row(4, { status: 1, genre: "Pop" }),
    ];
    expect(held({ genre: "pop" }, rows)).toEqual([1]);
    expect(held({ genre: "electro" }, rows)).toEqual([2]);
    expect(held({ artist: "david bowie" }, rows)).toEqual([1]);
    expect(held({ artist: "QUEEN" }, rows)).toEqual([1]);
    expect(held({ artist: "Queen feat. David Bowie" }, rows)).toEqual([1]);
    expect(held({ artist: "various artists" }, rows)).toEqual([2]);
    const several = [row(1, { artist: "Sum 41; Nelly feat. Kelly", albumArtist: "Ja Rule;" })];
    for (const artist of ["nelly", "Kelly", "Sum 41; Nelly feat. Kelly", "ja rule"]) {
      expect(held({ artist }, several)).toEqual([1]);
    }
    expect(held({ artist: "Rule" }, several)).toEqual([]);
    expect(held({ yearFrom: 1980, yearTo: 1989 }, rows)).toEqual([1]);
    expect(held({ yearTo: 1980 }, rows)).toEqual([]);
  });

  it("reads durations, formats, quality and places", () => {
    const rows = [
      row(1, { durationMs: 120_900, format: "MP3" }),
      row(2, { durationMs: null, format: "flac", lossless: true }),
      row(3, { durationMs: 400_000, lossless: false, library: 2, folder: "Live\\Paris 1990" }),
      row(4, { folder: "Rock\\Années 80" }),
      row(5, { folder: "Rock\\Années 80\\Disque 2" }),
      row(6, { folder: "Rock\\Années 800" }),
      row(7, { library: 3 }),
    ];
    expect(held({ minSeconds: 120, maxSeconds: 200 }, rows)).toEqual([1, 4, 5, 6, 7]);
    expect(held({ maxSeconds: 121 }, rows)).toEqual([1]);
    expect(held({ formats: ["FLAC"] }, rows)).toEqual([2, 3, 4, 5, 6, 7]);
    // Unknown quality: the format's, as `isLossless` guesses it.
    expect(held({ lossless: false }, rows)).toEqual([1, 3]);
    expect(held({ lossless: true }, rows)).toEqual([2, 4, 5, 6, 7]);
    expect(held({ library: 2 }, rows)).toEqual([3]);
    expect(held({ folders: [{ folder: "rock/années 80/" }] }, rows)).toEqual([4, 5]);
    expect(held({ folders: [{ folder: " Live " }] }, rows)).toEqual([3]);
    // Several, each in its own library.
    const both = [{ folder: "Live" }, { library: 1, folder: "Rock/Années 800" }];
    expect(held({ folders: both }, rows)).toEqual([3, 6]);
    expect(held({ folders: [{ library: 1, folder: "Live" }] }, rows)).toEqual([]);
  });

  it("reads ratings, plays and arrivals", () => {
    const rows = [
      row(1, { rating: 5, plays: 12 }),
      row(2, { rating: 3, plays: 2 }),
      row(3, { addedMs: NOW - 2 * DAY_MS }),
      row(4, { addedMs: null }),
    ];
    expect(held({ minRating: 4 }, rows)).toEqual([1]);
    expect(held({ minPlays: 2 }, rows)).toEqual([1, 2]);
    expect(held({ minPlays: 2, maxPlays: 5 }, rows)).toEqual([2]);
    expect(held({ maxPlays: 0 }, rows)).toEqual([3, 4]);
    expect(held({ addedDays: 7 }, rows)).toEqual([3]);
  });

  it("orders as rules.rs does", () => {
    const rows = [
      row(1, { albumArtist: "B", album: "Z", track: 1, rating: 2, plays: 1, addedMs: 10 }),
      row(2, { artist: "a", album: "Z", track: null, title: "b", rating: 2, plays: 5 }),
      row(3, { artist: "A", album: "Z", track: 2, disc: 1, rating: 4, addedMs: 30 }),
      row(4, { artist: "A", album: "Z", track: 1, disc: 2, addedMs: null }),
      row(5, { artist: "A", album: null, title: "a", rating: 2, plays: 5, addedMs: 30 }),
      row(6, { artist: "A", album: "Z", track: null, title: "a" }),
    ];
    expect(held({ library: 1 }, rows)).toEqual([5, 3, 4, 6, 2, 1]);
    // Arrived the same day: by title.
    expect(held({ library: 1, order: "added" }, rows)).toEqual([6, 2, 5, 3, 1, 4]);
    expect(held({ library: 1, order: "rating" }, rows)).toEqual([3, 5, 2, 1, 6, 4]);
    // The same seed draws the same order, another one another.
    const many = Array.from({ length: 40 }, (_, i) => row(i + 1));
    const first = held({ library: 1, order: "random", seed: 1 }, many);
    expect(held({ library: 1, order: "random", seed: 1 }, many)).toEqual(first);
    expect(held({ library: 1, order: "random", seed: 2 }, many)).not.toEqual(first);
    expect(held({ library: 1, order: "random" }, many)).toHaveLength(40);
    expect([...first].sort((a, b) => a - b)).toEqual(ids(many));
  });

  it("orders as the folders' view plays them, folder after folder", () => {
    const rows = [
      row(1, { folder: "Rock\\Disque 10" }),
      row(10, { folder: "Rock\\Disque 2" }),
      row(9, { folder: "Rock\\Disque 2" }),
      row(4, { folder: "Rock" }),
      row(5, { folder: "Rock\\Disque 2\\Bonus" }),
      row(6, { folder: "Jazz" }),
      row(7, { folder: "Rock\\Été" }),
      row(8, { folder: "Rock\\Ete" }),
      row(11, { folder: "Rock\\été" }),
      row(12, { folder: "Rock", library: 2 }),
    ];
    const folders = [{ folder: "Rock/Disque 2" }, { folder: "Jazz" }, { folder: "Rock" }];
    expect(held({ folders: [folders[2]], order: "folder" }, rows)).toEqual([
      4, 9, 10, 5, 1, 8, 7, 11, 12,
    ]);
    expect(held({ folders, order: "folder" }, rows)).toEqual([9, 10, 5, 6, 4, 1, 8, 7, 11, 12]);
    expect(held({ artist: "artiste", order: "folder" }, rows)[0]).toBe(6);
  });

  it("stops at the limit, and says what a rule holds", () => {
    const rows = [
      row(1, { durationMs: 60_000, size: 3 * 1024 * 1024 }),
      row(2, { durationMs: null, size: 1024 * 1024 }),
      row(3, { durationMs: 90_000, size: 1024 * 1024 }),
      row(4, { durationMs: 30_000, size: 1024 * 1024 }),
    ];
    const limit = (unit: "tracks" | "minutes" | "megabytes", value: number) =>
      held({ limit: { unit, value } }, rows);
    expect(limit("tracks", 2)).toEqual([1, 2]);
    expect(limit("minutes", 2)).toEqual([1, 2]);
    expect(limit("minutes", 3)).toEqual([1, 2, 3, 4]);
    expect(limit("megabytes", 4)).toEqual([1, 2]);
    expect(
      preview({ order: "library", limit: { unit: "tracks", value: 3 } }, rows, ROOTS, NOW),
    ).toEqual({
      tracks: 3,
      durationMs: 150_000,
      size: 5 * 1024 * 1024,
    });
  });

  it("refuses the rules rules.rs refuses", () => {
    const libraries = [1, 2];
    const problem = (rule: Omit<Rule, "order">) =>
      problemOf({ order: "library", ...rule }, libraries);
    expect(problem({ yearFrom: 2000, yearTo: 1990 })).toBe("range");
    expect(problem({ minSeconds: 300, maxSeconds: 200 })).toBe("range");
    expect(problem({ minPlays: 3, maxPlays: 2 })).toBe("range");
    expect(problem({ maxPlays: 0 })).toBeNull();
    expect(problem({ minRating: 6 })).toBe("rating");
    expect(problem({ limit: { unit: "tracks", value: 0 } })).toBe("limit");
    expect(problem({ limit: { unit: "minutes", value: MAX_LIMIT + 1 } })).toBe("limit");
    expect(problem({ limit: { unit: "minutes", value: MAX_LIMIT } })).toBeNull();
    expect(problemOf({ order: "random", seed: 4 }, libraries)).toBe("empty");
    expect(problem({ library: 9 })).toBe("library");
    expect(problem({ folders: [{ folder: "A" }, { library: 9, folder: "B" }] })).toBe("library");
    const many = Array.from({ length: 101 }, (_, i) => ({ folder: String(i) }));
    expect(problem({ folders: many })).toBe("folders");
    expect(problem({ folders: many.slice(1) })).toBeNull();
    expect(problem({ library: 2, genre: "Jazz" })).toBeNull();
  });

  it("works out the automatic playlists", () => {
    const rows = [
      row(1, { addedMs: NOW, plays: 3, lastPlayed: NOW - DAY_MS, rating: 5 }),
      row(2, { addedMs: NOW - DAY_MS, plays: 1, lastPlayed: NOW - 2 * DAY_MS, favorite: true }),
      row(3, { addedMs: null, favorite: true, rating: 2 }),
      row(4, {
        addedMs: NOW - 9 * DAY_MS,
        plays: 3,
        lastPlayed: NOW - 40 * DAY_MS,
        favorite: true,
      }),
      row(5, { status: 2, plays: 9, addedMs: NOW }),
    ];
    const lists = automatic(rows, 2, NOW);
    expect(lists.map((l) => [l.kind, l.name, l.tracks])).toEqual([
      ["recent", "Ajouts récents", [1, 2]],
      ["top", "Top 2", [1, 4]],
      ["recentlyPlayed", "Écoutés récemment", [1, 2]],
      ["neverPlayed", "Jamais écoutés", [3]],
      ["leastPlayed", "Les moins écoutés", [2, 4]],
      ["rediscover", "Redécouvertes", [3, 4]],
      ["bestRated", "Mieux notés", [1, 3]],
    ]);
    expect(automatic(rows, 50, NOW)[1].tracks).toEqual([1, 4, 2]);
  });
});
