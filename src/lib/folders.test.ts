// The folders (KAN-112): the tree under each library's root, made once per
// list, the tracks of a folder in the Explorer's order, the folder nearest.
import { describe, expect, it } from "vitest";
import { folderLine, folderTracks, folderTree, nearest, type FolderRoot } from "./folders";
import type { Track } from "./tracks";

let nextId = 1;
function track(path: string, fields: Partial<Track> = {}): Track {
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
    lyrics: 0,
    plays: 0,
    playedMs: null,
    skips: 0,
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path,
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

const LIBRARIES: FolderRoot[] = [
  { id: 1, name: "Musique", root: String.raw`D:\Musique` },
  // A whole drive: its root ends with « \ ».
  { id: 2, name: "Clé", root: "E:\\" },
];

describe("folderTree", () => {
  it("puts each track under its library's root, one folder whatever the case", () => {
    const tracks = [
      track(String.raw`D:\Musique\Air\Moon Safari\Kelly.flac`, { libraryId: 1 }),
      track(String.raw`D:\musique\AIR\Moon Safari\Sexy Boy.flac`, { libraryId: 1 }),
      track(String.raw`D:\Musique\Loose.flac`, { libraryId: 1 }),
      track(String.raw`E:\Abba\SOS.mp3`, { libraryId: 2 }),
    ];
    const tree = folderTree(tracks, LIBRARIES);
    expect(tree.roots.map((r) => [r.name, r.path, r.libraryId, r.count])).toEqual([
      ["Clé", "E:", 2, 1],
      ["Musique", String.raw`D:\Musique`, 1, 3],
    ]);
    const musique = tree.roots[1];
    expect(musique.tracks.map((t) => t.id)).toEqual([3]);
    const air = musique.folders[0];
    expect([air.name, air.path, air.parent, air.libraryId]).toEqual([
      "Air",
      String.raw`D:\Musique\Air`,
      musique,
      null,
    ]);
    expect(air.folders[0].tracks.map((t) => t.id)).toEqual([1, 2]);
    expect(tree.byKey.get(String.raw`d:\musique\air\moon safari`)).toBe(air.folders[0]);
    // Made once for a list and its libraries; again for others.
    expect(folderTree(tracks, LIBRARIES)).toBe(tree);
    expect(folderTree(tracks, [...LIBRARIES])).not.toBe(tree);
  });

  it("puts a track outside its library's root under its drive", () => {
    const tree = folderTree(
      [
        track(String.raw`F:\Ailleurs\Nina.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musiques\Nina.flac`, { libraryId: 1 }),
        track(String.raw`D:\Nina.flac`, { libraryId: 1 }),
        track(String.raw`G:\Seul.flac`, { libraryId: 9 }),
      ],
      LIBRARIES,
    );
    expect(tree.roots.map((r) => [r.name, r.libraryId, r.count])).toEqual([
      ["D:", null, 2],
      ["F:", null, 1],
      ["G:", null, 1],
    ]);
    expect(tree.roots[0].folders[0].path).toBe(String.raw`D:\Musiques`);
  });

  it("puts each track under its drive until the libraries are read", () => {
    const tracks = [track(String.raw`D:\Musique\Air\Kelly.flac`, { libraryId: 1 })];
    const tree = folderTree(tracks, null);
    expect(tree.roots.map((r) => r.path)).toEqual(["D:"]);
    expect(folderTree(tracks, null)).toBe(tree);
  });
});

describe("folderTracks", () => {
  it("lists a folder's own tracks by file name, numbers in order, then each folder's", () => {
    const tree = folderTree(
      [
        track(String.raw`D:\Musique\B\x.flac`, { libraryId: 1 }),
        // Two folders the collator takes as equal: their paths decide.
        track(String.raw`D:\Musique\Straße\a.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musique\Strasse\a.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musique\10 - Fin.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musique\A\y.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musique\2 - Début.flac`, { libraryId: 1 }),
        // The collator takes these as equal: the path decides.
        track(String.raw`D:\Musique\Straße.flac`, { libraryId: 1 }),
        track(String.raw`D:\Musique\Strasse.flac`, { libraryId: 1 }),
      ],
      LIBRARIES,
    );
    const root = tree.roots[0];
    expect(folderTracks(root).map((t) => t.path.slice(11))).toEqual([
      "2 - Début.flac",
      "10 - Fin.flac",
      "Strasse.flac",
      "Straße.flac",
      String.raw`A\y.flac`,
      String.raw`B\x.flac`,
      String.raw`Strasse\a.flac`,
      String.raw`Straße\a.flac`,
    ]);
    expect(folderTracks(root)).toBe(folderTracks(root));
    expect(folderLine(root)).toBe("4 dossiers · 8 morceaux");
    expect(folderLine(root.folders[0])).toBe("1 morceau");
    expect(folderLine({ folders: [{}], count: 2 })).toBe("1 dossier · 2 morceaux");
  });
});

describe("nearest", () => {
  it("finds the folder, else the nearest above it, else none", () => {
    const tree = folderTree(
      [track(String.raw`D:\Musique\Air\Moon Safari\Kelly.flac`, { libraryId: 1 })],
      LIBRARIES,
    );
    const air = tree.byKey.get(String.raw`d:\musique\air`);
    expect(nearest(tree, String.raw`d:\musique\air`)).toBe(air);
    expect(nearest(tree, String.raw`d:\musique\air\gone\deeper`)).toBe(air);
    expect(nearest(tree, String.raw`f:\ailleurs`)).toBeNull();
    expect(nearest(tree, null)).toBeNull();
  });
});
