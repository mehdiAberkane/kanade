// @vitest-environment jsdom
// The Scène's state (KAN-158) away from App; with it: Stage.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useStage } from "./stage";

afterEach(cleanup);

describe("Where there is no Scène", () => {
  it("it stays closed, and what leaves it for the page goes on at once", () => {
    const { result } = renderHook(useStage);
    result.current.toggle();
    expect(result.current.open).toBe(false);
    const next = vi.fn();
    result.current.leave(next);
    expect(next).toHaveBeenCalledOnce();
    // Nothing to go on with either.
    result.current.leave();
  });
});
