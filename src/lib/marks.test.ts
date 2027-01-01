// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import {
  exportedText,
  exportMarks,
  findMarks,
  importedText,
  importMarks,
  markArgs,
  markGesture,
  marksBefore,
  matchKey,
  ratingText,
  type Mark,
} from "./marks";
import type { Track, TrackRow } from "./tracks";

let nextId = 1;
function track(fields: Partial<Track> = {}): Track {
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
    path: `D:\\Musique\\${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "Artiste",
    albumArtist: null,
    album: "Album",
    track: 1,
    disc: null,
    year: 2000,
    genre: null,
    format: "FLAC",
    durationMs: 200_000,
    bitrateKbps: 900,
    size: 1,
    addedMs: null,
    modifiedMs: 0,
    hasCover: true,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

function mark(fields: Partial<Mark>): Mark {
  return {
    title: "",
    artist: "",
    album: "",
    favorite: false,
    rating: 0,
    count: 0,
    last: 0,
    skips: 0,
    ...fields,
  };
}

afterEach(() => {
  clearMocks();
});

describe("markArgs", () => {
  it("sends null for what stays as it is", () => {
    expect(markArgs([1, 2], { favorite: true })).toEqual({
      ids: [1, 2],
      favorite: true,
      rating: null,
    });
    expect(markArgs([3], { rating: 0 })).toEqual({ ids: [3], favorite: null, rating: 0 });
  });
});

describe("useMarks", () => {
  it("goes straight to the Rust side without the music's page, quiet if it fails", async () => {
    const { renderHook } = await import("@testing-library/react");
    const { useMarks } = await import("./marks");
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push({ cmd, args });
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject({ code: "database", message: "locked" });
    });
    const { result } = renderHook(() => useMarks());
    result.current([4], { rating: 2 });
    await vi.waitFor(() => {
      expect(asked).toEqual([
        { cmd: "tracks_mark", args: { ids: [4], favorite: null, rating: 2 } },
      ]);
    });
  });
});

describe("findMarks", () => {
  it("compares names as Ongaku does: no accents, no case, trimmed", () => {
    expect(matchKey("  Été Indien ")).toBe("ete indien");
    expect(matchKey(null)).toBe("");
  });

  it("finds a track by title, artist and album, else by title and artist", () => {
    const live = track({ title: "Help!", artist: "The Beatles", album: "Live" });
    const studio = track({ title: "Help!", artist: "The Beatles", album: "Help!" });
    const gone = track({ title: "Gone", artist: "X", status: "missing" });
    const plain = track({ title: "Été", artist: null, album: null });
    const found = findMarks(
      [live, studio, gone, plain],
      [
        // The album tells the two apart.
        mark({ title: "help!", artist: "THE BEATLES", album: "Help!", favorite: true }),
        // An album not here: the last of the same title and artist.
        mark({ title: "Help!", artist: "The Beatles", album: "1", rating: 4 }),
        mark({ title: "ete", rating: 4 }),
        mark({ title: "Gone", artist: "X", favorite: true }),
        mark({ title: "Nowhere", favorite: true }),
        mark({ title: "Titre", rating: 2 }),
      ],
    );
    expect(found.favorites).toEqual([studio.id]);
    expect(found.ratings).toEqual(new Map([[4, [studio.id, plain.id]]]));
    expect(found.counts).toEqual([]);
    expect(found.found).toBe(3);
    // A track gone from the disk is not marked again.
    expect(found.missing).toBe(3);
  });

  it("finds a track of several artists by them all, else by the first (KAN-59)", () => {
    const duo = track({ title: "Duo", artist: "Camille; Zoé", album: "Un" });
    const solo = track({ title: "Duo", artist: "Camille", album: "Deux" });
    const other = track({ title: "Trio", artist: "Léo", album: "Un" });
    const favorites = (...marks: Parameters<typeof mark>[0][]) =>
      findMarks(
        [duo, solo, other],
        marks.map((m) => mark({ favorite: true, ...m })),
      ).favorites;
    expect(favorites({ title: "Duo", artist: "camille; zoe", album: "Ailleurs" })).toEqual([
      duo.id,
    ]);
    // Only the first one said, as Kanade writes it: the album tells.
    expect(favorites({ title: "Duo", artist: "Camille", album: "Un" })).toEqual([duo.id]);
    expect(favorites({ title: "Duo", artist: "Camille", album: "Deux" })).toEqual([solo.id]);
    expect(favorites({ title: "Duo", artist: "Camille", album: "Trois" })).toEqual([solo.id]);
    // The file names more artists than the tag here.
    expect(favorites({ title: "Trio", artist: "Léo; Mina", album: "Un" })).toEqual([other.id]);
    expect(favorites({ title: "Duo", artist: "Zoé", album: "Un" })).toEqual([]);
  });

  it("brings the listens of the tracks found (KAN-48)", () => {
    const played = track({ title: "Un", artist: "A" });
    const skipped = track({ title: "Deux", artist: "A" });
    const found = findMarks(
      [played, skipped],
      [
        mark({ title: "Un", artist: "A", count: 4, last: 9_000 }),
        // Never played, only passed: no last play.
        mark({ title: "Deux", artist: "A", skips: 2 }),
        mark({ title: "Absent", artist: "A", count: 3 }),
      ],
    );
    expect(found.counts).toEqual([
      { id: played.id, plays: 4, playedMs: 9_000, skips: 0 },
      { id: skipped.id, plays: 0, playedMs: null, skips: 2 },
    ]);
    expect(found.found).toBe(2);
  });
});

describe("texts", () => {
  it("says the rating", () => {
    expect(ratingText(0)).toBe("Pas de note");
    expect(ratingText(1)).toBe("1 étoile");
    expect(ratingText(4)).toBe("4 étoiles");
  });

  it("says what an export and an import did", () => {
    expect(exportedText(0)).toBe(
      "Aucun favori, aucune note ni aucune écoute pour l'instant : le fichier est vide.",
    );
    expect(exportedText(1)).toBe("1 morceau enregistré dans le fichier.");
    expect(exportedText(1200).replace(/\s/g, " ")).toBe(
      "1 200 morceaux enregistrés dans le fichier.",
    );
    const found = {
      favorites: [],
      ratings: new Map<number, number[]>(),
      counts: [],
      found: 2,
      missing: 0,
    };
    expect(importedText(0, found)).toBe(
      "Ce fichier ne contient aucun favori, aucune note ni aucune écoute.",
    );
    expect(importedText(2, found)).toBe("2 morceaux retrouvés sur 2.");
    expect(importedText(3, { ...found, found: 1, missing: 2 })).toBe(
      "1 morceau retrouvé sur 3 ; 2 introuvables dans tes bibliothèques.",
    );
  });
});

describe("export and import", () => {
  /** A row of the list: the title, artist and album that matter here. */
  function row(id: number, title: string, artist: string): TrackRow {
    return [
      id,
      1,
      0,
      null,
      `D:\\${title}.mp3`,
      title,
      artist,
      null,
      "Album",
      1,
      null,
      2000,
      null,
      "MP3",
      1000,
      320,
      1,
      null,
      0,
      false,
      false,
      false,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      null,
      0,
    ];
  }

  it("saves the marks, or nothing when the dialog is closed", async () => {
    let answer: { tracks: number } | null = { tracks: 3 };
    mockIPC((cmd) => (cmd === "marks_export" ? answer : null));
    expect(await exportMarks()).toBe("3 morceaux enregistrés dans le fichier.");
    answer = null;
    expect(await exportMarks()).toBeNull();
  });

  it("finds the file's tracks and marks them, favourites then each rating", async () => {
    const calls: { cmd: string; args?: InvokeArgs }[] = [];
    let file: Mark[] | null = [
      mark({ title: "Un", artist: "A", favorite: true, rating: 5 }),
      mark({ title: "Deux", artist: "A", rating: 3 }),
      mark({ title: "Trois", artist: "A", rating: 5, count: 2, last: 7_000, skips: 1 }),
      mark({ title: "Absent", artist: "A", favorite: true }),
    ];
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "marks_import") return file;
      if (cmd === "tracks_list")
        return [row(1, "Un", "A"), row(2, "Deux", "A"), row(3, "Trois", "A")];
      return 1;
    });
    expect(await importMarks()).toBe(
      "3 morceaux retrouvés sur 4 ; 1 introuvable dans tes bibliothèques.",
    );
    expect(calls.filter((c) => c.cmd === "tracks_mark").map((c) => c.args)).toEqual([
      { ids: [1], favorite: true, rating: null },
      { ids: [1, 3], favorite: null, rating: 5 },
      { ids: [2], favorite: null, rating: 3 },
    ]);
    expect(calls.filter((c) => c.cmd === "tracks_merge_counts").map((c) => c.args)).toEqual([
      { counts: [{ id: 3, plays: 2, playedMs: 7_000, skips: 1 }] },
    ]);

    // Nothing to mark: nothing sent. The dialog closed: nothing said.
    calls.length = 0;
    file = [mark({ title: "Un", artist: "A" })];
    expect(await importMarks()).toBe("1 morceau retrouvé sur 1.");
    expect(calls.map((c) => c.cmd)).toEqual(["marks_import", "tracks_list"]);
    file = null;
    expect(await importMarks()).toBeNull();
  });
});

describe("a mark undone (KAN-215)", () => {
  const sent: unknown[] = [];
  const send = (ids: number[], change: unknown) => Promise.resolve(sent.push([ids, change]));

  it("gives each track what it had, and only to those it changed", async () => {
    const some = [track({ rating: 2 }), track({ rating: 4 }), track({ rating: 5 }), track()];
    const [two, four, , none] = some.map((t) => t.id);
    const before = marksBefore(some, { rating: 5 });
    expect(before).toEqual([
      { ids: [two], change: { rating: 2 } },
      { ids: [four], change: { rating: 4 } },
      { ids: [none], change: { rating: 0 } },
    ]);
    const gesture = markGesture({ rating: 5 }, before, "", send);
    expect([gesture.done, gesture.undone]).toEqual([
      "Notes de 3 morceaux : 5 étoiles.",
      "Notes de 3 morceaux remises comme avant.",
    ]);
    await gesture.undo();
    expect(sent.splice(0)).toEqual(before.map(({ ids, change }) => [ids, change]));
    await gesture.redo?.();
    expect(sent.splice(0)).toEqual([[[two, four, none], { rating: 5 }]]);
    expect(marksBefore(some.slice(2, 3), { rating: 5 })).toEqual([]);
    expect(marksBefore([track({ favorite: true })], { favorite: true })).toEqual([]);
  });

  it("is said by the track's name, or how many they are", () => {
    const said = (change: { favorite?: boolean; rating?: number }, ...of: Track[]) => {
      const gesture = markGesture(change, marksBefore(of, change), "So What", send);
      return [gesture.done, gesture.undone];
    };
    expect(said({ favorite: true }, track())).toEqual([
      "« So What » ajouté aux favoris.",
      "« So What » retiré des favoris.",
    ]);
    expect(said({ favorite: false }, track({ favorite: true }), track({ favorite: true }))).toEqual(
      ["2 morceaux retirés des favoris.", "2 morceaux ajoutés aux favoris."],
    );
    expect(said({ rating: 3 }, track())).toEqual([
      "Note de « So What » : 3 étoiles.",
      "Note de « So What » : pas de note.",
    ]);
  });
});
