// @vitest-environment jsdom
// The settings of the player as a page holds them (KAN-63, KAN-92), and the
// countdown's clock.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useNow, usePlayerSetting } from "./usePlayerSetting";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const same = (a: number, b: number) => a === b;

describe("a setting of the player", () => {
  it("shows a change at once, sends it once still, and the player's word after", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const hook = renderHook(({ said }) => usePlayerSetting(said, send, same), {
      initialProps: { said: undefined as number | undefined },
    });
    expect(hook.result.current[0]).toBeUndefined();
    hook.rerender({ said: 2 });
    expect(hook.result.current[0]).toBe(2);

    act(() => {
      hook.result.current[1](3);
    });
    act(() => {
      hook.result.current[1](4);
    });
    expect(hook.result.current[0]).toBe(4);
    expect(send).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(4);
    // Said back, then changed elsewhere: the player's word.
    hook.rerender({ said: 4 });
    hook.rerender({ said: 6 });
    expect(hook.result.current[0]).toBe(6);
  });

  it("sends what was not sent yet when the page closes", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const hook = renderHook(() => usePlayerSetting<number>(1, send, same));
    act(() => {
      hook.result.current[1](5);
    });
    hook.unmount();
    expect(send).toHaveBeenCalledExactlyOnceWith(5);
    vi.advanceTimersByTime(1_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("the countdown's clock", () => {
  it("ticks every second while asked, and stops", () => {
    vi.useFakeTimers({ now: 10_000 });
    const hook = renderHook(({ ticking }) => useNow(ticking), {
      initialProps: { ticking: true },
    });
    expect(hook.result.current).toBe(10_000);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(hook.result.current).toBe(12_000);
    hook.rerender({ ticking: false });
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(hook.result.current).toBe(12_000);
  });
});
