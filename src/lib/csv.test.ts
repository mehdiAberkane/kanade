import { describe, expect, it } from "vitest";
import { csvOf } from "./csv";
import { defaultView, fromRow, type Context, type TrackRow } from "./tracks";

const context: Context = { libraryNames: new Map([[1, "Musique"]]) };

type Fields = Partial<Record<number, unknown>>;

/** A track, `fields` by their place in the row the Rust side sends. */
function track(title: string, fields: Fields = {}) {
  const row: unknown[] = new Array<unknown>(33).fill(null);
  const given: Fields = {
    0: 1,
    1: 1,
    2: 0,
    4: `D:\\Musique\\${title}.flac`,
    5: title,
    13: "FLAC",
    16: 20_000_000,
    18: 1_700_000_000_000,
    22: 0,
    30: 0,
    32: 0,
    ...fields,
  };
  for (const [at, value] of Object.entries(given)) row[Number(at)] = value;
  return fromRow(row as unknown as TrackRow);
}

/** The view with these columns only, in this order. */
const view = (...ids: string[]) => ({
  ...defaultView(),
  columns: ids.map((id) => ({ id, width: 100, visible: true })),
});

/** The lines, without the mark of UTF-8 in front. */
function lines(csv: string): string[] {
  expect(csv.startsWith("\uFEFF")).toBe(true);
  expect(csv.endsWith("\r\n")).toBe(true);
  return csv.slice(1, -2).split("\r\n");
}

describe("the list as CSV (KAN-94)", () => {
  it("gives the columns shown, in their order, and the tracks in theirs", () => {
    const shown = view("artist", "title", "year", "library");
    shown.columns.splice(1, 0, { id: "album", width: 100, visible: false });
    const tracks = [track("So What", { 6: "Miles Davis", 11: 1959 }), track("Été", { 6: "Björk" })];
    expect(lines(csvOf(tracks, shown, context))).toEqual([
      "Artiste;Titre;Année;Bibliothèque",
      "Miles Davis;So What;1959;Musique",
      "Björk;Été;;Musique",
    ]);
  });

  it("gives the artist of the rows with covers, under the title there, a column (KAN-202)", () => {
    const tracks = [track("So What", { 6: "Miles Davis" })];
    const covered = (...ids: string[]) => ({ ...view(...ids), covers: true });
    expect(lines(csvOf(tracks, covered("title", "year"), context))[0]).toBe("Titre;Artiste;Année");
    expect(lines(csvOf(tracks, covered("artist", "title"), context))[0]).toBe("Artiste;Titre");
  });

  it("gives numbers a spreadsheet counts with, their unit in the header", () => {
    const shown = view("favorite", "rating", "duration", "bitrate", "replayGain", "size");
    const tracks = [
      track("a", { 14: 187_400, 15: 900, 21: true, 22: 4, 28: -620, 29: 35 }),
      track("b", { 14: 3_725_000 }),
      track("c", { 14: null }),
    ];
    expect(lines(csvOf(tracks, shown, context))).toEqual([
      "Favori;Note;Durée;Débit (kb/s);ReplayGain (dB);ReplayGain de l'album (dB);Taille (octets)",
      "oui;4;0:03:07;900;-6,2;0,35;20000000",
      ";;1:02:05;;;;20000000",
      ";;;;;;20000000",
    ]);
  });

  it("puts an apostrophe before what a spreadsheet would run", () => {
    const titles = ["=1+1", "+33", "-18", "@SUM(A1)", "\t=1", "＝1+1", "1=1"];
    const csv = csvOf(
      titles.map((t) => track(t)),
      view("title"),
      context,
    );
    expect(lines(csv)).toEqual([
      "Titre",
      "'=1+1",
      "'+33",
      "'-18",
      "'@SUM(A1)",
      "'\t=1",
      "'＝1+1",
      "1=1",
    ]);
  });

  it("quotes what would break a line", () => {
    const csv = csvOf(
      [track('12" mix; live'), track('=HYPERLINK("x";"y")'), track("deux\nlignes")],
      view("title"),
      context,
    );
    expect(lines(csv)).toEqual([
      "Titre",
      '"12"" mix; live"',
      '"\'=HYPERLINK(""x"";""y"")"',
      '"deux\nlignes"',
    ]);
  });

  it("leaves out a column this version does not know", () => {
    const shown = view("title");
    shown.columns.push({ id: "future", width: 100, visible: true });
    expect(lines(csvOf([], shown, context))).toEqual(["Titre"]);
  });
});
