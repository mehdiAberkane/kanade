// The tracks as the Rust side lists them (tracks_list), read again when the
// libraries change and, while a scan runs, every few seconds at most; the
// favourites and ratings changed on them at once (KAN-32), and the listens
// as the built-in player tells them (KAN-48), and the marks set from the
// mini player (KAN-78); and the list's columns, kept on the Rust side.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { completeAlbumView, defaultAlbumView, type AlbumView } from "./albums";
import { PLAYER_EVENTS, type ListenCounts } from "./audio";
import { errorText, LIBRARY_EVENTS, type Settings } from "./libraries";
import {
  announceMarks,
  markArgs,
  MARKS_CHANGED,
  TRACKS_MARKED,
  type Marked,
  type Marker,
} from "./marks";
import {
  completeView,
  defaultView,
  fromRow,
  type Track,
  type TrackRow,
  type TrackView,
} from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** While a scan runs, the list is read again at most this often. */
const REFRESH_WHILE_SCANNING_MS = 3000;

/** A change of columns is saved once the user stops for this long. */
const SAVE_VIEW_AFTER_MS = 400;

export function useTracks() {
  /** null until the first answer. */
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rows = await invoke<TrackRow[]>("tracks_list");
      setTracks(rows.map(fromRow));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useTauriEvents(
    useCallback(
      () => [
        listen(LIBRARY_EVENTS.changed, () => void refresh()),
        // A scan writes as it goes: the list fills without waiting for its end.
        listen(LIBRARY_EVENTS.progress, () => {
          if (pending.current !== null) return;
          pending.current = window.setTimeout(() => {
            pending.current = null;
            void refresh();
          }, REFRESH_WHILE_SCANNING_MS);
        }),
        // A track played or passed: only its row changes.
        listen<ListenCounts>(PLAYER_EVENTS.heard, ({ payload }) => {
          setTracks(
            (current) =>
              current &&
              current.map((t) =>
                t.id === payload.id
                  ? { ...t, plays: payload.plays, playedMs: payload.playedMs, skips: payload.skips }
                  : t,
              ),
          );
        }),
        // Marked by either window (KAN-78): the same once more for this one.
        listen<Marked>(TRACKS_MARKED, ({ payload }) => {
          const chosen = new Set(payload.ids);
          setTracks(
            (current) =>
              current &&
              current.map((t) =>
                chosen.has(t.id)
                  ? {
                      ...t,
                      favorite: payload.favorite ?? t.favorite,
                      rating: payload.rating ?? t.rating,
                    }
                  : t,
              ),
          );
        }),
      ],
      [refresh],
    ),
  );

  useEffect(() => {
    void refresh();
    return () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
    };
  }, [refresh]);

  /** Why the last favourite or rating was not kept, if it was not. */
  const [markError, setMarkError] = useState<string | null>(null);

  // Shown at once; the list read again if the Rust side refuses.
  const mark = useCallback<Marker>(
    (ids, change) => {
      const chosen = new Set(ids);
      setTracks(
        (current) =>
          current &&
          current.map((t) =>
            chosen.has(t.id)
              ? {
                  ...t,
                  favorite: change.favorite ?? t.favorite,
                  rating: change.rating ?? t.rating,
                }
              : t,
          ),
      );
      invoke("tracks_mark", markArgs(ids, change)).then(
        () => {
          setMarkError(null);
          announceMarks();
        },
        (e: unknown) => {
          setMarkError(errorText(e));
          void refresh();
        },
      );
    },
    [refresh],
  );

  return { tracks, error, mark, markError, refresh };
}

/**
 * How many favourites the list has, for the entry of their page (KAN-52):
 * read again when the libraries change or favourites are kept, by either
 * window (KAN-78). Null until known.
 */
export function useFavoriteCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  const read = useCallback(() => {
    invoke<number>("favorites_count").then(setCount, () => {
      // Not read: the entry keeps the number it had.
    });
  }, []);

  useTauriEvents(
    useCallback(
      () => [
        listen(LIBRARY_EVENTS.changed, read),
        listen(LIBRARY_EVENTS.updated, read),
        listen<Marked>(TRACKS_MARKED, ({ payload }) => {
          if (payload.favorite !== null) read();
        }),
      ],
      [read],
    ),
  );

  useEffect(() => {
    read();
    window.addEventListener(MARKS_CHANGED, read);
    return () => {
      window.removeEventListener(MARKS_CHANGED, read);
    };
  }, [read]);

  return count;
}

/** How the lists sort and group: the settings of Réglages, read once. */
export function useListSettings() {
  const [ignoreArticles, setIgnoreArticles] = useState(true);
  const [groupFeaturing, setGroupFeaturing] = useState(true);
  useEffect(() => {
    invoke<Settings>("settings_get").then(
      (settings) => {
        setIgnoreArticles(settings.ignoreArticles);
        setGroupFeaturing(settings.groupFeaturing);
      },
      () => {
        // Not read: the defaults, articles ignored and « feat. » grouped.
      },
    );
  }, []);
  return { ignoreArticles, groupFeaturing };
}

/**
 * A view the user arranges (columns, sort, size), read from the Rust side
 * once and saved there after each change, once the user stops.
 */
function useKeptView<T>(
  get: string,
  set: string,
  initial: () => T,
  complete: (kept: T | null) => T,
) {
  const [view, setView] = useState<T>(initial);
  /** Only a change of the user's is saved, not the one read at first. */
  const changed = useRef(false);

  useEffect(() => {
    invoke<T | null>(get).then(
      (kept) => {
        setView(complete(kept));
      },
      () => {
        // Not read: the default, which is all the user loses.
      },
    );
  }, [get, complete]);

  useEffect(() => {
    if (!changed.current) return;
    const timer = window.setTimeout(() => {
      invoke(set, { view }).catch(() => {
        // Not saved: only back to the default next time.
      });
    }, SAVE_VIEW_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [set, view]);

  const update = useCallback((next: T) => {
    changed.current = true;
    setView(next);
  }, []);

  return { view, update };
}

/** The columns and sort of the list, as the user left them. */
export function useTrackView() {
  return useKeptView<TrackView>("track_view_get", "track_view_set", defaultView, completeView);
}

/** The albums' sort and tile size, as the user left them. */
export function useAlbumView() {
  return useKeptView<AlbumView>(
    "album_view_get",
    "album_view_set",
    defaultAlbumView,
    completeAlbumView,
  );
}
