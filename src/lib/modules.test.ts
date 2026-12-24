import { describe, expect, it } from "vitest";
import {
  checkedModules,
  FIRST_MODULES,
  fitted,
  folding,
  growing,
  hiding,
  isFirstModules,
  isOpen,
  noRoomForThree,
  noRoomForTwo,
  placed,
  placeText,
  shownColumns,
  spotAfter,
  spotAt,
  widthOf,
  type ColumnBox,
  type ModuleId,
  type Modules,
  type Move,
} from "./modules";

/** « player,queue | library », the way the tests write columns. */
const columnsOf = (text: string) =>
  text.split(" | ").map((column) => column.split(",") as ModuleId[]);

const having = (text: string, rest: Partial<Modules> = {}): Modules => ({
  columns: columnsOf(text),
  folded: [],
  hidden: [],
  ...rest,
});

const text = ({ columns }: Modules) => columns.map((column) => column.join(",")).join(" | ");

describe("where a block goes", () => {
  it("is over, under or beside another", () => {
    const first = having("player,equalizer,queue | library");
    const put = (id: ModuleId, beside: ModuleId, where: "above" | "below" | "left" | "right") =>
      text(placed(first, id, { beside, where }));
    expect(put("queue", "player", "above")).toBe("queue,player,equalizer | library");
    expect(put("player", "queue", "below")).toBe("equalizer,queue,player | library");
    expect(put("queue", "library", "below")).toBe("player,equalizer | library,queue");
    expect(put("equalizer", "library", "right")).toBe("player,queue | library | equalizer");
    expect(put("equalizer", "library", "left")).toBe("player,queue | equalizer | library");
    // The last of a column takes it away with it.
    expect(put("library", "player", "above")).toBe("library,player,equalizer,queue");
    // What was given stays as it was.
    expect(text(first)).toBe("player,equalizer,queue | library");
  });

  it("changes nothing where it already is", () => {
    const first = having("player,equalizer,queue | library");
    expect(placed(first, "player", { beside: "equalizer", where: "above" })).toBe(first);
    expect(placed(first, "library", { beside: "queue", where: "right" })).toBe(first);
    expect(placed(first, "player", { beside: "player", where: "below" })).toBe(first);
  });

  it("never makes a fourth column, one of hidden blocks taking no room", () => {
    const three = having("player | equalizer,queue | library", { hidden: ["player"] });
    const next = placed(three, "queue", { beside: "library", where: "right" });
    expect(text(next)).toBe("equalizer,player | library | queue");
    expect(shownColumns(next)).toEqual([["equalizer"], ["library"], ["queue"]]);
    const middle = having("equalizer,queue | player | library", { hidden: ["player"] });
    expect(text(placed(middle, "queue", { beside: "library", where: "right" }))).toBe(
      "equalizer,player | library | queue",
    );
  });
});

describe("the arrows", () => {
  const go = (from: Modules, id: ModuleId, moves: Move[], most = 3) =>
    moves.reduce((modules, move) => {
      const spot = spotAfter(modules, id, move, most);
      return spot ? placed(modules, id, spot) : modules;
    }, from);

  it("move a block up and down its column, to its ends", () => {
    const first = FIRST_MODULES;
    expect(text(go(first, "queue", ["up"]))).toBe("player,queue,equalizer | library");
    expect(text(go(first, "queue", ["up", "up", "up"]))).toBe("queue,player,equalizer | library");
    expect(text(go(first, "player", ["down", "down", "down"]))).toBe(
      "equalizer,queue,player | library",
    );
    expect(spotAfter(first, "player", "up", 3)).toBeNull();
    expect(spotAfter(first, "library", "down", 3)).toBeNull();
  });

  it("move it to the next column through one of its own, while there is room", () => {
    const first = FIRST_MODULES;
    expect(text(go(first, "queue", ["right"]))).toBe("player,equalizer | queue | library");
    expect(text(go(first, "queue", ["right", "right"]))).toBe("player,equalizer | queue,library");
    expect(text(go(first, "queue", ["right", "right", "right"]))).toBe(
      "player,equalizer | library | queue",
    );
    expect(spotAfter(having("player,equalizer | library | queue"), "queue", "right", 3)).toBeNull();
    // And back, a column of its own at the left end too.
    expect(text(go(first, "player", ["left"]))).toBe("player | equalizer,queue | library");
    expect(spotAfter(having("player | equalizer,queue | library"), "player", "left", 3)).toBeNull();
    // Three columns already: into the next one, at its height.
    expect(text(go(having("player,equalizer | library | queue"), "equalizer", ["right"]))).toBe(
      "player | library,equalizer | queue",
    );
    // No room for a third: straight into the other.
    expect(text(go(first, "player", ["right"], 2))).toBe("equalizer,queue | player,library");
    expect(text(go(first, "queue", ["right"], 2))).toBe("player,equalizer | library,queue");
  });

  it("pass over what is hidden", () => {
    const some = having("player,equalizer,queue | library", { hidden: ["equalizer"] });
    expect(spotAfter(some, "queue", "up", 3)).toEqual({ beside: "player", where: "above" });
  });
});

describe("a narrow window", () => {
  it("stacks the last columns, keeping the library its room", () => {
    const three = having("player | library | equalizer,queue");
    expect(fitted(three, 3)).toBe(three);
    expect(text(fitted(three, 2))).toBe("player,equalizer,queue | library");
    expect(text(fitted(three, 1))).toBe("player,equalizer,queue,library");
    expect(text(fitted(having("library | player,equalizer | queue"), 1))).toBe(
      "library,player,equalizer,queue",
    );
    // A column of hidden blocks takes no room: it stays one.
    const hidden = having("player | equalizer,queue | library", { hidden: ["player"] });
    expect(fitted(hidden, 2)).toBe(hidden);
  });

  it("is told by the size of the text too", () => {
    expect([noRoomForThree(100), noRoomForTwo(100)]).toEqual([
      "(width < 1100px)",
      "(width < 700px)",
    ]);
    expect([noRoomForThree(130), noRoomForTwo(130)]).toEqual([
      "(width < 1430px)",
      "(width < 910px)",
    ]);
  });
});

describe("a block folded or hidden", () => {
  it("is so until opened, and comes back open", () => {
    const folded = folding(folding(FIRST_MODULES, "queue", true), "player", true);
    // In their own order, whichever came first.
    expect(folded.folded).toEqual(["player", "queue"]);
    expect(isOpen(folded, "queue")).toBe(false);
    expect(folding(folded, "queue", false).folded).toEqual(["player"]);
    const hidden = hiding(folded, "queue", true);
    expect([hidden.folded, hidden.hidden]).toEqual([["player"], ["queue"]]);
    expect(isOpen(hidden, "queue")).toBe(false);
    const back = hiding(hidden, "queue", false);
    expect([back.folded, back.hidden]).toEqual([["player"], []]);
    expect(isOpen(back, "queue")).toBe(true);
    // Its place was kept.
    expect(text(back)).toBe(text(FIRST_MODULES));
  });

  it("tells whether the first arrangement is there", () => {
    expect(isFirstModules(FIRST_MODULES)).toBe(true);
    expect(isFirstModules(folding(FIRST_MODULES, "queue", true))).toBe(false);
    expect(isFirstModules(hiding(FIRST_MODULES, "queue", true))).toBe(false);
    expect(isFirstModules(having("library | player,equalizer,queue"))).toBe(false);
  });

  it("leaves its height to the others", () => {
    const [side] = FIRST_MODULES.columns;
    // The lists take it, then the player, then the equalizer.
    expect(growing(FIRST_MODULES, side)).toEqual(["queue"]);
    expect(growing(FIRST_MODULES, ["queue", "library", "player"])).toEqual(["queue", "library"]);
    const noQueue = hiding(FIRST_MODULES, "queue", true);
    expect(growing(noQueue, side)).toEqual(["player"]);
    const noPlayer = folding(noQueue, "player", true);
    expect(growing(noPlayer, side)).toEqual(["equalizer"]);
    expect(growing(folding(noPlayer, "equalizer", true), side)).toEqual([]);
  });

  it("leaves its width to the others", () => {
    const [side, library] = FIRST_MODULES.columns;
    expect([widthOf(FIRST_MODULES, side), widthOf(FIRST_MODULES, library)]).toEqual([
      "side",
      "wide",
    ]);
    const folded = folding(FIRST_MODULES, "library", true);
    expect([widthOf(folded, side), widthOf(folded, library)]).toEqual(["wide", "folded"]);
    const gone = hiding(FIRST_MODULES, "library", true);
    expect([widthOf(gone, side), widthOf(gone, library)]).toEqual(["wide", "folded"]);
  });
});

it("says where a block is", () => {
  expect(placeText(FIRST_MODULES, "queue")).toBe("File d'attente : colonne 1 sur 2, bloc 3 sur 3.");
  const some = having("player | equalizer,queue | library", { hidden: ["player", "equalizer"] });
  expect(placeText(some, "queue")).toBe("File d'attente : colonne 1 sur 2, bloc 1 sur 1.");
});

describe("what was kept", () => {
  it("comes back as it was", () => {
    const kept = having("library | queue,player | equalizer", {
      folded: ["queue"],
      hidden: ["equalizer"],
    });
    expect(checkedModules(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(checkedModules({ columns: FIRST_MODULES.columns })).toEqual(FIRST_MODULES);
    expect(
      checkedModules({
        columns: FIRST_MODULES.columns,
        folded: ["queue", "lyrics", 3],
        hidden: "player",
      }),
    ).toEqual({ ...FIRST_MODULES, folded: ["queue"] });
  });

  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["null", null],
    ["a word", "library"],
    ["no column", { columns: [] }],
    ["columns that are none", { columns: "player" }],
    ["a column that is none", { columns: ["player", ["equalizer", "queue", "library"]] }],
    ["one missing", { columns: columnsOf("player,queue | library") }],
    ["one twice", { columns: columnsOf("player,equalizer,queue | library,player") }],
    ["one unknown", { columns: columnsOf("player,equalizer,queue | library,lyrics") }],
    ["an empty column", { columns: [...FIRST_MODULES.columns, []] }],
    ["four columns", { columns: columnsOf("player | equalizer | queue | library") }],
  ])("gives way to the first arrangement: %s", (_, value) => {
    const folded = typeof value === "object" && value ? { ...value, folded: ["queue"] } : value;
    expect(checkedModules(folded)).toBe(FIRST_MODULES);
  });
});

describe("a block dragged", () => {
  /** Columns 300 pixels wide with 8 between them, blocks 200 high. */
  const boxesOf = (modules: Modules): ColumnBox[] =>
    shownColumns(modules).map((column, i) => ({
      left: i * 308,
      right: i * 308 + 300,
      modules: column.map((id, row) => ({ id, top: row * 208, bottom: row * 208 + 200 })),
    }));
  const drop = (
    modules: Modules,
    id: ModuleId,
    x: number,
    y: number,
    { sideways = true, most = 3 } = {},
  ) => {
    const spot = spotAt(modules, boxesOf(modules), id, { x, y, sideways }, most);
    return spot && text(placed(modules, id, spot));
  };

  it("goes in the column under it, over the first block whose middle is lower", () => {
    const first = FIRST_MODULES;
    expect(drop(first, "queue", 150, 50)).toBe("queue,player,equalizer | library");
    expect(drop(first, "queue", 150, 150)).toBe("player,queue,equalizer | library");
    expect(drop(first, "player", 150, 900)).toBe("equalizer,queue,player | library");
    expect(drop(first, "player", 450, 50)).toBe("equalizer,queue | player,library");
    // Where it already is: nothing to show.
    expect(drop(first, "queue", 150, 600)).toBeNull();
    // Past the window's edge, the nearest column.
    expect(drop(first, "queue", 2000, 50, { most: 2 })).toBe("player,equalizer | queue,library");
  });

  it("makes a column of its own near the side of one", () => {
    const first = FIRST_MODULES;
    expect(drop(first, "queue", 5, 300)).toBe("queue | player,equalizer | library");
    expect(drop(first, "queue", -40, 300)).toBe("queue | player,equalizer | library");
    expect(drop(first, "queue", 304, 300)).toBe("player,equalizer | queue | library");
    expect(drop(first, "queue", 600, 300)).toBe("player,equalizer | library | queue");
    expect(drop(first, "queue", 900, 300)).toBe("player,equalizer | library | queue");
  });

  it("keeps to its column pulled straight down, however near its side", () => {
    expect(drop(FIRST_MODULES, "player", 10, 900, { sideways: false })).toBe(
      "equalizer,queue,player | library",
    );
  });

  it("makes no column more than there is room for", () => {
    expect(drop(FIRST_MODULES, "queue", 5, 50, { most: 2 })).toBe(
      "queue,player,equalizer | library",
    );
    const three = having("player,equalizer | queue | library");
    expect(drop(three, "equalizer", 304, 50)).toBe("equalizer,player | queue | library");
  });

  it("has nowhere to go alone", () => {
    const alone = having("player,equalizer,queue | library", {
      hidden: ["player", "equalizer", "queue"],
    });
    expect(drop(alone, "library", 5, 5)).toBeNull();
  });
});
