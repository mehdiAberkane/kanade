import { describe, expect, it } from "vitest";
import {
  compareCopies,
  duplicateGroups,
  groupKey,
  groupText,
  keeperOf,
  pathsApart,
  probableGroups,
  reasonText,
  restoreText,
  tagsComplete,
  trashLines,
  trashQuestion,
} from "./duplicates";
import type { Track } from "./tracks";

/** French numbers use a narrow no-break space between thousands. */
const plain = (text: string) => text.replace(/\s/g, " ");

let nextId = 1;
function track(fields: Partial<Track> = {}): Track {
  const id = nextId++;
  return {
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path: `D:\\Musique\\Kind of Blue\\${String(id)}.flac`,
    title: "So What",
    artist: "Miles Davis",
    albumArtist: null,
    album: "Kind of Blue",
    track: 1,
    disc: null,
    year: 1959,
    genre: "Jazz",
    format: "FLAC",
    durationMs: 545_000,
    bitrateKbps: 900,
    size: 60_000_000,
    addedMs: null,
    modifiedMs: 0,
    hasCover: true,
    untitled: false,
    favorite: false,
    rating: 0,
    composer: null,
    sampleRate: 44_100,
    bitDepth: 16,
    codec: null,
    lossless: true,
    trackGain: null,
    albumGain: null,
    plays: 0,
    playedMs: null,
    skips: 0,
    ...fields,
  };
}

describe("what tells the copies of a group apart (KAN-194)", () => {
  const names = new Map([
    [1, "Musique"],
    [2, "Disque externe"],
  ]);

  it("says once what they have alike, and each value of what differs", () => {
    const twin = track();
    expect(compareCopies([twin, { ...twin, id: 900 }], names)).toEqual({
      same: ["FLAC", "900 kb/s", "57,2 Mo", "9:05", "avec pochette", "tags complets"],
      apart: [],
    });
    const other = track({
      title: "So What (live)",
      artist: null,
      album: null,
      track: null,
      year: null,
      genre: null,
      format: "MP3",
      bitrateKbps: null,
      hasCover: false,
      libraryId: 2,
    });
    const { same, apart } = compareCopies([twin, other], names);
    expect(same).toEqual(["57,2 Mo", "9:05"]);
    expect(apart.map(({ name, values }) => [name, ...values])).toEqual([
      ["Titre", "So What", "So What (live)"],
      ["Artiste", "Miles Davis", ""],
      ["Album", "Kind of Blue", ""],
      ["Année", "1959", ""],
      ["Piste", "1", ""],
      ["Genre", "Jazz", ""],
      ["Format", "FLAC", "MP3"],
      ["Débit", "900 kb/s", ""],
      ["Pochette", "Oui", "Non"],
      ["Tags", "Complets", "Incomplets"],
      ["Bibliothèque", "Musique", "Disque externe"],
    ]);
    expect(apart.filter(({ words }) => words).map(({ name }) => name)).toEqual([
      "Titre",
      "Artiste",
      "Album",
      "Genre",
      "Bibliothèque",
    ]);
  });

  it("leaves aside what none has, and a library it does not know", () => {
    const bare = { artist: null, bitrateKbps: null, hasCover: false, libraryId: 9 };
    expect(compareCopies([track(bare), track(bare)], names)).toEqual({
      same: ["FLAC", "57,2 Mo", "9:05", "sans pochette", "tags incomplets"],
      apart: [],
    });
  });

  it("finds the part of each path that is its own", () => {
    const cut = (...paths: string[]) =>
      pathsApart(paths).map(({ start, own, end }) => [start, own, end]);
    // The name of the file.
    expect(cut("D:\\M\\A\\1.flac", "D:\\M\\A\\1 (1).flac")).toEqual([
      ["D:\\M\\A\\", "1.flac", ""],
      ["D:\\M\\A\\", "1 (1).flac", ""],
    ]);
    // A folder of it, whatever the case of the others.
    expect(cut("D:\\M\\A\\1.flac", "d:\\m\\B\\C\\1.FLAC")).toEqual([
      ["D:\\M\\", "A\\", "1.flac"],
      ["d:\\m\\", "B\\C\\", "1.FLAC"],
    ]);
    // Another disk.
    expect(cut("D:\\M\\1.flac", "E:\\M\\1.flac")).toEqual([
      ["", "D:\\", "M\\1.flac"],
      ["", "E:\\", "M\\1.flac"],
    ]);
    // One folder deeper: the other has nothing more.
    expect(cut("D:\\M\\1.flac", "D:\\M\\M\\1.flac")).toEqual([
      ["D:\\M\\", "", "1.flac"],
      ["D:\\M\\", "M\\", "1.flac"],
    ]);
    expect(cut("D:\\M\\1.flac")).toEqual([["D:\\M\\1.flac", "", ""]]);
  });

  it("counts the room the copies take past the one kept", () => {
    const kept = track();
    expect(groupText([kept, track({ size: 1024 }), track({ size: 1024 })], kept)).toBe(
      "3 fichiers, 2 Ko en trop",
    );
  });
});

const ids = (groups: Track[][]) => groups.map((g) => g.map((t) => t.id));

describe("the probable duplicates", () => {
  it("groups the same title and artist within two seconds, in any encoding", () => {
    nextId = 1;
    const flac = track();
    const mp3 = track({
      format: "MP3",
      bitrateKbps: 320,
      lossless: false,
      durationMs: 546_500,
      title: "so what!",
      artist: "MILES DAVIS",
    });
    // Another take: three seconds longer.
    const longer = track({ durationMs: 548_100 });
    const live = track({ title: "So What (Live)" });
    const byAlbumArtist = track({ artist: null, albumArtist: "Miles Davis", durationMs: 545_100 });
    expect(ids(probableGroups([flac, mp3, longer, live, byAlbumArtist], new Set()))).toEqual([
      [flac.id, byAlbumArtist.id, mp3.id],
    ]);
    // Another copy names everyone (KAN-59): the first one tells the song.
    const quintet = track({ artist: "Miles Davis; John Coltrane" });
    expect(ids(probableGroups([flac, quintet], new Set()))).toEqual([[flac.id, quintet.id]]);
  });

  it("leaves out what cannot tell a song: no title, artist nor duration, a generic title", () => {
    nextId = 1;
    const left = [
      track({ untitled: true, title: "01 - piste" }),
      track({ artist: null }),
      track({ durationMs: null }),
      track({ title: "Piste 5" }),
      track({ title: "Track 05" }),
      track({ title: "05" }),
      track({ status: "missing" }),
    ];
    // Each of them alone with its twin: still no group.
    const twins = left.map((t) => ({ ...t, id: t.id + 100 }));
    expect(probableGroups([...left, ...twins], new Set())).toEqual([]);
    // A track the Rust side already grouped is not grouped again.
    const a = track();
    const b = track();
    expect(probableGroups([a, b], new Set([a.id]))).toEqual([]);
    expect(ids(probableGroups([a, b], new Set()))).toEqual([[a.id, b.id]]);
  });

  it("chains no song past two seconds from the first of its group", () => {
    nextId = 1;
    const at = (ms: number) => track({ durationMs: ms });
    // The first alone: four seconds before the next.
    const lone = at(95_000);
    const [a, b, c, d] = [at(100_000), at(101_500), at(103_000), at(104_000)];
    expect(ids(probableGroups([d, c, b, a, lone], new Set()))).toEqual([
      [a.id, b.id],
      [c.id, d.id],
    ]);
  });
});

describe("the groups of the page", () => {
  it("takes the Rust side's groups with the tracks listed, then the probable ones", () => {
    nextId = 1;
    const [a, b, c] = [track(), track(), track({ status: "missing" })];
    const [x, y] = [track({ title: "Blue in Green" }), track({ title: "Blue in Green" })];
    const groups = duplicateGroups(
      {
        groups: [
          { kind: "sound", ids: [x.id, 999] },
          { kind: "identical", ids: [b.id, a.id, c.id] },
        ],
        unprinted: 0,
      },
      [a, b, c, x, y],
    );
    expect(groups.map((g) => [g.kind, g.tracks.map((t) => t.id)])).toEqual([
      ["identical", [b.id, a.id]],
      ["probable", [x.id, y.id]],
    ]);
    expect(groups[0].key).toBe(groupKey([a.id, b.id]));
    expect(groupKey([12, 3, 40])).toBe("doublons|3,12,40");
  });
});

describe("the track proposed to keep", () => {
  it("prefers no loss, then the bitrate, the tags, the album's folder", () => {
    nextId = 1;
    const mp3 = track({ format: "MP3", lossless: false, bitrateKbps: 320 });
    const flac = track({ bitrateKbps: 700 });
    expect(keeperOf([mp3, flac])).toEqual({ track: flac, reason: "lossless" });
    const low = track({ format: "MP3", lossless: false, bitrateKbps: 128 });
    expect(keeperOf([low, mp3])).toEqual({ track: mp3, reason: "bitrate" });
    // An MP3 in a WAV header is lossy too (KAN-125).
    const header = track({ format: "WAV", codec: "MP3", lossless: false, bitrateKbps: 128 });
    expect(keeperOf([header, mp3])).toEqual({ track: mp3, reason: "bitrate" });
    const bare = track({ genre: null, year: null });
    const full = track();
    expect(keeperOf([bare, full])).toEqual({ track: full, reason: "tags" });
    const loose = track({ path: "D:\\Musique\\Divers\\so what.flac" });
    const filed = track({ path: "D:\\Musique\\Miles Davis - Kind of Blue\\01.flac" });
    expect(keeperOf([loose, filed])).toEqual({ track: filed, reason: "folder" });
    const twin = track();
    expect(keeperOf([full, twin])).toEqual({ track: full, reason: "first" });
    // No folder at all in the path: not in its album's folder.
    const bare2 = track({ path: "so what.flac" });
    expect(keeperOf([bare2, track({ path: "so what (1).flac" })]).reason).toBe("first");
    const noAlbum = track({ album: null });
    expect(keeperOf([noAlbum, track({ album: null })]).reason).toBe("first");
    expect([tagsComplete(full), tagsComplete(bare)]).toEqual([true, false]);
    expect(reasonText(flac, "lossless")).toBe("Proposé : « So What » (FLAC), sans perte.");
  });
});

describe("the texts", () => {
  it("asks before the bin, and tells what it did", () => {
    nextId = 1;
    expect(plain(trashQuestion([track({ size: 6_291_456 })]))).toBe(
      "1 fichier à la corbeille de Windows, 6 Mo libérés.",
    );
    expect(plain(trashQuestion([track({ size: 1024 }), track({ size: 1024 })]))).toBe(
      "2 fichiers à la corbeille de Windows, 2 Ko libérés.",
    );
    const titles = new Map([
      [1, "So What"],
      [2, "Blue in Green"],
    ]);
    expect(
      trashLines(
        {
          trashed: 2,
          freed: 2048,
          refused: [
            { id: 1, refusal: { code: "changed" } },
            { id: 2, refusal: { code: "failed", message: "accès refusé" } },
            { id: 3, refusal: { code: "gone" } },
            { id: 1, refusal: { code: "outside" } },
            { id: 2, refusal: { code: "trimmed" } },
            { id: 1, refusal: { code: "kept_gone" } },
          ],
        },
        titles,
      ).map(plain),
    ).toEqual([
      "2 fichiers envoyés à la corbeille, 2 Ko libérés.",
      "« So What » laissé : modifié depuis sa lecture : relance l'analyse.",
      "« Blue in Green » laissé : refusé par Windows (accès refusé).",
      "« n° 3 » laissé : introuvable.",
      "« So What » laissé : hors de tes bibliothèques.",
      "« Blue in Green » laissé : un dossier ou son nom finit par un point ou une espace, que la corbeille de Windows ne suit pas : à supprimer à la main.",
      "« So What » laissé : le morceau gardé n'est plus là.",
    ]);
    expect(trashLines({ trashed: 1, freed: 10, refused: [] }, titles)).toEqual([
      "1 fichier envoyé à la corbeille, 10 octets libérés.",
    ]);
    expect(restoreText({ restored: 1, missing: 0 })).toBe("1 fichier remis à sa place.");
    expect(restoreText({ restored: 3, missing: 1 })).toBe(
      "3 fichiers remis à leur place ; 1 n'est plus dans la corbeille.",
    );
    expect(restoreText({ restored: 0, missing: 2 })).toBe(
      "Aucun fichier remis ; 2 ne sont plus dans la corbeille.",
    );
  });
});

describe("duplicate groups made once (KAN-86)", () => {
  it("are the same for the same list and the same answer of the Rust side", () => {
    const tracks = [track(), track(), track({ title: "Blue in Green" })];
    const found = {
      groups: [{ kind: "identical" as const, ids: [tracks[0].id, tracks[1].id] }],
      unprinted: 0,
    };
    const groups = duplicateGroups(found, tracks);
    // Asked again by another page: an answer alike, the groups kept.
    expect(duplicateGroups({ groups: [...found.groups], unprinted: 0 }, tracks)).toBe(groups);
    // Another answer, or another list: made again.
    expect(duplicateGroups({ groups: [], unprinted: 0 }, tracks)).not.toBe(groups);
    expect(duplicateGroups(found, [...tracks])).toEqual(groups);
  });
});
