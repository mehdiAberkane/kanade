// The heart of the track playing: in the player and on the Scène (KAN-162),
// and in the mini player (KAN-78). The same favourite as in the lists, set
// from any of them: the Rust side tells both windows (TRACKS_MARKED).
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LIBRARY_EVENTS } from "./libraries";
import { markArgs, markGesture, TRACKS_MARKED, type MarkChange, type Marked } from "./marks";
import { did } from "./undo";
import { useTauriEvents } from "./useLibraries";

/** F (KAN-182), said to the heart of the track playing: the first one there takes it. */
const FAVORITE_KEY = "kanade:favorite";

export function askFavorite() {
  window.dispatchEvent(new Event(FAVORITE_KEY, { cancelable: true }));
}

const setMark = (ids: number[], change: MarkChange) => invoke("tracks_mark", markArgs(ids, change));

/**
 * Whether track `id` is a favourite, and its heart to set it; null for no
 * track, for one read in passing (KAN-74: no favourite), and without a
 * database. The last track's is given until this one's is read: the heart
 * does not go off and on again at each track, nor lose the keyboard. Its
 * `title` is for what undoes it (KAN-215).
 */
export function useFavorite(id: number | null, title = "") {
  const [favorite, setFavorite] = useState<{ id: number; on: boolean | null } | null>(null);
  const marked = id !== null && id >= 0;
  /** Counts what was read or set: an answer asked for before is left. */
  const asked = useRef(0);

  const read = useCallback(() => {
    if (id === null || !marked) return;
    asked.current += 1;
    const mine = asked.current;
    invoke<boolean>("track_favorite", { id }).then(
      (on) => {
        if (asked.current === mine) setFavorite({ id, on });
      },
      () => {
        // No database: no heart.
        if (asked.current === mine) setFavorite({ id, on: null });
      },
    );
  }, [id, marked]);

  useEffect(() => {
    read();
    return () => {
      asked.current += 1;
    };
  }, [read]);

  useTauriEvents(
    useCallback(
      () => [
        listen<Marked>(TRACKS_MARKED, ({ payload }) => {
          if (payload.favorite === null || id === null || !payload.ids.includes(id)) return;
          asked.current += 1;
          setFavorite({ id, on: payload.favorite });
        }),
        // An import, or a duplicate's favourite passed on to it: not said by itself.
        listen(LIBRARY_EVENTS.changed, read),
      ],
      [id, read],
    ),
  );

  const on = marked ? (favorite?.on ?? null) : null;
  const known = favorite?.id === id;
  const toggle = useCallback(() => {
    if (id === null || on === null || !known) return;
    asked.current += 1;
    setFavorite({ id, on: !on });
    const change = { favorite: !on };
    setMark([id], change).then(
      () => {
        did(markGesture(change, [{ ids: [id], change: { favorite: on } }], title, setMark));
      },
      () => {
        // Refused: as it was, unless another track plays by now.
        setFavorite((now) => (now?.id === id ? { id, on } : now));
      },
    );
  }, [id, on, known, title]);

  // The Scène has a heart over the player's: the key is for one of them.
  useEffect(() => {
    const onKey = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener(FAVORITE_KEY, onKey);
    return () => {
      window.removeEventListener(FAVORITE_KEY, onKey);
    };
  }, [toggle]);

  return { favorite: on, toggle };
}
