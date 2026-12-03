// @vitest-environment jsdom
// Where files dragged over the window fall, and what the corner notice says
// of them (KAN-74). jsdom has no layout: each test says what the pointer is
// over and where the band at the bottom is.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeOpened, playedLines, targetAt, type Opened } from "./handed";

function element(attributes: Record<string, string>, box = new DOMRect(5, 6, 70, 80)) {
  const div = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) div.setAttribute(name, value);
  div.getBoundingClientRect = () => box;
  return div;
}

function under(found: Element | null) {
  document.elementFromPoint = vi.fn(() => found);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("targetAt", () => {
  // The band: x 0 to 100, y 500 to 580.
  const band = element({}, new DOMRect(0, 500, 100, 80));

  it("plays what falls on the band at the bottom, wherever the pointer is", () => {
    under(element({ "data-drop": "playlist", "data-drop-id": "3" }));
    expect(targetAt(50, 540, band)).toEqual({ target: { kind: "play" }, box: null });
    expect(targetAt(0, 500, band).target.kind).toBe("play");
    expect(targetAt(100, 580, band).target.kind).toBe("play");
    // Beside it, on each side: what is under the pointer.
    for (const [x, y] of [
      [-1, 540],
      [101, 540],
      [50, 499],
      [50, 581],
    ]) {
      expect(targetAt(x, y, band).target.kind).toBe("playlist");
    }
    // Hidden (no size), or not there: what is under the pointer too.
    expect(targetAt(0, 0, element({}, new DOMRect(0, 0, 0, 0))).target.kind).toBe("playlist");
    expect(targetAt(50, 540, null).target.kind).toBe("playlist");
  });

  it("plays what falls on the player, joins a playlist, makes a library elsewhere", () => {
    const player = element({ "data-drop": "play" });
    const inside = document.createElement("span");
    player.append(inside);
    under(inside);
    expect(targetAt(1, 2, null)).toEqual({ target: { kind: "play" }, box: null });

    const box = new DOMRect(10, 20, 300, 400);
    under(
      element({ "data-drop": "playlist", "data-drop-id": "4", "data-drop-name": "Apéro" }, box),
    );
    expect(targetAt(1, 2, null)).toEqual({
      target: { kind: "playlist", id: 4, name: "Apéro" },
      box,
    });
    under(element({ "data-drop": "playlist", "data-drop-id": "4" }));
    expect(targetAt(1, 2, null).target).toEqual({ kind: "playlist", id: 4, name: "" });
    // A playlist that does not say which: a library, as elsewhere.
    under(element({ "data-drop": "playlist", "data-drop-id": "quatre" }));
    expect(targetAt(1, 2, null)).toEqual({ target: { kind: "library" }, box: null });
    under(element({ "data-drop": "ailleurs" }));
    expect(targetAt(1, 2, null).target.kind).toBe("library");
    under(document.body);
    expect(targetAt(1, 2, null).target.kind).toBe("library");
    under(null);
    expect(targetAt(1, 2, null).target.kind).toBe("library");
  });
});

describe("what the notice says", () => {
  const opened = (more: Partial<Opened>): Opened => ({
    batch: 1,
    played: 0,
    passing: 0,
    unread: 0,
    firstUnread: null,
    ignored: 0,
    added: false,
    ...more,
  });

  it("merges files opened together, keeping the batch Windows' player can open", () => {
    const first = opened({ batch: 1, played: 2 });
    const second = opened({ batch: 2, unread: 1, firstUnread: "B", added: true });
    expect(mergeOpened(first, second)).toEqual(
      opened({ batch: 2, played: 2, unread: 1, firstUnread: "B" }),
    );
    const third = opened({ batch: 3, unread: 2, firstUnread: "C", added: true });
    expect(mergeOpened(mergeOpened(first, second), third)).toEqual(
      opened({ batch: 2, played: 2, unread: 3, firstUnread: "B" }),
    );
  });

  it("names the first file the player does not read, when Rust names it", () => {
    expect(playedLines(opened({ unread: 1, firstUnread: "Live" }))).toEqual([
      "« Live » est dans un format que le lecteur de Kanade ne lit pas.",
    ]);
    expect(playedLines(opened({ unread: 1 }))).toEqual([
      "1 fichier est dans un format que le lecteur de Kanade ne lit pas.",
    ]);
    expect(playedLines(opened({ unread: 2 }))).toEqual([
      "2 fichiers sont dans un format que le lecteur de Kanade ne lit pas.",
    ]);
  });
});
