import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import {
  albumAround,
  albumLine,
  discOfFolder,
  groupAlbums,
  missingTracks,
  NO_ALBUM,
  sortAlbums,
  UNKNOWN_ARTIST,
  VARIOUS_ARTISTS,
  type Album,
  type AlbumSort,
} from "./albums";
import { byCode, collator, fromRow, withoutArticle, type Track } from "./tracks";

let nextId = 1;
/** A track in `folder` (under D:\Musique). */
function track(folder: string, fields: Partial<Track> = {}): Track {
  const id = nextId++;
  return {
    composer: null,
    sampleRate: null,
    bitDepth: null,
    codec: null,
    lossless: null,
    trackGain: null,
    albumGain: null,
    plays: 0,
    playedMs: null,
    skips: 0,
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path: `D:\\Musique\\${folder}\\${id}.flac`,
    title: `Titre ${id}`,
    artist: "Miles Davis",
    albumArtist: null,
    album: "Kind of Blue",
    track: null,
    disc: null,
    year: 1959,
    genre: null,
    format: "FLAC",
    durationMs: 300_000,
    bitrateKbps: 900,
    size: 30_000_000,
    addedMs: null,
    modifiedMs: 0,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

/** Tracks 1 to `count` of an album in `folder`. */
function numbered(folder: string, count: number, fields: Partial<Track> = {}): Track[] {
  return Array.from({ length: count }, (_, i) => track(folder, { track: i + 1, ...fields }));
}

const describeAlbum = (a: Album) =>
  `${a.title || NO_ALBUM} / ${a.artist} / ${a.year ?? "-"}${a.distinction ? ` (${a.distinction})` : ""}: ${a.tracks.length}`;
const sortedNames = (albums: Album[]) => albums.map(describeAlbum).sort();

describe("groupAlbums", () => {
  it("groups by title and album artist, case and accents aside", () => {
    const albums = groupAlbums([
      ...numbered("A", 2, { album: "Été indien", albumArtist: "Joe Dassin" }),
      track("A", { track: 3, album: "ete INDIEN", albumArtist: "joe dassin" }),
      // The same title by someone else: another album.
      ...numbered("B", 2, { album: "Été indien", albumArtist: "Autre" }),
    ]);
    expect(sortedNames(albums)).toEqual([
      "Été indien / Autre / 1959: 2",
      "Été indien / Joe Dassin / 1959: 3",
    ]);
  });

  it("takes the track artist without album artist, else « Artistes divers »", () => {
    const albums = groupAlbums([
      ...numbered("Solo", 2, { album: "Solo" }),
      track("Mix", { album: "Mix", artist: "A", track: 1 }),
      track("Mix", { album: "Mix", artist: "B", track: 2 }),
      track("Nobody", { album: "Nobody", artist: null, track: 1 }),
      // An album artist on some tracks only: theirs.
      track("Half", { album: "Half", artist: "X", albumArtist: "Band", track: 1 }),
      track("Half", { album: "Half", artist: "Y", track: 2 }),
    ]);
    expect(sortedNames(albums)).toEqual([
      "Half / Band / 1959: 2",
      `Mix / ${VARIOUS_ARTISTS} / 1959: 2`,
      `Nobody / ${UNKNOWN_ARTIST} / 1959: 1`,
      "Solo / Miles Davis / 1959: 2",
    ]);
  });

  it("keeps an album with a guest on one track its artist's, not a compilation", () => {
    const albums = groupAlbums([
      track("Animal", { album: "Animal", artist: "Ke$ha", track: 1 }),
      track("Animal", { album: "Animal", artist: "Ke$ha feat. 3OH!3", track: 2 }),
    ]);
    expect(sortedNames(albums)).toEqual(["Animal / Ke$ha / 1959: 2"]);
  });

  it("makes one album of several album artists, its first one telling it apart (KAN-59)", () => {
    const by = (folder: string, albumArtist: string | null, artist = "X") =>
      track(folder, { album: "Duos", albumArtist, artist, track: nextId });
    const [album, ...others] = groupAlbums([
      by("CD1", "Camille;Zoé"),
      by("CD1", "Camille;Zoé"),
      // Another folder says only the first.
      by("CD2", "camille"),
    ]);
    expect(others).toEqual([]);
    expect(album.artist).toBe("Camille; Zoé");
    expect(album.tracks).toHaveLength(3);
    // Another first artist: another album.
    expect(groupAlbums([by("CD1", "Camille; Zoé"), by("CD2", "Zoé; Camille")])).toHaveLength(2);

    // No album artist: the first artist of each track tells it, guests aside.
    const [duo] = groupAlbums([
      by("A", null, "Camille; Zoé"),
      by("A", null, "Camille feat. Léo"),
      by("A", null, "Camille"),
    ]);
    expect(duo.artist).toBe("Camille");

    // Without an album, the first artist's « Sans album ».
    const loose = groupAlbums([
      track("B", { album: null, artist: "Camille; Zoé" }),
      track("B", { album: null, artist: "camille" }),
      track("B", { album: null, artist: "Zoé" }),
    ]);
    expect(loose.map((a) => [a.artist, a.tracks.length])).toEqual([
      ["Camille", 2],
      ["Zoé", 1],
    ]);
  });

  it("separates a reissue by its year, and an undated folder joins the only year", () => {
    expect(
      sortedNames(groupAlbums([...numbered("1959", 3), ...numbered("2009", 3, { year: 2009 })])),
    ).toEqual(["Kind of Blue / Miles Davis / 1959: 3", "Kind of Blue / Miles Davis / 2009: 3"]);
    const joined = groupAlbums([...numbered("A", 2), ...numbered("B", 2, { year: null, disc: 2 })]);
    expect(sortedNames(joined)).toEqual(["Kind of Blue / Miles Davis / 1959: 4"]);
  });

  it("makes one album of CD1 and CD2, its discs from the folder names without a tag", () => {
    const [album] = groupAlbums([
      ...numbered("Live\\CD2", 2, { title: "Deux" }),
      ...numbered("Live\\CD1", 3, { title: "Un" }),
    ]);
    expect(album.discs).toBe(2);
    expect(album.tracks.map((t) => `${t.disc}.${t.track.track} ${t.track.title}`)).toEqual([
      "1.1 Un",
      "1.2 Un",
      "1.3 Un",
      "2.1 Deux",
      "2.2 Deux",
    ]);
    expect(album.folders).toEqual(["D:\\Musique\\Live\\CD1", "D:\\Musique\\Live\\CD2"]);
    expect(album.distinction).toBeNull();
    // The disc tag wins over the folder name.
    const [tagged] = groupAlbums([
      ...numbered("X\\CD1", 1, { disc: 3 }),
      ...numbered("X\\CD2", 1, { disc: 4 }),
    ]);
    expect(tagged.tracks.map((t) => t.disc)).toEqual([3, 4]);
  });

  it("keeps two copies apart, each named by its folder", () => {
    const albums = groupAlbums([...numbered("Original", 3), ...numbered("Copie", 3)]);
    expect(sortedNames(albums)).toEqual([
      "Kind of Blue / Miles Davis / 1959 (Copie): 3",
      "Kind of Blue / Miles Davis / 1959 (Original): 3",
    ]);
    expect(new Set(albums.map((a) => a.key)).size).toBe(2);
  });

  it("tells unnumbered folders apart by their titles", () => {
    const merged = groupAlbums([
      track("A", { title: "So What" }),
      track("B", { title: "Blue in Green" }),
    ]);
    expect(merged).toHaveLength(1);
    const apart = groupAlbums([track("A", { title: "So What" }), track("B", { title: "so what" })]);
    expect(apart).toHaveLength(2);
  });

  it("puts the tracks without an album in one « Sans album » per artist", () => {
    const albums = groupAlbums([
      track("Divers", { album: null, artist: "A", title: "b" }),
      track("Autre", { album: "  ", artist: "A", title: "a" }),
      track("Divers", { album: null, artist: "B" }),
      track("Divers", { album: null, artist: null }),
    ]);
    expect(sortedNames(albums)).toEqual([
      `${NO_ALBUM} / A / -: 2`,
      `${NO_ALBUM} / Artiste inconnu / -: 1`,
      `${NO_ALBUM} / B / -: 1`,
    ]);
    const a = albums.find((x) => x.artist === "A") as Album;
    expect(a.noAlbum).toBe(true);
    expect(a.tracks.map((t) => t.track.title)).toEqual(["a", "b"]);
    expect(a.folders).toHaveLength(2);
  });

  it("sums up an album: duration, size, format, bitrate, years, date added, cover", () => {
    const tracks = [
      track("A", { track: 2, durationMs: 60_000, format: "MP3", bitrateKbps: 320, addedMs: 5 }),
      track("A", { track: 1, durationMs: null, bitrateKbps: null, hasCover: true }),
      track("A", { track: 3, year: 1960, bitrateKbps: 1000, addedMs: 9, hasCover: true }),
      track("A", { track: 4, format: "FLAC", bitrateKbps: 800 }),
    ];
    const [album] = groupAlbums(tracks);
    expect(album.durationMs).toBe(60_000 + 300_000 + 300_000);
    expect(album.size).toBe(120_000_000);
    expect(album.format).toBe("FLAC");
    expect(album.bitrateKbps).toBe(800);
    expect(album.year).toBe(1959);
    expect(album.yearsVary).toBe(true);
    expect(album.addedMs).toBe(9);
    // The first track, by number, with a picture.
    expect(album.coverTrack).toBe(tracks[1]);
    expect(
      groupAlbums([track("B", { track: 2 }), track("B", { track: 1 })])[0].coverTrack.track,
    ).toBe(1);
    expect(groupAlbums([track("C", { bitrateKbps: null })])[0].bitrateKbps).toBeNull();
  });

  it("groups 50,000 tracks quickly", () => {
    const list = mockTracks(1, "D:\\Musique", 50_000, Date.UTC(2026, 10, 24)).map(fromRow);
    const started = performance.now();
    const albums = groupAlbums(list);
    const elapsed = performance.now() - started;
    expect(albums.reduce((n, a) => n + a.tracks.length, 0)).toBe(50_000);
    expect(albums.length).toBeGreaterThan(2_000);
    expect(elapsed).toBeLessThan(2_000);
  });
});

describe("sortAlbums", () => {
  const albums = groupAlbums([
    ...numbered("1", 1, {
      album: "Abbey Road",
      albumArtist: "The Beatles",
      year: 1969,
      addedMs: 3,
    }),
    ...numbered("2", 1, { album: "Zoo", albumArtist: "Bashung", year: null, addedMs: 9 }),
    ...numbered("3", 1, { album: "Kind of Blue", albumArtist: "Miles Davis", addedMs: null }),
    track("4", { album: null, artist: "Aaron", year: null }),
  ]);
  const order = (sort: AlbumSort, ignoreArticles = true) =>
    sortAlbums(albums, sort, ignoreArticles).map((a) => a.title || NO_ALBUM);

  it("sorts by artist, articles aside or not", () => {
    expect(order({ column: "artist", descending: false })).toEqual([
      NO_ALBUM,
      "Zoo",
      "Abbey Road",
      "Kind of Blue",
    ]);
    expect(order({ column: "artist", descending: false }, false)).toEqual([
      NO_ALBUM,
      "Zoo",
      "Kind of Blue",
      "Abbey Road",
    ]);
    expect(order({ column: "artist", descending: true })).toEqual([
      "Kind of Blue",
      "Abbey Road",
      "Zoo",
      NO_ALBUM,
    ]);
  });

  it("sorts by title with « Sans album » last both ways", () => {
    expect(order({ column: "title", descending: false })).toEqual([
      "Abbey Road",
      "Kind of Blue",
      "Zoo",
      NO_ALBUM,
    ]);
    expect(order({ column: "title", descending: true })).toEqual([
      "Zoo",
      "Kind of Blue",
      "Abbey Road",
      NO_ALBUM,
    ]);
  });

  it("sorts by year and date added, unknown values last both ways", () => {
    expect(order({ column: "year", descending: false })).toEqual([
      "Kind of Blue",
      "Abbey Road",
      NO_ALBUM,
      "Zoo",
    ]);
    expect(order({ column: "year", descending: true })).toEqual([
      "Abbey Road",
      "Kind of Blue",
      NO_ALBUM,
      "Zoo",
    ]);
    expect(order({ column: "added", descending: true })).toEqual([
      "Zoo",
      "Abbey Road",
      NO_ALBUM,
      "Kind of Blue",
    ]);
  });

  it("puts « Sans album » after the titles whatever order it comes in", () => {
    const loose = albums.find((a) => a.noAlbum) as Album;
    const titled = albums.find((a) => !a.noAlbum) as Album;
    for (const list of [
      [loose, titled],
      [titled, loose],
    ]) {
      const sorted = sortAlbums(list, { column: "title", descending: false }, true);
      expect(sorted.map((a) => a.noAlbum)).toEqual([false, true]);
    }
  });

  it("keeps a fixed order among equals", () => {
    const twins = groupAlbums([...numbered("A", 1), ...numbered("B", 1)]);
    const once = sortAlbums(twins, { column: "artist", descending: false }, true);
    const again = sortAlbums([...twins].reverse(), { column: "artist", descending: false }, true);
    expect(again.map((a) => a.key)).toEqual(once.map((a) => a.key));
  });
});

describe("album helpers", () => {
  it("lists the missing track numbers of each disc", () => {
    const [album] = groupAlbums([
      track("A", { track: 1, disc: 1 }),
      track("A", { track: 4, disc: 1 }),
      track("A", { track: 2, disc: 2 }),
      track("A", { track: 1, disc: 3 }),
      track("A", { track: null, disc: 3 }),
    ]);
    expect(missingTracks(album)).toEqual(
      new Map([
        [1, [2, 3]],
        [2, [1]],
      ]),
    );
  });

  it("counts no further than 98 missing tracks (KAN-84)", () => {
    const disc = (numbers: number[]) =>
      groupAlbums(numbers.map((n) => track("A", { track: n, disc: 1 })))[0];
    // Four billion, from a damaged tag: nothing to count, at once.
    const started = performance.now();
    expect(missingTracks(disc([1, 2, 4_000_000_000]))).toEqual(new Map());
    expect(performance.now() - started).toBeLessThan(100);
    // 98 missing are said, 99 are not; a track 0 is no gap.
    const ninetyEight = missingTracks(disc([0, 1, 100]));
    expect(ninetyEight.get(1)).toHaveLength(98);
    expect(missingTracks(disc([0, 1, 101]))).toEqual(new Map());
    expect(missingTracks(disc([0]))).toEqual(new Map());
  });

  it("takes a path without folder as a folder of its own", () => {
    const [album] = groupAlbums([{ ...track("A"), path: "loose.flac" }]);
    expect(album.folders).toEqual([""]);
  });

  it("reads disc numbers in folder names", () => {
    expect(discOfFolder("D:\\Live\\CD2")).toBe(2);
    expect(discOfFolder("D:\\Live\\Disc 03")).toBe(3);
    expect(discOfFolder("D:\\Live\\Album - Disque 1")).toBe(1);
    expect(discOfFolder("D:\\Live\\disk_4")).toBe(4);
    expect(discOfFolder("D:\\ABCD2")).toBeNull();
    expect(discOfFolder("D:\\Live")).toBeNull();
    expect(discOfFolder("CD1")).toBe(1);
  });

  it("sums an album up in one line", () => {
    const [one] = groupAlbums(numbered("A", 1));
    expect(albumLine(one)).toBe("1959 · 1 piste");
    const [two] = groupAlbums([...numbered("B", 2, { disc: 1 }), ...numbered("B", 1, { disc: 2 })]);
    expect(albumLine(two)).toBe("1959 · 2 disques · 3 pistes");
    const [none] = groupAlbums([track("C", { album: null })]);
    expect(albumLine(none)).toBe("1 piste");
  });
});

describe("albums made once per list (KAN-86)", () => {
  const list = mockTracks(1, "D:\\Musique", 5_000, Date.UTC(2026, 10, 24)).map(fromRow);

  it("groups a list once for every page that shows it", () => {
    const albums = groupAlbums(list);
    expect(groupAlbums(list)).toBe(albums);
    // Another list, the same tracks: grouped again, alike.
    const again = groupAlbums([...list]);
    expect(again).not.toBe(albums);
    expect(again).toEqual(albums);
  });

  it("sorts in the order the texts compared at each step gave", () => {
    // The sort before its texts were ranked, as it compared them.
    const before = (albums: Album[], sort: AlbumSort, ignoreArticles: boolean) => {
      const artistOf = (a: Album) => (ignoreArticles ? withoutArticle(a.artist) : a.artist);
      const text = (x: string, y: string) =>
        x === y ? 0 : !x ? 1 : !y ? -1 : collator.compare(x, y);
      const number = (x: number | null, y: number | null, d: number) =>
        x === y ? 0 : x === null ? 1 : y === null ? -1 : (x - y) * d;
      const d = sort.descending ? -1 : 1;
      const primary = (a: Album, b: Album) => {
        switch (sort.column) {
          case "title": {
            const c = text(a.title, b.title);
            return a.title && b.title ? c * d : c;
          }
          case "artist":
            return text(artistOf(a), artistOf(b)) * d;
          case "year":
            return number(a.year, b.year, d);
          case "added":
            return number(a.addedMs, b.addedMs, d);
        }
      };
      return [...albums].sort(
        (a, b) =>
          primary(a, b) ||
          text(artistOf(a), artistOf(b)) ||
          number(a.year, b.year, 1) ||
          text(a.title, b.title) ||
          byCode(a.key, b.key),
      );
    };
    // Two albums of one artist and year, one without title: empty last.
    const zed = list.slice(0, 2).map((t, i) => ({
      ...t,
      id: 900_000 + i,
      path: `D:/Zed/${String(i)}.flac`,
      artist: "Zed",
      albumArtist: "Zed",
      album: i === 0 ? null : "Alpha",
      year: null,
    }));
    const albums = groupAlbums([...list, ...zed]);
    expect(albums.filter((a) => a.artist === "Zed").map((a) => a.title)).toHaveLength(2);
    for (const column of ["artist", "title", "year", "added"] as const) {
      for (const descending of [false, true]) {
        for (const ignoreArticles of [false, true]) {
          const sort = { column, descending };
          expect(sortAlbums(albums, sort, ignoreArticles).map((a) => a.key)).toEqual(
            before(albums, sort, ignoreArticles).map((a) => a.key),
          );
        }
      }
    }
  });
});

describe("the album open, said by one of its tracks (KAN-167)", () => {
  it("stays open with what a search leaves of it, then closes with its last track", () => {
    const [blue, green, other] = [
      track("Kind of Blue", { track: 1 }),
      track("Kind of Blue", { track: 2 }),
      track("Somethin' Else", { album: "Somethin' Else" }),
    ];
    const all = [blue, green, other];
    const around = (found: Track[], id: number) =>
      albumAround(groupAlbums(found), id, all)?.tracks.map((t) => t.track.id);
    expect(around(all, blue.id)).toEqual([blue.id, green.id]);
    // The track it was opened by is not found any more: its album is.
    expect(around([green, other], blue.id)).toEqual([green.id]);
    expect(around([other], blue.id)).toBeUndefined();
    // A track that is not listed at all.
    expect(around(all, 999_999)).toBeUndefined();
  });
});
