import { describe, expect, it } from "vitest";
import { mockTracks } from "../dev/mockTracks";
import {
  formatGain,
  byCode,
  clickRow,
  columnById,
  COLUMNS,
  completeView,
  defaultView,
  formatDate,
  formatDuration,
  formatSize,
  formatTotalDuration,
  fromRow,
  moveTo,
  nextSort,
  NO_SELECTION,
  selectAll,
  sortReadsMarks,
  sortTracks,
  statusLine,
  totals,
  withCovers,
  withoutArticle,
  type Context,
  type Track,
  type TrackRow,
  type TrackView,
  columnTracks,
  moveColumn,
  releaseColumn,
  resizeColumn,
} from "./tracks";

const context: Context = { libraryNames: new Map([[1, "Musique"]]) };
const plain = (text: string) => text.replace(/\s/g, " ");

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
    path: `D:\\Musique\\${id}.flac`,
    title: `Titre ${id}`,
    artist: null,
    albumArtist: null,
    album: null,
    track: null,
    disc: null,
    year: null,
    genre: null,
    format: "FLAC",
    durationMs: 180_000,
    bitrateKbps: 900,
    size: 20_000_000,
    addedMs: null,
    modifiedMs: 0,
    hasCover: false,
    untitled: false,
    favorite: false,
    rating: 0,
    ...fields,
  };
}

const titles = (list: Track[]) => list.map((t) => t.title);
const sorted = (list: Track[], column: string, descending = false, ignoreArticles = true) =>
  sortTracks(list, { column, descending }, { ignoreArticles, context });

describe("rows", () => {
  it("become tracks, field by field", () => {
    const row: TrackRow = [
      7,
      1,
      2,
      5,
      "D:\\a.mp3",
      "A",
      "B",
      "C",
      "D",
      3,
      1,
      1999,
      "Jazz",
      "MP3",
      1000,
      320,
      42,
      9,
      10,
      true,
      false,
      false,
      0,
      "Bill Evans",
      96_000,
      24,
      "ALAC",
      true,
      -620,
      -510,
      12,
      1_764_000_000_000,
      2,
    ];
    expect(fromRow(row)).toEqual({
      id: 7,
      libraryId: 1,
      status: "missing",
      statusSinceMs: 5,
      path: "D:\\a.mp3",
      title: "A",
      artist: "B",
      albumArtist: "C",
      album: "D",
      track: 3,
      disc: 1,
      year: 1999,
      genre: "Jazz",
      format: "MP3",
      durationMs: 1000,
      bitrateKbps: 320,
      size: 42,
      addedMs: 9,
      modifiedMs: 10,
      hasCover: true,
      untitled: false,
      favorite: false,
      rating: 0,
      composer: "Bill Evans",
      sampleRate: 96_000,
      bitDepth: 24,
      codec: "ALAC",
      lossless: true,
      trackGain: -620,
      albumGain: -510,
      plays: 12,
      playedMs: 1_764_000_000_000,
      skips: 2,
    });
    expect(fromRow([...row.slice(0, 2), 1, ...row.slice(3)] as TrackRow).status).toBe("unreadable");
    expect(fromRow([...row.slice(0, 2), 9, ...row.slice(3)] as TrackRow).status).toBe("present");
  });
});

describe("formats", () => {
  it("write durations as m:ss, and h:mm:ss past an hour", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(187_400)).toBe("3:07");
    expect(formatDuration(3_723_000)).toBe("1:02:03");
    expect(formatTotalDuration(2_530_000)).toBe("42:10");
    expect(plain(formatTotalDuration(2_995_440_000))).toBe("832 h 04 min");
  });

  it("write sizes as Windows does", () => {
    expect(formatSize(512)).toBe("512 octets");
    expect(formatSize(524_288)).toBe("512 Ko");
    expect(formatSize(25_480_000)).toBe("24,3 Mo");
    expect(formatSize(1_288_490_189)).toBe("1,2 Go");
  });

  it("write dates in French", () => {
    expect(formatDate(null)).toBe("");
    expect(formatDate(Date.UTC(2026, 10, 24, 12), "UTC")).toBe("24/11/2026");
    expect(formatDate(Date.UTC(2026, 10, 24, 12))).toMatch(/^2\d\/11\/2026$/);
  });

  it("give each column its text", () => {
    const t = track({ bitrateKbps: 320, addedMs: Date.UTC(2026, 0, 2, 12), year: 2001 });
    const text = (id: string) => columnById(id)?.text(t, context);
    expect(text("bitrate")).toBe("320 kb/s");
    expect(text("duration")).toBe("3:00");
    expect(text("year")).toBe("2001");
    expect(text("genre")).toBe("");
    expect(text("library")).toBe("Musique");
    expect(text("size")).toBe("19,1 Mo");
    expect(columnById("bitrate")?.text(track({ bitrateKbps: null }), context)).toBe("");
    expect(columnById("library")?.text(track({ libraryId: 9 }), context)).toBe("");
    expect(columnById("nope")).toBeUndefined();
    expect(text("favorite")).toBe("");
    expect(text("rating")).toBe("");
    const loved = track({ favorite: true, rating: 3 });
    expect(columnById("favorite")?.text(loved, context)).toBe("♥");
    expect(columnById("rating")?.text(loved, context)).toBe("★★★");
    expect(columnById("rating")?.value(t, context)).toBeNull();
    // Sorted by them, the unmarked tracks go last.
    expect(columnById("favorite")?.value(loved, context)).toBe(1);
    expect(columnById("favorite")?.value(t, context)).toBeNull();
    expect(columnById("rating")?.value(loved, context)).toBe(3);
    // Every column has a value and a text for any track.
    const full = track({
      albumArtist: "B",
      disc: 2,
      addedMs: Date.UTC(2026, 0, 2, 12),
      modifiedMs: Date.UTC(2026, 0, 3, 12),
    });
    for (const c of COLUMNS) {
      expect(c.value(full, context), c.id).not.toBeUndefined();
      expect(typeof c.text(full, context), c.id).toBe("string");
    }
    expect(columnById("albumArtist")?.text(full, context)).toBe("B");
    expect(columnById("disc")?.text(full, context)).toBe("2");
    expect(columnById("path")?.text(full, context)).toBe(full.path);
    expect(columnById("modified")?.text(full, context)).toMatch(/^0\d\/01\/2026$/);
    expect(COLUMNS.filter((c) => c.numeric).map((c) => c.id)).toEqual([
      "favorite",
      "track",
      "disc",
      "duration",
      "year",
      "rating",
      "plays",
      "played",
      "skips",
      "bitrate",
      "quality",
      "replayGain",
      "size",
      "added",
      "modified",
    ]);
  });

  it("tell a track's listens, the tracks never played last (KAN-48)", () => {
    const listens = (fields: Partial<Track>) => {
      const t = track(fields);
      return ["plays", "played", "skips"].map((id) => {
        const column = columnById(id);
        return [column?.text(t, context), column?.value(t, context)];
      });
    };
    expect(listens({})).toEqual([
      ["", null],
      ["", null],
      ["", null],
    ]);
    const played = Date.UTC(2026, 11, 3, 12);
    expect(listens({ plays: 12, playedMs: played, skips: 2 })).toEqual([
      ["12", 12],
      ["03/12/2026", played],
      ["2", 2],
    ]);
  });

  it("tell the ReplayGain of a track and of its album (KAN-35)", () => {
    const gain = (fields: Partial<Track>) => {
      const t = track(fields);
      const column = columnById("replayGain");
      return [column?.text(t, context), column?.value(t, context)];
    };
    expect(gain({})).toEqual(["", null]);
    expect(gain({ trackGain: -620 })).toEqual(["−6,20 dB", -620]);
    expect(gain({ trackGain: 150, albumGain: -35 })).toEqual(["+1,50 dB (album −0,35 dB)", 150]);
    expect(formatGain(0)).toBe("0,00 dB");
  });

  it("tell the quality of the sound, and sort it", () => {
    const quality = (fields: Partial<Track>) => {
      const t = track(fields);
      const column = columnById("quality");
      return [column?.text(t, context), column?.value(t, context)];
    };
    expect(quality({ lossless: true, bitDepth: 24, sampleRate: 96_000 })).toEqual([
      "Sans perte · 24 bits · 96 kHz",
      2_024_096_000,
    ]);
    expect(
      quality({ lossless: false, codec: "AAC", sampleRate: 44_100, bitrateKbps: 256 }),
    ).toEqual(["Avec perte (AAC) · 44,1 kHz", 1_000_256_044.1]);
    // Without a bitrate nor a rate: still ranked, after the others.
    expect(quality({ lossless: false, bitrateKbps: null })).toEqual(["Avec perte", 1e9]);
    expect(quality({ lossless: true })).toEqual(["Sans perte", 2e9]);
    // Not read yet by this Kanade: nothing said, sorted last.
    expect(quality({ lossless: null })).toEqual(["", null]);
    const composer = track({ composer: "Érik Satie" });
    expect(columnById("composer")?.text(composer, context)).toBe("Érik Satie");
  });
});

describe("sort", () => {
  it("ignores accents and case, and orders numbers naturally", () => {
    const list = [
      track({ title: "Piste 10" }),
      track({ title: "été" }),
      track({ title: "Piste 2" }),
      track({ title: "Été indien" }),
      track({ title: "Zéro" }),
      track({ title: "eau" }),
    ];
    expect(titles(sorted(list, "title"))).toEqual([
      "eau",
      "été",
      "Été indien",
      "Piste 2",
      "Piste 10",
      "Zéro",
    ]);
    expect(titles(sorted(list, "title", true))).toEqual([
      "Zéro",
      "Piste 10",
      "Piste 2",
      "Été indien",
      "été",
      "eau",
    ]);
  });

  it("puts the articles aside, unless told not to", () => {
    const list = [
      track({ artist: "The Beatles", title: "1" }),
      track({ artist: "Les Rita Mitsouko", title: "2" }),
      track({ artist: "Abba", title: "3" }),
      track({ artist: "L'Impératrice", title: "4" }),
    ];
    expect(titles(sorted(list, "artist"))).toEqual(["3", "1", "4", "2"]);
    expect(titles(sorted(list, "artist", false, false))).toEqual(["3", "4", "2", "1"]);
    expect(withoutArticle("The")).toBe("The");
    expect(withoutArticle("A Tribe Called Quest")).toBe("Tribe Called Quest");
    expect(withoutArticle("Lalo")).toBe("Lalo");
  });

  it("keeps empty values last, both ways", () => {
    const list = [
      track({ title: "a", genre: null, year: null }),
      track({ title: "b", genre: "Jazz", year: 1999 }),
      track({ title: "c", genre: "", year: 2001 }),
      track({ title: "d", genre: "Rock", year: null }),
    ];
    expect(titles(sorted(list, "genre"))).toEqual(["b", "d", "a", "c"]);
    expect(titles(sorted(list, "genre", true))).toEqual(["d", "b", "a", "c"]);
    expect(titles(sorted(list, "year"))).toEqual(["b", "c", "a", "d"]);
    expect(titles(sorted(list, "year", true))).toEqual(["c", "b", "a", "d"]);
  });

  it("sorts an album by disc and track, and ties in a stable order", () => {
    const list = [
      track({ title: "B2", album: "B", disc: 2, track: 1 }),
      track({ title: "A2", album: "A", disc: 1, track: 2 }),
      track({ title: "B1", album: "B", disc: 1, track: 5 }),
      track({ title: "A1", album: "A", disc: 1, track: 1 }),
      track({ title: "none", album: null }),
    ];
    expect(titles(sorted(list, "album"))).toEqual(["A1", "A2", "B1", "B2", "none"]);
    expect(titles(sorted(list, "album", true))).toEqual(["B1", "B2", "A1", "A2", "none"]);
    // The same format everywhere: the base order (album, disc, track) decides.
    expect(titles(sorted(list, "format"))).toEqual(["A1", "A2", "B1", "B2", "none"]);
    // No sort chosen, or an unknown one: the base order.
    expect(titles(sortTracks(list, null, { ignoreArticles: true, context }))).toEqual(
      titles(sorted(list, "format")),
    );
    expect(titles(sorted(list, "nope"))).toEqual(titles(sorted(list, "format")));
  });

  it("orders the tracks the first column finds equal by the second one (KAN-113)", () => {
    const list = [
      track({ title: "a", artist: "Abba", year: 1976 }),
      track({ title: "b", artist: "Abba", year: 1980 }),
      track({ title: "c", artist: "Air", year: 1998 }),
      track({ title: "d", artist: "Abba", year: null }),
    ];
    const by = (then: { column: string; descending: boolean }) =>
      titles(
        sortTracks(
          list,
          { column: "artist", descending: false, then },
          { ignoreArticles: true, context },
        ),
      );
    expect(by({ column: "year", descending: true })).toEqual(["b", "a", "d", "c"]);
    expect(by({ column: "year", descending: false })).toEqual(["a", "b", "d", "c"]);
    // An unknown second column: the base order.
    expect(by({ column: "nope", descending: false })).toEqual(titles(sorted(list, "artist")));
  });

  it("sorts by library name", () => {
    const names: Context = {
      libraryNames: new Map([
        [1, "Zèbre"],
        [2, "Ane"],
      ]),
    };
    const list = [track({ title: "z", libraryId: 1 }), track({ title: "a", libraryId: 2 })];
    expect(
      titles(
        sortTracks(
          list,
          { column: "library", descending: false },
          {
            ignoreArticles: true,
            context: names,
          },
        ),
      ),
    ).toEqual(["a", "z"]);
  });

  it("sorts 50,000 tracks in well under a second or two", () => {
    const list = mockTracks(1, "D:\\Musique", 50_000, Date.UTC(2026, 10, 24)).map(fromRow);
    const started = performance.now();
    const byTitle = sorted(list, "title");
    const byAlbum = sorted(list, "album", true);
    const elapsed = performance.now() - started;
    expect(byTitle).toHaveLength(50_000);
    expect(byAlbum).toHaveLength(50_000);
    // About 0.3 s for both here; a slower CI machine keeps its margin.
    expect(elapsed).toBeLessThan(4000);
  });
});

describe("columns", () => {
  it("start with nine of them", () => {
    const view = defaultView();
    expect(view.columns.filter((c) => c.visible).map((c) => c.id)).toEqual([
      "title",
      "favorite",
      "artist",
      "album",
      "track",
      "duration",
      "year",
      "genre",
      "rating",
    ]);
    expect(completeView(null)).toEqual(view);
  });

  it("are four beside the covers, the artist under the title, and each display keeps its own (KAN-202)", () => {
    const shown = (view: TrackView) => view.columns.filter((c) => c.visible).map((c) => c.id);
    const table = defaultView();
    expect(table.covers).toBe(false);
    const rows = withCovers(table, true);
    expect(rows.covers).toBe(true);
    expect(shown(rows)).toEqual(["title", "album", "duration", "favorite"]);
    expect(rows.columns).toHaveLength(COLUMNS.length);
    // A column more there is not one more in the table.
    const year = rows.columns.map((c) => (c.id === "year" ? { ...c, visible: true } : c));
    const back = withCovers({ ...rows, columns: year }, false);
    expect(back.columns).toEqual(table.columns);
    expect(shown(withCovers(back, true))).toEqual([
      "title",
      "album",
      "duration",
      "favorite",
      "year",
    ]);
    // The display it has already: nothing changes.
    expect(withCovers(back, false)).toBe(back);
    // A layout kept before: the table, and the covers' own columns.
    const before: TrackView = { columns: table.columns, sort: null };
    expect(withCovers(before, false)).toBe(before);
    expect(shown(withCovers(before, true))).toEqual(shown(rows));
    expect(completeView(before)).toEqual(table);
    // What was kept of both is made whole, each in its own order.
    const whole = completeView({
      columns: [{ id: "year", width: 48, visible: true }],
      sort: null,
      covers: true,
      others: [{ id: "title", width: 300, visible: false }],
    });
    expect(shown(whole)).toEqual(["title", "album", "duration", "favorite", "year"]);
    expect(whole.others?.map((c) => c.id)).toEqual(COLUMNS.map((c) => c.id));
  });

  it("are completed from what was kept, title always shown", () => {
    const view = completeView({
      columns: [
        { id: "path", width: 500, visible: true },
        { id: "gone", width: 100, visible: true },
        { id: "title", width: 300, visible: false },
      ],
      sort: { column: "gone", descending: false },
    });
    const ids = view.columns.map((c) => c.id);
    expect(view.columns[0]).toEqual({
      id: "path",
      width: 500,
      visible: true,
      chosen: true,
    });
    expect(view.columns[ids.indexOf("title")]).toEqual({
      id: "title",
      width: 300,
      visible: true,
      chosen: true,
    });
    expect(view.columns).toHaveLength(COLUMNS.length);
    // A column the kept layout lacks is new: shown if it is by default.
    expect(view.columns.find((c) => c.id === "artist")?.visible).toBe(true);
    expect(view.columns.find((c) => c.id === "rating")?.visible).toBe(true);
    expect(view.columns.find((c) => c.id === "bitrate")?.visible).toBe(false);
    // Put back where it goes: the heart just after the title, the
    // library just after the path.
    expect(ids.indexOf("favorite")).toBe(ids.indexOf("title") + 1);
    expect(ids[1]).toBe("library");
    expect(view.sort).toBeNull();
    expect(completeView({ columns: [], sort: { column: "year", descending: true } }).sort).toEqual({
      column: "year",
      descending: true,
    });
  });

  it("lose the lyrics' column and its sort, kept by a Kanade before KAN-130", () => {
    const view = completeView({
      columns: [
        { id: "title", width: 280, visible: true },
        { id: "lyrics", width: 120, visible: true },
        { id: "size", width: 90, visible: true },
      ],
      sort: { column: "lyrics", descending: true },
    });
    const ids = view.columns.map((c) => c.id);
    expect(ids).not.toContain("lyrics");
    expect(ids).toHaveLength(COLUMNS.length);
    // The others stay as they were kept, in their order.
    expect(view.columns.filter((c) => c.visible).map((c) => c.id)).toEqual([
      "title",
      "favorite",
      "artist",
      "album",
      "track",
      "duration",
      "year",
      "genre",
      "rating",
      "size",
    ]);
    expect(ids.indexOf("size")).toBe(ids.indexOf("replayGain") + 1);
    // Sorted by it: the base order. Second to another: that one alone.
    expect(view.sort).toBeNull();
    const then = { column: "lyrics", descending: false };
    expect(
      completeView({ columns: [], sort: { column: "year", descending: true, then } }).sort,
    ).toEqual({ column: "year", descending: true });
  });

  it("tell a width chosen from the one of an older Kanade (KAN-189)", () => {
    const kept = (id: string, width: number, chosen?: boolean) =>
      completeView({ columns: [{ id, width, visible: true, chosen }], sort: null }).columns.find(
        (c) => c.id === id,
      );
    // Kept before: the default width of then, or of now, was not chosen.
    expect(kept("track", 56)).toMatchObject({ width: 48, chosen: false });
    expect(kept("title", 280)).toMatchObject({ width: 280, chosen: false });
    expect(kept("track", 70)).toMatchObject({ width: 70, chosen: true });
    // Kept since: as it says; the part a column of text takes is its own.
    expect(kept("title", 280, true)).toMatchObject({ width: 280, chosen: true });
    expect(kept("title", 412, false)).toMatchObject({ width: 412, chosen: false });
    expect(kept("track", 56, false)).toMatchObject({ width: 48, chosen: false });
  });

  it("keeps a second column it knows, other than the first (KAN-113)", () => {
    const year = { column: "year", descending: true };
    const kept = (then: { column: string; descending: boolean }) =>
      completeView({ columns: [], sort: { column: "artist", descending: false, then } }).sort;
    expect(kept(year)).toEqual({ column: "artist", descending: false, then: year });
    expect(kept({ column: "nope", descending: false })).toEqual({
      column: "artist",
      descending: false,
    });
    expect(kept({ column: "artist", descending: true })).toEqual({
      column: "artist",
      descending: false,
    });
  });
});

describe("nextSort (KAN-113)", () => {
  it("turns the first column, sorts by another alone, or with Maj adds, turns and takes away the second", () => {
    const artist = { column: "artist", descending: false };
    expect(nextSort(null, "artist", false)).toEqual(artist);
    // Maj with nothing sorted yet: the first column.
    expect(nextSort(null, "artist", true)).toEqual(artist);
    const then = nextSort(artist, "year", true);
    expect(then).toEqual({ ...artist, then: { column: "year", descending: false } });
    const down = nextSort(then, "year", true);
    expect(down).toEqual({ ...artist, then: { column: "year", descending: true } });
    expect(nextSort(down, "year", true)).toEqual(artist);
    // The first column turned, the second kept; with Maj too.
    expect(nextSort(down, "artist", false)).toEqual({ ...down, descending: true });
    expect(nextSort(down, "artist", true)).toEqual({ ...down, descending: true });
    // Another second column takes its place; a plain click sorts by one.
    expect(nextSort(down, "title", true)).toEqual({
      ...artist,
      then: { column: "title", descending: false },
    });
    expect(nextSort(down, "title", false)).toEqual({ column: "title", descending: false });
  });
});

describe("selection", () => {
  const order = [track(), track(), track(), track(), track()];
  const ids = (s: { ids: Set<number> }) => [...s.ids];
  const [a, b, c, d, e] = order.map((t) => t.id);

  it("selects one row, adds with Ctrl, extends with Maj", () => {
    let s = clickRow(NO_SELECTION, order, b, { ctrl: false, shift: false });
    expect(ids(s)).toEqual([b]);
    s = clickRow(s, order, d, { ctrl: true, shift: false });
    expect(ids(s)).toEqual([b, d]);
    s = clickRow(s, order, d, { ctrl: true, shift: false });
    expect(ids(s)).toEqual([b]);
    s = clickRow(s, order, a, { ctrl: false, shift: true });
    expect(ids(s)).toEqual([a, b, c, d]);
    expect(s.focus).toBe(a);
    // Maj without an anchor: a plain click.
    expect(ids(clickRow(NO_SELECTION, order, c, { ctrl: false, shift: true }))).toEqual([c]);
    // An anchor no longer listed: only the row clicked.
    expect(ids(clickRow({ ...s, anchor: 999 }, order, c, { ctrl: false, shift: true }))).toEqual([
      c,
    ]);
  });

  it("moves with the keyboard, Maj extending", () => {
    let s = moveTo(NO_SELECTION, order, 1, false);
    expect(ids(s)).toEqual([b]);
    s = moveTo(s, order, 3, true);
    expect(ids(s)).toEqual([b, c, d]);
    s = moveTo(s, order, 99, false);
    expect(ids(s)).toEqual([e]);
    s = moveTo(s, order, -5, false);
    expect(ids(s)).toEqual([a]);
    expect(moveTo(s, [], 0, false)).toBe(s);
    expect(ids(selectAll(order, s))).toEqual([a, b, c, d, e]);
  });
});

describe("totals", () => {
  it("count, add up the durations and sizes, and say it", () => {
    const list = totals([track({ durationMs: null, size: 1 }), track({ size: 2 })]);
    expect(list).toEqual({ count: 2, durationMs: 180_000, size: 3 });
    expect(statusLine(list, null)).toBe("2 morceaux · 3:00 · 3 octets");
    expect(statusLine(totals([track()]), totals([track()]))).toBe("1 morceau · 3:00 · 19,1 Mo");
    expect(plain(statusLine({ count: 12_480, durationMs: 0, size: 0 }, list))).toBe(
      "2 sélectionnés sur 12 480 morceaux · 3:00 · 3 octets",
    );
  });
});

describe("byCode", () => {
  it("orders texts the collator takes as equal, code point by code point", () => {
    expect(byCode("strauss", "strauß")).toBe(-1);
    expect(byCode("strauß", "strauss")).toBe(1);
    expect(byCode("a", "a")).toBe(0);
  });
});

describe("sortReadsMarks (KAN-86)", () => {
  it("says the columns a heart, a rating or a listen changes", () => {
    expect(sortReadsMarks(null)).toBe(false);
    expect(sortReadsMarks({ column: "title", descending: false })).toBe(false);
    expect(sortReadsMarks({ column: "added", descending: true })).toBe(false);
    for (const column of ["favorite", "rating", "plays", "played", "skips"]) {
      expect(sortReadsMarks({ column, descending: true })).toBe(true);
      // As the second column too (KAN-113).
      expect(
        sortReadsMarks({ column: "artist", descending: false, then: { column, descending: true } }),
      ).toBe(true);
    }
    expect(
      sortReadsMarks({
        column: "artist",
        descending: false,
        then: { column: "year", descending: true },
      }),
    ).toBe(false);
  });
});

describe("The width of the columns (KAN-189)", () => {
  const pref = (id: string, width: number, chosen = false, visible = true) => ({
    id,
    width,
    visible,
    chosen,
  });
  const WIDTHS = (columns: { id: string; width: number }[]) =>
    Object.fromEntries(columns.map((c) => [c.id, c.width]));

  it("shares the room: numbers as they are, text down to its least", () => {
    expect(columnTracks([pref("title", 280), pref("track", 48), pref("album", 300, true)])).toEqual(
      {
        template: "minmax(8.125rem, 280fr) 3rem 300px",
        least: "calc(300px + 11.125rem)",
      },
    );
    // A playlist's titles have their covers beside them.
    expect(columnTracks([pref("title", 280), pref("album", 220)], true).template).toBe(
      "minmax(11.25rem, 280fr) minmax(5rem, 220fr)",
    );
  });

  // 736 pixels: what the list has at 1,440 with « En cours » open.
  it("holds in a window of 1,440 pixels, « En cours » open", () => {
    const shown = defaultView().columns.filter((c) => c.visible || c.id === "format");
    expect(shown).toHaveLength(10);
    const least = shown.reduce((sum, c) => {
      const def = columnById(c.id);
      return sum + (def?.min ?? def?.width ?? Number.NaN);
    }, 0);
    expect(least).toBeLessThanOrEqual(736);
  });

  const LIST = [
    pref("title", 280),
    pref("track", 48),
    pref("artist", 200),
    pref("composer", 100, false, false),
    pref("album", 220),
    pref("genre", 140),
  ];
  /** On screen: 700 pixels, 652 for the text. */
  const SEEN = new Map([
    ["title", 217],
    ["track", 48],
    ["artist", 155],
    ["album", 180],
    ["genre", 100],
  ]);

  it("takes from the text on the right what a column gains, the left where it is", () => {
    const wider = resizeColumn(LIST, "artist", 225, SEEN);
    expect(WIDTHS(wider)).toEqual({
      title: 217,
      track: 48,
      artist: 225,
      composer: 100,
      album: 135,
      genre: 75,
    });
    expect(wider.filter((c) => c.chosen).map((c) => c.id)).toEqual(["artist"]);
    expect(WIDTHS(resizeColumn(LIST, "artist", 127, SEEN))).toMatchObject({
      title: 217,
      album: 198,
      genre: 110,
    });
    // More than they have: they are at their least, and the list scrolls.
    expect(WIDTHS(resizeColumn(LIST, "artist", 900, SEEN))).toMatchObject({ album: 40, genre: 40 });
  });

  it("keeps a width within its limits, and the ones chosen before", () => {
    const [title] = resizeColumn(LIST, "title", 3, SEEN);
    expect(title).toEqual(pref("title", 40, true));
    expect(resizeColumn(LIST, "title", 9000, new Map())[0].width).toBe(2000);
    const chosen = [pref("title", 300, true), pref("artist", 200), pref("year", 60)];
    expect(WIDTHS(resizeColumn(chosen, "year", 90, new Map()))).toEqual({
      title: 300,
      artist: 200,
      year: 90,
    });
  });

  it("gives a column its own width back", () => {
    const columns = [pref("title", 500, true), pref("gone", 90, true)];
    expect(releaseColumn(columns, "title")).toEqual([pref("title", 280), columns[1]]);
    expect(releaseColumn(columns, "gone")).toEqual(columns);
  });

  it("moves a column before another, or after the last one shown", () => {
    const ids = (before: string | null, id = "title") =>
      moveColumn([...LIST, pref("size", 90, false, false)], id, before).map((c) => c.id);
    const [title, track, artist, composer, album, genre] = LIST.map((c) => c.id);
    expect(ids("album")).toEqual([track, artist, composer, title, album, genre, "size"]);
    expect(ids("title", "genre")).toEqual([genre, title, track, artist, composer, album, "size"]);
    expect(ids(null)).toEqual([track, artist, composer, album, genre, title, "size"]);
    expect(ids("title")).toEqual([title, track, artist, composer, album, genre, "size"]);
  });
});
