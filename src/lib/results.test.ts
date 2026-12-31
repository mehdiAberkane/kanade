import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import { groupAlbums } from "./albums";
import { groupArtists } from "./artists";
import { firstAlbums, firstArtists } from "./results";
import { matcher, NO_FILTERS } from "./search";
import { fromRow, type Track } from "./tracks";

const [ANY] = mockTracks(1, "D:\\Musique", 1, Date.UTC(2026, 11, 31)).map(fromRow);
let nextId = 1;
/** `count` tracks of an album, whose titles are `title` and a number. */
function album(
  title: string | null,
  artist: string | null,
  { count = 1, titles = "Titre", credited = artist } = {},
): Track[] {
  return Array.from({ length: count }, (_, i) => ({
    ...ANY,
    id: nextId++,
    path: `D:\\Musique\\${artist ?? "Divers"}\\${title ?? "Divers"}\\${String(i)}.flac`,
    title: count > 1 ? `${titles} ${String(i)}` : titles,
    artist: credited,
    albumArtist: artist,
    album: title,
    track: i + 1,
    disc: null,
    year: 2000,
    genre: null,
    composer: null,
  }));
}

/** What a search says, over these tracks. */
function results(tracks: Track[], query: string, most = 6) {
  const albums = groupAlbums(tracks);
  const found = new Set(tracks.filter(matcher(query, NO_FILTERS, 0)).map((t) => t.id));
  return {
    artists: firstArtists(groupArtists(albums, true), query, found, most).map((a) => a.group.name),
    albums: firstAlbums(albums, query, found, most).map((a) => a.group.title),
  };
}

describe("the first artists of a search", () => {
  const tracks = [
    ...album("Un", "Miles"),
    ...album("Deux", "The Miles Band", { count: 9 }),
    ...album("Trois", "Milestone", { count: 2 }),
    ...album("Quatre", "Miles Davis", { count: 3 }),
    ...album("Cinq", "Buddy Miles"),
    ...album("Six", "Smiles"),
    ...album("Sept", "Quelqu'un", { titles: "Miles Runs the Voodoo Down" }),
    ...album("Huit", "Personne"),
  ];

  it("has the name searched first, then those that start with it, then the others", () => {
    expect(results(tracks, "miles").artists).toEqual([
      "Miles",
      // Its article aside; the one with most tracks first.
      "The Miles Band",
      "Miles Davis",
      "Milestone",
      "Buddy Miles",
      "Smiles",
    ]);
    // Then whose tracks are found, and only them.
    expect(results(tracks, "miles", 20).artists).toHaveLength(7);
    expect(results(tracks, "voodoo").artists).toEqual(["Quelqu'un"]);
    expect(results(tracks, "MILES  dàvis").artists).toEqual(["Miles Davis"]);
    expect(results(tracks, "davis miles").artists).toEqual(["Miles Davis"]);
    expect(results(tracks, "rien").artists).toEqual([]);
  });

  it("names those of equal rank in the alphabet's order", () => {
    const equal = [...album("A", "Sun Ra"), ...album("B", "Sun Kil Moon")];
    expect(results(equal, "sun").artists).toEqual(["Sun Kil Moon", "Sun Ra"]);
    const twice = [...album("Sun", "Zazie"), ...album("Sun", "Abba")];
    const albums = groupAlbums(twice);
    const found = new Set(twice.map((t) => t.id));
    expect(firstAlbums(albums, "sun", found, 6).map((a) => a.group.artist)).toEqual([
      "Abba",
      "Zazie",
    ]);
  });

  it("leaves out « Artistes divers » and the unknown one", () => {
    const nobody = [
      ...album("Tubes", "Artistes divers", { credited: "Abba", titles: "SOS" }),
      ...album("Inconnu", null, { titles: "SOS" }),
    ];
    expect(results(nobody, "sos").artists).toEqual(["Abba"]);
  });
});

describe("the first albums of a search", () => {
  const tracks = [
    ...album("Kind of Blue", "Miles Davis", { count: 5 }),
    ...album("Blue", "Joni Mitchell"),
    ...album("Blue Train", "John Coltrane"),
    ...album("Milestones", "Miles Davis"),
    ...album("Ailleurs", "Quelqu'un", { titles: "Blue Monday" }),
    ...album(null, "Blue Oyster Cult"),
  ];

  it("has their titles first, then their artist's, then their tracks'", () => {
    expect(results(tracks, "blue").albums).toEqual([
      "Blue",
      "Blue Train",
      "Kind of Blue",
      "Ailleurs",
    ]);
    // « Miles » starts a title, then is the artist of another.
    expect(results(tracks, "miles").albums).toEqual(["Milestones", "Kind of Blue"]);
    // Words of the title and of the artist.
    expect(results(tracks, "miles blue").albums).toEqual(["Kind of Blue"]);
    expect(results(tracks, "blue", 2).albums).toEqual(["Blue", "Blue Train"]);
  });

  it("has only those the filters leave tracks of", () => {
    const albums = groupAlbums(tracks);
    const kept = new Set(tracks.filter((t) => t.artist === "Miles Davis").map((t) => t.id));
    expect(firstAlbums(albums, "blue", kept, 6).map((a) => [a.group.title, a.named])).toEqual([
      ["Kind of Blue", true],
      ["Milestones", false],
    ]);
  });
});
