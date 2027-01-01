// The cards of the « En cours » column (KAN-220): what has room, and what the
// track playing is from.
import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import { groupAlbums } from "./albums";
import { aboutTrack, layOut, type CardFolds } from "./nowCards";
import { fromRow, type Track } from "./tracks";

const AS_AT_FIRST: CardFolds = { closed: [], first: null };
const ALL = { next: 3, album: 12, artist: 3 };
/** The column 300 px wide: its cover has 268 at most. */
const FULL = 16.75;
const laid = (space: number | null, folds = AS_AT_FIRST, held = ALL) =>
  layOut(space, FULL, held, folds);

describe("the room in the column", () => {
  it("shows everything before it is known", () => {
    expect(laid(null)).toEqual({ cover: null, open: ["next", "album", "artist"], next: 3 });
    expect(laid(null, { closed: ["next"], first: null }).open).toEqual(["album", "artist"]);
  });

  it("opens a card as soon as the cover can give way for it, « Ensuite » first", () => {
    // A window 900 px high: the cover takes what « Ensuite » leaves.
    expect(laid(22.1)).toEqual({ cover: 22.1 - 8.75, open: ["next"], next: 3 });
    // 1,000 px: the album too.
    expect(laid(28.4)).toEqual({ cover: 28.4 - 8.75 - 5.75, open: ["next", "album"], next: 3 });
    // Higher: all of them, the cover as wide as the column.
    expect(laid(45)).toEqual({ cover: FULL, open: ["next", "album", "artist"], next: 3 });
  });

  it("keeps whole rows of « Ensuite » in a low window, and folds it last", () => {
    expect(laid(15.9)).toEqual({ cover: 15.9 - 6, open: ["next"], next: 2 });
    expect(laid(11.5)).toEqual({ cover: 11.5 - 3.25, open: ["next"], next: 1 });
    expect(laid(10)).toEqual({ cover: 10 - 3.25, open: ["next"], next: 1 });
    expect(laid(9)).toEqual({ cover: 9, open: [], next: 0 });
    expect(laid(4).cover).toBe(6);
  });

  it("serves the card unfolded last first, whatever is left", () => {
    const first = (card: "album" | "artist"): CardFolds => ({ closed: [], first: card });
    expect(laid(22.1, first("album"))).toEqual({
      cover: 22.1 - 5.75 - 3.25,
      open: ["next", "album"],
      next: 1,
    });
    expect(laid(15.9, first("album"))).toEqual({ cover: 15.9 - 5.75, open: ["album"], next: 0 });
    // The column scrolls.
    expect(laid(9, first("artist"))).toEqual({ cover: 6, open: ["artist"], next: 0 });
  });

  it("leaves a card folded by the user, its room to the others", () => {
    const folded: CardFolds = { closed: ["next"], first: null };
    expect(laid(28.4, folded)).toEqual({
      cover: 28.4 - (5.75 + 8.75),
      open: ["album", "artist"],
      next: 0,
    });
    expect(laid(22, folded)).toEqual({ cover: 22 - 5.75, open: ["album"], next: 0 });
  });

  it("counts what is there only", () => {
    expect(laid(28.4, AS_AT_FIRST, { next: 0, album: 2, artist: 0 })).toEqual({
      cover: FULL,
      open: ["album"],
      next: 0,
    });
    expect(laid(28.4, AS_AT_FIRST, { next: 0, album: 0, artist: 0 }).open).toEqual([]);
  });
});

let nextId = 1;
/** A track as the list gives it. */
function track(title: string, fields: Partial<Track> = {}): Track {
  const id = nextId++;
  const [sample] = mockTracks(1, "D:\\Musique", 1, 0);
  return {
    ...fromRow(sample),
    id,
    path: `D:\\Musique\\${title}\\${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "Miles Davis",
    albumArtist: null,
    album: title,
    track: id,
    disc: null,
    ...fields,
  };
}

describe("what the track playing is from", () => {
  const about = (tracks: Track[], id: number) => {
    const { album, others } = aboutTrack(groupAlbums(tracks), id, true);
    return { album: album?.title ?? null, others: others.map((other) => other.title) };
  };
  const ALBUMS = [1958, 1959, 1960, 1961, 1962].flatMap((year) => [
    track(`Album ${String(year)}`, { year }),
    track(`Album ${String(year)}`, { year }),
  ]);

  it("is its album, and the next ones of its artist, back to their first", () => {
    const of = (year: number) => ALBUMS.find((t) => t.year === year)?.id ?? 0;
    expect(about(ALBUMS, of(1959))).toEqual({
      album: "Album 1959",
      others: ["Album 1960", "Album 1961", "Album 1962"],
    });
    expect(about(ALBUMS, of(1961))).toEqual({
      album: "Album 1961",
      others: ["Album 1962", "Album 1958", "Album 1959"],
    });
  });

  it("is nothing for a track read in passing, nor for one alone on its album", () => {
    expect(about(ALBUMS, -4)).toEqual({ album: null, others: [] });
    const alone = track("Seul", { artist: "Zazie" });
    expect(about([alone], alone.id)).toEqual({ album: null, others: [] });
  });

  it("leaves out the tracks on no album, and those of no artist", () => {
    const loose = track("", { album: null });
    const all = [...ALBUMS, loose, track("", { album: null })];
    expect(about(all, loose.id)).toEqual({
      album: null,
      others: ["Album 1958", "Album 1959", "Album 1960"],
    });
    const unknown = [track("Un", { artist: null }), track("Deux", { artist: null })];
    expect(about(unknown, unknown[0].id)).toEqual({ album: null, others: [] });
    // A guest of a compilation, whose artist has nothing else: no card.
    const hits = [
      track("Hits", { artist: "Abba", albumArtist: "Various Artists" }),
      track("Hits", { artist: "Air", albumArtist: "Various Artists" }),
    ];
    expect(about(hits, hits[0].id)).toEqual({ album: "Hits", others: [] });
  });
});
