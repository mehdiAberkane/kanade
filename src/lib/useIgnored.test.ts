// @vitest-environment jsdom
// The reports ignored and the groups set aside (KAN-89): every change shows
// at once, the writes go one after the other, a write refused undoes its
// own change only, and a change made before the list is read keeps the
// keys already ignored.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";

afterEach(() => {
  clearMocks();
});

/** A database answered by hand: each call waits until `answer` lets it go. */
function database(kept: string[]) {
  const waiting: { cmd: string; args: InvokeArgs | undefined; go: (fail?: boolean) => void }[] = [];
  let held = [...kept];
  mockIPC(
    (cmd, args) =>
      new Promise((resolve, reject) => {
        waiting.push({
          cmd,
          args,
          go: (fail = false) => {
            if (fail) {
              reject(new Error("plein"));
              return;
            }
            if (cmd === "health_ignored_set") {
              held = (args as { ignored: string[] }).ignored;
              resolve(null);
            } else resolve(held);
          },
        });
      }),
  );
  return {
    waiting,
    held: () => held,
    /** Lets the oldest call waiting go. */
    async next(fail = false) {
      await vi.waitFor(() => {
        expect(waiting.length).toBeGreaterThan(0);
      });
      const call = waiting.shift();
      call?.go(fail);
      return call;
    },
  };
}

async function hook() {
  const { useIgnored } = await import("./useIgnored");
  const { renderHook, act } = await import("@testing-library/react");
  const failures: (string | null)[] = [];
  const setFailure = (failure: string | null) => {
    failures.push(failure);
  };
  const rendered = renderHook(() => useIgnored(setFailure));
  return { rendered, act, failures };
}

const shown = (set: Set<string>) => [...set].sort();

describe("useIgnored", () => {
  it("writes two quick changes one after the other, the second with the first", async () => {
    const db = database(["a"]);
    const { rendered, act } = await hook();
    await db.next();
    await vi.waitFor(() => {
      expect(shown(rendered.result.current.ignored)).toEqual(["a"]);
    });
    let done: Promise<void>[] = [];
    act(() => {
      done = [rendered.result.current.toggle("b"), rendered.result.current.toggle("a")];
    });
    // Both shown at once.
    expect(shown(rendered.result.current.ignored)).toEqual(["b"]);
    const first = await db.next();
    expect(first?.args).toEqual({ ignored: ["a", "b"] });
    // The second waits for the first.
    expect(db.waiting).toHaveLength(0);
    const second = await db.next();
    expect(second?.args).toEqual({ ignored: ["b"] });
    await act(async () => {
      await Promise.all(done);
    });
    expect(db.held()).toEqual(["b"]);
    expect(shown(rendered.result.current.ignored)).toEqual(["b"]);
  });

  it("undoes only the change whose write is refused", async () => {
    const db = database([]);
    const { rendered, act, failures } = await hook();
    await db.next();
    let done: Promise<void>[] = [];
    act(() => {
      done = [rendered.result.current.toggle("a"), rendered.result.current.toggle("b")];
    });
    await db.next(true);
    const second = await db.next();
    // The second is written without the first, refused.
    expect(second?.args).toEqual({ ignored: ["b"] });
    await act(async () => {
      await Promise.all(done);
    });
    expect(shown(rendered.result.current.ignored)).toEqual(["b"]);
    expect(failures[failures.length - 1]).toEqual(expect.any(String));
  });

  it("keeps the keys already ignored when a change comes before the read", async () => {
    const db = database(["a"]);
    const { rendered, act } = await hook();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = rendered.result.current.toggle("b");
    });
    expect(shown(rendered.result.current.ignored)).toEqual(["b"]);
    // The read first, then the write, with both.
    expect((await db.next())?.cmd).toBe("health_ignored_get");
    expect((await db.next())?.args).toEqual({ ignored: ["a", "b"] });
    await act(async () => {
      await done;
    });
    expect(shown(rendered.result.current.ignored)).toEqual(["a", "b"]);
  });
});
