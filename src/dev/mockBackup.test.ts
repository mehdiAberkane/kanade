import { describe, expect, it } from "vitest";
import type { BackupPreview } from "../lib/backup";
import { createMockBackup, NOT_MINE } from "./mockBackup";

const ALL = { libraries: true, settings: true, playlists: true, marks: true, listens: true };

function setup() {
  let changes = 0;
  const backup = createMockBackup(
    () => ({ libraries: 3, playlists: 4, favorites: 10, ratings: 2, listens: 7 }),
    () => {
      changes += 1;
    },
  );
  return { handle: backup.handle, changes: () => changes };
}

describe("the fake backup (KAN-42)", () => {
  it("exports what the libraries hold, and answers nothing else", () => {
    const { handle } = setup();
    expect(handle("backup_export")).toEqual({
      libraries: 3,
      playlists: 4,
      favorites: 10,
      ratings: 2,
      listens: 7,
    });
    expect(handle("tracks_list")).toBe(NOT_MINE);
  });

  it("reads another PC's backup, then a newer Kanade's", async () => {
    const { handle } = setup();
    const first = handle("backup_open") as BackupPreview;
    expect(first.holds).toEqual(ALL);
    expect(first.libraries.added).toHaveLength(2);
    await expect(handle("backup_open")).rejects.toEqual({ code: "backup_too_new", version: 2 });
    expect((handle("backup_open") as BackupPreview).app).toBe("0.9.0");
  });

  it("previews the parts ticked and imports them once", async () => {
    const { handle, changes } = setup();
    await expect(handle("backup_preview", { sections: ALL })).rejects.toEqual({
      code: "no_backup_read",
    });
    handle("backup_open");
    const marks = handle("backup_preview", {
      sections: { ...ALL, libraries: false, settings: false, playlists: false },
    }) as BackupPreview;
    expect(marks.libraries.added).toEqual([]);
    expect(marks.settings.replaced).toEqual([]);
    expect(marks.tracks.atScan).toBe(0);
    expect(marks.tracks.missing).toBe(22);
    expect(marks.marks.favorites).toBe(38);
    const none = handle("backup_preview", {
      sections: { libraries: true, settings: false, playlists: false, marks: false },
    }) as BackupPreview;
    expect(none.tracks.byPath).toBe(0);

    const done = handle("backup_import", { sections: ALL }) as BackupPreview;
    expect(done.playlists.added).toHaveLength(2);
    // KAN-82: a folder the preview took as written is not on this PC.
    expect(done.libraries.added.map((l) => l.name)).toEqual(["Vinyles numérisés"]);
    expect(done.libraries.refused.map((r) => r.error.code)).toEqual([
      "network_root",
      "root_unavailable",
    ]);
    expect(changes()).toBe(1);
    await expect(handle("backup_import", { sections: ALL })).rejects.toEqual({
      code: "no_backup_read",
    });
  });

  it("lets the backup read go", async () => {
    const { handle } = setup();
    handle("backup_open");
    expect(handle("backup_close")).toBeNull();
    await expect(handle("backup_import", { sections: ALL })).rejects.toEqual({
      code: "no_backup_read",
    });
  });
});
