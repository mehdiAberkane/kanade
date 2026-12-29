// @vitest-environment jsdom
// The heart of the track playing (KAN-162), whatever shows it: before its
// favourite is read, from one track to the next, set from elsewhere, and
// answers that come late.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { useFavorite } from "./favorite";
import { LIBRARY_EVENTS } from "./libraries";
import { TRACKS_MARKED, type Marked } from "./marks";

interface Waiting {
  id: number;
  answer: (on: boolean) => void;
  refuse: () => void;
}

/** The Rust side, answering when told to. */
function backend() {
  const reads: Waiting[] = [];
  const marks: { sent: unknown; refuse: () => void }[] = [];
  mockIPC(
    (cmd, args) => {
      if (cmd === "track_favorite") {
        const { id } = args as { id: number };
        return new Promise<boolean>((answer, reject) => {
          reads.push({
            id,
            answer,
            refuse: () => {
              reject(new Error("fermée"));
            },
          });
        });
      }
      if (cmd === "tracks_mark") {
        return new Promise((_, reject) => {
          marks.push({
            sent: args,
            refuse: () => {
              reject(new Error("fermée"));
            },
          });
        });
      }
      return null;
    },
    { shouldMockEvents: true },
  );
  return { reads, marks };
}

const heartOf = (id: number | null) =>
  renderHook((props: { id: number | null }) => useFavorite(props.id), { initialProps: { id } });

/** Done, and what it brings shown. */
const settle = (what: () => void) =>
  act(async () => {
    what();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const marked = (change: Marked) => act(() => emit<Marked>(TRACKS_MARKED, change));

afterEach(async () => {
  cleanup();
  // What it listened to is let go of just after.
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("The heart of the track playing", () => {
  it("does nothing without a track, in passing, nor before its favourite is read", async () => {
    const { reads, marks } = backend();
    for (const id of [null, -3, 5]) {
      const heart = heartOf(id);
      act(() => {
        heart.result.current.toggle();
      });
      expect(heart.result.current.favorite).toBeNull();
    }
    await waitFor(() => {
      expect(reads.map((read) => read.id)).toEqual([5]);
    });
    expect(marks).toHaveLength(0);
  });

  it("keeps the last track's until the next one's is read, without setting it", async () => {
    const { reads, marks } = backend();
    const heart = heartOf(1);
    await settle(() => {
      reads[0].answer(true);
    });
    expect(heart.result.current.favorite).toBe(true);
    heart.rerender({ id: 2 });
    expect(heart.result.current.favorite).toBe(true);
    act(() => {
      heart.result.current.toggle();
    });
    expect(marks).toHaveLength(0);
    await settle(() => {
      reads[1].answer(false);
    });
    expect(heart.result.current.favorite).toBe(false);
    act(() => {
      heart.result.current.toggle();
    });
    expect(marks.map((mark) => mark.sent)).toEqual([{ ids: [2], favorite: true, rating: null }]);
    // One read in passing next: nothing to show, whatever came before.
    heart.rerender({ id: -1 });
    expect(heart.result.current.favorite).toBeNull();
  });

  it("leaves an answer older than what was set since", async () => {
    const { reads } = backend();
    const heart = heartOf(1);
    await waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    await marked({ ids: [1], favorite: true, rating: null });
    expect(heart.result.current.favorite).toBe(true);
    await settle(() => {
      reads[0].answer(false);
    });
    expect(heart.result.current.favorite).toBe(true);
  });

  it("reads it again once the libraries changed: an import may have set it", async () => {
    const { reads } = backend();
    const heart = heartOf(1);
    await settle(() => {
      reads[0].answer(false);
    });
    await act(() => emit(LIBRARY_EVENTS.changed));
    expect(heart.result.current.favorite).toBe(false);
    await settle(() => {
      reads[1].answer(true);
    });
    expect(heart.result.current.favorite).toBe(true);
    // The database gone: no heart; one that comes late changes nothing.
    await act(() => emit(LIBRARY_EVENTS.changed));
    await act(() => emit(LIBRARY_EVENTS.changed));
    await settle(() => {
      reads[2].refuse();
    });
    expect(heart.result.current.favorite).toBe(true);
    await settle(() => {
      reads[3].refuse();
    });
    expect(heart.result.current.favorite).toBeNull();
  });

  it("goes back when refused, unless another track plays by then", async () => {
    const { reads, marks } = backend();
    const heart = heartOf(1);
    await settle(() => {
      reads[0].answer(false);
    });
    act(() => {
      heart.result.current.toggle();
    });
    expect(heart.result.current.favorite).toBe(true);
    await settle(() => {
      marks[0].refuse();
    });
    expect(heart.result.current.favorite).toBe(false);

    act(() => {
      heart.result.current.toggle();
    });
    heart.rerender({ id: 2 });
    await settle(() => {
      reads[1].answer(true);
    });
    await settle(() => {
      marks[1].refuse();
    });
    expect(heart.result.current.favorite).toBe(true);
  });
});
