import { describe, expect, it } from "vitest";
import type { Mark } from "./marks";
import {
  addedText,
  createdId,
  dropBefore,
  exportedText,
  findM3uTracks,
  findOngakuTracks,
  importedText,
  leavingText,
  leftOutSummary,
  leftOutText,
  MAX_TRACKS,
  nameTaken,
  playlistsByName,
  playlistsToAddTo,
  playlistTracks,
  playlistTree,
  stepBefore,
  type ImportedList,
  type M3uEntry,
  type Playlist,
} from "./playlists";
import type { Track } from "./tracks";

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string | null) => text?.replace(/\s/g, " ") ?? null;

function track(id: number, path: string, fields: Partial<Track> = {}): Track {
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
    path,
    title:
      path
        .split("\\")
        .pop()
        ?.replace(/\.\w+$/, "") ?? "",
    artist: null,
    albumArtist: null,
    album: null,
    track: null,
    disc: null,
    year: null,
    genre: null,
    format: "FLAC",
    durationMs: 60_000,
    bitrateKbps: null,
    size: 1,
    addedMs: null,
    modifiedMs: 1,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

function playlist(
  id: number,
  name: string,
  folder: number | null,
  tracks: number[] = [],
): Playlist {
  return { id, name, folder, tracks, changedMs: 1, rule: null };
}

function entry(path: string, fields: Partial<M3uEntry> = {}): M3uEntry {
  return { line: 1, text: path, path, artist: null, title: null, seconds: null, ...fields };
}

describe("the side panel", () => {
  it("files the playlists in their folders, by name, the others after", () => {
    const tree = playlistTree({
      folders: [
        { id: 2, name: "Voyages" },
        { id: 1, name: "Soirées" },
        { id: 3, name: "Vide" },
      ],
      playlists: [
        playlist(1, "Zouk", 1),
        playlist(2, "apéro", 1),
        playlist(3, "Route", 2),
        playlist(4, "Voiture", null),
        playlist(5, "Été", null),
        // A folder no longer there: with the others.
        playlist(6, "Perdue", 9),
      ],
      auto: [],
    });
    expect(tree.folders.map((f) => [f.folder.name, f.playlists.map((p) => p.name)])).toEqual([
      ["Soirées", ["apéro", "Zouk"]],
      ["Vide", []],
      ["Voyages", ["Route"]],
    ]);
    expect(tree.loose.map((p) => p.name)).toEqual(["Été", "Perdue", "Voiture"]);
    expect(
      playlistsByName({
        folders: [],
        playlists: [
          playlist(1, "b", null),
          playlist(2, "A", 1),
          // By rule: it takes no track by hand.
          { ...playlist(3, "Rock", null), rule: { genre: "Rock", order: "library" } },
        ],
        auto: [],
      }).map((p) => p.name),
    ).toEqual(["A", "b"]);
  });

  it("offers the last three changed first, then the others by name (KAN-187)", () => {
    const by = (id: number, name: string, changedMs: number) => ({
      ...playlist(id, name, null),
      changedMs,
    });
    const all = (playlists: ReturnType<typeof by>[]) => ({ folders: [], playlists, auto: [] });
    const names = (groups: { name: string }[][]) => groups.map((g) => g.map((p) => p.name));
    const few = [by(1, "B", 30), by(2, "A", 10), by(3, "C", 20)];
    // All of them last ones: one group, by name.
    expect(names(playlistsToAddTo(all(few), ""))).toEqual([["A", "B", "C"]]);
    const many = [...few, by(4, "Été à la mer", 40), by(5, "AC/DC", 5)];
    expect(names(playlistsToAddTo(all(many), " "))).toEqual([
      ["Été à la mer", "B", "C"],
      ["A", "AC/DC"],
    ]);
    // Every word typed, whatever the case, the accents and the marks.
    expect(names(playlistsToAddTo(all(many), "MER ete"))).toEqual([["Été à la mer"]]);
    expect(names(playlistsToAddTo(all(many), "acdc"))).toEqual([["AC/DC"]]);
    expect(names(playlistsToAddTo(all(many), "rien"))).toEqual([[]]);
  });

  it("knows a name taken without case, its own aside", () => {
    const names = [playlist(1, "Jazz", null), playlist(2, "Rock", null)];
    expect(nameTaken(names, " jazz ")).toBe(true);
    expect(nameTaken(names, "JAZZ", 1)).toBe(false);
    expect(nameTaken(names, "Blues")).toBe(false);
  });
});

describe("a playlist's tracks", () => {
  it("shows those the list holds, in order, and counts the others", () => {
    const byId = new Map([3, 1].map((id) => [id, track(id, `D:\\${String(id)}.flac`)]));
    const { tracks, hidden } = playlistTracks(playlist(1, "L", null, [1, 9, 3]), byId);
    expect(tracks.map((t) => t.id)).toEqual([1, 3]);
    expect(hidden).toEqual([9]);
  });

  it("moves tracks one step, never past an end", () => {
    const order = [1, 2, 3, 4, 5];
    expect(stepBefore(order, new Set([3]), -1)).toBe(2);
    expect(stepBefore(order, new Set([2, 3]), 1)).toBe(5);
    expect(stepBefore(order, new Set([4]), 1)).toBeNull();
    expect(stepBefore(order, new Set([1]), -1)).toBeUndefined();
    expect(stepBefore(order, new Set([5]), 1)).toBeUndefined();
    expect(stepBefore(order, new Set([9]), 1)).toBeUndefined();
    // Moving 2 and 4 down: after 5, which is 4's next.
    expect(stepBefore(order, new Set([2, 4]), 1)).toBeNull();
  });

  it("drops before the first row that is not moved", () => {
    const order = [1, 2, 3, 4];
    expect(dropBefore(order, new Set([2]), 0)).toBe(1);
    expect(dropBefore(order, new Set([2, 3]), 1)).toBe(4);
    expect(dropBefore(order, new Set([4]), 3)).toBeNull();
    expect(dropBefore(order, new Set([1]), 4)).toBeNull();
  });
});

describe("the tracks of an imported M3U playlist", () => {
  const library = [
    track(1, String.raw`D:\Musique\Miles Davis\Kind of Blue\01 - So What.flac`, {
      title: "So What",
      artist: "Miles Davis",
    }),
    track(2, String.raw`D:\Musique\Ella\Live\01 - Intro.flac`, { title: "Intro", artist: "Ella" }),
    track(3, String.raw`D:\Musique\Ray\Live\01 - Intro.flac`, { title: "Intro", artist: "Ray" }),
    track(4, String.raw`D:\Musique\Divers\Été indien.mp3`, {
      title: "Été indien",
      artist: null,
      albumArtist: "Joe Dassin",
    }),
    track(5, String.raw`D:\Musique\Doubles\a\Chanson.mp3`, { title: "Pareil", artist: "X" }),
    track(6, String.raw`D:\Musique\Doubles\b\Chanson.mp3`, { title: "Pareil", artist: "X" }),
    track(7, String.raw`D:\Musique\Seul.ogg`, { title: "Seul", artist: "Y", status: "missing" }),
    // Two « Bis », told apart by their album's artist.
    track(8, String.raw`D:\Musique\AA\Bis.mp3`, { title: "Bis", albumArtist: "Ella" }),
    track(9, String.raw`D:\Musique\BB\Bis.mp3`, { title: "Bis", albumArtist: "Ray" }),
  ];

  it("finds them by path, by file name, then by title and artist", () => {
    const found = findM3uTracks(library, [
      // The same path, in another case.
      entry(String.raw`d:\musique\miles davis\kind of blue\01 - so what.flac`),
      // Two « 01 - Intro »: the folders tell them apart.
      entry(String.raw`E:\Vieux\Ray\Live\01 - Intro.flac`),
      // Or the tags.
      entry(String.raw`E:\Ailleurs\01 - Intro.flac`, { artist: "Ella", title: "Intro" }),
      // One of a name: wherever it was.
      entry(String.raw`E:\Ailleurs\été INDIEN.mp3`),
      // No file of that name: its tags, accents and case aside.
      entry(String.raw`E:\Ailleurs\autre nom.flac`, { artist: "MILES davis", title: "so what" }),
      entry(String.raw`E:\Ailleurs\x.mp3`, { artist: "Joe Dassin", title: "Ete indien" }),
      // A file gone stays a track of the list.
      entry(String.raw`D:\Musique\Seul.ogg`),
      // Two alike: not guessed.
      entry(String.raw`E:\Chanson.mp3`),
      entry(String.raw`E:\Doubles\c\Chanson.mp3`, { artist: "X", title: "Pareil" }),
      entry(String.raw`E:\Ailleurs\y.mp3`, { artist: "X", title: "Pareil" }),
      entry(String.raw`E:\Ailleurs\z.mp3`),
      // Their folders alike as far as they go: not guessed either.
      entry(String.raw`E:\X\Live\01 - Intro.flac`),
      entry(String.raw`E:\Bis.mp3`, { artist: "Ray", title: "Bis" }),
    ]);
    expect(found.ids).toEqual([1, 3, 2, 4, 7, 9]);
    expect(found.duplicates).toBe(2);
    expect(found.missing).toEqual([
      String.raw`E:\Chanson.mp3`,
      String.raw`E:\Doubles\c\Chanson.mp3`,
      String.raw`E:\Ailleurs\y.mp3`,
      String.raw`E:\Ailleurs\z.mp3`,
      String.raw`E:\X\Live\01 - Intro.flac`,
    ]);
  });

  it("finds a hundred thousand lines quickly", () => {
    const path = (album: number, file: number) =>
      `D:\\Musique\\Album ${String(album)}\\${String(file)}.flac`;
    const many = Array.from({ length: 5_000 }, (_, i) => track(i + 1, path(i % 50, i)));
    const entries = Array.from({ length: MAX_TRACKS }, (_, i) => entry(path(i % 50, i % 6_000)));
    const started = performance.now();
    const found = findM3uTracks(many, entries);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(found.ids).toHaveLength(5_000);
    expect(found.missing.length + found.duplicates).toBe(MAX_TRACKS - 5_000);
  });
});

describe("the tracks of several artists in an imported M3U playlist (KAN-59)", () => {
  const library = [
    track(1, String.raw`D:\Musique\a\Duo.mp3`, { title: "Duo", artist: "Camille; Zoé" }),
    track(2, String.raw`D:\Musique\b\Duo.mp3`, { title: "Duo", artist: "Camille" }),
    track(3, String.raw`D:\Musique\c\Duo.mp3`, { title: "Duo", artist: "Léo; Mina" }),
    track(4, String.raw`D:\Musique\d\Duo.mp3`, { title: "Duo", artist: "Max; Ana" }),
    track(5, String.raw`D:\Musique\e\Duo.mp3`, { title: "Duo", artist: "Max; Eva" }),
  ];
  const by = (path: string, artist: string) =>
    findM3uTracks(library, [{ ...entry(path), title: "Duo", artist }]).ids;

  it("takes the whole artist tag, else its first name, never guessed between two", () => {
    for (const path of [String.raw`E:\Autre.mp3`, String.raw`E:\Duo.mp3`]) {
      expect(by(path, "Camille; Zoé")).toEqual([1]);
      expect(by(path, "camille")).toEqual([2]);
      expect(by(path, "Léo")).toEqual([3]);
      expect(by(path, "Max; Eva")).toEqual([5]);
      expect(by(path, "Max")).toEqual([]);
      expect(by(path, "Personne")).toEqual([]);
    }
  });
});

describe("the tracks of a playlist of Ongaku's", () => {
  const mark = (title: string, artist: string, album = ""): Mark => ({
    title,
    artist,
    album,
    favorite: false,
    rating: 0,
    count: 0,
    last: 0,
    skips: 0,
  });

  it("finds them as Ongaku does: title, artist and album, else title and artist", () => {
    const library = [
      track(1, "D:\\a.flac", { title: "Yesterday", artist: "The Beatles", album: "Help!" }),
      track(2, "D:\\b.flac", { title: "Yesterday", artist: "The Beatles", album: "1" }),
      track(3, "D:\\c.flac", { title: "Été", artist: "Vivaldi", status: "missing" }),
      track(4, "D:\\d.flac", { title: "Été", artist: "Vivaldi" }),
    ];
    const found = findOngakuTracks(library, [
      mark("yesterday", "the beatles", "1"),
      // Another album: the first of that title and artist.
      mark("Yesterday", "The Beatles", "Autre"),
      mark("Yesterday", "The Beatles", "Help!"),
      // A track there rather than one whose file is gone.
      mark("Ete", "VIVALDI"),
      mark("Inconnu", "Personne"),
      mark("Sans artiste", ""),
    ]);
    expect(found.ids).toEqual([2, 1, 4]);
    expect(found.duplicates).toBe(1);
    expect(found.missing).toEqual(["Personne - Inconnu", "Sans artiste"]);
  });
});

describe("the playlists left by files going to the bin (KAN-94)", () => {
  const all = (...playlists: Playlist[]) => ({ folders: [], playlists, auto: [] });

  it("names them by name, those by rule left out", () => {
    const lists = all(
      playlist(1, "Voiture", null, [1, 2]),
      playlist(2, "Dîner", null, [2]),
      playlist(3, "Vide", null, []),
      { ...playlist(4, "Rock", null, [1, 2]), rule: { genre: "Rock", order: "library" } },
    );
    expect(leavingText(lists, [1])).toBe("Il sort de la liste « Voiture ».");
    expect(leavingText(lists, [2])).toBe("Il sort de 2 listes : « Dîner » et « Voiture ».");
    expect(leavingText(lists, [1, 9])).toBe("Ils sortent de la liste « Voiture ».");
    expect(leavingText(lists, [9])).toBeNull();
  });

  it("counts those past the first five", () => {
    const lists = (n: number) =>
      all(...Array.from({ length: n }, (_, i) => playlist(i + 1, `L${String(i + 1)}`, null, [1])));
    const named = "« L1 », « L2 », « L3 », « L4 », « L5 »";
    expect(leavingText(lists(6), [1])).toBe(`Il sort de 6 listes : ${named} et une autre.`);
    expect(leavingText(lists(8), [1, 2])).toBe(`Ils sortent de 8 listes : ${named} et 3 autres.`);
  });
});

describe("what is said", () => {
  const list = (found: Partial<ImportedList["found"]>, total = 10): ImportedList => ({
    name: "Soirée",
    id: 1,
    total,
    found: { ids: [1, 2, 3], missing: [], duplicates: 0, ...found },
  });

  it("tells what an import found", () => {
    expect(importedText(list({}, 3))).toBe("« Soirée » : 3 morceaux retrouvés sur 3.");
    expect(importedText(list({ ids: [1], missing: ["a", "b"], duplicates: 1 }))).toBe(
      "« Soirée » : 1 morceau retrouvé sur 10 ; 2 introuvables ; 1 en double, écarté.",
    );
    expect(importedText(list({ missing: ["a"], duplicates: 2 }))).toBe(
      "« Soirée » : 3 morceaux retrouvés sur 10 ; 1 introuvable ; 2 en double, écartés.",
    );
  });

  it("tells what it left out of the file", () => {
    const report = { lists: [], rules: [], leftOut: [], moreLeftOut: 0, beyond: 0 };
    expect(leftOutSummary(report)).toBeNull();
    expect(
      plain(
        leftOutSummary({
          ...report,
          leftOut: [
            { line: 2, text: "https://x", reason: "web" },
            { line: 4, text: "a|b", reason: "not_path" },
          ],
          moreLeftOut: 3,
          beyond: 12,
        }),
      ),
    ).toBe(
      "1 adresse web écartée ; 4 lignes non comprises ; 12 lignes non lues après les 100 000 premiers morceaux.",
    );
    expect(
      plain(
        leftOutSummary({
          ...report,
          leftOut: [
            { line: 1, text: "https://x", reason: "web" },
            { line: 2, text: "https://y", reason: "web" },
          ],
          beyond: 1,
        }),
      ),
    ).toBe("2 adresses web écartées ; 1 ligne non lue après les 100 000 premiers morceaux.");
    expect(plain(leftOutText({ line: 1200, text: "a|b", reason: "not_path" }))).toBe(
      "Ligne 1 200 (ligne non comprise) : a|b",
    );
    expect(leftOutText({ line: 3, text: "https://x", reason: "web" })).toBe(
      "Ligne 3 (adresse web) : https://x",
    );
  });

  it("tells the playlist or folder an edit made", () => {
    const playlists = { folders: [], playlists: [], auto: [] };
    expect(createdId({ playlists, created: 7, added: 0, already: 0, undo: null })).toBe(7);
    expect(createdId({ playlists, created: null, added: 0, already: 0, undo: null })).toBe(0);
  });

  it("tells what was added, or already there", () => {
    expect(addedText("Jazz", { added: 3, already: 0 })).toBe("3 morceaux ajoutés à « Jazz ».");
    expect(addedText("Jazz", { added: 1, already: 2 })).toBe(
      "1 morceau ajouté à « Jazz » ; 2 y étaient déjà.",
    );
    expect(addedText("Jazz", { added: 2, already: 1 })).toBe(
      "2 morceaux ajoutés à « Jazz » ; 1 y était déjà.",
    );
    expect(addedText("Jazz", { added: 0, already: 1 })).toBe("Déjà dans « Jazz ».");
    expect(addedText("Jazz", { added: 0, already: 4 })).toBe("Déjà tous dans « Jazz ».");
    expect(addedText("Jazz", { added: 0, already: 0 })).toBe("0 morceau ajouté à « Jazz ».");
    expect(exportedText(1)).toBe("1 morceau enregistré dans la liste M3U8.");
    expect(exportedText(24)).toBe("24 morceaux enregistrés dans la liste M3U8.");
  });
});
