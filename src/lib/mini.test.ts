// @vitest-environment jsdom
// The mini player's pin (KAN-78), kept in the browser's storage: pinned
// unless unpinned, and still pinned when the storage refuses; and its heart
// before there is a track to set.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { onTop, pin, useFavorite } from "./mini";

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

describe("The mini player's heart", () => {
  it("does nothing without a track, nor before the track's favourite is read", async () => {
    const { renderHook, act } = await import("@testing-library/react");
    const asked: string[] = [];
    mockIPC(
      (cmd) => {
        asked.push(cmd);
        // Never answered: not read yet.
        return cmd === "track_favorite" ? new Promise(() => undefined) : null;
      },
      { shouldMockEvents: true },
    );
    const none = renderHook(() => useFavorite(null));
    act(() => {
      none.result.current.toggle();
    });
    expect(none.result.current.favorite).toBeNull();
    const unread = renderHook(() => useFavorite(5));
    act(() => {
      unread.result.current.toggle();
    });
    expect(unread.result.current.favorite).toBeNull();
    expect(asked).not.toContain("tracks_mark");
    none.unmount();
    unread.unmount();
  });
});
