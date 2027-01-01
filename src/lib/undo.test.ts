// @vitest-environment jsdom
// The stack of what can be undone (KAN-215): in the order it was done, each
// gesture once, whether Ctrl+Z, a notice or a menu takes it.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Undo = typeof import("./undo");
type Gesture = import("./undo").Gesture;

let undo: Undo;
/** What was undone and done again, in order. */
let ran: string[];
let said: () => { text: string | string[]; error?: boolean; offers?: string }[];

beforeEach(async () => {
  vi.resetModules();
  const { renderHook } = await import("@testing-library/react");
  const { useNotices } = await import("./notices");
  undo = await import("./undo");
  ran = [];
  said = () => {
    const { result, unmount } = renderHook(useNotices);
    const shown = result.current.map(({ text, error, action, gesture }) => ({
      text,
      error,
      offers: [action?.label, gesture ? "Annuler" : undefined].filter(Boolean).join(", "),
    }));
    unmount();
    return shown;
  };
});

const gesture = (name: string, more: Partial<Gesture> = {}): Gesture => ({
  kind: "list",
  done: `${name} fait.`,
  undone: `${name} défait.`,
  undo: () => Promise.resolve(ran.push(`- ${name}`)),
  redo: () => Promise.resolve(ran.push(`+ ${name}`)),
  ...more,
});

describe("what was done", () => {
  it("is undone from the last to the first, and done again", async () => {
    for (const name of ["A", "B", "C"]) undo.did(gesture(name));
    await undo.takeBack();
    await undo.takeBack();
    expect(ran).toEqual(["- C", "- B"]);
    expect(said()).toEqual([{ text: "B défait.", error: undefined, offers: "Rétablir" }]);
    await undo.doAgain();
    await undo.doAgain();
    expect(ran.slice(2)).toEqual(["+ B", "+ C"]);
    expect(said()).toEqual([{ text: "C fait.", error: undefined, offers: "Annuler" }]);
    // Nothing more that way.
    await undo.doAgain();
    expect(said()[0].text).toBe("Rien à rétablir.");
    for (let i = 0; i < 4; i += 1) await undo.takeBack();
    expect(ran.slice(4)).toEqual(["- C", "- B", "- A"]);
    expect(said()[0].text).toBe("Rien à annuler.");
  });

  it("forgets what was undone once something else is done", async () => {
    undo.did(gesture("A"));
    await undo.takeBack();
    undo.did(gesture("B"));
    await undo.doAgain();
    expect(ran).toEqual(["- A"]);
    expect(undo.nextRedo()).toBeUndefined();
    expect(undo.nextUndo()?.done).toBe("B fait.");
  });

  it("is undone one at a time, in the order asked", async () => {
    let free: () => void = () => undefined;
    const waits = new Promise<void>((resolve) => (free = resolve));
    undo.did(gesture("A"));
    undo.did(gesture("B", { undo: () => waits.then(() => ran.push("- B")) }));
    const both = [undo.takeBack(), undo.takeBack()];
    await new Promise((resolve) => setTimeout(resolve, 450));
    // It lasts: said.
    expect(said()[0].text).toBe("En cours…");
    expect(ran).toEqual([]);
    free();
    await Promise.all(both);
    expect(ran).toEqual(["- B", "- A"]);
  });

  it("is undone by its notice once only, the others left", async () => {
    const [first, second] = [gesture("A"), gesture("B")];
    undo.did(first);
    undo.did(second);
    await undo.takeBack(first);
    await undo.takeBack(first);
    expect(ran).toEqual(["- A"]);
    expect(undo.nextUndo()).toBe(second);
    await undo.doAgain(first);
    await undo.doAgain(first);
    expect(ran).toEqual(["- A", "+ A"]);
  });

  it("is dropped when it cannot be undone, and says why", async () => {
    undo.did(gesture("A"));
    undo.did(gesture("B", { undo: () => Promise.reject(new Error("Disque débranché.")) }));
    await undo.takeBack();
    expect(said()).toEqual([{ text: "Disque débranché.", error: true, offers: "" }]);
    expect(undo.nextRedo()).toBeUndefined();
    await undo.takeBack();
    expect(ran).toEqual(["- A"]);
    // Nor done again.
    undo.did(gesture("C", { redo: () => Promise.reject(new Error("Trop tard.")) }));
    await undo.takeBack();
    await undo.doAgain();
    expect(said()[0]).toMatchObject({ text: "Trop tard.", error: true });
    expect([undo.nextUndo(), undo.nextRedo()]).toEqual([undefined, undefined]);
  });

  it("says nothing of its own when the gesture does, and keeps the one it makes again", async () => {
    const made = gesture("B");
    undo.did(gesture("A"));
    undo.did(
      gesture("fichiers", {
        kind: "tags",
        change: 7,
        undone: null,
        renews: true,
        redo: () => {
          undo.did(made);
          return Promise.resolve();
        },
      }),
    );
    await undo.takeBack();
    await undo.takeBack();
    expect(said()[0].text).toBe("A défait.");
    await undo.doAgain();
    await undo.doAgain();
    // What was undone before it was still there.
    expect(undo.nextUndo()).toBe(made);
    expect(undo.nextRedo()).toBeUndefined();
    // Nothing undone, and said by it: not to do again.
    undo.did(gesture("rien", { undone: null, undo: () => Promise.resolve(false) }));
    await undo.takeBack();
    expect(undo.nextRedo()).toBeUndefined();
  });

  it("offers what the gesture wants, or nothing", async () => {
    const offer = vi.fn((way: string) =>
      way === "undo" ? { label: "Ouvrir la liste", run: () => undefined } : undefined,
    );
    undo.did(gesture("A", { offer }));
    await undo.takeBack();
    expect(said()[0].offers).toBe("Ouvrir la liste");
    await undo.doAgain();
    expect(said()[0].offers).toBe("Annuler");
    undo.did(gesture("B", { redo: undefined }));
    await undo.takeBack();
    expect(said()[0].offers).toBe("");
    expect(undo.nextRedo()).toBeUndefined();
  });

  it("is found by its kind or its change, forgotten, and kept up to a number", () => {
    undo.did(gesture("A", { kind: "tags", change: 3 }));
    undo.did(gesture("B", { kind: "tags", change: 4 }));
    undo.did(gesture("C", { kind: "trash" }));
    expect(undo.lastOf("tags")?.done).toBe("B fait.");
    expect(undo.lastOf("tags", 3)?.done).toBe("A fait.");
    expect(undo.lastOf("tags", 9)).toBeUndefined();
    undo.drop(undo.lastOf("tags"));
    expect(undo.lastOf("tags")?.done).toBe("A fait.");
    undo.forget("trash");
    expect(undo.lastOf("trash")).toBeUndefined();
    for (let i = 0; i < undo.MOST; i += 1) undo.did(gesture(String(i)));
    expect(undo.lastOf("tags")).toBeUndefined();
  });
});
