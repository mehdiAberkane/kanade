// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

/** A fresh module: its covers kept and its queue start empty. */
async function fresh() {
  vi.resetModules();
  return import("./covers");
}

const JPEG = () => new Uint8Array([0xff, 0xd8, 0xff]);
let made: string[];
let released: string[];

beforeEach(() => {
  made = [];
  released = [];
  // jsdom has no object URLs.
  URL.createObjectURL = () => {
    const url = `blob:${made.length + 1}`;
    made.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    released.push(url);
  };
});

afterEach(() => {
  clearMocks();
});

describe("toBlob", () => {
  it("takes JPEG from the Rust side, SVG from the fake backend, nothing when empty", async () => {
    const { toBlob } = await fresh();
    expect(toBlob(JPEG())?.type).toBe("image/jpeg");
    expect(toBlob(new TextEncoder().encode("<svg/>"))?.type).toBe("image/svg+xml");
    expect(toBlob([0xff, 0xd8])?.size).toBe(2);
    expect(toBlob(new ArrayBuffer(3))?.size).toBe(3);
    expect(toBlob(new Uint8Array(0))).toBeNull();
  });
});

describe("loadCover", () => {
  it("asks once per cover and version, then keeps it", async () => {
    const asked: unknown[] = [];
    mockIPC((cmd, args) => {
      asked.push({ cmd, args });
      return JPEG();
    });
    const { loadCover } = await fresh();
    const [a, b] = await Promise.all([loadCover(7, 1, "small"), loadCover(7, 1, "small")]);
    expect(a).toBe("blob:1");
    expect(b).toBe("blob:1");
    expect(await loadCover(7, 1, "small")).toBe("blob:1");
    expect(asked).toEqual([{ cmd: "track_cover", args: { id: 7, size: "small" } }]);
    // Another size, or the file changed since: asked again.
    await loadCover(7, 1, "large");
    await loadCover(7, 2, "small");
    expect(asked).toHaveLength(3);
  });

  it("gives null for a track without cover, or when the Rust side fails", async () => {
    mockIPC((_, args) => {
      const id = (args as { id: number }).id;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return id === 1 ? new Uint8Array(0) : Promise.reject({ code: "track_not_found" });
    });
    const { loadCover } = await fresh();
    expect(await loadCover(1, 0, "small")).toBeNull();
    expect(await loadCover(2, 0, "small")).toBeNull();
    // Kept too: not asked again.
    expect(await loadCover(1, 0, "small")).toBeNull();
    expect(made).toEqual([]);
  });

  it("asks six covers at a time", async () => {
    const answers: (() => void)[] = [];
    mockIPC(
      () =>
        new Promise((resolve) => {
          answers.push(() => {
            resolve(JPEG());
          });
        }),
    );
    const { loadCover } = await fresh();
    const all = Promise.all(Array.from({ length: 8 }, (_, i) => loadCover(i, 0, "small")));
    await vi.waitFor(() => {
      expect(answers).toHaveLength(6);
    });
    answers[0]();
    await vi.waitFor(() => {
      expect(answers).toHaveLength(7);
    });
    for (const answer of answers.slice(1)) answer();
    await vi.waitFor(() => {
      expect(answers).toHaveLength(8);
    });
    answers[7]();
    expect(await all).toHaveLength(8);
    expect(made).toHaveLength(8);
  });

  it("gives way to the cover unused the longest (KAN-86)", async () => {
    mockIPC(() => JPEG());
    const { loadCover } = await fresh();
    for (let id = 0; id < 1000; id++) await loadCover(id, 0, "small");
    // The first, asked again (the player's), is kept; the second goes.
    await loadCover(0, 0, "small");
    await loadCover(1000, 0, "small");
    expect(released).toEqual(["blob:2"]);
    await loadCover(0, 0, "small");
    expect(made).toHaveLength(1001);
  });

  it("keeps the last 1,000 covers and releases the older ones", async () => {
    mockIPC((_, args) => ((args as { id: number }).id === 2000 ? new Uint8Array(0) : JPEG()));
    const { loadCover } = await fresh();
    // The oldest has no cover: nothing to release for it.
    await loadCover(2000, 0, "small");
    for (let id = 0; id < 1001; id++) await loadCover(id, 0, "small");
    expect(released).toEqual(["blob:1"]);
    // The first is asked again; the second is still kept.
    await loadCover(1, 0, "small");
    expect(made).toHaveLength(1001);
    await loadCover(0, 0, "small");
    expect(made).toHaveLength(1002);
  });
});

describe("useCover", () => {
  // A fast scroll goes past tiles before their turn comes (KAN-159).
  it("leaves the covers nobody waits for any more, for those on screen", async () => {
    const asked: number[] = [];
    const answers: (() => void)[] = [];
    mockIPC((_, args) => {
      asked.push((args as { id: number }).id);
      return new Promise((resolve) => {
        answers.push(() => {
          resolve(JPEG());
        });
      });
    });
    const covers = await fresh();
    const { act, renderHook, waitFor } = await import("@testing-library/react");
    const tile = (id: number) =>
      renderHook((props: { id: number }) => covers.useCover(props.id, 0, "small"), {
        initialProps: { id },
      });
    // Six are being read, four wait; two tiles show the same album.
    for (let id = 0; id < 6; id++) tile(id);
    const [gone, twice, again, back] = [6, 7, 7, 8].map(tile);
    const kept = covers.loadCover(9, 0, "small");
    gone.unmount();
    twice.unmount();
    back.unmount();
    // The last comes back on screen before its turn: still in the queue.
    const shown = tile(8);
    for (let i = 0; i < 9; i++) {
      await waitFor(() => {
        expect(answers.length).toBeGreaterThan(i);
      });
      act(answers[i]);
    }
    await waitFor(() => {
      expect(shown.result.current).toMatch(/^blob:/);
    });
    expect(again.result.current).toMatch(/^blob:/);
    expect(await kept).toMatch(/^blob:/);
    expect(asked).toEqual([0, 1, 2, 3, 4, 5, 7, 8, 9]);

    // The one left is read when it is on screen again, with a turn of its own.
    const late = tile(6);
    await waitFor(() => {
      expect(answers).toHaveLength(10);
    });
    act(answers[9]);
    await waitFor(() => {
      expect(late.result.current).toMatch(/^blob:/);
    });
  });

  it("frees its turn when all those waiting are gone", async () => {
    const answers: (() => void)[] = [];
    mockIPC(
      () =>
        new Promise((resolve) => {
          answers.push(() => {
            resolve(JPEG());
          });
        }),
    );
    const covers = await fresh();
    const { act, renderHook, waitFor } = await import("@testing-library/react");
    const first = Array.from({ length: 6 }, (_, id) => covers.loadCover(id, 0, "small"));
    const gone = [6, 7].map((id) => renderHook(() => covers.useCover(id, 0, "small")));
    for (const tile of gone) tile.unmount();
    await waitFor(() => {
      expect(answers).toHaveLength(6);
    });
    for (const answer of answers.slice()) act(answer);
    expect(await Promise.all(first)).toHaveLength(6);
    // Six at a time again, none lost to those that left.
    const next = Array.from({ length: 6 }, (_, i) => covers.loadCover(20 + i, 0, "small"));
    await waitFor(() => {
      expect(answers).toHaveLength(12);
    });
    for (const answer of answers.slice(6)) act(answer);
    expect(await Promise.all(next)).toHaveLength(6);
  });

  it("says loading, then the cover; a cover already kept comes at once", async () => {
    mockIPC(() => JPEG());
    const covers = await fresh();
    const { renderHook, waitFor } = await import("@testing-library/react");
    await covers.loadCover(2, 0, "small");
    const hook = renderHook(({ id }) => covers.useCover(id, 0, "small"), {
      initialProps: { id: 1 },
    });
    expect(hook.result.current).toBeUndefined();
    await waitFor(() => {
      expect(hook.result.current).toBe("blob:2");
    });
    // Another track whose cover is kept: no waiting.
    hook.rerender({ id: 2 });
    expect(hook.result.current).toBe("blob:1");
    // Gone before its answer: nothing is set any more.
    hook.rerender({ id: 3 });
    hook.unmount();
  });

  it("asks a cover without a version again once covers are written (KAN-89)", async () => {
    let answer: (() => void) | null = null;
    let slow = false;
    mockIPC(() =>
      slow
        ? new Promise((resolve) => {
            answer = () => {
              resolve(JPEG());
            };
          })
        : JPEG(),
    );
    const covers = await fresh();
    const { act, renderHook, waitFor } = await import("@testing-library/react");
    // The player's cover, and an album's tile with the file's date.
    const player = renderHook(() => covers.useCover(1, 0, "small"));
    const tile = renderHook(() => covers.useCover(1, 5, "small"));
    await waitFor(() => {
      expect(player.result.current).toBe("blob:1");
      expect(tile.result.current).toBe("blob:2");
    });

    // A new cover written: the old one stays shown until the new one comes.
    slow = true;
    act(() => {
      covers.forgetCovers();
    });
    expect(released).toEqual(["blob:1"]);
    expect(player.result.current).toBe("blob:1");
    await vi.waitFor(() => {
      expect(answer).not.toBeNull();
    });
    act(() => {
      answer?.();
    });
    await waitFor(() => {
      expect(player.result.current).toBe("blob:3");
    });
    // The tile follows its file's date instead: not asked again.
    expect(tile.result.current).toBe("blob:2");
    expect(made).toHaveLength(3);
    // Written again, the new cover asked elsewhere first: shown at once.
    slow = false;
    await act(async () => {
      covers.forgetCovers();
      await covers.loadCover(1, 0, "small");
    });
    expect(player.result.current).toBe("blob:4");
    player.unmount();
    tile.unmount();
  });

  it("keeps no cover that answers after covers were written", async () => {
    const answers: (() => void)[] = [];
    mockIPC(
      () =>
        new Promise((resolve) => {
          answers.push(() => {
            resolve(JPEG());
          });
        }),
    );
    const covers = await fresh();
    const before = covers.loadCover(1, 0, "large");
    await vi.waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    covers.forgetCovers();
    // Asked again: a new read, not the one under way.
    const after = covers.loadCover(1, 0, "large");
    await vi.waitFor(() => {
      expect(answers).toHaveLength(2);
    });
    answers[0]();
    expect(await before).toBe("blob:1");
    answers[1]();
    expect(await after).toBe("blob:2");
    // The old one was not kept: the new one is.
    expect(await covers.loadCover(1, 0, "large")).toBe("blob:2");
    expect(made).toHaveLength(2);
  });

  it("forgets a track without cover too, with nothing to release", async () => {
    mockIPC(() => new Uint8Array(0));
    const covers = await fresh();
    expect(await covers.loadCover(9, 0, "small")).toBeNull();
    covers.forgetCovers();
    expect(released).toEqual([]);
  });

  it("forgets the covers without a version when the libraries change", async () => {
    mockIPC(() => JPEG(), { shouldMockEvents: true });
    const covers = await fresh();
    const { renderHook } = await import("@testing-library/react");
    const { emit } = await import("@tauri-apps/api/event");
    const { LIBRARY_EVENTS } = await import("./libraries");
    await covers.loadCover(1, 0, "small");
    const hook = renderHook(() => {
      covers.useCoversFollowLibraries();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await emit(LIBRARY_EVENTS.changed);
    await vi.waitFor(() => {
      expect(released).toEqual(["blob:1"]);
    });
    hook.unmount();
  });
});
