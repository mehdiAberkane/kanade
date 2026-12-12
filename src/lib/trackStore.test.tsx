// @vitest-environment jsdom
// The window's tracks (KAN-86) as the hooks hold them: read when a page
// first shows them, the answer of an older read left, a refused read tried
// again by the next page; and what waits for them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { ReactNode } from "react";
import { mockTracks } from "../dev/mockTracks";
import { LoudnessDialog } from "../components/LoudnessDialog";
import { TracksProvider } from "../components/TracksProvider";
import { TRACKS_MARKED, type Marked } from "./marks";
import { fromRow, type TrackRow } from "./tracks";
import { useDuplicates } from "./useDuplicates";
import { useMarksMemo, useTracks, useTrackStore } from "./useTracks";

const NOW = Date.UTC(2026, 11, 9);
const rows = (library: number) => mockTracks(library, "D:\\Musique", 2, NOW);

/** tracks_list answered by the test, read after read; the rest as `others` say. */
function backend(others: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const reads: { answer: (rows: TrackRow[]) => void; refuse: (error: unknown) => void }[] = [];
  mockIPC(
    (cmd) => {
      calls.push(cmd);
      if (cmd === "tracks_list") {
        return new Promise((answer, refuse) => {
          reads.push({ answer, refuse });
        });
      }
      return others[cmd] ?? null;
    },
    { shouldMockEvents: true },
  );
  return { calls, reads };
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <TracksProvider>{children}</TracksProvider>
);

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the window's tracks", () => {
  it("are read when a page shows them; an older answer is left", async () => {
    const { reads } = backend();
    const { result } = renderHook(() => useTrackStore());
    expect(reads).toHaveLength(0);
    act(() => {
      result.current.show();
    });
    expect(reads).toHaveLength(1);
    // Read again before the first answer: that answer, coming last, is left.
    act(() => {
      void result.current.refresh();
    });
    await act(async () => {
      reads[1].answer(rows(2));
      await Promise.resolve();
    });
    const second = rows(2).map((r) => fromRow(r).title);
    expect(result.current.tracks?.map((t) => t.title)).toEqual(second);
    await act(async () => {
      reads[0].answer(rows(1));
      await Promise.resolve();
    });
    expect(result.current.tracks?.map((t) => t.title)).toEqual(second);
  });

  it("say why they could not be read, and are read again by the next page", async () => {
    const { reads } = backend();
    const { result } = renderHook(() => useTrackStore());
    let stop: () => void = () => undefined;
    act(() => {
      stop = result.current.show();
    });
    act(() => {
      void result.current.refresh();
    });
    // The older read refused: left as well.
    await act(async () => {
      reads[0].refuse({ code: "database", message: "locked" });
      await Promise.resolve();
    });
    expect(result.current.error).toBeNull();
    await act(async () => {
      reads[1].refuse({ code: "database", message: "locked" });
      await Promise.resolve();
    });
    expect(result.current.error).not.toBeNull();
    // A page shown again: read again, at once.
    act(() => {
      stop();
      result.current.show();
    });
    expect(reads).toHaveLength(3);
    await act(async () => {
      reads[2].answer(rows(1));
      await Promise.resolve();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.tracks).toHaveLength(2);
  });

  it("are reached only under their provider; what reads the marks works without", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useTracks())).toThrow("TracksProvider");
    const { result } = renderHook(() => useMarksMemo(() => 7, []));
    expect(result.current).toBe(7);
  });

  it("are waited for by the duplicates, asked once for a heart and all", async () => {
    const { calls, reads } = backend({
      duplicates_find: { groups: [], unprinted: 0 },
      health_ignored_get: [],
    });
    const { result } = renderHook(() => useDuplicates(), { wrapper });
    expect(calls).not.toContain("duplicates_find");
    const list = rows(1);
    await act(async () => {
      reads[0].answer(list);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.groups).toEqual([]);
    });
    await act(() => emit<Marked>(TRACKS_MARKED, { ids: [list[0][0]], favorite: true, rating: 5 }));
    expect(calls.filter((c) => c === "duplicates_find")).toHaveLength(1);
  });

  it("are waited for by « Analyser le volume… »", async () => {
    const { calls, reads } = backend({ loudness_preview: null });
    const [track] = rows(1).map(fromRow);
    render(
      <TracksProvider>
        <LoudnessDialog
          target={{ tracks: [track], title: track.title }}
          run={null}
          titles={new Map()}
          onStart={() => undefined}
          onCancel={() => undefined}
          onClose={() => undefined}
        />
      </TracksProvider>,
    );
    expect(screen.getByText("Préparation de l'aperçu…")).toBeTruthy();
    expect(calls).not.toContain("loudness_preview");
    await act(async () => {
      reads[0].answer(rows(1));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(calls).toContain("loudness_preview");
    });
  });
});
