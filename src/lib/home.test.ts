// @vitest-environment jsdom
// What « Accueil » offers (KAN-213): what was played last, what came last,
// what is played most, favourites drawn.
import { afterEach, describe, expect, it, vi } from "vitest";
import { groupAlbums, NO_ALBUM, type Album } from "./albums";
import type { PlayOrigin } from "./audio";
import {
  drawnFavourites,
  isRecent,
  keepRecent,
  lastAdded,
  mostPlayed,
  playableAlbums,
  recents,
  toResume,
  type Recent,
  type Resumed,
} from "./home";
import type { Play } from "./listening";
import type { Playlists } from "./playlists";
import { fromRow, type Track, type TrackRow } from "./tracks";

let nextId = 1;
/** Two tracks of an album; the second is a favourite when `favourite`. */
function tracksOf(album: string | null, fields: Partial<Track> & { favourite?: boolean } = {}) {
  const { favourite = false, ...others } = fields;
  return [1, 2].map((number): Track => {
    const id = nextId++;
    const row = [
      ...[id, 1, 0, null, `D:\\Musique\\${album ?? "x"}\\${String(number)}.flac`],
      ...[`Titre ${String(number)}`, "Abba", "Abba", album, null, number, 1992, "Pop", "FLAC"],
      ...[180_000, 900, 20_000_000, null, 1_700_000_000_000, false, false],
      ...[favourite && number === 2, 0, null, null, null, null, null, null, null, 0, null, 0],
    ] as unknown as TrackRow;
    return { ...fromRow(row), ...others };
  });
}

const albumsOf = (...tracks: Track[][]) => groupAlbums(tracks.flat());
const named = (albums: Album[], title: string) => albums.find((a) => a.title === title) as Album;
const heard = (id: number | null, at: number) => ({ id, at }) as Play;
const names = (resumed: Resumed[]) =>
  resumed.map((one) => ("album" in one ? one.album.title || NO_ALBUM : one.name));

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("what was played last", () => {
  const album = (title: string): Recent => ({ kind: "album", title, artist: "Abba" });

  it("is kept for the next launch, the last first, each once", () => {
    expect(recents()).toEqual([]);
    keepRecent(album("Gold"));
    keepRecent({ kind: "playlist", id: 3 });
    keepRecent(album("Gold"));
    expect(recents()).toEqual([album("Gold"), { kind: "playlist", id: 3 }]);
    for (let i = 0; i < 40; i++) keepRecent(album(`Album ${String(i)}`));
    expect(recents()).toHaveLength(24);
    expect(recents()[0]).toEqual(album("Album 39"));
  });

  it("is an album or a list, never a whole library nor a mix", () => {
    const kinds: (PlayOrigin | null)[] = [
      null,
      { kind: "library", id: null },
      { kind: "artist", name: "Abba" },
      { kind: "favorites" },
      album("Gold"),
    ];
    expect(kinds.map(isRecent)).toEqual([false, false, false, true, true]);
  });

  it("is nothing when the storage holds something else, or nothing at all", () => {
    for (const kept of ["{", "{}", '[null, 3, {"kind":"library","id":null}]']) {
      localStorage.setItem("kanade.recents", kept);
      expect(recents()).toEqual([]);
    }
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => {
      keepRecent(album("Gold"));
    }).not.toThrow();
  });
});

describe("toResume", () => {
  const albums = albumsOf(
    tracksOf("Gold"),
    tracksOf("Arrival", { favorite: true }),
    tracksOf("Voulez-Vous"),
    tracksOf(null),
  );
  const first = (title: string) => named(albums, title).tracks[0].track.id;
  const lists = {
    folders: [],
    playlists: [
      { id: 3, name: "Route", tracks: [first("Gold")] },
      { id: 4, name: "Vide", tracks: [] },
    ],
    auto: [{ kind: "recentlyAdded", name: "Ajoutés récemment", tracks: [first("Arrival")] }],
  } as unknown as Playlists;

  it("gives the lists as they are now, those gone or empty left out", () => {
    const kept = [
      { kind: "playlist", id: 3 },
      { kind: "playlist", id: 4 },
      { kind: "playlist", id: 99 },
      { kind: "album", title: NO_ALBUM, artist: "Abba" },
      { kind: "album", title: "Disparu", artist: "Abba" },
      { kind: "auto", id: "recentlyAdded" },
      { kind: "favorites" },
    ] as Recent[];
    const resumed = toResume(kept, albums, lists, [], 8);
    expect(names(resumed)).toEqual(["Route", NO_ALBUM, "Ajoutés récemment", "Favoris"]);
    expect(resumed[3]).toMatchObject({ list: { kind: "favorites" } });
    expect((resumed[3] as { tracks: number[] }).tracks).toHaveLength(2);
    // The playlists not read: the albums alone.
    expect(names(toResume(kept, albums, null, [], 8))).toEqual([NO_ALBUM, "Favoris"]);
    expect(names(toResume(kept, albums, lists, [], 2))).toEqual(["Route", NO_ALBUM]);
  });

  it("goes on with the albums of the last tracks listened to, each once", () => {
    const plays = [
      heard(first("Arrival"), 1),
      heard(first("Gold"), 2),
      heard(first("Voulez-Vous"), 3),
      heard(first("Gold"), 4),
      heard(null, 5),
      heard(999, 6),
    ];
    const kept: Recent[] = [{ kind: "album", title: "Voulez-Vous", artist: "Abba" }];
    expect(names(toResume(kept, albums, null, plays, 8))).toEqual([
      "Voulez-Vous",
      "Gold",
      "Arrival",
    ]);
    expect(names(toResume(kept, albums, null, plays, 2))).toEqual(["Voulez-Vous", "Gold"]);
  });
});

describe("the other rows", () => {
  it("puts the albums whose last track came last first", () => {
    const albums = albumsOf(
      tracksOf("Gold", { addedMs: 10 }),
      tracksOf("Arrival", { addedMs: 30 }),
      tracksOf("Ring Ring", { addedMs: null }),
      tracksOf("Voulez-Vous", { addedMs: 20 }),
    );
    expect(lastAdded(albums, 3).map((a) => a.title)).toEqual(["Arrival", "Voulez-Vous", "Gold"]);
    expect(lastAdded(albums, 9)[3].title).toBe("Ring Ring");
  });

  it("puts last the albums whose date is not known", () => {
    const albums = albumsOf(
      tracksOf("Gold", { addedMs: null }),
      tracksOf("Arrival", { addedMs: 5 }),
      tracksOf("Ring Ring", { addedMs: null }),
    );
    expect(lastAdded(albums, 3)[0].title).toBe("Arrival");
  });

  it("counts the listens of each album; equal, the last one first", () => {
    const albums = albumsOf(tracksOf("Gold"), tracksOf("Arrival"), tracksOf("Voulez-Vous"));
    const [a, b] = named(albums, "Gold").tracks.map((t) => t.track.id);
    const c = named(albums, "Arrival").tracks[0].track.id;
    const d = named(albums, "Voulez-Vous").tracks[0].track.id;
    const plays = [heard(d, 1), heard(a, 2), heard(c, 3), heard(b, 4), heard(null, 5)];
    expect(mostPlayed(albums, plays, 8).map((one) => [one.album.title, one.plays])).toEqual([
      ["Gold", 2],
      ["Arrival", 1],
      ["Voulez-Vous", 1],
    ]);
    expect(mostPlayed(albums, plays, 1)).toHaveLength(1);
  });

  it("draws albums with a favourite, the same ones for the same seed", () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      tracksOf(`Album ${String(i)}`, { favourite: i % 2 === 0 }),
    );
    const albums = albumsOf(...many);
    const drawn = (seed: number) => drawnFavourites(albums, seed, 8).map((one) => one.album.title);
    expect(drawn(1)).toEqual(drawn(1));
    expect(drawn(1)).not.toEqual(drawn(2));
    expect(drawnFavourites(albums, 1, 99)).toHaveLength(15);
    expect(drawnFavourites(albums, 1, 99).every((one) => one.favourites === 1)).toBe(true);
    // A heart taken from one leaves the others where they were.
    const [first, ...others] = drawn(1);
    for (const { track } of named(albums, first).tracks) track.favorite = false;
    expect(drawn(1).slice(0, 7)).toEqual(others);
  });

  it("offers nothing of an offline library, nor whose files are all missing", () => {
    const albums = albumsOf(
      tracksOf("Gold"),
      tracksOf("Arrival", { libraryId: 3 }),
      tracksOf("Voulez-Vous", { status: "missing" }),
    );
    expect(playableAlbums(albums, new Set([3])).map((a) => a.title)).toEqual(["Gold"]);
  });
});
