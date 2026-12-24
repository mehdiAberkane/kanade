// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  applyWidths,
  arrangementText,
  checkedArrangement,
  clampWidth,
  columnsOf,
  FIRST_ARRANGEMENT,
  isFirstArrangement,
  placesOf,
  type Arrangement,
} from "./arrangement";

const arranged = (changes: Partial<Arrangement>): Arrangement => ({
  ...FIRST_ARRANGEMENT,
  ...changes,
});

describe("where the blocks are", () => {
  it("puts « En cours » across the page from the menu", () => {
    const places = placesOf(FIRST_ARRANGEMENT, false);
    expect(places).toEqual({ player: "bottom", menu: "left", now: "right" });
    expect(columnsOf(places)).toEqual(["menu", "page", "now"]);
    const other = placesOf(arranged({ player: "top", menu: "right" }), false);
    expect(other).toEqual({ player: "top", menu: "right", now: "left" });
    expect(columnsOf(other)).toEqual(["now", "page", "menu"]);
  });

  it("gives the player's column the side chosen, at the window's edge", () => {
    const columns = (player: "left" | "right", menu: "left" | "right") =>
      columnsOf(placesOf(arranged({ player, menu }), false));
    expect(columns("left", "right")).toEqual(["now", "page", "menu"]);
    expect(columns("left", "left")).toEqual(["now", "menu", "page"]);
    expect(columns("right", "left")).toEqual(["menu", "page", "now"]);
    expect(columns("right", "right")).toEqual(["page", "menu", "now"]);
  });

  it("makes the player a bar again where a column has no room", () => {
    expect(placesOf(arranged({ player: "left" }), true)).toEqual({
      player: "bottom",
      menu: "left",
      now: "right",
    });
    // A bar stays where it is.
    expect(placesOf(arranged({ player: "top" }), true).player).toBe("top");
  });

  it("says it in words", () => {
    const text = (changes: Partial<Arrangement>) =>
      arrangementText(placesOf(arranged(changes), false));
    expect(text({})).toBe(
      "De gauche à droite : le menu, la page, « En cours », le lecteur en bas.",
    );
    expect(text({ player: "top", menu: "right" })).toBe(
      "De gauche à droite : « En cours », la page, le menu, le lecteur en haut.",
    );
    expect(text({ player: "left" })).toBe("De gauche à droite : le lecteur, le menu, la page.");
  });
});

describe("what was kept", () => {
  it("gives way to the first arrangement where it is not known", () => {
    for (const odd of [undefined, null, "right", 3, [], { player: "floating", menu: 1 }])
      expect(checkedArrangement(odd)).toEqual(FIRST_ARRANGEMENT);
    expect(
      checkedArrangement({ player: "right", menu: "right", menuWidth: 90, nowWidth: 9000 }),
    ).toEqual({ player: "right", menu: "right", menuWidth: 180, nowWidth: 520 });
    // A width that is no number: the column's own.
    expect(checkedArrangement({ menuWidth: "300", nowWidth: Number.NaN })).toEqual(
      FIRST_ARRANGEMENT,
    );
  });

  it("keeps a width in whole pixels, between its limits", () => {
    expect(clampWidth("menu", 251.6)).toBe(252);
    expect(clampWidth("menu", 0)).toBe(180);
    expect(clampWidth("now", 1000)).toBe(520);
  });

  it("knows the first arrangement from one that was changed", () => {
    expect(isFirstArrangement(FIRST_ARRANGEMENT)).toBe(true);
    for (const change of [
      { player: "top" },
      { menu: "right" },
      { menuWidth: 300 },
      { nowWidth: 320 },
    ] as Partial<Arrangement>[])
      expect(isFirstArrangement(arranged(change))).toBe(false);
  });
});

it("gives the page the widths chosen, and takes them back", () => {
  const root = document.createElement("html");
  applyWidths(root, arranged({ menuWidth: 260, nowWidth: 400 }));
  expect(root.style.getPropertyValue("--menu-chosen")).toBe("260px");
  expect(root.style.getPropertyValue("--now-chosen")).toBe("400px");
  applyWidths(root, arranged({ nowWidth: 400 }));
  expect(root.style.getPropertyValue("--menu-chosen")).toBe("");
  expect(root.style.getPropertyValue("--now-chosen")).toBe("400px");
});
