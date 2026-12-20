// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { TIDY_PROGRESS, type TidyPreview, type TidyProgress, type TidyReport } from "../lib/tidy";
import type { TrackRow } from "../lib/tracks";
import { createMockTidy, NOT_MINE } from "./mockTidy";

interface Tags {
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  track: number | null;
  disc: number | null;
  year: number | null;
  genre: string | null;
  format: string;
  status: number;
  library: number;
}

const SO_WHAT: Tags = {
  title: "So What",
  artist: "Miles Davis",
  albumArtist: null,
  album: "Kind of Blue",
  track: 1,
  disc: null,
  year: 1959,
  genre: "Jazz",
  format: "FLAC",
  status: 0,
  library: 1,
};

function row(id: number, path: string, tags: Partial<Tags> = {}): TrackRow {
  const t = { ...SO_WHAT, ...tags };
  return [
    id,
    t.library,
    t.status,
    null,
    "D:\\Musique" + path,
    t.title,
    t.artist,
    t.albumArtist,
    t.album,
    t.track,
    t.disc,
    t.year,
    t.genre,
    t.format,
    1000,
    900,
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

function fake(rows: TrackRow[]) {
  const byId = new Map(rows.map((r) => [r[0], r]));
  const tidy = createMockTidy(
    (id) => byId.get(id as number),
    (id) => (id === 1 ? { name: "Musique", root: String.raw`D:\Musique` } : undefined),
    (id) => rows.filter((r) => r[1] === id),
    4,
  );
  mockIPC(() => null, { shouldMockEvents: true });
  return {
    tidy,
    call: (cmd: string, args?: Record<string, unknown>) => tidy.handle(cmd, args),
    preview: (ids: number[], template: string) =>
      tidy.handle("tidy_preview", { ids, template }) as TidyPreview,
  };
}

const DEFAULT = String.raw`{artiste de l'album}\[{année} - ]{album}\[{piste} - ]{titre}`;
const pairs = (preview: TidyPreview) => preview.moves.map((m) => [m.from, m.to, m.left]);

afterEach(() => {
  clearMocks();
});

describe("Fake tidying", () => {
  it("leaves the other commands alone and starts with the first template", () => {
    const { call } = fake([]);
    expect(call("tracks_list")).toBe(NOT_MINE);
    expect(call("tidy_state")).toEqual({
      template: DEFAULT,
      templates: [
        DEFAULT,
        String.raw`{artiste de l'album}\{album}\[{piste} - ]{titre}`,
        String.raw`{artiste de l'album} - {album}\[{piste} - ]{titre}`,
      ],
      last: null,
    });
  });

  it("refuses a template the Rust side would refuse", async () => {
    const { call } = fake([]);
    const problem = (template: string) =>
      (call("tidy_preview", { ids: [], template }) as Promise<never>).catch(
        (e: unknown) => (e as { problem: unknown }).problem,
      );
    expect(await problem("{artist}")).toEqual({ problem: "unknown_field", name: "artist" });
    for (const broken of ["{titre", "[{titre}", "]{titre}", "[[{titre}]]", "{titre}}"]) {
      expect(await problem(broken), broken).toEqual({ problem: "unbalanced" });
    }
    expect(await problem("{artiste}\\")).toEqual({ problem: "no_file_name" });
    expect(await problem("{album}")).toEqual({ problem: "no_title" });
    await expect(call("tidy_apply", { ids: [], template: "{album}" })).rejects.toEqual({
      code: "invalid_template",
      problem: { problem: "no_title" },
    });
    // Nothing given: an empty template, refused.
    await expect(call("tidy_apply")).rejects.toMatchObject({ code: "invalid_template" });
    await expect(call("tidy_preview")).rejects.toMatchObject({ code: "invalid_template" });
  });

  it("fills the template as naming.rs does", () => {
    const { preview } = fake([
      row(1, String.raw`\Rip\t1.FLAC`),
      row(2, String.raw`\Rip\t2.mp3`, { albumArtist: "Various Artists", title: 'A/B: "C"?..' }),
      row(3, String.raw`\x.flac`, { artist: null, album: null, year: null, track: null }),
      row(4, String.raw`\Box\a.flac`, { album: "Box", disc: 2, track: 3 }),
      row(5, String.raw`\Box\b.flac`, { album: "Box", disc: 1, track: 3, title: "" }),
      row(6, String.raw`\Miles Davis\1959 - Kind of Blue\07 - Done.flac`, {
        track: 7,
        title: "Done",
      }),
    ]);
    const got = preview([1, 1, 2, 3, 4, 5, 6, 99], DEFAULT);
    expect(got.unchanged).toBe(1);
    expect(pairs(got)).toEqual([
      [
        String.raw`Rip\t1.FLAC`,
        String.raw`Miles Davis\1959 - Kind of Blue\01 - So What.flac`,
        null,
      ],
      [
        String.raw`Rip\t2.mp3`,
        String.raw`Artistes divers\1959 - Kind of Blue\01 - A_B_ _C__.mp3`,
        null,
      ],
      [String.raw`x.flac`, String.raw`Artiste inconnu\Album inconnu\So What.flac`, null],
      [String.raw`Box\a.flac`, String.raw`Miles Davis\1959 - Box\2-03 - So What.flac`, null],
      // A field empty outside brackets: an empty name, cleaned.
      [String.raw`Box\b.flac`, String.raw`Miles Davis\1959 - Box\_.flac`, null],
      [String.raw`Box\cover.jpg`, String.raw`Miles Davis\1959 - Box\cover.jpg`, null],
    ]);
    expect(pairs(preview([1], String.raw`{genre}\{format} {disque}\{titre}`))).toEqual([
      [String.raw`Rip\t1.FLAC`, String.raw`Jazz\_\So What.flac`, null],
    ]);
    // KAN-61: the file's own name kept.
    expect(pairs(preview([2], String.raw`{genre}\{nom du fichier}`))).toEqual([
      [String.raw`Rip\t2.mp3`, String.raw`Jazz\t2.mp3`, null],
    ]);
  });

  it("leaves out brackets whose field is empty, and takes no ids as none", () => {
    const { call, preview } = fake([row(1, String.raw`\a.flac`, { genre: null })]);
    expect(pairs(preview([1], "[{genre} ]{titre}"))).toEqual([["a.flac", "So What.flac", null]]);
    expect(call("tidy_preview", { template: "{titre}" })).toEqual({ moves: [], unchanged: 0 });
  });

  it("leaves what the Rust side leaves, and takes a folder's cover along", () => {
    const { preview } = fake([
      row(1, String.raw`\A\x.flac`),
      row(2, String.raw`\B\x.flac`),
      row(3, String.raw`\C\gone.flac`, { status: 2, title: "Gone" }),
      row(4, String.raw`\C\damaged.flac`, { status: 1, title: "Damaged" }),
      row(5, String.raw`\D\a.flac`, { album: "D" }),
      row(6, String.raw`\D\b.flac`, { album: "D", track: 2 }),
      row(7, String.raw`\E\a.flac`, { album: "E" }),
      row(8, String.raw`\E\b.flac`, { album: "E", track: 2 }),
      row(9, String.raw`\x.flac`, { library: 2 }),
    ]);
    const got = preview([1, 2, 3, 4, 5, 6, 7, 9], "{album}\\{piste} - {titre}");
    expect(got.moves.map((m) => [m.from, m.left?.reason ?? null])).toEqual([
      [String.raw`A\x.flac`, "collision"],
      [String.raw`B\x.flac`, "collision"],
      [String.raw`C\gone.flac`, "gone"],
      [String.raw`C\damaged.flac`, "damaged"],
      [String.raw`D\a.flac`, null],
      [String.raw`D\b.flac`, null],
      // Only one of E's two tracks: its cover stays.
      [String.raw`E\a.flac`, null],
      [String.raw`D\cover.jpg`, null],
    ]);
    expect(got.moves[got.moves.length - 1]).toMatchObject({
      id: null,
      to: String.raw`D\cover.jpg`,
    });
  });

  it("moves the rows, says how far it is, and puts them back", async () => {
    const rows = [
      row(1, String.raw`\Rip\a.flac`),
      row(2, String.raw`\Rip\b.flac`, { track: 2, title: "B" }),
    ];
    const { call } = fake(rows);
    const heard: TidyProgress[] = [];
    const unlisten = await listen<TidyProgress>(TIDY_PROGRESS, (e) => heard.push(e.payload));
    const template = "{album}\\{titre}";
    const report = (await call("tidy_apply", { ids: [1, 2], template })) as TidyReport;
    expect(report).toEqual({
      moved: 2,
      neighbours: 1,
      unchanged: 0,
      left: [],
      moreLeft: 0,
      foldersRemoved: 1,
      cancelled: false,
    });
    expect(rows[0][4]).toBe(String.raw`D:\Musique\Kind of Blue\So What.flac`);
    expect(heard[heard.length - 1]).toEqual({ done: 3, total: 3 });
    expect(call("tidy_state")).toMatchObject({ template, last: { id: 1, files: 3 } });

    const undone = (await call("tidy_undo")) as TidyReport;
    expect([undone.moved, undone.neighbours]).toEqual([2, 1]);
    expect(rows[0][4]).toBe(String.raw`D:\Musique\Rip\a.flac`);
    expect(call("tidy_state")).toMatchObject({ last: null });
    await expect(call("tidy_undo")).rejects.toEqual({ code: "nothing_to_tidy_back" });
    unlisten();
  });

  it("says the files the last tidying's template would move, none before one (KAN-47)", async () => {
    const rows = [
      row(1, String.raw`\Kind of Blue\So What.flac`),
      row(2, String.raw`\Rip\b.flac`, { track: 2, title: "B", disc: 2 }),
      row(3, String.raw`\Rip\c.flac`, { status: 2 }),
      row(4, String.raw`\Rip\d.flac`, { library: 9 }),
      // Already where the template puts it.
      row(5, String.raw`\Kind of Blue\03 C.flac`, { track: 3, title: "C" }),
    ];
    const { call, tidy } = fake(rows);
    expect([tidy.chosenTemplate(), tidy.misnamed(rows)]).toEqual([null, []]);
    const template = "{album}\\{piste} {titre}";
    await call("tidy_apply", { ids: [3], template });
    expect(tidy.chosenTemplate()).toBe(template);
    // Of two discs: its number says the disc. Gone, or of no library: left.
    expect(tidy.misnamed(rows)).toEqual([
      [1, String.raw`Kind of Blue\01 So What.flac`],
      [2, String.raw`Kind of Blue\2-02 B.flac`],
    ]);
  });

  it("reports the files left, one tidying at a time, and stops when asked", async () => {
    const rows = [
      row(1, String.raw`\a.flac`, { status: 2 }),
      row(2, String.raw`\b.flac`, { title: "B" }),
    ];
    const { call } = fake(rows);
    const left = (await call("tidy_apply", { ids: [1], template: "{titre}" })) as TidyReport;
    expect(left.left).toEqual([{ reason: "gone", id: 1, name: "a.flac" }]);
    expect(call("tidy_state")).toMatchObject({ last: null });

    const running = call("tidy_apply", { ids: [2], template: "{titre}" }) as Promise<TidyReport>;
    await expect(call("tidy_apply", { ids: [2], template: "{titre}" })).rejects.toEqual({
      code: "tidy_busy",
    });
    await expect(call("tidy_undo")).rejects.toEqual({ code: "tidy_busy" });
    expect(call("tidy_cancel")).toBeNull();
    expect((await running).cancelled).toBe(true);
    expect(rows[1][4]).toBe(String.raw`D:\Musique\b.flac`);

    await call("tidy_apply", { ids: [2], template: "{titre}" });
    const stopped = call("tidy_undo") as Promise<TidyReport>;
    call("tidy_cancel");
    expect((await stopped).cancelled).toBe(true);
    expect(call("tidy_state")).toMatchObject({ last: { files: 1 } });
  });
});
