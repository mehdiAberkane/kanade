// What the palette of commands finds (KAN-214): by the first letters of the
// words, the closest first, a few of each kind.
import { describe, expect, it } from "vitest";
import { find, KINDS, MOST, type Entry, type Kind } from "./palette";

const entry = (kind: Kind, name: string, more: Partial<Entry> = {}): Entry => ({
  key: `${kind} ${name}`,
  kind,
  name,
  icon: "music",
  ...more,
});

const entries = [
  entry("page", "Doublons"),
  entry("page", "Santé"),
  entry("action", "Nouvelle liste…", { words: "créer playlist" }),
  entry("setting", "Fondu enchaîné", { line: "Lecture et son", words: "réglages silence" }),
  entry("setting", "Listes de lecture", { line: "Bibliothèque et listes" }),
  entry("artist", "The Santa Brothers"),
  entry("album", "Sous la nuit", { line: "Le Santal" }),
  entry("list", "Santé"),
];

/** What is found, by group. */
const found = (typed: string, of = entries) =>
  find(of, typed).map(({ kind, entries: all }) => [kind, ...all.map((e) => e.name)]);

describe("the palette's search", () => {
  it("gives everything by kind, in the order given, when nothing is typed", () => {
    expect(find(entries, "  ").map((g) => g.kind)).toEqual(KINDS);
    expect(found("")[2]).toEqual(["setting", "Fondu enchaîné", "Listes de lecture"]);
  });

  it("finds by the first letters, whatever the case, the accents and the article", () => {
    expect(found("doub")).toEqual([["page", "Doublons"]]);
    expect(found("FONDU")).toEqual([["setting", "Fondu enchaîné"]]);
    expect(found("sante")[0]).toEqual(["page", "Santé"]);
    expect(found("santa b")).toEqual([["artist", "The Santa Brothers"]]);
    expect(found("the santa")).toEqual([["artist", "The Santa Brothers"]]);
    // Not from the middle of a word.
    expect(found("ublons")).toEqual([]);
  });

  it("puts a name before a word of a name, and that before the rest", () => {
    expect(found("santé")).toEqual([
      ["page", "Santé"],
      ["list", "Santé"],
    ]);
    // A start of a name, then « Le Santal » said after the album's name.
    expect(found("sant")).toEqual([
      ["page", "Santé"],
      ["artist", "The Santa Brothers"],
      ["list", "Santé"],
      ["album", "Sous la nuit"],
    ]);
    expect(found("liste")).toEqual([
      ["setting", "Listes de lecture"],
      ["action", "Nouvelle liste…"],
    ]);
  });

  it("looks in the words not shown too, each word typed by its start", () => {
    expect(found("playlist")).toEqual([["action", "Nouvelle liste…"]]);
    expect(found("réglages fond")).toEqual([["setting", "Fondu enchaîné"]]);
    expect(found("nuit santal")).toEqual([["album", "Sous la nuit"]]);
    expect(found("nuit beatles")).toEqual([]);
  });

  it("gives a few of a kind, the closest", () => {
    const many = Array.from({ length: 20 }, (_, i) => entry("album", `Au jazz ${String(i)}`));
    const [albums] = found("jazz", [...many, entry("album", "Jazz")]);
    expect(albums).toHaveLength(MOST + 1);
    expect(albums[1]).toBe("Jazz");
    expect(find(many, "")[0].entries).toHaveLength(20);
  });
});
