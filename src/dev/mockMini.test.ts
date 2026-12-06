// @vitest-environment jsdom
// The fake mini player's window (KAN-78): what it records, and the preview
// going from one window's page to the other's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockMini } from "./mockMini";
import { NOT_MINE } from "./mockLibraries";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createMockMini", () => {
  it("records the mini player opened, pinned and closed", () => {
    const mini = createMockMini();
    expect(mini.handle("mini_open", { onTop: true })).toBeNull();
    expect(mini.window).toEqual({ opened: 1, onTop: true, closed: 0 });
    expect(mini.handle("plugin:window|set_always_on_top", { value: false })).toBeNull();
    expect(mini.handle("plugin:window|start_dragging")).toBeNull();
    expect(mini.handle("plugin:window|close")).toBeNull();
    expect(mini.window).toEqual({ opened: 1, onTop: false, closed: 1 });
    mini.handle("mini_open");
    expect(mini.window.onTop).toBe(false);
    expect(mini.handle("tracks_list")).toBe(NOT_MINE);
  });

  it("goes to the other window's page in the preview, the scenarios kept", () => {
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      search: "?db=restored",
      assign,
    });
    const mini = createMockMini({ pages: true });
    mini.handle("mini_open", { onTop: false });
    mini.handle("plugin:window|close");
    expect(assign.mock.calls).toEqual([["/mini.html?db=restored"], ["/?db=restored"]]);
  });
});
