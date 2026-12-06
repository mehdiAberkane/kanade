import { describe, expect, it } from "vitest";
import type { EditOutcome, Imported, PlaylistEdit, Playlists } from "../lib/playlists";
import { MAX_NAME_CHARS, MAX_TRACKS } from "../lib/playlists";
import type { TrackRow } from "../lib/tracks";
import { createMockPlaylists, MOCK_LIST_FOLDER, NOT_MINE } from "./mockPlaylists";

/**
 * Rows of the list, as many as needed, present in library 1: a rock track
 * in two, years from 1990 to 2009, one long track in ten.
 */
function rows(n: number): TrackRow[] {
  return Array.from({ length: n }, (_, i) => {
    const row = new Array<unknown>(34).fill(null) as unknown as TrackRow;
    row[0] = i + 1;
    row[1] = 1;
    row[2] = 0;
    row[4] = `D:\\Musique\\Album ${String(i % 7)}\\${String(i)}.flac`;
    row[5] = `Titre ${String(i % 300)}`;
    row[6] = `Artiste ${String(i % 11)}`;
    row[8] = `Album ${String(i % 7)}`;
    row[11] = 1990 + (i % 20);
    row[12] = i % 2 === 0 ? "Rock" : "Jazz";
    row[13] = "FLAC";
    row[14] = i % 10 === 0 ? 400_000 : 61_000;
    row[16] = 1_000_000;
    row[17] = i * 1000;
    row[21] = false;
    row[22] = 0;
    row[31] = 0;
    row[33] = 0;
    return row;
  });
}

const ROOTS = new Map([[1, "D:\\Musique"]]);

function setup(options: { empty?: boolean; count?: number } = {}) {
  const list = rows(options.count ?? 500);
  const mock = createMockPlaylists(() => list, { empty: options.empty, roots: () => ROOTS });
  const edit = (change: PlaylistEdit) => mock.handle("playlists_edit", { edit: change });
  const ok = (change: PlaylistEdit) => edit(change) as EditOutcome;
  const state = () => mock.handle("playlists_get") as Playlists;
  return { mock, edit, ok, state };
}

describe("the fake playlists", () => {
  it("starts with samples, or none", () => {
    const { state, mock } = setup();
    expect(state().folders).toEqual([{ id: 1, name: "Soirées" }]);
    expect(state().playlists.map((p) => [p.name, p.tracks.length])).toEqual([
      ["Apéro jazz", 24],
      ["Dîner", 12],
      ["Voiture", 60],
      ["Découvertes", 0],
      // By rule: the rock of the 90s, 50 at most; the long tracks, 2 h at most.
      ["Rock des années 90", 50],
      ["Longues écoutes", 18],
    ]);
    const empty = setup({ empty: true }).state();
    expect([empty.folders, empty.playlists]).toEqual([[], []]);
    expect(empty.auto.map((a) => [a.name, a.tracks.length])).toEqual([
      ["Ajouts récents", 50],
      ["Top 50", 0],
      ["Écoutés récemment", 0],
      ["Jamais écoutés", 50],
      ["Les moins écoutés", 0],
      ["Redécouvertes", 0],
      ["Mieux notés", 0],
    ]);
    expect(mock.handle("tracks_list")).toBe(NOT_MINE);
  });

  it("edits as playlists.rs does", async () => {
    const { ok, edit, state } = setup();
    const made = ok({ kind: "create", name: "  Route\n", folder: 1, tracks: [1, 2, 2, 9_999] });
    expect(made.created).toBe(7);
    expect([made.added, made.already]).toEqual([2, 1]);
    const route = () => state().playlists.find((p) => p.id === 7);
    expect(route()?.name).toBe("Route");
    expect(route()?.folder).toBe(1);
    await expect(edit({ kind: "create", name: "ROUTE", folder: null, tracks: [] })).rejects.toEqual(
      { code: "playlist_name_taken", name: "ROUTE" },
    );
    await expect(edit({ kind: "create", name: " ", folder: null, tracks: [] })).rejects.toEqual({
      code: "playlist_name_empty",
    });
    await expect(edit({ kind: "create", name: "Ailleurs", folder: 9, tracks: [] })).rejects.toEqual(
      { code: "playlist_not_found" },
    );

    ok({ kind: "add", id: 7, tracks: [3, 1] });
    expect(route()?.tracks).toEqual([1, 2, 3]);
    ok({ kind: "reorder", id: 7, tracks: [3], before: 1 });
    expect(route()?.tracks).toEqual([3, 1, 2]);
    ok({ kind: "reorder", id: 7, tracks: [3], before: null });
    expect(route()?.tracks).toEqual([1, 2, 3]);
    ok({ kind: "reorder", id: 7, tracks: [3], before: 3 });
    ok({ kind: "reorder", id: 7, tracks: [1], before: 77 });
    expect(route()?.tracks).toEqual([2, 3, 1]);
    ok({ kind: "remove", id: 7, tracks: [3] });
    expect(route()?.tracks).toEqual([2, 1]);

    ok({ kind: "rename", id: 7, name: "route" });
    expect(route()?.name).toBe("route");
    await expect(edit({ kind: "rename", id: 7, name: "voiture" })).rejects.toEqual({
      code: "playlist_name_taken",
      name: "voiture",
    });
    await expect(edit({ kind: "rename", id: 7, name: "" })).rejects.toEqual({
      code: "playlist_name_empty",
    });

    const copy = ok({ kind: "duplicate", id: 7 });
    const copied = state().playlists.find((p) => p.id === copy.created);
    expect([copied?.name, copied?.folder, copied?.tracks]).toEqual(["route (copie)", 1, [2, 1]]);
    const again = ok({ kind: "duplicate", id: 7 });
    expect(state().playlists.find((p) => p.id === again.created)?.name).toBe("route (copie) (2)");
    const third = ok({ kind: "duplicate", id: 7 });
    expect(state().playlists.find((p) => p.id === third.created)?.name).toBe("route (copie) (3)");

    ok({ kind: "moveTo", id: 7, folder: null });
    expect(route()?.folder).toBeNull();
    await expect(edit({ kind: "moveTo", id: 7, folder: 4 })).rejects.toEqual({
      code: "playlist_not_found",
    });
    ok({ kind: "delete", id: 7 });
    expect(route()).toBeUndefined();
    for (const change of [
      { kind: "rename", id: 7, name: "x" },
      { kind: "duplicate", id: 7 },
      { kind: "delete", id: 7 },
      { kind: "moveTo", id: 7, folder: null },
      { kind: "add", id: 7, tracks: [] },
      { kind: "remove", id: 7, tracks: [] },
      { kind: "reorder", id: 7, tracks: [], before: null },
    ] satisfies PlaylistEdit[]) {
      await expect(edit(change)).rejects.toEqual({ code: "playlist_not_found" });
    }
  });

  it("names imports freely and bounds a playlist", async () => {
    const { ok, edit, state } = setup({ count: MAX_TRACKS + 1 });
    const imported = ok({ kind: "import", name: "Voiture", tracks: [1] });
    expect(state().playlists.find((p) => p.id === imported.created)?.name).toBe("Voiture (2)");
    const unnamed = ok({ kind: "import", name: "\u0007", tracks: [] });
    expect(state().playlists.find((p) => p.id === unnamed.created)?.name).toBe("Liste importée");
    const long = "x".repeat(MAX_NAME_CHARS + 5);
    ok({ kind: "create", name: long, folder: null, tracks: [] });
    const numbered = ok({ kind: "import", name: long, tracks: [] });
    const name = state().playlists.find((p) => p.id === numbered.created)?.name ?? "";
    expect([name.length, name.endsWith("x (2)")]).toEqual([MAX_NAME_CHARS, true]);

    const all = Array.from({ length: MAX_TRACKS + 1 }, (_, i) => i + 1);
    await expect(edit({ kind: "create", name: "Tout", folder: null, tracks: all })).rejects.toEqual(
      { code: "playlist_full", max: MAX_TRACKS },
    );
    expect(state().playlists.some((p) => p.name === "Tout")).toBe(false);
    await expect(edit({ kind: "add", id: 3, tracks: all })).rejects.toEqual({
      code: "playlist_full",
      max: MAX_TRACKS,
    });
  });

  it("makes, renames and deletes folders; their playlists stay", async () => {
    const { ok, edit, state } = setup();
    const made = ok({ kind: "createFolder", name: "Voyages" });
    expect(state().folders.map((f) => f.name)).toEqual(["Soirées", "Voyages"]);
    await expect(edit({ kind: "createFolder", name: "soirées" })).rejects.toEqual({
      code: "playlist_name_taken",
      name: "soirées",
    });
    await expect(edit({ kind: "createFolder", name: "" })).rejects.toEqual({
      code: "playlist_name_empty",
    });
    const id = made.created ?? 0;
    ok({ kind: "renameFolder", id, name: "voyages" });
    await expect(edit({ kind: "renameFolder", id, name: "Soirées" })).rejects.toEqual({
      code: "playlist_name_taken",
      name: "Soirées",
    });
    await expect(edit({ kind: "renameFolder", id, name: "\n" })).rejects.toEqual({
      code: "playlist_name_empty",
    });
    ok({ kind: "deleteFolder", id: 1 });
    expect(state().folders.map((f) => f.name)).toEqual(["voyages"]);
    expect(state().playlists.every((p) => p.folder === null)).toBe(true);
    for (const change of [
      { kind: "renameFolder", id: 1, name: "x" },
      { kind: "deleteFolder", id: 1 },
    ] satisfies PlaylistEdit[]) {
      await expect(edit(change)).rejects.toEqual({ code: "playlist_not_found" });
    }
  });

  it("saves an export, and gives a M3U playlist then Ongaku's backup to import", async () => {
    const { mock } = setup();
    expect(mock.handle("playlist_export", { id: 3, options: {} })).toEqual({ tracks: 60 });
    await expect(mock.handle("playlist_export", { id: 99, options: {} })).rejects.toEqual({
      code: "playlist_not_found",
    });
    const first = mock.handle("playlist_import") as Imported;
    expect(first.kind).toBe("m3u");
    if (first.kind === "m3u") {
      expect(first.entries).toHaveLength(10);
      expect(first.leftOut.map((l) => l.reason)).toEqual(["web", "not_path"]);
    }
    const second = mock.handle("playlist_import") as Imported;
    expect(second.kind === "ongaku" && second.playlists.map((p) => p.tracks.length)).toEqual([
      6, 5,
    ]);
  });

  it("keeps playlists by rule as rules.rs does", async () => {
    const { ok, edit, state, mock } = setup();
    const byId = (id: number) => state().playlists.find((p) => p.id === id);
    const jazz = { genre: "jazz", order: "library", limit: { unit: "tracks", value: 10 } } as const;
    const made = ok({ kind: "createRule", name: " Jazz ", folder: 1, rule: jazz });
    expect(made.created).toBe(7);
    expect([byId(7)?.name, byId(7)?.folder, byId(7)?.tracks.length]).toEqual(["Jazz", 1, 10]);
    expect(byId(7)?.tracks.every((id) => id % 2 === 0)).toBe(true);
    await expect(
      edit({ kind: "createRule", name: "jazz", folder: null, rule: jazz }),
    ).rejects.toEqual({ code: "playlist_name_taken", name: "jazz" });
    await expect(edit({ kind: "createRule", name: "", folder: null, rule: jazz })).rejects.toEqual({
      code: "playlist_name_empty",
    });
    await expect(
      edit({ kind: "createRule", name: "Tout", folder: null, rule: { order: "library" } }),
    ).rejects.toEqual({ code: "invalid_rule", problem: "empty" });
    await expect(
      edit({
        kind: "createRule",
        name: "Ailleurs",
        folder: null,
        rule: { library: 4, order: "library" },
      }),
    ).rejects.toEqual({ code: "invalid_rule", problem: "library" });

    // Imported: numbered rather than refused.
    const copy = ok({ kind: "importRule", name: "Jazz", rule: jazz });
    expect([byId(copy.created ?? 0)?.name, byId(copy.created ?? 0)?.folder]).toEqual([
      "Jazz (2)",
      null,
    ]);
    const unnamed = ok({ kind: "importRule", name: "\n", rule: jazz });
    expect(byId(unnamed.created ?? 0)?.name).toBe("Liste importée");
    await expect(
      edit({ kind: "importRule", name: "Pire", rule: { minRating: 9, order: "library" } }),
    ).rejects.toEqual({ code: "invalid_rule", problem: "rating" });

    ok({ kind: "setRule", id: 7, rule: { ...jazz, limit: { unit: "tracks", value: 3 } } });
    expect(byId(7)?.tracks).toHaveLength(3);
    await expect(
      edit({ kind: "setRule", id: 7, rule: { yearFrom: 2000, yearTo: 1990, order: "library" } }),
    ).rejects.toEqual({ code: "invalid_rule", problem: "range" });
    // By hand, a playlist has no rule to change; by rule, no track to edit.
    await expect(edit({ kind: "setRule", id: 1, rule: jazz })).rejects.toEqual({
      code: "playlist_by_hand",
    });
    await expect(edit({ kind: "freeze", id: 1 })).rejects.toEqual({ code: "playlist_by_hand" });
    for (const change of [
      { kind: "add", id: 7, tracks: [1] },
      { kind: "remove", id: 7, tracks: [2] },
      { kind: "reorder", id: 7, tracks: [2], before: null },
    ] satisfies PlaylistEdit[]) {
      await expect(edit(change)).rejects.toEqual({ code: "playlist_by_rule" });
    }
    expect(mock.handle("playlist_export", { id: 7, options: {} })).toEqual({ tracks: 3 });

    // A copy keeps the rule; frozen, the playlist keeps today's tracks.
    const twin = ok({ kind: "duplicate", id: 7 });
    expect(byId(twin.created ?? 0)?.rule).toEqual(byId(7)?.rule);
    const before = byId(7)?.tracks;
    const frozen = ok({ kind: "freeze", id: 7 });
    expect([frozen.added, byId(7)?.rule, byId(7)?.tracks]).toEqual([3, null, before]);
    ok({ kind: "add", id: 7, tracks: [1] });
    expect(byId(7)?.tracks).toHaveLength(4);
    for (const change of [
      { kind: "setRule", id: 99, rule: jazz },
      { kind: "freeze", id: 99 },
    ] satisfies PlaylistEdit[]) {
      await expect(edit(change)).rejects.toEqual({ code: "playlist_not_found" });
    }
  });

  it("previews a rule, and keeps a fake folder of playlists", async () => {
    const { mock } = setup();
    expect(
      mock.handle("playlist_rule_preview", { rule: { minSeconds: 360, order: "library" } }),
    ).toEqual({ tracks: 50, durationMs: 50 * 400_000, size: 50 * 1_000_000 });
    await expect(
      mock.handle("playlist_rule_preview", { rule: { order: "random", seed: 3 } }),
    ).rejects.toEqual({ code: "invalid_rule", problem: "empty" });

    const none = { folder: null, files: 0, conflicts: [], error: null, updatedMs: null };
    expect(mock.handle("playlist_folder_get")).toEqual(none);
    expect(mock.handle("playlist_folder_pick")).toMatchObject({
      folder: MOCK_LIST_FOLDER,
      files: 5,
      conflicts: ["Voiture"],
    });
    expect(mock.handle("playlist_folder_get")).toMatchObject({ folder: MOCK_LIST_FOLDER });
    // Closed the second time: the folder stays.
    expect(mock.handle("playlist_folder_pick")).toBeNull();
    expect(mock.handle("playlist_folder_get")).toMatchObject({ folder: MOCK_LIST_FOLDER });
    expect(mock.handle("playlist_folder_clear")).toEqual(none);
    expect(mock.handle("playlist_folder_get")).toEqual(none);

    // Ongaku's backup brings its playlists by rule, one of them refused.
    mock.handle("playlist_import");
    const ongaku = mock.handle("playlist_import") as Imported;
    expect(ongaku.kind === "ongaku" && ongaku.ruleLists.map((l) => l.name)).toEqual([
      "Années 80",
      "Rock de mon dossier",
      "Tout",
    ]);
  });

  it("gives tracks without artist, album nor duration as Ongaku and M3U do", () => {
    const bare = rows(260).map((row) => {
      const copy: TrackRow = [...row];
      copy[6] = null;
      copy[7] = "Album seul";
      copy[8] = null;
      copy[14] = null;
      return copy;
    });
    const mock = createMockPlaylists(() => bare);
    // No roots given: a rule's folder is read from no root.
    expect((mock.handle("playlists_get") as Playlists).playlists).toHaveLength(6);
    const m3u = mock.handle("playlist_import") as Imported;
    expect(m3u.kind === "m3u" && [m3u.entries[0].artist, m3u.entries[0].seconds]).toEqual([
      null,
      null,
    ]);
    const ongaku = mock.handle("playlist_import") as Imported;
    expect(ongaku.kind === "ongaku" && ongaku.playlists[0].tracks[0]).toMatchObject({
      artist: "",
      album: "",
    });
  });

  it("takes a sample row when none is alone of its name", () => {
    // Every row has twins: the sample's own (the 207th, « 6.flac ») is taken.
    const twins = rows(260).map((row, i) => {
      const twin: TrackRow = [...row];
      twin[4] = `D:\\Musique\\${String(i % 20)}.flac`;
      twin[5] = "Même";
      twin[6] = "Même";
      return twin;
    });
    const mock = createMockPlaylists(() => twins);
    const read = mock.handle("playlist_import") as Imported;
    expect(read.kind === "m3u" && read.entries[6].path).toBe("E:\\Ancien disque\\6.flac");
    expect(read.kind === "m3u" && read.entries[7].title).toBe("Même");
  });
});
