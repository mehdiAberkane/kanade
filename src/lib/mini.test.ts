// @vitest-environment jsdom
// The mini player's pin (KAN-78), kept in the browser's storage: pinned
// unless unpinned, and still pinned when the storage refuses.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { nextShown, onTop, openMini, pin, turnNext } from "./mini";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  clearMocks();
});

describe("The mini player's pin", () => {
  it("is pinned unless unpinned", async () => {
    const sent: unknown[] = [];
    mockWindows("mini");
    mockIPC((cmd, args) => {
      if (cmd === "plugin:window|set_always_on_top") sent.push((args as { value: boolean }).value);
      return null;
    });
    expect(onTop()).toBe(true);
    await pin(false);
    expect(onTop()).toBe(false);
    await pin(true);
    expect(onTop()).toBe(true);
    expect(sent).toEqual([false, true]);
  });

  it("stays pinned when the storage refuses, and pins the window all the same", async () => {
    const sent: unknown[] = [];
    mockWindows("mini");
    mockIPC((cmd, args) => {
      if (cmd === "plugin:window|set_always_on_top") sent.push((args as { value: boolean }).value);
      return null;
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refused");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(onTop()).toBe(true);
    await pin(false);
    expect(sent).toEqual([false]);
  });
});

describe("What comes next in the mini player (KAN-219)", () => {
  /** Answers as the window does: with room under it, or only over it. */
  function windowWith(above: boolean) {
    const sent: unknown[] = [];
    mockWindows("mini");
    mockIPC((cmd, args) => {
      sent.push([cmd, args]);
      return cmd === "mini_next" ? above : null;
    });
    return sent;
  }

  it("is folded at first, then as it was left, when the window opens too", async () => {
    const sent = windowWith(false);
    expect(nextShown()).toBeNull();
    await openMini();
    expect(await turnNext(null)).toBe("below");
    expect(nextShown()).toBe("below");
    await openMini();
    expect(await turnNext("below")).toBeNull();
    expect(nextShown()).toBeNull();
    expect(sent).toEqual([
      ["mini_open", { onTop: true, next: false }],
      ["mini_next", { show: true, above: false }],
      ["mini_open", { onTop: true, next: true }],
      ["mini_next", { show: false, above: false }],
    ]);
  });

  it("goes over the player when the window says so, and back from there", async () => {
    const sent = windowWith(true);
    expect(await turnNext(null)).toBe("above");
    expect(nextShown()).toBe("above");
    expect(await turnNext("above")).toBeNull();
    expect(sent[1]).toEqual(["mini_next", { show: false, above: true }]);
  });

  it("is folded when the storage refuses, or holds something else", async () => {
    windowWith(false);
    localStorage.setItem("kanade.miniNext", "left");
    expect(nextShown()).toBeNull();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refused");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(nextShown()).toBeNull();
    expect(await turnNext(null)).toBe("below");
  });
});
