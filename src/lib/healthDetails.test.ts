import { describe, expect, it } from "vitest";
import { groupAlbums } from "./albums";
import type { CheckId, Health } from "./health";
import {
  DETAIL_CHECKS,
  detailChecks,
  EXTENSION_MISMATCH,
  HEAVY_COVER_BYTES,
  NO_DETAILS,
  ONLY_ID3V1,
  SMALL_COVER_PX,
  TAGS_DISAGREE,
  TAGS_UNREADABLE,
  type DetailRow,
  type HealthDetails,
} from "./healthDetails";
import type { Track } from "./tracks";

let nextId = 1;

/** A present, tagged FLAC track of « Album »; `fields` says what differs. */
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
    lyrics: 0,
    plays: 0,
    playedMs: null,
    skips: 0,
    id,
    libraryId: 1,
    status: "present",
    statusSinceMs: null,
    path: `D:\\Musique\\Artiste\\Album\\${String(id)}.flac`,
    title: `Titre ${String(id)}`,
    artist: "Artiste",
    albumArtist: "Artiste",
    album: "Album",
    track: id,
    disc: 1,
    year: 2001,
    genre: "Rock",
    format: "FLAC",
    durationMs: 200_000,
    bitrateKbps: 900,
    size: 20_000_000,
    addedMs: null,
    modifiedMs: 1,
    hasCover: true,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

/** An album of `count` tracks numbered from 1, in its own folder. */
function album(name: string, count: number, fields: Partial<Track> = {}): Track[] {
  return Array.from({ length: count }, (_, i) =>
    track({
      album: name,
      track: i + 1,
      path: `D:\\Musique\\Artiste\\${name}\\${String(i + 1)}.flac`,
      ...fields,
    }),
  );
}

/** A detail row: a square cover of `side` px and `bytes`, its hash, flags, total. */
function row(
  t: Track,
  cover: { side?: number; width?: number; bytes?: number; hash?: string } | null,
  flags = 0,
  total: number | null = null,
): DetailRow {
  const side = cover?.side ?? 600;
  return [
    t.id,
    cover ? (cover.width ?? side) : null,
    cover ? side : null,
    cover ? (cover.bytes ?? 80_000) : null,
    cover ? (cover.hash ?? "00000000000000aa") : null,
    flags,
    total,
  ];
}

function check(tracks: Track[], details: Partial<HealthDetails>): Health {
  return detailChecks(tracks, groupAlbums(tracks), { ...NO_DETAILS, ...details });
}

const found = (health: Health, id: CheckId) => health.get(id) ?? [];

describe("the checks of KAN-47, from what the index keeps", () => {
  it("finds the covers too small, too heavy, not square, or several in an album", () => {
    const small = album("Petite", 2);
    const heavy = album("Lourde", 3);
    const oblong = album("Large", 2);
    const mixed = album("Mêlée", 4);
    const fine = album("Belle", 2);
    const tracks = [...small, ...heavy, ...oblong, ...mixed, ...fine];
    const health = check(tracks, {
      tracks: [
        // The smallest and the heaviest come last.
        ...small.map((t, i) => row(t, { side: i === 0 ? SMALL_COVER_PX - 1 : 250 })),
        ...heavy.map((t, i) => row(t, { bytes: HEAVY_COVER_BYTES + 1 + i })),
        ...oblong.map((t) => row(t, { width: 800, side: 600 })),
        ...mixed.map((t, i) => row(t, { hash: i === 3 ? "00000000000000bb" : "00000000000000aa" })),
        // 1 % apart: square enough; and exactly the size and weight allowed.
        row(fine[0], { width: 606, side: 600 }),
        row(fine[1], { side: SMALL_COVER_PX, bytes: HEAVY_COVER_BYTES }),
      ],
    });
    expect(found(health, "cover-small").map((i) => [i.title, i.detail, i.trackIds])).toEqual([
      ["Petite", "Artiste · 250 × 250 px", small.map((t) => t.id)],
    ]);
    expect(found(health, "cover-heavy").map((i) => [i.title, i.detail])).toEqual([
      ["Lourde", "Artiste · 1 Mo, sur 3 pistes"],
    ]);
    expect(found(health, "cover-shape").map((i) => [i.title, i.detail])).toEqual([
      ["Large", "Artiste · 800 × 600 px"],
    ]);
    const several = found(health, "cover-mixed");
    expect(several.map((i) => [i.title, i.detail, i.faulty])).toEqual([
      ["Mêlée", "Artiste · 2 pochettes différentes sur 4 pistes", [mixed[3].id]],
    ]);
    // Looked at only, but the pictures that differ are to fix.
    expect(found(health, "cover-small")[0].faulty).toEqual([]);
    expect(several[0].key).toMatch(/^album:/);
  });

  it("says a cover whose size does not read, and leaves loose tracks and gone ones alone", () => {
    const unsized = album("Inconnue", 1);
    const loose = track({ album: null, path: "D:\\Musique\\seul.flac" });
    const gone = album("Partie", 2);
    gone[1].status = "missing";
    const health = check([...unsized, loose, ...gone], {
      tracks: [
        [unsized[0].id, null, null, HEAVY_COVER_BYTES * 2, "00000000000000aa", 0, null],
        row(loose, { side: 100 }),
        row(gone[0], { hash: "00000000000000aa" }),
        row(gone[1], { hash: "00000000000000bb" }),
      ],
    });
    expect(found(health, "cover-heavy").map((i) => i.detail)).toEqual([
      "Artiste · 2 Mo, sur 1 piste",
    ]);
    // Its size unknown: neither small nor oblong.
    expect([found(health, "cover-small"), found(health, "cover-shape")]).toEqual([[], []]);
    expect(found(health, "cover-mixed")).toEqual([]);
  });

  it("finds a file's flags: ID3v1 only, blocks that disagree, an extension that lies", () => {
    const old = track({ format: "MP3", path: "D:\\Musique\\vieux.mp3" });
    const unread = track({ format: "MP3", path: "D:\\Musique\\abîmé.mp3" });
    const torn = track();
    const lying = track({ format: "FLAC", path: "D:\\Musique\\faux.mp3" });
    const unnamed = track({ format: "MP3", path: "D:\\Musique\\sans-extension" });
    const gone = track({ status: "missing" });
    const health = check([old, unread, torn, lying, unnamed, gone], {
      tracks: [
        row(old, null, ONLY_ID3V1 | TAGS_DISAGREE),
        row(unread, null, TAGS_UNREADABLE),
        row(torn, null, TAGS_DISAGREE),
        row(lying, null, EXTENSION_MISMATCH),
        row(unnamed, null, EXTENSION_MISMATCH),
        row(gone, null, ONLY_ID3V1),
      ],
    });
    expect(found(health, "only-id3v1").map((i) => i.trackIds)).toEqual([[old.id]]);
    // KAN-97: the sound read, not the tags.
    expect(found(health, "tags-unreadable").map((i) => [i.trackIds, i.detail])).toEqual([
      [[unread.id], "D:\\Musique\\abîmé.mp3"],
    ]);
    expect(found(health, "tags-disagree").map((i) => i.trackIds)).toEqual([[old.id], [torn.id]]);
    expect(found(health, "extension-mismatch").map((i) => i.detail)).toEqual([
      "FLAC nommé .mp3 : D:\\Musique\\faux.mp3",
      "MP3 sans extension : D:\\Musique\\sans-extension",
    ]);
  });

  it("compares the track total the tags announce with the files there, disc by disc", () => {
    const partial = album("Partiel", 10);
    const right = album("Juste", 3);
    const twoDiscs = [
      ...album("Double", 2, { disc: 1, path: "D:\\Musique\\Artiste\\Double\\CD1\\x.flac" }),
      ...album("Double", 3, { disc: 2, path: "D:\\Musique\\Artiste\\Double\\CD2\\y.flac" }),
    ];
    const health = check([...partial, ...right, ...twoDiscs], {
      tracks: [
        // One track says another total: the most frequent wins.
        ...partial.map((t, i) => row(t, null, 0, i === 0 ? 10 : 12)),
        ...right.map((t) => row(t, null, 0, 3)),
        ...twoDiscs.map((t) => row(t, null, 0, t.disc === 1 ? 2 : 4)),
      ],
    });
    const totals = found(health, "track-total");
    expect(totals.map((i) => [i.title, i.detail])).toEqual([
      ["Partiel", "Artiste · 12 annoncées, 10 pistes là"],
      ["Double", "Artiste · disque 2 : 4 annoncées, 3 pistes là"],
    ]);
    expect(totals[0].faulty).toEqual([]);
  });

  it("says the files the last tidying's template would move, with where", () => {
    const moved = track({ path: "D:\\Musique\\x.flac" });
    const gone = track({ status: "missing" });
    const health = check([moved, gone], {
      template: "{titre}",
      misnamed: [
        [moved.id, `${moved.title}.flac`],
        [gone.id, "y.flac"],
        [99_999, "z.flac"],
      ],
    });
    const named = found(health, "misnamed");
    expect(named.map((i) => [i.trackIds, i.detail, i.proposal, i.faulty])).toEqual([
      [[moved.id], moved.path, `${moved.title}.flac`, []],
    ]);
  });

  it("says nothing without details, and names every check it makes", () => {
    expect([...check(album("Rien", 2), {}).keys()]).toEqual([]);
    const tracks = album("Tout", 3);
    const health = check(tracks, {
      tracks: tracks.map((t, i) =>
        row(
          t,
          {
            side: 200,
            width: 300,
            bytes: HEAVY_COVER_BYTES + 1,
            hash: `000000000000000${String(i)}`,
          },
          ONLY_ID3V1 | TAGS_DISAGREE | EXTENSION_MISMATCH | TAGS_UNREADABLE,
          9,
        ),
      ),
      misnamed: [[tracks[0].id, "a.flac"]],
    });
    expect(new Set(health.keys())).toEqual(new Set(DETAIL_CHECKS));
  });
});
