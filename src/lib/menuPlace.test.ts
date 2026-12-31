// Where a menu opened at the mouse goes (KAN-136): at the pointer, turned
// away from the edges it would cross, never out of the window.
import { describe, expect, it } from "vitest";
import { EDGE, placeBeside, placeMenu } from "./menuPlace";

const VIEW = { width: 1024, height: 768 };
const MENU = { width: 240, height: 500 };
/** The room inside the window, `EDGE` kept at each side. */
const MAX = { maxWidth: 1024 - 2 * EDGE, maxHeight: 768 - 2 * EDGE };

describe("a menu opened at the pointer", () => {
  it("has its top left corner there when the room allows", () => {
    expect(placeMenu(100, 100, MENU, VIEW)).toEqual({ left: 100, top: 100, ...MAX });
    // Just the room, the margin kept: still there.
    expect(placeMenu(1024 - EDGE - 240, 768 - EDGE - 500, MENU, VIEW)).toEqual({
      left: 776,
      top: 260,
      ...MAX,
    });
  });

  it("opens upwards low in the window, its bottom at the pointer", () => {
    expect(placeMenu(100, 700, MENU, VIEW)).toEqual({ left: 100, top: 200, ...MAX });
  });

  it("opens to the left near the right edge, its right side at the pointer", () => {
    expect(placeMenu(1000, 100, MENU, VIEW)).toEqual({ left: 760, top: 100, ...MAX });
    // In the corner: both.
    expect(placeMenu(1000, 700, MENU, VIEW)).toEqual({ left: 760, top: 200, ...MAX });
  });

  it("lies against the window's edge when neither side has the room", () => {
    const tall = { width: 240, height: 600 };
    // 400 + 600 goes past the bottom, 400 − 600 past the top.
    expect(placeMenu(100, 400, tall, VIEW).top).toBe(768 - EDGE - 600);
    const wide = { width: 600, height: 100 };
    expect(placeMenu(500, 100, wide, VIEW).left).toBe(1024 - EDGE - 600);
  });

  it("is never taller nor wider than the window: it scrolls", () => {
    const huge = { width: 2000, height: 2000 };
    expect(placeMenu(300, 300, huge, VIEW)).toEqual({ left: EDGE, top: EDGE, ...MAX });
  });

  it("stays in the window opened from a point out of it", () => {
    // From the keyboard, on a row under the window's bottom: above its edge.
    expect(placeMenu(-50, 900, MENU, VIEW)).toEqual({ left: 0, top: 268, ...MAX });
  });

  it("has no room at all in a window narrower than its margins", () => {
    expect(placeMenu(5, 5, MENU, { width: 10, height: 10 })).toEqual({
      left: EDGE,
      top: EDGE,
      maxWidth: 0,
      maxHeight: 0,
    });
  });
});

describe("a sub-menu", () => {
  const SUB = { width: 200, height: 300 };

  it("opens on the right of its entry, at its height", () => {
    const entry = { left: 100, right: 340, top: 200 };
    expect(placeBeside(entry, SUB, VIEW)).toEqual({ left: 340, top: 200, ...MAX });
  });

  it("opens on its left when the right has no room", () => {
    const entry = { left: 700, right: 940, top: 200 };
    expect(placeBeside(entry, SUB, VIEW).left).toBe(500);
    // Nor has the left: over its menu, against the window's edge.
    const wide = { left: 100, right: 940, top: 200 };
    expect(placeBeside(wide, SUB, VIEW).left).toBe(1024 - EDGE - 200);
  });

  it("rises to stay in the window, and never leaves it", () => {
    const low = { left: 100, right: 340, top: 700 };
    expect(placeBeside(low, SUB, VIEW).top).toBe(768 - EDGE - 300);
    expect(placeBeside(low, { width: 2000, height: 2000 }, VIEW)).toEqual({
      left: EDGE,
      top: EDGE,
      ...MAX,
    });
    expect(placeBeside(low, SUB, { width: 10, height: 10 })).toMatchObject({
      maxWidth: 0,
      maxHeight: 0,
    });
  });
});
