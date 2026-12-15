// The genres (KAN-111): grouped as the filter recognizes them, their cover,
// their line, and the list made once per list of albums.
import { describe, expect, it } from "vitest";
import { groupAlbums } from "./albums";
import { genreLine, groupGenres, NO_GENRE, sortGenres } from "./genres";
import type { Track } from "./tracks";

let nextId = 1;
function track(fields: Partial<Track> = {}): Track {
  const id = nextId++;
  const album = fields.album === undefined ? "Album" : fields.album;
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
    path: `D:\\Musique\\${album ?? "Divers"}\\${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "Artiste",
    albumArtist: null,
    album,
    track: id,
    disc: null,
    year: 2000,
    genre: "Rock",
    format: "FLAC",
    durationMs: 200_000,
    bitrateKbps: 900,
    size: 1,
    addedMs: null,
    modifiedMs: 0,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

describe("groupGenres", () => {
  it("puts each album under each genre of its tracks, its cover the album with most", () => {
    const albums = groupAlbums([
      track({ album: "Un", genre: "Rock" }),
      track({ album: "Deux", genre: "rock" }),
      track({ album: "Deux", genre: "Rock" }),
      track({ album: "Deux", genre: "Pop" }),
    ]);
    const list = sortGenres(groupGenres(albums));
    expect(list.map((g) => g.name)).toEqual(["Pop", "Rock"]);
    const rock = list[1];
    expect(rock.tracks).toHaveLength(3);
    expect(rock.albums.map((a) => a.title).sort()).toEqual(["Deux", "Un"]);
    expect(rock.cover.title).toBe("Deux");
    expect(genreLine(rock)).toBe("2 albums · 3 morceaux");
    expect(genreLine(list[0])).toBe("1 album · 1 morceau");
    // Made once for a list of albums.
    expect(groupGenres(albums)).toBe(groupGenres(albums));
  });

  it("puts a track under each of its genres (KAN-59)", () => {
    const list = sortGenres(
      groupGenres(
        groupAlbums([
          track({ album: "Un", genre: "Rock; Pop" }),
          track({ album: "Un", genre: "pop" }),
          track({ album: "Deux", genre: "Pop;Soul; pop" }),
        ]),
      ),
    );
    expect(list.map((g) => [g.name, genreLine(g)])).toEqual([
      ["Pop", "2 albums · 3 morceaux"],
      ["Rock", "1 album · 1 morceau"],
      ["Soul", "1 album · 1 morceau"],
    ]);
  });

  it("gathers the tracks without a genre in « Sans genre », last, its albums « Sans album » aside", () => {
    const list = sortGenres(
      groupGenres(
        groupAlbums([
          track({ album: null, genre: null }),
          track({ album: null, genre: "  " }),
          track({ album: "Zen", genre: "Ambient" }),
        ]),
      ),
    );
    expect(list.map((g) => [g.name, g.none])).toEqual([
      ["Ambient", false],
      [NO_GENRE, true],
    ]);
    expect(genreLine(list[1])).toBe("2 morceaux");
  });

  it("keeps apart two genres the sort takes as equal, in a fixed order", () => {
    const names = (order: string[]) =>
      sortGenres(groupGenres(groupAlbums(order.map((genre) => track({ genre }))))).map(
        (g) => g.name,
      );
    expect(names(["Straße", "Strasse"])).toEqual(["Strasse", "Straße"]);
    expect(names(["Strasse", "Straße"])).toEqual(["Strasse", "Straße"]);
  });
});
