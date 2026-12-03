import { describe, expect, it } from "vitest";
import type { OnlineImage, PickedImage } from "../lib/coverEdit";
import type { EditionSummary, PreviewRow } from "../lib/online";
import type { TagReport, TagValues } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { createMockOnline, NOT_MINE, onlineScenario, type OnlineScenario } from "./mockOnline";

function row(
  id: number,
  title: string,
  fields: {
    artist?: string | null;
    albumArtist?: string | null;
    album?: string | null;
    track?: number | null;
    disc?: number | null;
    untitled?: boolean;
  } = {},
): TrackRow {
  return [
    id,
    1,
    0,
    null,
    `D:\\Musique\\${title}.flac`,
    title,
    fields.artist === undefined ? "Miles Davis" : fields.artist,
    fields.albumArtist === undefined ? "Miles Davis" : fields.albumArtist,
    fields.album === undefined ? "Kind of Blue" : fields.album,
    fields.track === undefined ? id : fields.track,
    fields.disc === undefined ? 1 : fields.disc,
    1997,
    "Jazz",
    "FLAC",
    1000,
    900,
    1,
    null,
    0,
    true,
    fields.untitled ?? false,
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
    0,
    null,
    0,
  ];
}

/** The fake, the rows it knows, and what it wrote. */
function setup(rows: TrackRow[], options: { on?: boolean; scenario?: OnlineScenario } = {}) {
  const written: { id: number; values: TagValues }[][] = [];
  const tags = {
    writeEach: (files: { row: TrackRow; values: TagValues }[]): Promise<TagReport> => {
      written.push(files.map(({ row, values }) => ({ id: row[0], values })));
      return Promise.resolve({
        written: files.length,
        unchanged: 0,
        refused: [],
        moreRefused: 0,
        cancelled: false,
      });
    },
  };
  const online = createMockOnline(
    (id) => rows.find((r) => r[0] === id),
    0,
    tags,
    () => options.on ?? true,
    options.scenario,
  );
  const call = (cmd: string, args?: Record<string, unknown>) => online.handle(cmd, args);
  const search = (ids: number[]) =>
    call("musicbrainz_search", { ids }) as Promise<EditionSummary[]>;
  return { online, call, search, written };
}

const ALBUM = [
  row(3, "freddie freeloader", { artist: "Miles Davis feat. Wynton Kelly" }),
  row(1, "so what"),
  row(2, "blue in green", { untitled: true }),
  row(4, "all blues"),
];

describe("the fake MusicBrainz", () => {
  it("reads its scenario in the address", () => {
    expect(onlineScenario("?online=offline")).toBe("offline");
    expect(onlineScenario("?online=none&db=empty")).toBe("none");
    expect(onlineScenario("?online=elsewhere")).toBe("found");
    expect(onlineScenario("")).toBe("found");
  });

  it("finds three editions of the album, best first", async () => {
    const { search } = setup(ALBUM);
    const editions = await search([1, 2, 3, 4, 1]);
    expect(editions.map((e) => [e.title, e.discs, e.tracks, e.matched, e.status])).toEqual([
      ["Kind of Blue", 1, 4, 4, "Official"],
      ["Kind of Blue (Legacy Edition)", 2, 7, 4, "Official"],
      ["Kind of Blue", 1, 2, 2, "Bootleg"],
    ]);
    expect(editions.every((e) => e.files === 4 && e.artist === "Miles Davis")).toBe(true);
  });

  it("shows what each file would become, in the album's order", async () => {
    const { search, call } = setup(ALBUM);
    const editions = await search([3, 1, 2, 4]);
    const rows = (await call("musicbrainz_preview", { release: editions[0].id })) as PreviewRow[];
    expect(rows.map((r) => [r.id, r.before.title, r.after?.title, r.after?.artist])).toEqual([
      [1, "so what", "So What", "Miles Davis"],
      [2, null, "Morceau 2", "Miles Davis"],
      // A guest stays credited.
      [3, "freddie freeloader", "Freddie Freeloader", "Miles Davis feat. Wynton Kelly"],
      [4, "all blues", "All Blues", "Miles Davis"],
    ]);
    const bootleg = (await call("musicbrainz_preview", {
      release: editions[2].id,
    })) as PreviewRow[];
    expect(bootleg.map((r) => r.after?.year ?? null)).toEqual([1961, 1961, null, null]);
  });

  it("writes the fields chosen into the files it has a track for", async () => {
    const { search, call, written } = setup(ALBUM);
    const editions = await search([1, 2, 3, 4]);
    const report = (await call("musicbrainz_write", {
      release: editions[2].id,
      fields: ["title", "year", "disc"],
    })) as TagReport;
    expect(report.written).toBe(2);
    expect(written).toEqual([
      [
        { id: 1, values: { title: "So What", year: "1961", disc: "1" } },
        { id: 2, values: { title: "Morceau 2", year: "1961", disc: "1" } },
      ],
    ]);
  });

  it("writes a blank for a value MusicBrainz does not have", async () => {
    const { search, call, written } = setup([
      row(1, "so what", { albumArtist: null, artist: null }),
    ]);
    const [edition] = await search([1]);
    expect(edition.artist).toBe("");
    await call("musicbrainz_write", { release: edition.id, fields: ["artist"] });
    expect(written).toEqual([[{ id: 1, values: { artist: "" } }]]);
  });

  it("takes the album most tracks have, and their artist without an album artist", async () => {
    const { search } = setup([
      row(1, "a", { albumArtist: null, artist: "Bill Evans", track: null, disc: null }),
      row(2, "b", { album: "Autre", albumArtist: null, artist: "Bill Evans", track: 1, disc: 2 }),
      row(3, "c", { albumArtist: null, artist: "Bill Evans", track: null, disc: null }),
    ]);
    const [first] = await search([1, 2, 3]);
    expect([first.title, first.artist]).toEqual(["Kind of Blue", "Bill Evans"]);
  });

  it("refuses while the setting is off, and without an album to search", async () => {
    await expect(setup(ALBUM, { on: false }).search([1])).rejects.toEqual({
      code: "online_off",
    });
    const { search, online } = setup([row(1, "a", { album: null })]);
    await expect(search([1])).rejects.toEqual({ code: "nothing_to_search" });
    await expect(online.handle("musicbrainz_search") as Promise<unknown>).rejects.toEqual({
      code: "nothing_to_search",
    });
  });

  it("knows no edition before a search, nor one it did not find", async () => {
    const { search, call } = setup(ALBUM);
    const unknown = { code: "unknown_edition" };
    await expect(call("musicbrainz_preview", { release: "x" })).rejects.toEqual(unknown);
    await expect(call("musicbrainz_write", { release: "x", fields: [] })).rejects.toEqual(unknown);
    await search([1]);
    await expect(call("musicbrainz_preview")).rejects.toEqual(unknown);
    await expect(call("musicbrainz_write")).rejects.toEqual(unknown);
  });

  it("can be unreachable, or know nothing", async () => {
    await expect(setup(ALBUM, { scenario: "offline" }).search([1])).rejects.toEqual({
      code: "online",
      error: { kind: "offline" },
    });
    expect(await setup(ALBUM, { scenario: "none" }).search([1])).toEqual([]);
  });

  it("leaves the other commands", () => {
    expect(setup(ALBUM).online.handle("tags_write")).toBe(NOT_MINE);
  });
});

describe("the fake Cover Art Archive", () => {
  const covers = (call: ReturnType<typeof setup>["call"], ids: number[]) =>
    call("cover_online_search", { ids }) as Promise<EditionSummary[]>;

  it("finds the editions it has images of, then lists, picks and draws them", async () => {
    const { call } = setup(ALBUM);
    const editions = await covers(call, [1, 2, 3, 4]);
    expect(editions.map((e) => [e.title, e.covers])).toEqual([
      ["Kind of Blue", 3],
      ["Kind of Blue (Legacy Edition)", 6],
    ]);
    const images = (await call("cover_online_images", {
      release: editions[1].id,
    })) as OnlineImage[];
    expect(images.map((i) => [i.kind, i.comment])).toEqual([
      ["front", "Digipak"],
      ["back", null],
      ["leaflet", "page 1"],
      ["leaflet", "page 2"],
      ["media", "CD 1"],
      ["media", "CD 2"],
    ]);
    const picked = (await call("cover_online_pick", {
      release: editions[1].id,
      image: images[0].id,
    })) as PickedImage;
    expect(picked).toMatchObject({ width: 1200, height: 1200 });
    const back = (await call("cover_online_pick", {
      release: editions[1].id,
      image: images[1].id,
    })) as PickedImage;
    expect(back.width).toBe(500);
    const drawn = (await call("cover_online_view", {
      release: editions[1].id,
      image: images[2].id,
      size: "small",
    })) as Uint8Array;
    expect(new TextDecoder().decode(drawn)).toContain("LIVRET");
  });

  it("knows no image before its edition is found and listed", async () => {
    const { call } = setup(ALBUM);
    const unknown = { code: "unknown_edition" };
    await expect(call("cover_online_images", { release: "x" })).rejects.toEqual(unknown);
    const [first] = await covers(call, [1]);
    const image = { release: first.id, image: "101" };
    await expect(call("cover_online_pick", image)).rejects.toEqual(unknown);
    await expect(call("cover_online_view", image)).rejects.toEqual(unknown);
    await call("cover_online_images", { release: first.id });
    await expect(call("cover_online_pick", { ...image, image: "999" })).rejects.toEqual(unknown);
    // A new search forgets the images listed.
    await covers(call, [1]);
    await expect(call("cover_online_view", image)).rejects.toEqual(unknown);
  });

  it("refuses while the setting is off, and can be unreachable or know nothing", async () => {
    await expect(covers(setup(ALBUM, { on: false }).call, [1])).rejects.toEqual({
      code: "online_off",
    });
    await expect(covers(setup(ALBUM, { scenario: "offline" }).call, [1])).rejects.toEqual({
      code: "online",
      error: { kind: "offline" },
    });
    expect(await covers(setup(ALBUM, { scenario: "none" }).call, [1])).toEqual([]);
    await expect(
      setup(ALBUM).online.handle("cover_online_search") as Promise<unknown>,
    ).rejects.toEqual({ code: "nothing_to_search" });
  });
});
