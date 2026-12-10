// @vitest-environment jsdom
// Answers of the Rust side that come in another order than asked (KAN-89):
// an older read answered after a newer one, or after a change, is left; a
// heart set while the list is read is set again on the list that comes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ReactNode } from "react";
import { handleMockCommand } from "../dev/mockBackend";
import { createMockLibraries, type MockLibraries } from "../dev/mockLibraries";

let libraries: MockLibraries | undefined;

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  libraries?.dispose();
  // The listeners stop once unmounted, before the mocks go.
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

/**
 * The fake backend, where the commands of `held` wait to be let go: each
 * answer is made when it is asked, as the Rust side reads, and `change`
 * marks it with the number of its call.
 */
function backend(held: string[], change: (cmd: string, answer: unknown, n: number) => unknown) {
  libraries = createMockLibraries({ stepMs: 5, trackScale: 0.002 });
  const mock = libraries;
  const waiting = new Map<string, (() => void)[]>();
  const counts = new Map<string, number>();
  mockIPC(
    (cmd, args) => {
      const answer = handleMockCommand(cmd, args, { libraries: mock });
      if (!held.includes(cmd)) return answer;
      const n = (counts.get(cmd) ?? 0) + 1;
      counts.set(cmd, n);
      return new Promise((resolve) => {
        const list = waiting.get(cmd) ?? [];
        list.push(() => {
          void Promise.resolve(answer).then((a) => {
            resolve(change(cmd, a, n));
          });
        });
        waiting.set(cmd, list);
      });
    },
    { shouldMockEvents: true },
  );
  return {
    /** Lets the call `n` (from 1) of `cmd` answer. */
    async answer(cmd: string, n: number) {
      await vi.waitFor(() => {
        expect(waiting.get(cmd)?.length ?? 0).toBeGreaterThanOrEqual(n);
      });
      (waiting.get(cmd) as (() => void)[])[n - 1]();
    },
  };
}

async function withTracks() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { TracksProvider } = await import("../components/TracksProvider");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TracksProvider>{children}</TracksProvider>
  );
  return { ...rtl, wrapper };
}

describe("answers in another order (KAN-89)", () => {
  it("leaves a read of the playlists answered after a change", async () => {
    const db = backend(["playlists_get"], (_, answer, n) => ({
      ...(answer as object),
      // The first read lists none: it would undo the change on screen.
      playlists: n === 1 ? [] : (answer as { playlists: unknown[] }).playlists,
    }));
    vi.resetModules();
    const { renderHook, act, waitFor } = await import("@testing-library/react");
    const { usePlaylistsState } = await import("./usePlaylists");
    const hook = renderHook(() => usePlaylistsState());
    await act(async () => {
      await hook.result.current.edit({ kind: "create", name: "Nuit", folder: null, tracks: [] });
    });
    const names = () => hook.result.current.playlists?.playlists.map((p) => p.name) ?? [];
    expect(names()).toContain("Nuit");
    await db.answer("playlists_get", 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(names()).toContain("Nuit");
    // A read asked after the change is taken.
    let read: Promise<void> = Promise.resolve();
    act(() => {
      read = hook.result.current.refresh();
    });
    await db.answer("playlists_get", 2);
    await act(async () => {
      await read;
    });
    await waitFor(() => {
      expect(names()).toContain("Nuit");
    });
  });

  it("sets again a heart set while the list is read", async () => {
    const db = backend(["tracks_list"], (_, answer) => answer);
    const { renderHook, act, waitFor, wrapper } = await withTracks();
    const { useTracks } = await import("./useTracks");
    const hook = renderHook(() => useTracks(), { wrapper });
    await db.answer("tracks_list", 1);
    await waitFor(() => {
      expect(hook.result.current.tracks?.length).toBeGreaterThan(0);
    });
    const first = (hook.result.current.tracks ?? [])[0];
    const id = first.id;
    const favorite = !first.favorite;
    // A read under way, made before the heart.
    let read: Promise<void> = Promise.resolve();
    act(() => {
      read = hook.result.current.refresh();
    });
    act(() => {
      hook.result.current.mark([id], { favorite });
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await db.answer("tracks_list", 2);
    await act(async () => {
      await read;
    });
    const found = () => hook.result.current.tracks?.find((t) => t.id === id);
    expect(found()?.favorite).toBe(favorite);
    // A read asked after the heart was kept lists it as it is.
    act(() => {
      read = hook.result.current.refresh();
    });
    await db.answer("tracks_list", 3);
    await act(async () => {
      await read;
    });
    await waitFor(() => {
      expect(found()?.favorite).toBe(favorite);
    });
  });

  it("leaves the health details and the duplicates of an older list", async () => {
    const db = backend(["tracks_list", "health_details", "duplicates_find"], (cmd, answer, n) => {
      if (cmd === "health_details")
        return { ...(answer as object), template: `modèle ${String(n)}` };
      if (cmd === "duplicates_find") return { ...(answer as object), unprinted: n };
      return answer;
    });
    const { renderHook, act, waitFor, wrapper } = await withTracks();
    const { useHealth } = await import("./useHealth");
    const { useDuplicates } = await import("./useDuplicates");
    const hook = renderHook(() => ({ health: useHealth(), duplicates: useDuplicates() }), {
      wrapper,
    });
    await db.answer("tracks_list", 1);
    // The list read again before the first answers came.
    let read: Promise<void> = Promise.resolve();
    await waitFor(() => {
      expect(hook.result.current.health.tracks).not.toBeNull();
    });
    act(() => {
      read = hook.result.current.health.refresh();
    });
    await db.answer("tracks_list", 2);
    await act(async () => {
      await read;
    });
    // The newer answers first, then the older ones.
    await db.answer("health_details", 2);
    await db.answer("duplicates_find", 2);
    await db.answer("health_details", 1);
    await db.answer("duplicates_find", 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitFor(() => {
      expect(hook.result.current.health.template).toBe("modèle 2");
      expect(hook.result.current.duplicates.unprinted).toBe(2);
    });
  });
});
