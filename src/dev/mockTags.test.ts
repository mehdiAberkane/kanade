// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { TAGS_PROGRESS, type TagProgress, type TagReport } from "../lib/tags";
import type { TrackRow } from "../lib/tracks";
import { createMockTags, NOT_MINE, type MockRatings } from "./mockTags";

function row(
  id: number,
  title: string,
  fields: { library?: number; status?: number; format?: string; rating?: number } = {},
): TrackRow {
  return [
    id,
    fields.library ?? 1,
    fields.status ?? 0,
    null,
    `D:\\Musique\\${title}.flac`,
    title,
    "Miles Davis",
    "Miles Davis",
    "Kind of Blue",
    1,
    1,
    1959,
    "Jazz",
    fields.format ?? "FLAC",
    1000,
    900,
    1,
    null,
    0,
    true,
    false,
    false,
    fields.rating ?? 0,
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

/** The fake, its rows, and the progress it sent. */
async function setup(rows: TrackRow[], ratings?: MockRatings) {
  const tags = createMockTags((id) => rows.find((r) => r[0] === id), 0, ratings);
  mockIPC(() => null, { shouldMockEvents: true });
  const heard: TagProgress[] = [];
  await listen<TagProgress>(TAGS_PROGRESS, (event) => {
    heard.push(event.payload);
  });
  const call = (cmd: string, args?: Record<string, unknown>) =>
    tags.handle(cmd, args) as Promise<TagReport>;
  return { tags, call, heard };
}

afterEach(() => {
  clearMocks();
});

describe("the fake writing of tags", () => {
  it("writes the rows, says how far it is, and undoes the last change", async () => {
    const rows = [row(1, "So What"), row(2, "Blue in Green")];
    const { tags, call, heard } = await setup(rows);
    expect(tags.handle("tracks_list")).toBe(NOT_MINE);
    expect(tags.handle("tags_last_change")).toBeNull();

    const written = await call("tags_write", {
      ids: [1, 2, 1, 99],
      fields: { title: "", album: "Milestones", year: "1958", genre: "" },
    });
    expect(written).toMatchObject({ written: 2, unchanged: 0, cancelled: false });
    expect(heard[0]).toEqual({ done: 0, total: 2 });
    expect(heard[heard.length - 1]).toEqual({ done: 2, total: 2 });
    // No title tag: the file's name, marked as such.
    expect([rows[0][5], rows[0][20], rows[0][8], rows[0][11], rows[0][12]]).toEqual([
      "So What",
      true,
      "Milestones",
      1958,
      null,
    ]);
    expect(tags.handle("tags_last_change")).toMatchObject({ id: 1, files: 2 });

    // The same again: nothing to write, nothing to undo for it.
    const again = await call("tags_write", { ids: [1], fields: { album: "Milestones" } });
    expect(again).toMatchObject({ written: 0, unchanged: 1 });

    // Changed since on the second: left as it is.
    rows[1][8] = "Elsewhere";
    const undone = await call("tags_undo");
    expect(undone.written).toBe(1);
    expect(undone.refused).toEqual([{ kind: "changed", id: 2, name: "Blue in Green.flac" }]);
    expect(rows[0][8]).toBe("Kind of Blue");
    expect(rows[0][20]).toBe(false);
    expect(tags.handle("tags_last_change")).toBeNull();
    await expect(call("tags_undo")).rejects.toEqual({ code: "nothing_to_undo" });
  });

  it("writes each row its own values, as one change (KAN-30)", async () => {
    const rows = [row(1, "So What"), row(2, "Blue in Green")];
    const { tags, call } = await setup(rows);
    const report = await tags.writeEach([
      { row: rows[0], values: { title: "So What (Take 3)", year: "" } },
      { row: rows[1], values: { track: "2" } },
    ]);
    expect(report).toMatchObject({ written: 2, unchanged: 0 });
    expect([rows[0][5], rows[0][11], rows[1][9]]).toEqual(["So What (Take 3)", null, 2]);
    expect(tags.handle("tags_last_change")).toMatchObject({ id: 1, files: 2 });
    expect((await call("tags_undo")).written).toBe(2);
    expect([rows[0][5], rows[0][11], rows[1][9]]).toEqual(["So What", 1959, 1]);
  });

  it("refuses what the Rust side refuses", async () => {
    const rows = [
      row(1, "Cloud", { library: 2 }),
      row(2, "Gone", { status: 2 }),
      row(3, "Old", { format: "WMA" }),
    ];
    const { call } = await setup(rows);
    await expect(call("tags_write", { ids: [1], fields: { year: "58" } })).rejects.toEqual({
      code: "invalid_tag",
      field: "year",
    });
    const report = await call("tags_write", { ids: [1, 2, 3], fields: { track: "2" } });
    expect(report.refused.map((r) => r.kind)).toEqual(["online_only", "gone", "unsupported"]);
    // Nothing given: nothing done.
    expect(await call("tags_write")).toMatchObject({ written: 0, refused: [] });
  });

  it("writes each file its own fields (KAN-53), all checked first", async () => {
    const rows = [row(1, "so what"), row(2, "blue in green"), row(3, "Old", { format: "WMA" })];
    const { tags, call } = await setup(rows);
    const files = (second: string) => ({
      files: [
        { id: 1, fields: { title: "So What", track: "1" } },
        { id: 2, fields: { track: second } },
        // Asked twice, missing from the index: written once, or not at all.
        { id: 1, fields: { track: "9" } },
        { id: 99, fields: { track: "3" } },
        { id: 3, fields: { track: "3" } },
      ],
    });
    await expect(call("tags_write_each", files("0"))).rejects.toEqual({
      code: "invalid_tag",
      field: "track",
    });
    expect(rows[0][5]).toBe("so what");
    const report = await call("tags_write_each", files("2"));
    expect(report).toMatchObject({ written: 2, unchanged: 0 });
    expect(report.refused.map((r) => r.kind)).toEqual(["unsupported"]);
    expect([rows[0][5], rows[0][9], rows[1][9]]).toEqual(["So What", 1, 2]);
    expect(tags.handle("tags_last_change")).toMatchObject({ files: 2 });
    // The same again: already written.
    expect(await call("tags_write_each", files("2"))).toMatchObject({ written: 0, unchanged: 2 });
    expect(await call("tags_write_each")).toMatchObject({ written: 0, refused: [] });
  });

  it("runs one change at a time, and stops when asked", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(i + 1, `Track ${String(i)}`));
    const { tags, call } = await setup(rows);
    const first = call("tags_write", { ids: rows.map((r) => r[0]), fields: { genre: "Bebop" } });
    await expect(call("tags_undo")).rejects.toEqual({ code: "tags_busy" });
    await expect(call("tags_write", { ids: [1], fields: {} })).rejects.toEqual({
      code: "tags_busy",
    });
    expect(tags.handle("tags_cancel")).toBeNull();
    const stopped = await first;
    expect(stopped.cancelled).toBe(true);
    expect(stopped.written).toBe(0);

    await call("tags_write", { ids: rows.map((r) => r[0]), fields: { genre: "Bebop" } });
    const undo = call("tags_undo");
    tags.handle("tags_cancel");
    expect((await undo).cancelled).toBe(true);
    // Stopped: the next undo finishes it.
    expect(tags.handle("tags_last_change")).toMatchObject({ files: 30 });
    const rest = await call("tags_undo");
    expect(rest.written).toBe(30);
    // A file already back to its values: left as it is.
    await call("tags_write", { ids: [1], fields: { genre: "Cool" } });
    rows[0][12] = "Jazz";
    expect((await call("tags_undo")).unchanged).toBe(1);
  });

  it("writes Kanade's ratings into the files, and undoes them", async () => {
    const rows = [
      row(1, "So What", { rating: 4 }),
      row(2, "Freddie Freeloader"),
      row(3, "Cloud", { library: 2, rating: 5 }),
      row(4, "Gone", { status: 2, rating: 3 }),
    ];
    const { tags, call } = await setup(rows, {
      of: (r) => r[22],
      all: () => rows.filter((r) => r[22] > 0),
    });
    // Every rated track still there: the one only online refused.
    const all = await call("tags_write_ratings");
    expect(all).toMatchObject({ written: 1, unchanged: 0 });
    expect(all.refused).toEqual([{ kind: "online_only", id: 3, name: "Cloud.flac" }]);
    // The same again, by ids: nothing new to write; the unrated left out.
    const again = await call("tags_write_ratings", { ids: [1, 1, 2, 99] });
    expect(again).toMatchObject({ written: 0, unchanged: 1, refused: [] });
    expect(tags.handle("tags_last_change")).toMatchObject({ files: 1 });

    rows[0][22] = 2;
    expect(await call("tags_write_ratings", { ids: [1] })).toMatchObject({ written: 1 });
    // Back to 4 stars, then to none: written again from nothing.
    expect(await call("tags_undo")).toMatchObject({ written: 1 });
    expect(await call("tags_undo")).toMatchObject({ written: 1 });
    await expect(call("tags_undo")).rejects.toEqual({ code: "nothing_to_undo" });
    expect(await call("tags_write_ratings", { ids: [1] })).toMatchObject({ written: 1 });
  });

  it("writes no rating without one in Kanade", async () => {
    const { call } = await setup([row(1, "So What")]);
    expect(await call("tags_write_ratings")).toMatchObject({ written: 0, unchanged: 0 });
    expect(await call("tags_write_ratings", { ids: [1] })).toMatchObject({ written: 0 });
  });
});
