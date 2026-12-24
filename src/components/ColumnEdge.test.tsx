// @vitest-environment jsdom
// The edge of a column of the médiathèque (KAN-155), dragged and moved with
// the keyboard. jsdom draws nothing: each column says a width of its own.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE, type Appearance } from "../lib/appearance";
import { FIRST_ARRANGEMENT, type Side } from "../lib/arrangement";
import { ColumnEdge } from "./ColumnEdge";

const update = vi.fn<(changes: Partial<Appearance>) => void>();
let appearance = DEFAULT_APPEARANCE;

vi.mock("../lib/useAppearance", () => ({
  useAppearance: () => ({ appearance, update }),
}));

/** The width the page gives the column, 0 while it is not drawn. */
let drawn = 0;

beforeEach(() => {
  appearance = DEFAULT_APPEARANCE;
  update.mockReset();
  drawn = 0;
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => drawn,
  });
  // jsdom captures no pointer.
  HTMLElement.prototype.setPointerCapture = () => undefined;
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
  document.documentElement.removeAttribute("style");
});

function edge(side: Side = "left") {
  render(
    <div>
      {side === "left" && <aside />}
      <ColumnEdge column="menu" side={side} label="Largeur du menu" />
      {side === "right" && <aside />}
    </div>,
  );
  return screen.getByRole("separator", { name: "Largeur du menu" });
}

const chosen = () => document.documentElement.style.getPropertyValue("--menu-chosen");
const kept = (menuWidth: number | null) => ({ arrangement: { ...FIRST_ARRANGEMENT, menuWidth } });

it("makes the column wider as it is dragged, and keeps it once let go", () => {
  const menu = edge();
  expect(menu.getAttribute("aria-valuenow")).toBe("300");
  expect(menu.getAttribute("aria-valuemin")).toBe("180");
  expect(menu.getAttribute("aria-valuemax")).toBe("480");
  fireEvent.pointerDown(menu, { button: 0, clientX: 300 });
  expect(menu.className).toBe("column-edge dragging");
  fireEvent.pointerMove(menu, { clientX: 340 });
  expect(chosen()).toBe("340px");
  // Not beyond its limits, and kept only at the end.
  fireEvent.pointerMove(menu, { clientX: 2000 });
  expect(chosen()).toBe("480px");
  expect(update).not.toHaveBeenCalled();
  fireEvent.pointerUp(menu, { clientX: 360 });
  expect(update).toHaveBeenCalledExactlyOnceWith(kept(360));
  expect(menu.className).toBe("column-edge");
  // Let go: the pointer passes over it.
  fireEvent.pointerMove(menu, { clientX: 500 });
  expect(chosen()).toBe("360px");
});

it("goes the other way at the right, and never keeps more than the window shows", () => {
  const menu = edge("right");
  fireEvent.pointerDown(menu, { button: 0, clientX: 900 });
  fireEvent.pointerMove(menu, { clientX: 860 });
  expect(chosen()).toBe("340px");
  // A narrow window: the page keeps its room.
  drawn = 320;
  fireEvent.pointerUp(menu, { clientX: 760 });
  expect(update).toHaveBeenCalledExactlyOnceWith(kept(320));
});

it("does nothing for a click, another button, or a drag Windows takes back", () => {
  appearance = { ...DEFAULT_APPEARANCE, ...kept(250) };
  const menu = edge();
  fireEvent.pointerDown(menu, { button: 2, clientX: 300 });
  expect(menu.className).toBe("column-edge");
  fireEvent.pointerDown(menu, { button: 0, clientX: 300 });
  fireEvent.pointerMove(menu, { clientX: 300 });
  fireEvent.pointerUp(menu, { clientX: 300 });
  expect(chosen()).toBe("");
  fireEvent.pointerDown(menu, { button: 0, clientX: 300 });
  fireEvent.pointerMove(menu, { clientX: 340 });
  expect(chosen()).toBe("290px");
  fireEvent.pointerCancel(menu);
  expect(chosen()).toBe("250px");
  fireEvent.pointerUp(menu, { clientX: 340 });
  expect(update).not.toHaveBeenCalled();
});

it("moves with the arrows, to its limits with Début and Fin", () => {
  const menu = edge();
  const press = (key: string, held: object = {}) => {
    update.mockReset();
    // False once the page took the key: the player's ← and → do nothing.
    const left = fireEvent.keyDown(menu, { key, ...held });
    return { left, width: update.mock.calls[0]?.[0].arrangement?.menuWidth };
  };
  expect(press("ArrowRight")).toEqual({ left: false, width: 316 });
  expect(press("ArrowLeft")).toEqual({ left: false, width: 284 });
  expect(press("Home")).toEqual({ left: false, width: 180 });
  expect(press("End")).toEqual({ left: false, width: 480 });
  // Alt+← goes back in the history; the other keys are the player's.
  expect(press("ArrowLeft", { altKey: true })).toEqual({ left: true, width: undefined });
  expect(press("x")).toEqual({ left: true, width: undefined });
  cleanup();
  const right = edge("right");
  update.mockReset();
  fireEvent.keyDown(right, { key: "ArrowLeft" });
  expect(update).toHaveBeenCalledExactlyOnceWith(kept(316));
});

it("gives its first width back on a double click, and says the width shown", () => {
  appearance = { ...DEFAULT_APPEARANCE, ...kept(420) };
  const menu = edge();
  expect(menu.getAttribute("aria-valuetext")).toBe("420 pixels");
  // The window made narrower since.
  drawn = 240;
  fireEvent.focus(menu);
  expect(menu.getAttribute("aria-valuetext")).toBe("240 pixels");
  fireEvent.doubleClick(menu);
  expect(update).toHaveBeenCalledExactlyOnceWith(kept(null));
});
