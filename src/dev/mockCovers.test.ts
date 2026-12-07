// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { AlbumPictures, LightenPreview, LightenReport } from "../lib/coverEdit";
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
  return { ask, coverOf: covers.coverOf };
}

/** A track of an album whose fake cover is of 1 600 px and 1,85 Mo (mockHealth.ts). */
function heavy(id: number): TrackRow {
  const made = row(id, "Lourd 22");
  made[16] = 20_000_000;
  return made;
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
    // The change before it is the one to undo next.
    expect(ask("cover_last")).toMatchObject({ files: 1 });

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

  it("makes the covers lighter, estimated first, and undoes it (KAN-58)", async () => {
    const { ask, coverOf } = setup([heavy(1), heavy(2), heavy(3), row(4, "Gold", false)]);
    const ids = [1, 2, 3, 4];
    const shrink = { shrink: 1_200, strip: "none" };
    const preview = (await ask("cover_lighten_preview", {
      ids,
      options: shrink,
    })) as LightenPreview;
    expect(preview).toMatchObject({ tracks: 4, files: 3, shrunk: 3, removed: 0, unchanged: 1 });
    expect(preview.bytesBefore - preview.bytesAfter).toBe(3 * (1_850_000 - 158_400));
    expect(coverOf(1)).toBeUndefined();

    const report = (await ask("cover_lighten", { ids, options: shrink })) as LightenReport;
    expect(report).toMatchObject({ written: 3, unchanged: 1, sizeBefore: 60_000_000 });
    expect(report.sizeBefore - report.sizeAfter).toBe(3 * (1_850_000 - 158_400));
    expect(ask("cover_last")).toMatchObject({ files: 3, lightened: true });
    expect(coverOf(2)).toEqual([1_200, 1_200, 158_400, expect.any(String)]);
    const front = (ask("cover_pictures", { ids: [2] }) as AlbumPictures).pictures[0];
    expect([front.width, front.bytes]).toEqual([1_200, 158_400]);
    // Already light: nothing more.
    expect(await ask("cover_lighten_preview", { ids, options: shrink })).toMatchObject({
      files: 0,
    });

    // Everything taken out, then each change undone in turn.
    const all = { shrink: null, strip: "all" };
    expect(await ask("cover_lighten", { ids, options: all })).toMatchObject({ written: 3 });
    expect(coverOf(1)).toBeNull();
    expect((await ask("cover_undo")) as TagReport).toMatchObject({ written: 3 });
    expect(coverOf(1)?.[0]).toBe(1_200);
    await ask("cover_undo");
    expect(coverOf(1)).toBeUndefined();
    expect(ask("cover_last")).toBeNull();

    // The others go, the cover stays.
    const others = { shrink: null, strip: "others" };
    expect(await ask("cover_lighten_preview", { ids, options: others })).toMatchObject({
      files: 1,
      removed: 1,
    });
    // A long selection is read 25 files a step.
    const many = setup(Array.from({ length: 30 }, (_, i) => heavy(10 + i)));
    expect(
      await many.ask("cover_lighten_preview", {
        ids: Array.from({ length: 30 }, (_, i) => 10 + i),
        options: shrink,
      }),
    ).toMatchObject({ files: 30, shrunk: 30 });
    // A picture small and light stays as it is, even asked smaller.
    const small = setup([row(5, "Kind of Blue")]);
    expect(
      await small.ask("cover_lighten_preview", {
        ids: [5],
        options: { shrink: 800, strip: "none" },
      }),
    ).toMatchObject({ files: 0, unchanged: 1 });

    // Nothing to do: refused, as the Rust side does.
    const nothing = { shrink: null, strip: "none" };
    await expect(ask("cover_lighten_preview", { ids, options: nothing })).rejects.toEqual({
      code: "invalid_lighten",
    });
    await expect(ask("cover_lighten", { ids, options: nothing })).rejects.toEqual({
      code: "invalid_lighten",
    });
    // A newer estimate, or the window closed, stops the one running.
    const running = ask("cover_lighten_preview", { ids, options: shrink });
    expect(ask("cover_lighten_stop")).toBeNull();
    expect(await running).toBeNull();
    // Stopped while it writes: what it wrote is undone.
    const writing = ask("cover_lighten", { ids, options: shrink }) as Promise<LightenReport>;
    expect(ask("cover_cancel")).toBeNull();
    expect(await writing).toMatchObject({ cancelled: true, written: 0 });
    // A cover written over covers made lighter, then undone: they come back.
    await ask("cover_lighten", { ids: [1], options: shrink });
    await ask("cover_set", { ids: [1], source: { kind: "file" } });
    expect(coverOf(1)).toBeUndefined();
    await ask("cover_undo");
    expect(coverOf(1)?.[0]).toBe(1_200);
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
