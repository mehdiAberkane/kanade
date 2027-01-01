// The tracks as the Rust side lists them (tracks_list), held once for the
// window (KAN-86): every page reads the same list, kept up to date by the
// events, and the favourites, ratings and listens change on it in place;
// and the list's columns, kept on the Rust side.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { completeAlbumView, defaultAlbumView, type AlbumView } from "./albums";
import { PLAYER_EVENTS, type ListenCounts } from "./audio";
import { cardState, errorText, LIBRARY_EVENTS, type LibraryView, type Settings } from "./libraries";
import { say } from "./notices";
import { SETTINGS_SAVED } from "./useSettings";
import {
  announceMarks,
  markArgs,
  markGesture,
  MARKS_CHANGED,
  marksBefore,
  TRACKS_MARKED,
  type MarkChange,
  type Marked,
  type Marker,
} from "./marks";
import {
  completeView,
  defaultView,
  fromRow,
  sortTracks,
  type Track,
  type TrackRow,
  type TrackView,
} from "./tracks";
import { did } from "./undo";
import { useTauriEvents } from "./useLibraries";

/** While a scan runs, the list is read again at most this often. */
const REFRESH_WHILE_SCANNING_MS = 3000;

/** A change of columns is saved once the user stops for this long. */
const SAVE_VIEW_AFTER_MS = 400;

/** The window's tracks, as App holds them for every page (KAN-86). */
export interface TrackStore {
  /** null until the first answer. */
  tracks: Track[] | null;
  /**
   * Counts the changes of favourites, ratings and listens, made on the
   * tracks themselves: `tracks` keeps its identity (see useMarksMemo).
   */
  marks: number;
  error: string | null;
  mark: Marker;
  refresh: () => Promise<void>;
  /** The tracks as they are now, for what is no page (an import, KAN-186). */
  read: () => Promise<Track[]>;
  /** A page shows the tracks until the returned function is called. */
  show: () => () => void;
}

export const TracksContext = createContext<TrackStore | null>(null);

/** Each list's tracks by id, made once per list. */
const indexes = new WeakMap<Track[], Map<number, Track>>();

export function trackIndex(tracks: Track[]): Map<number, Track> {
  let index = indexes.get(tracks);
  if (!index) {
    index = new Map(tracks.map((t) => [t.id, t]));
    indexes.set(tracks, index);
  }
  return index;
}

/**
 * Sets a favourite or a rating (null: as it is) on these tracks, in place;
 * whether any changed.
 */
export function markTracks(
  index: Map<number, Track>,
  ids: number[],
  favorite: boolean | null,
  rating: number | null,
): boolean {
  let changed = false;
  for (const id of ids) {
    const t = index.get(id);
    if (!t) continue;
    if (favorite !== null && t.favorite !== favorite) {
      t.favorite = favorite;
      changed = true;
    }
    if (rating !== null && t.rating !== rating) {
      t.rating = rating;
      changed = true;
    }
  }
  return changed;
}

/** Sets a track's listens as the player counted them, in place; whether they changed. */
export function countListens(index: Map<number, Track>, counts: ListenCounts): boolean {
  const t = index.get(counts.id);
  if (!t) return false;
  if (t.plays === counts.plays && t.playedMs === counts.playedMs && t.skips === counts.skips) {
    return false;
  }
  t.plays = counts.plays;
  t.playedMs = counts.playedMs;
  t.skips = counts.skips;
  return true;
}

/**
 * The store App holds (TracksProvider): the tracks as the Rust side lists
 * them (tracks_list), read when a page first shows them. When the libraries
 * change they are read again at once while a page shows them, else when
 * the next one does; while a scan runs, every few seconds at most. The
 * favourites and ratings change on the tracks at once (KAN-32), and so do
 * the listens as the built-in player tells them (KAN-48) and the marks set
 * from the mini player (KAN-78): in place, `marks` says it.
 */
export function useTrackStore(): TrackStore {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [marks, setMarks] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** The tracks held, for what is heard between two renders. */
  const held = useRef<Track[] | null>(null);
  /** How many pages show the tracks now. */
  const shown = useRef(0);
  /** To read again when a page shows them: never read, or changed since. */
  const stale = useRef(true);
  /** The last read asked: the answer to an older one is left. */
  const asked = useRef(0);
  const pending = useRef<number | null>(null);
  /**
   * The marks set since the last read was asked, by this window or the mini
   * player (KAN-89): a read already under way when one was kept lists the
   * track as it was. They are set again on its answer, until a read asked
   * after they were kept comes. `keptAt` is the read asked when it was kept,
   * null while tracks_mark has not answered.
   */
  const unsettled = useRef<(Marked & { keptAt: number | null })[]>([]);

  const refresh = useCallback(async () => {
    stale.current = false;
    asked.current += 1;
    const ask = asked.current;
    try {
      const rows = await invoke<TrackRow[]>("tracks_list");
      if (ask !== asked.current) return;
      const next = rows.map(fromRow);
      const index = trackIndex(next);
      for (const m of unsettled.current) markTracks(index, m.ids, m.favorite, m.rating);
      // Kept before this read was asked: it lists them as they are now.
      unsettled.current = unsettled.current.filter((m) => m.keptAt === null || m.keptAt >= ask);
      held.current = next;
      setTracks(next);
      setError(null);
    } catch (e) {
      if (ask !== asked.current) return;
      stale.current = true;
      setError(errorText(e));
    }
  }, []);

  /** The libraries changed: read again now if a page shows them, else later. */
  const changed = useCallback(() => {
    if (shown.current > 0) void refresh();
    else stale.current = true;
  }, [refresh]);

  /** Changes the tracks held in place; what reads their marks works again. */
  const touch = useCallback((change: (index: Map<number, Track>) => boolean) => {
    const list = held.current;
    if (list && change(trackIndex(list))) setMarks((n) => n + 1);
  }, []);

  useTauriEvents(
    useCallback(
      () => [
        listen(LIBRARY_EVENTS.changed, changed),
        // A scan writes as it goes: the list fills without waiting for its end.
        listen(LIBRARY_EVENTS.progress, () => {
          if (pending.current !== null) return;
          pending.current = window.setTimeout(() => {
            pending.current = null;
            changed();
          }, REFRESH_WHILE_SCANNING_MS);
        }),
        // A track played or passed: only its counts change.
        listen<ListenCounts>(PLAYER_EVENTS.heard, ({ payload }) => {
          touch((index) => countListens(index, payload));
        }),
        // Marked by either window (KAN-78): already done for a mark of this one.
        listen<Marked>(TRACKS_MARKED, ({ payload }) => {
          unsettled.current.push({ ...payload, keptAt: asked.current });
          touch((index) => markTracks(index, payload.ids, payload.favorite, payload.rating));
        }),
      ],
      [changed, touch],
    ),
  );

  useEffect(
    () => () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
    },
    [],
  );

  // Shown at once; the list read again if the Rust side refuses.
  const send = useCallback(
    async (ids: number[], change: MarkChange) => {
      const marked = {
        ids,
        favorite: change.favorite ?? null,
        rating: change.rating ?? null,
        keptAt: null as number | null,
      };
      unsettled.current.push(marked);
      touch((index) => markTracks(index, ids, marked.favorite, marked.rating));
      try {
        await invoke("tracks_mark", markArgs(ids, change));
        marked.keptAt = asked.current;
        announceMarks();
      } catch (e) {
        // Not kept: the list read again shows it as it is.
        unsettled.current = unsettled.current.filter((m) => m !== marked);
        void refresh();
        throw e;
      }
    },
    [refresh, touch],
  );
  const mark = useCallback<Marker>(
    (ids, change) => {
      let marked: Track[] = [];
      touch((index) => {
        marked = ids.flatMap((id) => index.get(id) ?? []);
        return false;
      });
      const before = marksBefore(marked, change);
      send(ids, change).then(
        () => {
          if (before.length === 0) return;
          const first = marked.find((t) => t.id === before[0].ids[0]);
          did(markGesture(change, before, String(first?.title), send));
        },
        (e: unknown) => {
          const text = `Favori ou note non enregistré : ${errorText(e)}`;
          say({ key: "marks", text, error: true });
        },
      );
    },
    [send, touch],
  );

  const read = useCallback(async () => {
    if (stale.current || !held.current) await refresh();
    if (stale.current || !held.current) {
      throw new Error("Les morceaux des bibliothèques ne se lisent pas : réessaie.");
    }
    return held.current;
  }, [refresh]);

  const show = useCallback(() => {
    shown.current += 1;
    if (stale.current) void refresh();
    return () => {
      shown.current -= 1;
    };
  }, [refresh]);

  return useMemo(
    () => ({ tracks, marks, error, mark, refresh, read, show }),
    [tracks, marks, error, mark, refresh, read, show],
  );
}

/** The window's tracks (TracksContext), for what reads them when it is asked to only (`read`). */
export function useHeldTracks(): TrackStore {
  const store = useContext(TracksContext);
  if (store === null) throw new Error("The tracks need a TracksProvider above");
  return store;
}

/** The window's tracks, read while the calling page shows them. */
export function useTracks(): TrackStore {
  const store = useHeldTracks();
  const { show } = store;
  useEffect(show, [show]);
  return store;
}

/**
 * useMemo for what reads the tracks' favourites, ratings or listens
 * (`reads`): worked out again when they change in place (`marks`), which
 * leaves `tracks` as it was. The rest keeps its value: a heart does not
 * sort the list by title again, nor group the albums.
 */
export function useMarksMemo<T>(work: () => T, deps: DependencyList, reads = true): T {
  const marks = useContext(TracksContext)?.marks ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's deps, checked where it calls (additionalHooks, eslint.config.js), then the marks when `work` reads them
  return useMemo(work, [...deps, reads ? marks : -1]);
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

/**
 * What each view and the lists' settings were when last read: a page shown
 * again has them at once, so its list comes back in its order (KAN-167).
 */
const lastRead = new Map<string, unknown>();

type ListSettings = Pick<Settings, "ignoreArticles" | "groupFeaturing">;

/** How the lists sort and group: two settings, read again once changed (SettingBox). */
export function useListSettings(): ListSettings {
  const [settings, setSettings] = useState<ListSettings>(
    () =>
      (lastRead.get("settings_get") as ListSettings | undefined) ?? {
        ignoreArticles: true,
        groupFeaturing: true,
      },
  );
  useEffect(() => {
    const read = () => {
      invoke<Settings>("settings_get").then(
        ({ ignoreArticles, groupFeaturing }) => {
          const now = { ignoreArticles, groupFeaturing };
          lastRead.set("settings_get", now);
          setSettings(now);
        },
        () => {
          // Not read: the defaults, articles ignored and « feat. » grouped.
        },
      );
    };
    read();
    window.addEventListener(SETTINGS_SAVED, read);
    return () => {
      window.removeEventListener(SETTINGS_SAVED, read);
    };
  }, []);
  return settings;
}

/** A view changed, said to whoever shows the same one. */
const VIEW_CHANGED = "kanade:view";

/**
 * A view the user arranges (columns, sort, size), read from the Rust side
 * once and saved there after each change, once the user stops. The same
 * wherever it is shown at a time: the wall of covers, its menu and the
 * « Albums » tab open over it (KAN-159).
 */
function useKeptView<T>(
  get: string,
  set: string,
  initial: () => T,
  complete: (kept: T | null) => T,
) {
  const [view, setView] = useState<T>(() => (lastRead.get(get) as T | undefined) ?? initial());
  /** Only a change of the user's is saved, not the one read at first. */
  const changed = useRef(false);

  useEffect(() => {
    invoke<T | null>(get).then(
      (kept) => {
        const read = complete(kept);
        lastRead.set(get, read);
        setView(read);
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

  useEffect(() => {
    const follow = (event: Event) => {
      const said = (event as CustomEvent<{ set: string; view: T }>).detail;
      if (said.set === set) setView(said.view);
    };
    window.addEventListener(VIEW_CHANGED, follow);
    return () => {
      window.removeEventListener(VIEW_CHANGED, follow);
    };
  }, [set]);

  const update = useCallback(
    (next: T) => {
      changed.current = true;
      lastRead.set(get, next);
      window.dispatchEvent(new CustomEvent(VIEW_CHANGED, { detail: { set, view: next } }));
    },
    [get, set],
  );

  return { view, update };
}

/** The columns and sort of the list, as the user left them. */
export function useTrackView() {
  return useKeptView<TrackView>("track_view_get", "track_view_set", defaultView, completeView);
}

/**
 * What « Lire » of the music's page plays, asked from elsewhere (the left
 * column, KAN-185): the tracks of `library`, or all of them (null), that can
 * play, in the list's order.
 */
export async function libraryOrder(
  library: { id: number } | null,
  tracks: Track[],
): Promise<number[]> {
  const kept = lastRead.get("track_view_get") as TrackView | undefined;
  const [view, { ignoreArticles }, libraries] = await Promise.all([
    kept ?? invoke<TrackView | null>("track_view_get").then(completeView),
    invoke<Settings>("settings_get"),
    invoke<LibraryView[]>("libraries_list"),
  ]);
  const there = new Set(libraries.filter((l) => cardState(l) !== "offline").map((l) => l.id));
  const plays = tracks.filter(
    (t) =>
      t.status === "present" &&
      there.has(t.libraryId) &&
      (library === null || t.libraryId === library.id),
  );
  const context = {
    libraryNames: new Map(libraries.map((l) => [l.id, l.name])),
    libraryRoots: new Map(libraries.map((l) => [l.id, l.root])),
  };
  return sortTracks(plays, view.sort, { ignoreArticles, context }).map((t) => t.id);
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
