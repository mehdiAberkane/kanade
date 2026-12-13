import { describe, expect, it } from "vitest";
import type { Found, TrashReport } from "../lib/duplicates";
import type { TrackRow } from "../lib/tracks";
import { createMockDuplicates, NOT_MINE } from "./mockDuplicates";

function row(id: number, path: string, size = 1000): TrackRow {
  const made = new Array<unknown>(28).fill(null) as unknown as TrackRow;
  made[0] = id;
  made[2] = 0;
  made[4] = path;
  made[16] = size;
  made[21] = id === 2;
  made[22] = id === 2 ? 4 : 0;
  return made;
}

function setup() {
  const rows = [
    row(1, "D:\\Musique\\a.flac"),
    row(2, "D:\\Musique\\a (1).flac"),
    row(3, "D:\\Musique\\b.mp3"),
    row(4, "D:\\Musique\\b (copie).mp3", 3000),
    // A copy whose original is not there, hidden from the list.
    row(5, "D:\\Musique\\c (1).flac"),
  ];
  const byId = new Map(rows.map((r) => [r[0], r]));
  const marks: [number, boolean, number][] = [];
  let changes = 0;
  const fake = createMockDuplicates(
    // The orphan copy is hidden from the list (its folder left out).
    () => rows.filter((r) => r[0] !== 5),
    (id) => byId.get(id as number),
    (id, favorite, rating) => {
      marks.push([id, favorite, rating]);
    },
    () => {
      changes += 1;
    },
  );
  return { fake, rows, marks, changes: () => changes };
}

describe("the fake duplicates", () => {
  it("finds the copies by their names", () => {
    const { fake } = setup();
    expect(fake.handle("duplicates_find", undefined)).toEqual({
      groups: [
        { kind: "identical", ids: [1, 2] },
        { kind: "sound", ids: [3, 4] },
      ],
      unprinted: 0,
    } satisfies Found);
    expect(fake.handle("tracks_list", undefined)).toBe(NOT_MINE);
  });

  it("sends to the bin, gives the marks to the track kept, and undoes it", async () => {
    const { fake, rows, marks, changes } = setup();
    expect(fake.handle("duplicates_last", undefined)).toBeNull();
    await expect(fake.handle("duplicates_undo", undefined)).rejects.toEqual({
      code: "no_trash_change",
    });
    const report = fake.handle("duplicates_trash", {
      groups: [
        { keep: 1, trash: [2, 1, 99] },
        { keep: 98, trash: [3] },
      ],
    }) as TrashReport;
    expect(report).toEqual({
      trashed: 1,
      freed: 1000,
      refused: [
        { id: 99, refusal: { code: "gone" } },
        { id: 3, refusal: { code: "kept_gone" } },
      ],
    });
    expect(rows[1][2]).toBe(2);
    expect(marks).toEqual([[1, true, 4]]);
    expect(fake.handle("duplicates_last", undefined)).toMatchObject({ files: 1 });
    expect(fake.handle("duplicates_undo", undefined)).toEqual({ restored: 1, missing: 0 });
    expect(rows[1][2]).toBe(0);
    expect(fake.handle("duplicates_last", undefined)).toBeNull();
    expect(changes()).toBe(2);
    // Nothing asked: nothing sent, nothing to undo.
    expect(fake.handle("duplicates_trash", undefined)).toEqual({
      trashed: 0,
      freed: 0,
      refused: [],
    });
    expect(fake.handle("duplicates_last", undefined)).toBeNull();
  });

  it("sends the unreadable files at fault themselves, and puts them back unreadable (KAN-102)", () => {
    const { fake, rows } = setup();
    // 1 is a web page, 3 is held by a program, 2 reads.
    for (const at of [0, 2]) {
      rows[at][2] = 1;
      rows[at][3] = 5;
    }
    expect(fake.handle("unreadable_trash", { ids: [1, 2, 3, 99] })).toEqual({
      trashed: 1,
      freed: 1000,
      refused: [2, 3, 99].map((id) => ({ id, refusal: { code: "gone" } })),
    } satisfies TrashReport);
    expect(rows[0][2]).toBe(2);
    expect(fake.handle("duplicates_undo", undefined)).toEqual({ restored: 1, missing: 0 });
    expect([rows[0][2], rows[0][3]]).toEqual([1, 5]);
  });

  it("sends the tracks picked, out of the list and its playlists until the undo (KAN-94)", () => {
    const rows = [row(1, "D:\\Musique\\a.flac"), row(2, "D:\\Musique\\b.flac")];
    rows[1][2] = 2;
    const left: number[][] = [];
    let rejoined = 0;
    const fake = createMockDuplicates(
      () => rows,
      (id) => rows.find((r) => r[0] === id),
      () => undefined,
      () => undefined,
      (ids) => {
        left.push(ids);
        return () => {
          rejoined += 1;
        };
      },
    );
    // 2 is missing already.
    expect(fake.handle("tracks_trash", { ids: [1, 2] })).toEqual({
      trashed: 1,
      freed: 1000,
      refused: [{ id: 2, refusal: { code: "gone" } }],
    } satisfies TrashReport);
    expect([...fake.binned]).toEqual([1]);
    expect(left).toEqual([[1]]);
    expect(rejoined).toBe(0);
    expect(fake.handle("duplicates_undo", undefined)).toEqual({ restored: 1, missing: 0 });
    expect(fake.binned.size).toBe(0);
    expect(rejoined).toBe(1);
  });

  it("takes the marks of a track hidden from the list from its row", () => {
    const { fake, marks } = setup();
    fake.handle("duplicates_trash", {
      groups: [
        { keep: 5, trash: [2] },
        { keep: 1, trash: [5] },
      ],
    });
    expect(marks).toEqual([
      [5, true, 4],
      [1, false, 0],
    ]);
  });
});
