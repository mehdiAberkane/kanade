import { describe, expect, it } from "vitest";
import type { CheckId, Issue } from "./health";
import { fills, fixAll, fixOf, proposes } from "./healthFix";
import type { Track } from "./tracks";

let nextId = 1;

/** A present, fully tagged track; `fields` says what differs. */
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
    path: `D:\\Musique\\Album\\${String(id)}.flac`,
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

function issue(check: CheckId, tracks: Track[], proposal: string | null = null): Issue {
  return {
    check,
    key: `${check}:${String(tracks[0]?.id)}`,
    title: "Titre",
    detail: "Détail",
    proposal,
    trackIds: tracks.map((t) => t.id),
    faulty: [],
  };
}

const byId = (tracks: Track[]) => new Map(tracks.map((t) => [t.id, t]));

/** Each field's values, by track id, as plain objects. */
function plain(fix: ReturnType<typeof fixOf>) {
  return Object.fromEntries(
    Object.entries(fix?.fills ?? {}).map(([field, values]) => [field, Object.fromEntries(values)]),
  );
}

describe("fixing a report of the Santé page in the tag editor (KAN-54)", () => {
  it("knows which reports propose values, and which the editor cannot fix", () => {
    expect(proposes("album-spellings")).toBe(true);
    expect(proposes("artist-spellings")).toBe(true);
    expect(proposes("broken-text")).toBe(true);
    expect(proposes("no-genre")).toBe(false);
    const tracks = [track()];
    expect(fixOf(issue("no-cover", tracks), byId(tracks))).toBeNull();
    expect(fixOf(issue("misnamed", tracks, "a.flac"), byId(tracks))).toBeNull();
  });

  it("puts an album's proposal in the field at fault of its present tracks", () => {
    const tracks = [
      track({ album: "Kind of Blue" }),
      track({ album: "kind of blue" }),
      track({ album: "Kind of blue", status: "missing" }),
    ];
    // 99: out of the index since the checks.
    const report = { ...issue("album-spellings", tracks, "Kind of Blue") };
    report.trackIds = [...report.trackIds, 99];
    const fix = fixOf(report, byId(tracks));
    expect(fix?.tracks.map((t) => t.id)).toEqual([tracks[0].id, tracks[1].id]);
    expect(plain(fix)).toEqual({
      album: { [tracks[0].id]: "Kind of Blue", [tracks[1].id]: "Kind of Blue" },
    });
    expect(fills(fix as NonNullable<typeof fix>)).toBe(true);

    const years = fixOf(issue("album-years", tracks.slice(0, 2), "1959"), byId(tracks));
    expect(plain(years)).toEqual({ year: { [tracks[0].id]: "1959", [tracks[1].id]: "1959" } });
    // No proposal: the editor opens on the tracks, nothing filled.
    const none = fixOf(issue("album-artists", tracks.slice(0, 2)), byId(tracks));
    expect(none?.tracks).toHaveLength(2);
    expect(fills(none as NonNullable<typeof none>)).toBe(false);
    // None of its tracks here: nothing to open.
    expect(fixOf(issue("album-spellings", tracks.slice(2), "X"), byId(tracks))).toBeNull();
  });

  it("puts an artist's spelling only where the name is the same one", () => {
    const tracks = [
      track({ artist: "AC/DC", albumArtist: "AC/DC" }),
      track({ artist: "ACDC", albumArtist: "AC/DC" }),
      track({ artist: "Ac-Dc feat. Brian", albumArtist: "acdc" }),
      track({ artist: null, albumArtist: null }),
    ];
    const fix = fixOf(issue("artist-spellings", tracks, "AC/DC"), byId(tracks));
    expect(fix?.tracks).toHaveLength(4);
    expect(plain(fix)).toEqual({
      artist: { [tracks[1].id]: "AC/DC" },
      albumArtist: { [tracks[2].id]: "AC/DC" },
    });
    expect(plain(fixOf(issue("artist-spellings", tracks), byId(tracks)))).toEqual({});

    const spaced = [
      track({ artist: "Daft  Punk", albumArtist: " Daft Punk" }),
      track({ artist: "Daft Punk", albumArtist: "Daft Punk" }),
      track({ artist: "Justice", albumArtist: "Daft  Punk" }),
    ];
    expect(plain(fixOf(issue("artist-spaces", spaced, "Daft Punk"), byId(spaced)))).toEqual({
      artist: { [spaced[0].id]: "Daft Punk" },
      albumArtist: { [spaced[0].id]: "Daft Punk", [spaced[2].id]: "Daft Punk" },
    });
  });

  it("puts a genre's name or spelling in its place, the others kept (KAN-59)", () => {
    const tracks = [
      track({ genre: "(8)" }),
      track({ genre: "Soul;(8)" }),
      track({ genre: "(80)" }),
    ];
    const numeric = { ...issue("genre-numeric", tracks, "Jazz"), title: "(8)" };
    expect(plain(fixOf(numeric, byId(tracks)))).toEqual({
      genre: { [tracks[0].id]: "Jazz", [tracks[1].id]: "Soul; Jazz" },
    });
    // An unknown number: its tracks to type in.
    const unknown = fixOf(issue("genre-numeric", tracks), byId(tracks));
    expect(unknown && fills(unknown)).toBe(false);

    const spelled = [
      track({ genre: "hip hop" }),
      track({ genre: "Pop; HipHop" }),
      track({ genre: "Hip-Hop; Pop" }),
    ];
    expect(plain(fixOf(issue("genre-spellings", spelled, "Hip-Hop"), byId(spelled)))).toEqual({
      genre: { [spelled[0].id]: "Hip-Hop", [spelled[1].id]: "Pop; Hip-Hop" },
    });
    const artists = [track({ artist: "Zoé; ACDC", albumArtist: "AC/DC; Zoé" })];
    expect(plain(fixOf(issue("artist-spellings", artists, "AC/DC"), byId(artists)))).toEqual({
      artist: { [artists[0].id]: "Zoé; AC/DC" },
    });
  });

  it("puts back the text read with the wrong encoding, field by field", () => {
    const tracks = [
      track({ title: "CafÃ©", artist: "BeyoncÃ©", album: "Ok", genre: null }),
      // No title tag: the list shows the file's name, never written as a title.
      track({ title: "Ã‰tÃ©", untitled: true, albumArtist: "MÃ¶tley CrÃ¼e" }),
    ];
    const fix = fixOf(issue("broken-text", tracks), byId(tracks));
    expect(plain(fix)).toEqual({
      title: { [tracks[0].id]: "Café" },
      artist: { [tracks[0].id]: "Beyoncé" },
      albumArtist: { [tracks[1].id]: "Mötley Crüe" },
    });
  });

  it("opens the editor on what is typed by hand, nothing filled", () => {
    const tracks = [track({ genre: null })];
    // Nor with a value proposed: this check has no field of its own.
    for (const proposal of [null, "Rock"]) {
      const fix = fixOf(issue("no-genre", tracks, proposal), byId(tracks));
      expect(fix?.tracks).toEqual(tracks);
      expect(fills(fix as NonNullable<typeof fix>)).toBe(false);
    }
  });

  it("fixes every report at once, each track with its own values", () => {
    const a = [track({ album: "Alpha" }), track({ album: "alpha" })];
    const b = [track({ album: "Beta" }), track({ album: "BETA" })];
    const gone = [track({ album: "Gamma", status: "missing" })];
    const all = [...a, ...b, ...gone];
    const fix = fixAll(
      [
        issue("album-spellings", a, "Alpha"),
        issue("album-spellings", b, "Beta"),
        issue("album-spellings", gone, "Gamma"),
        // Twice the same track: once in the editor.
        issue("album-spellings", [a[1]], "Alpha"),
        issue("no-cover", a),
      ],
      byId(all),
    );
    expect(fix?.tracks.map((t) => t.id)).toEqual([...a, ...b].map((t) => t.id));
    expect(plain(fix)).toEqual({
      album: {
        [a[0].id]: "Alpha",
        [a[1].id]: "Alpha",
        [b[0].id]: "Beta",
        [b[1].id]: "Beta",
      },
    });
    expect(fixAll([issue("album-spellings", gone, "Gamma")], byId(all))).toBeNull();
  });
});
