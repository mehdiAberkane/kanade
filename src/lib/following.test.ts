// A folder of the « Dossiers » tab as a rule says it, and the playlists
// that follow it (KAN-129).
import { describe, expect, it } from "vitest";
import type { Folder } from "./folders";
import {
  followable,
  followedFolders,
  followers,
  followingRule,
  freeName,
  withFolder,
} from "./following";
import type { Playlist } from "./playlists";
import type { Rule } from "./rules";

/** A folder under `parent`; without one, the root of a library (or of none). */
function folder(name: string, parent: Folder | null, libraryId: number | null = null): Folder {
  return {
    key: `${parent?.key ?? ""}\\${name}`,
    name,
    path: `D:\\${name}`,
    libraryId,
    parent,
    folders: [],
    tracks: [],
    count: 0,
  };
}

let nextId = 1;
const list = (name: string, rule: Rule | null): Playlist => ({
  id: nextId++,
  name,
  folder: null,
  tracks: [],
  changedMs: 0,
  rule,
});

const LIVE = { library: 1, folder: "Rock/Live" };

describe("a folder to follow", () => {
  it("is said by its names from its library's root", () => {
    const root = folder("Musique", null, 1);
    const rock = folder("Rock", root);
    expect(followable(rock)).toEqual({ library: 1, folder: "Rock" });
    expect(followable(folder("Live", rock))).toEqual(LIVE);
    // The root is the library itself; a folder under none has no name a rule knows.
    expect(followable(root)).toBeNull();
    expect(followable(folder("Rock", folder("Perdu", null)))).toBeNull();
  });
});

describe("the playlists that follow folders", () => {
  it("are those whose rule is only folders", () => {
    const folders = [{ library: 1, folder: "Rock" }];
    expect(followedFolders(null)).toBeNull();
    expect(followedFolders({ order: "library" })).toBeNull();
    expect(followedFolders({ folders, order: "library", genre: "Jazz" })).toBeNull();
    expect(
      followedFolders({ folders, order: "library", limit: { unit: "tracks", value: 9 } }),
    ).toBeNull();
    expect(followedFolders({ folders, order: "random", seed: 3 })).toEqual(folders);
    // The library beside the folder, as rules were kept before.
    expect(
      followedFolders({ library: 2, folders: [{ folder: "Rock" }], order: "library" }),
    ).toEqual([{ library: 2, folder: "Rock" }]);
    expect(followedFolders({ library: 1, folders, order: "library" })).toEqual(folders);
    // Two libraries at once: it holds nothing.
    expect(followedFolders({ library: 2, folders, order: "library" })).toBeNull();
  });

  it("say whether they hold the folder already, and it alone", () => {
    const following = (...folders: NonNullable<Rule["folders"]>): Rule => ({
      folders,
      order: "folder",
    });
    const found = followers(
      [
        list("Zoé", following({ library: 1, folder: "ROCK/live" })),
        list("À la main", null),
        list("Au-dessus", following({ library: 1, folder: "Rock" })),
        list("Deux", following({ library: 1, folder: "Jazz" }, LIVE)),
        list("Autre bibliothèque", following({ library: 2, folder: "Rock/Live" })),
        list("Partout", following({ folder: "Rock/Live" })),
        list("Voisin", following({ library: 1, folder: "Rock/Liv" })),
      ],
      LIVE,
    );
    expect(found.map((f) => [f.playlist.name, f.has, f.alone])).toEqual([
      ["Au-dessus", true, false],
      ["Autre bibliothèque", false, false],
      ["Deux", true, false],
      ["Partout", true, true],
      ["Voisin", false, false],
      ["Zoé", true, true],
    ]);
  });

  it("take one more folder, in their own order", () => {
    expect(followingRule(LIVE)).toEqual({ folders: [LIVE], order: "folder" });
    const [kept, drawn] = followers(
      [
        list("A", { library: 2, folders: [{ folder: "Jazz" }], order: "added" }),
        list("B", { folders: [{ folder: "Jazz" }], order: "random", seed: 5 }),
      ],
      LIVE,
    );
    expect(withFolder(kept, LIVE)).toEqual({
      folders: [{ library: 2, folder: "Jazz" }, LIVE],
      order: "added",
    });
    expect(withFolder(drawn, LIVE)).toEqual({
      folders: [{ folder: "Jazz" }, LIVE],
      order: "random",
      seed: 5,
    });
  });
});

describe("the name of a new playlist", () => {
  it("is the folder's, numbered when taken, never too long", () => {
    const taken = [
      { id: 1, name: "live" },
      { id: 2, name: "Live (2)" },
    ];
    expect(freeName(taken, "Jazz")).toBe("Jazz");
    expect(freeName(taken, "Live")).toBe("Live (3)");
    const long = "x".repeat(200);
    const cut = freeName([], long);
    expect(cut).toBe("x".repeat(120));
    expect(freeName([{ id: 1, name: cut }], long)).toBe(`${"x".repeat(116)} (2)`);
  });
});
