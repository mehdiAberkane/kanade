// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { AlbumPictures } from "../lib/coverEdit";
import type { TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { createMockCovers, NOT_MINE } from "./mockCovers";

function row(id: number, album: string | null, hasCover = true): TrackRow {
  const made = new Array<unknown>(28).fill(null) as unknown as TrackRow;
  made[0] = id;
  made[4] = `D:\\Musique\\${String(id)}.flac`;
  made[5] = `Titre ${String(id)}`;
  made[8] = album;
  made[19] = hasCover;
  return made;
}

function setup(rows: TrackRow[]) {
  const byId = new Map(rows.map((r) => [r[0], r]));
  const covers = createMockCovers((id) => byId.get(id as number), 0);
  const ask = (cmd: string, args?: Record<string, unknown>) => covers.handle(cmd, args);
  return { ask };
}

// Its progress goes out as events.
beforeEach(() => {
  mockIPC(() => null, { shouldMockEvents: true });
});
afterEach(() => {
  clearMocks();
});

describe("the fake covers", () => {
  it("makes up an album's pictures from its tracks", () => {
    // « Kind of Blue » has a folder image; « Gold » none.
    const { ask } = setup([
      row(1, "Kind of Blue"),
      row(2, "Kind of Blue"),
      row(3, "Kind of Blue"),
      row(4, "Kind of Blue"),
      row(5, "Gold", false),
      row(6, null),
    ]);
    const blue = ask("cover_pictures", { ids: [1, 2, 3, 4, 4, 99] }) as AlbumPictures;
    expect([blue.tracks, blue.read, blue.without]).toEqual([5, 4, 0]);
    expect(blue.pictures.map((p) => [p.key, p.tracks, p.front])).toEqual([
      ["pochette-Kind of Blue", 3, true],
      ["autre-Kind of Blue", 1, true],
      ["dos-Kind of Blue", 1, false],
    ]);
    expect(blue.folder?.name).toBe("cover.jpg");
    const gold = ask("cover_pictures", { ids: [5] }) as AlbumPictures;
    expect([gold.without, gold.pictures, gold.folder]).toEqual([1, [], null]);
    const none = ask("cover_pictures", {}) as AlbumPictures;
    expect([none.read, none.folder]).toEqual([0, null]);
    // A track without album is named by its title.
    expect((ask("cover_pictures", { ids: [6] }) as AlbumPictures).pictures[0].key).toBe(
      "pochette-Titre 6",
    );
    const drawn = ask("cover_picture", { key: "dos-Kind of Blue" }) as Uint8Array;
    expect(new TextDecoder().decode(drawn)).toMatch(/^<svg.*DOS/);
    expect(ask("tracks_list")).toBe(NOT_MINE);
  });

  it("writes covers, undoes the last change, and stops when asked", async () => {
    const { ask } = setup([row(1, "Kind of Blue"), row(2, "Kind of Blue", false)]);
    await expect(ask("cover_set", { ids: [1], source: { kind: "staged" } })).rejects.toEqual({
      code: "no_staged_cover",
    });
    await expect(ask("cover_undo")).rejects.toEqual({ code: "no_cover_change" });
    expect(ask("cover_last")).toBeNull();

    const picked = (await ask("cover_set", {
      ids: [1, 2],
      source: { kind: "file" },
    })) as TagReport;
    expect(picked.written).toBe(2);
    expect(ask("cover_last")).toMatchObject({ files: 2 });
    const after = ask("cover_pictures", { ids: [1, 2] }) as AlbumPictures;
    // The back cover stays.
    expect(after.pictures.map((p) => p.key)).toEqual(["choisie-1", "dos-Kind of Blue"]);
    expect(ask("cover_stage")).toBeNull();
    await ask("cover_set", { ids: [1], source: { kind: "staged" } });
    await ask("cover_set", { ids: [2], source: { kind: "picture", key: "folder" } });
    expect((ask("cover_pictures", { ids: [2] }) as AlbumPictures).pictures[0].key).toBe("dossier");

    const undone = (await ask("cover_undo")) as TagReport;
    expect(undone.written).toBe(1);
    expect((ask("cover_pictures", { ids: [2] }) as AlbumPictures).pictures[0].key).toBe(
      "choisie-1",
    );
    expect(ask("cover_last")).toBeNull();

    // Stopped after the first file.
    const running = ask("cover_set", {
      ids: [1, 2],
      source: { kind: "picture", key: "x" },
    }) as Promise<TagReport>;
    expect(ask("cover_cancel")).toBeNull();
    expect((await running).cancelled).toBe(true);
    // An undo puts back « none » where there was none.
    const fresh = setup([row(3, "Gold", false)]);
    await fresh.ask("cover_set", { ids: [3], source: { kind: "file" } });
    await fresh.ask("cover_undo");
    expect((fresh.ask("cover_pictures", { ids: [3] }) as AlbumPictures).without).toBe(1);
    // An image found online (KAN-69): the one picked.
    await fresh.ask("cover_set", {
      ids: [3],
      source: { kind: "online", release: "r", image: "201" },
    });
    expect((fresh.ask("cover_pictures", { ids: [3] }) as AlbumPictures).pictures[0].key).toBe(
      "en ligne-201",
    );
  });

  it("extracts a cover into a folder that has none", () => {
    const { ask } = setup([row(1, "Kind of Blue"), row(2, "Gold"), row(3, "Gold", false)]);
    expect(ask("cover_extract", { ids: [1] })).toEqual({
      written: [],
      kept: ["Kind of Blue"],
      without: [],
    });
    expect(ask("cover_extract", { ids: [2] })).toEqual({
      written: ["Gold"],
      kept: [],
      without: [],
    });
    expect(ask("cover_extract", { ids: [3] })).toEqual({
      written: [],
      kept: [],
      without: ["Gold"],
    });
    expect(ask("cover_extract", { ids: [] })).toEqual({
      written: [],
      kept: [],
      without: ["Musique"],
    });
  });
});
