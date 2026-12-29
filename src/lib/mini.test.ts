// @vitest-environment jsdom
// The mini player's pin (KAN-78), kept in the browser's storage: pinned
// unless unpinned, and still pinned when the storage refuses.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { onTop, pin } from "./mini";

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
