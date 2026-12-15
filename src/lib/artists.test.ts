import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import { albumWith, groupAlbums } from "./albums";
import {
  albumArtists,
  albumCount,
  artistLine,
  groupArtists,
  isVarious,
  sortArtists,
  trackArtistKey,
  type Artist,
} from "./artists";
import { splitFeaturing } from "./featuring";
import { byCode, collator, fromRow, withoutArticle, type Track } from "./tracks";

let nextId = 1;
/** A track of `album` by `artist`, in the album's folder. */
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
    path: `D:\\Musique\\${album ?? "Divers"}\\${id}.flac`,
    title: `Titre ${id}`,
    artist: "Artiste",
    albumArtist: null,
    album,
    track: id,
    disc: null,
    year: 2000,
    genre: null,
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

function artists(tracks: Track[], featuring = true): Artist[] {
  return sortArtists(groupArtists(groupAlbums(tracks), featuring), true);
}

const named = (list: Artist[], name: string) => list.find((a) => a.name === name) as Artist;
const titles = (albums: { title: string }[]) => albums.map((a) => a.title);

describe("splitFeaturing", () => {
  it("cuts at feat, ft and featuring, with or without a dot or brackets, as Ongaku does", () => {
    expect(splitFeaturing("Ke$ha feat. 3OH!3")).toEqual({ main: "Ke$ha", guest: "3OH!3" });
    expect(splitFeaturing("Ke$ha (ft. Pitbull)")).toEqual({ main: "Ke$ha", guest: "Pitbull" });
    expect(splitFeaturing("Ke$ha Featuring Iggy")).toEqual({ main: "Ke$ha", guest: "Iggy" });
    expect(splitFeaturing("Ke$ha [feat Lil Wayne]")).toEqual({ main: "Ke$ha", guest: "Lil Wayne" });
    expect(splitFeaturing(" A ft. B ")).toEqual({ main: "A", guest: "B" });
  });

  it("leaves names alone: feat inside a word, &, commas, nothing after feat.", () => {
    for (const name of ["Feather Lane", "Swift Featherweight", "Simon & Garfunkel"]) {
      expect(splitFeaturing(name)).toEqual({ main: name, guest: null });
    }
    expect(splitFeaturing("Earth, Wind & Fire")).toEqual({
      main: "Earth, Wind & Fire",
      guest: null,
    });
    // Nothing before it: the whole name.
    expect(splitFeaturing(" feat. B")).toEqual({ main: "feat. B", guest: null });
    // Nothing after it but a bracket: no guest.
    expect(splitFeaturing("A (feat. )")).toEqual({ main: "A", guest: null });
  });
});

describe("isVarious", () => {
  it("knows the names of compilations", () => {
    for (const name of ["Artistes divers", "Various Artists", "VA", "v.a.", " COMPILATION "]) {
      expect(isVarious(name)).toBe(true);
    }
    expect(isVarious("Vanessa Paradis")).toBe(false);
  });
});

describe("groupArtists", () => {
  it("groups case and accents aside, under the spelling seen most", () => {
    const list = artists([
      track({ album: "Un", artist: "Björk" }),
      track({ album: "Un", artist: "Björk" }),
      track({ album: "Deux", artist: "bjork" }),
      // Another spelling is another artist: Santé de la bibliothèque tells.
      track({ album: "Trois", artist: "AC/DC" }),
      track({ album: "Quatre", artist: "ACDC" }),
    ]);
    expect(list.map((a) => a.name)).toEqual(["AC/DC", "ACDC", "Björk"]);
    expect(titles(named(list, "Björk").albums)).toEqual(["Deux", "Un"]);
  });

  it("files « A feat. B » under A, with B a guest who also appears on the album", () => {
    const list = artists([
      track({ album: "Animal", artist: "Ke$ha", albumArtist: "Ke$ha", year: 2010 }),
      track({ album: "Animal", artist: "Ke$ha feat. 3OH!3", albumArtist: "Ke$ha", year: 2010 }),
    ]);
    expect(albumArtists(list).map((a) => a.name)).toEqual(["Ke$ha"]);
    const guest = named(list, "3OH!3");
    expect(guest.albums).toEqual([]);
    expect(titles(guest.appearances)).toEqual(["Animal"]);
    expect(guest.tracks).toHaveLength(1);
    expect(named(list, "Ke$ha").tracks).toHaveLength(2);
    // Setting off: « Ke$ha feat. 3OH!3 » is an artist of its own, on Ke$ha's album.
    const whole = artists(
      [track({ album: "Hit", artist: "Ke$ha feat. 3OH!3", albumArtist: "Ke$ha" })],
      false,
    );
    expect(whole.map((a) => a.name)).toEqual(["Ke$ha", "Ke$ha feat. 3OH!3"]);
  });

  it("lists a track and an album under each of their artists (KAN-59)", () => {
    const duo = { album: "Duo", albumArtist: "Camille; Zoé" };
    const tracks = [
      track({ ...duo, artist: "Camille; Zoé feat. Léo" }),
      track({ ...duo, artist: "Camille" }),
      track({ album: "Seule", artist: "Camille; Mina", albumArtist: "Camille" }),
      // « ; » at the end: the same artist, not another one.
      track({ album: "Solo", artist: "Zoé;", albumArtist: null }),
    ];
    const list = artists(tracks);
    expect(list.map((a) => a.name)).toEqual(["Camille", "Léo", "Mina", "Zoé"]);
    expect(albumArtists(list).map((a) => a.name)).toEqual(["Camille", "Zoé"]);
    const camille = named(list, "Camille");
    expect(titles(camille.albums)).toEqual(["Duo", "Seule"]);
    expect(camille.tracks).toHaveLength(3);
    const zoe = named(list, "Zoé");
    expect(titles(zoe.albums)).toEqual(["Duo", "Solo"]);
    expect(zoe.appearances).toEqual([]);
    // The whole album is theirs, as it is when they are alone on it.
    expect(zoe.tracks).toHaveLength(3);
    for (const name of ["Léo", "Mina"]) {
      const guest = named(list, name);
      expect([guest.albums, guest.appearances.length, guest.tracks.length]).toEqual([[], 1, 1]);
    }
    // « feat. » left as it is: Léo goes with Zoé, in one name.
    expect(artists(tracks, false).map((a) => a.name)).toEqual([
      "Camille",
      "Mina",
      "Zoé",
      "Zoé feat. Léo",
    ]);
    // One album all the same, and the first of its artists files a track.
    const albums = groupAlbums(tracks);
    expect(titles(albums).sort()).toEqual(["Duo", "Seule", "Solo"]);
    const on = albumWith(albums, tracks[0].id);
    expect(on && trackArtistKey(on.album, on.track, true)).toBe("camille");
  });

  it("finds the artist a track is filed under, as the list files it (KAN-93)", () => {
    const tracks = [
      track({ album: "Animal", artist: "Ke$ha feat. 3OH!3", albumArtist: "Ke$ha" }),
      track({ album: "Hits", artist: "B", albumArtist: "Various Artists" }),
      track({ album: "Un", artist: null, albumArtist: "Band" }),
      track({ album: "Comp", artist: "VA" }),
    ];
    const albums = groupAlbums(tracks);
    const all = groupArtists(albums, true);
    const keyOf = (t: Track, featuring = true) => {
      const on = albumWith(albums, t.id);
      return on ? trackArtistKey(on.album, on.track, featuring) : null;
    };
    const nameOf = (key: string | null) => all.find((a) => a.key === key)?.name;
    expect(nameOf(keyOf(tracks[0]))).toBe("Ke$ha");
    // On a compilation, its own artist, not « Artistes divers ».
    expect(nameOf(keyOf(tracks[1]))).toBe("B");
    expect(nameOf(keyOf(tracks[2]))).toBe("Band");
    expect(nameOf(keyOf(tracks[3]))).toBe("Artistes divers");
    // Setting off: the whole name.
    const whole = groupArtists(albums, false);
    expect(whole.find((a) => a.key === keyOf(tracks[0], false))?.name).toBe("Ke$ha feat. 3OH!3");
    // A track on no album of these: none.
    expect(albumWith(albums, 999)).toBeUndefined();
  });

  it("keeps the artists of a compilation apart from it, in one « Artistes divers »", () => {
    const list = artists([
      track({ album: "Hits 1", artist: "A", albumArtist: "Various Artists", year: 2001 }),
      track({ album: "Hits 1", artist: "B", albumArtist: "Various Artists", year: 2001 }),
      track({ album: "Hits 2", artist: "A", albumArtist: "VA", year: 2002 }),
      track({ album: "Mix", artist: "C", year: 2003 }),
      track({ album: "Mix", artist: "D", year: 2003 }),
      track({ album: "Solo", artist: "A", year: 1999 }),
    ]);
    // A has an album of their own: listed by default. B, C, D only play on compilations.
    expect(albumArtists(list).map((a) => a.name)).toEqual(["A", "Artistes divers"]);
    const various = named(list, "Artistes divers");
    expect(various.various).toBe(true);
    expect(titles(various.albums)).toEqual(["Hits 1", "Hits 2", "Mix"]);
    const a = named(list, "A");
    expect(titles(a.albums)).toEqual(["Solo"]);
    expect(titles(a.appearances)).toEqual(["Hits 1", "Hits 2"]);
    expect(a.tracks).toHaveLength(3);
    expect(a.cover.title).toBe("Solo");
    const b = named(list, "B");
    expect(b.cover.title).toBe("Hits 1");
  });

  it("gives a track without artist to its album's, and « Artiste inconnu » without either", () => {
    const list = artists([
      track({ album: "Un", artist: null, albumArtist: "Band" }),
      track({ album: "Deux", artist: null }),
      track({ album: null, artist: null }),
    ]);
    expect(list.map((a) => a.name)).toEqual(["Band", "Artiste inconnu"]);
    const unknown = named(list, "Artiste inconnu");
    expect(unknown.unknown).toBe(true);
    expect(unknown.albums).toHaveLength(2);
    // « Sans album » does not count as an album, nor stands for the artist.
    expect(albumCount(unknown)).toBe(1);
    expect(unknown.cover.title).toBe("Deux");
  });

  it("takes the « Sans album » as cover when an artist has nothing else", () => {
    const [alone] = artists([track({ album: null, artist: "Seul" })]);
    expect(alone.cover.noAlbum).toBe(true);
  });

  it("lists albums by year, undated last", () => {
    const a = artists([
      track({ album: "Tard", year: 2010 }),
      track({ album: "Sans date", year: null }),
      track({ album: "Tôt", year: 1990 }),
      track({ album: "Aussi tôt", year: 1990 }),
    ])[0];
    expect(titles(a.albums)).toEqual(["Aussi tôt", "Tôt", "Tard", "Sans date"]);
  });

  it("groups the artists of 50,000 tracks quickly", () => {
    const list = mockTracks(1, "D:\\Musique", 50_000, Date.UTC(2026, 10, 24)).map(fromRow);
    const albums = groupAlbums(list);
    const started = performance.now();
    const all = groupArtists(albums, true);
    const elapsed = performance.now() - started;
    expect(all.length).toBeGreaterThan(100);
    expect(elapsed).toBeLessThan(2_000);
  });
});

describe("sortArtists", () => {
  const list = groupArtists(
    groupAlbums([
      track({ album: "1", artist: "The Beatles" }),
      track({ album: "2", artist: "Abba" }),
      track({ album: "3", artist: "Various Artists" }),
      track({ album: "4", artist: null }),
      track({ album: "5", artist: "Zazie" }),
    ]),
    true,
  );

  it("sorts by name, articles aside or not, unknown then various last", () => {
    expect(sortArtists(list, true).map((a) => a.name)).toEqual([
      "Abba",
      "The Beatles",
      "Zazie",
      "Artiste inconnu",
      "Artistes divers",
    ]);
    expect(sortArtists(list, false).map((a) => a.name)).toEqual([
      "Abba",
      "The Beatles",
      "Zazie",
      "Artiste inconnu",
      "Artistes divers",
    ]);
    const twins = groupArtists(
      groupAlbums([track({ album: "1", artist: "X" }), track({ album: "2", artist: "x " })]),
      true,
    );
    expect(sortArtists(twins, true)).toHaveLength(1);
  });
});

describe("artistLine", () => {
  it("says the albums and tracks, or the albums a guest plays on", () => {
    const list = artists([
      track({ album: "Un", artist: "A" }),
      track({ album: "Un", artist: "A feat. B" }),
      track({ album: "Deux", artist: "A" }),
    ]);
    expect(artistLine(named(list, "A"))).toBe("2 albums · 3 morceaux");
    expect(artistLine(named(list, "B"))).toBe("Sur 1 album · 1 morceau");
    const [loose] = artists([track({ album: null, artist: "Seul" })]);
    expect(artistLine(loose)).toBe("1 morceau");
  });
});

describe("sortArtists, ties", () => {
  it("keeps a fixed order for names the sort takes as equal", () => {
    const list = groupArtists(
      groupAlbums([
        track({ album: "1", artist: "Strauß" }),
        track({ album: "2", artist: "Strauss" }),
      ]),
      true,
    );
    const once = sortArtists(list, true).map((a) => a.key);
    expect(sortArtists([...list].reverse(), true).map((a) => a.key)).toEqual(once);
  });
});

describe("artists made once per list (KAN-86)", () => {
  const albums = groupAlbums(
    mockTracks(1, "D:\\Musique", 5_000, Date.UTC(2026, 10, 24)).map(fromRow),
  );

  it("groups a list of albums once, with « feat. » split or not", () => {
    const split = groupArtists(albums, true);
    expect(groupArtists(albums, true)).toBe(split);
    const whole = groupArtists(albums, false);
    expect(whole).not.toBe(split);
    expect(groupArtists(albums, false)).toBe(whole);
  });

  it("sorts in the order the names compared at each step gave", () => {
    const artists = groupArtists(albums, true);
    for (const ignoreArticles of [false, true]) {
      const rank = (a: Artist) => (a.various ? 2 : a.unknown ? 1 : 0);
      const nameOf = (a: Artist) => (ignoreArticles ? withoutArticle(a.name) : a.name);
      const before = [...artists].sort(
        (a, b) =>
          rank(a) - rank(b) || collator.compare(nameOf(a), nameOf(b)) || byCode(a.key, b.key),
      );
      expect(sortArtists(artists, ignoreArticles).map((a) => a.key)).toEqual(
        before.map((a) => a.key),
      );
    }
  });
});
