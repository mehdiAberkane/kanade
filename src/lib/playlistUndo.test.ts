// @vitest-environment jsdom
// What undoes each edit of the playlists (KAN-215), against the sample
// backend: undone, the playlists are as they were before it; done again, as
// it had made them, on the same playlist.
import { describe, expect, it, vi } from "vitest";
import { createMockPlaylists } from "../dev/mockPlaylists";
import { editGesture, importGesture, LIST_BACK, type Editor } from "./playlistUndo";
import type { EditOutcome, PlaylistEdit, Playlists } from "./playlists";
import type { TrackRow } from "./tracks";

/** Tracks of library 1, rock one time in two. */
const ROWS = Array.from({ length: 200 }, (_, i) => {
  const row = new Array<unknown>(33).fill(null) as unknown as TrackRow;
  row[0] = i + 1;
  row[1] = 1;
  row[2] = 0;
  row[4] = `D:\\Musique\\${String(i)}.flac`;
  row[5] = `Titre ${String(i)}`;
  row[12] = i % 2 === 0 ? "Rock" : "Jazz";
  row[13] = "FLAC";
  row[14] = 61_000;
  row[17] = i * 1000;
  row[22] = 0;
  row[30] = 0;
  row[32] = 0;
  return row;
});

function sample() {
  const mock = createMockPlaylists(() => ROWS, { roots: () => new Map([[1, "D:\\Musique"]]) });
  let held = mock.handle("playlists_get") as Playlists;
  const editor: Editor = {
    now: () => held,
    send: async (edit) => {
      const outcome = await (mock.handle("playlists_edit", { edit }) as Promise<EditOutcome>);
      held = outcome.playlists;
      return outcome;
    },
  };
  /** The playlists, without when they changed nor the automatic ones. */
  const state = () => ({
    folders: held.folders.map(({ id, name }) => ({ id, name })).sort((a, b) => a.id - b.id),
    playlists: held.playlists
      .map(({ id, name, folder, tracks, rule }) => ({ id, name, folder, tracks, rule }))
      .sort((a, b) => a.id - b.id),
  });
  const make = async (edit: PlaylistEdit) => {
    const before = held;
    return editGesture(edit, before, await editor.send(edit), editor);
  };
  return { editor, state, make };
}

describe("an edit of the playlists", () => {
  const CASES: [PlaylistEdit, string, string][] = [
    [
      { kind: "create", name: "Route", folder: 1, tracks: [3, 4] },
      "Liste « Route » créée.",
      "Liste « Route » supprimée.",
    ],
    [
      { kind: "createRule", name: "Jazz", folder: null, rule: { genre: "Jazz", order: "library" } },
      "Liste « Jazz » créée.",
      "Liste « Jazz » supprimée.",
    ],
    [
      { kind: "duplicate", id: 2 },
      "Liste « Dîner (copie) » créée.",
      "Liste « Dîner (copie) » supprimée.",
    ],
    [{ kind: "delete", id: 2 }, "Liste « Dîner » supprimée.", "Liste « Dîner » restaurée."],
    [
      { kind: "delete", id: 5 },
      "Liste « Rock des années 90 » supprimée.",
      "Liste « Rock des années 90 » restaurée.",
    ],
    [
      { kind: "rename", id: 2, name: " Souper " },
      "La liste « Dîner » s'appelle « Souper ».",
      "La liste « Souper » s'appelle de nouveau « Dîner ».",
    ],
    [
      // Some were in it already: they stay.
      { kind: "add", id: 2, tracks: [31, 32, 100, 101] },
      "2 morceaux ajoutés à « Dîner ».",
      "2 morceaux retirés de « Dîner ».",
    ],
    [
      { kind: "remove", id: 2, tracks: [33, 34, 35, 180] },
      "3 morceaux retirés de « Dîner ».",
      "3 morceaux remis dans « Dîner ».",
    ],
    [
      { kind: "reorder", id: 2, tracks: [40], before: 31 },
      "Ordre de « Dîner » changé.",
      "« Dîner » a retrouvé son ordre.",
    ],
    [
      { kind: "moveTo", id: 2, folder: null },
      "« Dîner » sortie de son groupe.",
      "« Dîner » rangée dans « Soirées ».",
    ],
    [
      { kind: "setRule", id: 5, rule: { genre: "Jazz", order: "library" } },
      "Règle de « Rock des années 90 » changée.",
      "« Rock des années 90 » a retrouvé sa règle d'avant.",
    ],
    [
      { kind: "freeze", id: 5 },
      "« Rock des années 90 » est figée.",
      "« Rock des années 90 » suit de nouveau sa règle.",
    ],
    [{ kind: "createFolder", name: "Été" }, "Groupe « Été » créé.", "Groupe « Été » supprimé."],
    [
      { kind: "renameFolder", id: 1, name: "Nuits" },
      "Le groupe « Soirées » s'appelle « Nuits ».",
      "Le groupe « Nuits » s'appelle de nouveau « Soirées ».",
    ],
    [
      { kind: "deleteFolder", id: 1 },
      "Groupe « Soirées » supprimé : ses listes restent.",
      "Groupe « Soirées » restauré.",
    ],
  ];

  it.each(CASES)("is undone and done again, again and again: %o", async (edit, done, undone) => {
    const { state, make } = sample();
    const before = state();
    const gesture = await make(edit);
    if (!gesture) throw new Error("nothing to undo");
    expect([gesture.done, gesture.undone]).toEqual([done, undone]);
    const after = state();
    expect(after).not.toEqual(before);
    for (let i = 0; i < 3; i += 1) {
      await gesture.undo();
      expect(state()).toEqual(before);
      await gesture.redo?.();
      expect(state()).toEqual(after);
    }
  });

  it("is undone from the playlists it left, those of the window not read", async () => {
    const { editor, state } = sample();
    const before = editor.now();
    if (!before) throw new Error("no playlists");
    const was = state();
    const edit: PlaylistEdit = { kind: "rename", id: 2, name: "Souper" };
    const outcome = await editor.send(edit);
    const gesture = editGesture(edit, before, outcome, { ...editor, now: () => null });
    await gesture?.undo();
    expect(state()).toEqual(was);
  });

  it("that changed nothing has nothing to undo", async () => {
    const { make } = sample();
    for (const edit of [
      { kind: "add", id: 2, tracks: [31] },
      { kind: "remove", id: 2, tracks: [180] },
      { kind: "rename", id: 2, name: "Dîner" },
      { kind: "renameFolder", id: 1, name: "Soirées" },
      { kind: "moveTo", id: 2, folder: 1 },
      { kind: "reorder", id: 2, tracks: [31], before: 31 },
    ] as PlaylistEdit[]) {
      expect(await make(edit)).toBeNull();
    }
  });

  it("of a playlist whose rule the window does not know has nothing to undo", () => {
    const { editor } = sample();
    const playlists = editor.now();
    if (!playlists) throw new Error("no playlists");
    const ruled = playlists.playlists.find((p) => p.rule);
    if (!ruled?.rule) throw new Error("no rule");
    const edit: PlaylistEdit = { kind: "setRule", id: 2, rule: ruled.rule };
    const outcome = { playlists, undo: null, added: 0 } as EditOutcome;
    expect(editGesture(edit, playlists, outcome, editor)).toBeNull();
  });

  it("shows the playlist put back on its page, else offers to open it", async () => {
    const { make } = sample();
    const deleted = await make({ kind: "delete", id: 2 });
    expect(deleted?.offer?.("redo")).toBeUndefined();
    const offer = deleted?.offer?.("undo");
    expect(offer?.label).toBe("Ouvrir la liste");
    const go = vi.fn();
    void offer?.run(go);
    expect(go).toHaveBeenCalledWith({ page: "playlists", list: { kind: "playlist", id: 2 } });
    const folder = await make({ kind: "deleteFolder", id: 1 });
    expect(folder?.offer?.("undo")?.label).toBe("Ouvrir le groupe");
    const created = await make({ kind: "create", name: "Route", folder: null, tracks: [] });
    expect(created?.offer?.("undo")).toBeUndefined();

    // The Listes page is there: it takes it.
    const shown: unknown[] = [];
    const onBack = (event: Event) => {
      event.preventDefault();
      shown.push((event as CustomEvent).detail);
    };
    window.addEventListener(LIST_BACK, onBack);
    expect(deleted?.offer?.("undo")).toBeUndefined();
    expect(created?.offer?.("redo")).toBeUndefined();
    window.removeEventListener(LIST_BACK, onBack);
    expect(shown).toEqual([
      { kind: "playlist", id: 2 },
      { kind: "playlist", id: 7 },
    ]);
  });
});

describe("an import", () => {
  it("is undone as a whole, and done again", async () => {
    const { editor, state } = sample();
    const before = state();
    const ids: number[] = [];
    for (const name of ["Une", "Deux"]) {
      const { created } = await editor.send({ kind: "import", name, tracks: [1, 2] });
      ids.push(created ?? 0);
    }
    const after = state();
    const gesture = importGesture(ids, editor);
    expect([gesture.done, gesture.undone]).toEqual([
      "2 listes importées.",
      "2 listes importées retirées.",
    ]);
    await gesture.undo();
    expect(state()).toEqual(before);
    await gesture.redo?.();
    expect(state()).toEqual(after);
  });
});
