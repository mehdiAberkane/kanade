// The playlists (KAN-31), read once and kept by the app (App.tsx), changed
// one edit at a time: every page and menu reaches them through the context.
// The export and the import open Windows' dialogs on the Rust side: the
// interface never gives a path.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, LIBRARY_EVENTS } from "./libraries";
import {
  createdId,
  exportedText,
  findM3uTracks,
  findOngakuTracks,
  type EditOutcome,
  type ExportOptions,
  type Found,
  type Imported,
  type ImportReport,
  type PlaylistEdit,
  type Playlists,
} from "./playlists";
import type { Track } from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** A message at the bottom of the window stays this long. */
const NOTICE_MS = 4000;

export interface PlaylistsApi {
  /** null until the first answer. */
  playlists: Playlists | null;
  error: string | null;
  /** Makes an edit; refused, rejects with the Rust side's error (messageOf tells it). */
  edit: (edit: PlaylistEdit) => Promise<EditOutcome>;
  /** A short message at the bottom of the window (« ajoutés à… »). */
  notice: string | null;
  say: (text: string) => void;
}

export const PlaylistsContext = createContext<PlaylistsApi | null>(null);

/** The playlists, where the app gives them; null in a list on its own. */
export function usePlaylists(): PlaylistsApi | null {
  return useContext(PlaylistsContext);
}

/** The app's playlists: read once, then again when a library changes. */
export function usePlaylistsState(): PlaylistsApi {
  const [playlists, setPlaylists] = useState<Playlists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      setPlaylists(await invoke<Playlists>("playlists_get"));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [refresh]);

  // A library removed takes its tracks out of the playlists.
  useTauriEvents(
    useCallback(() => [listen(LIBRARY_EVENTS.changed, () => void refresh())], [refresh]),
  );

  const edit = useCallback(async (change: PlaylistEdit) => {
    const outcome = await invoke<EditOutcome>("playlists_edit", { edit: change });
    setPlaylists(outcome.playlists);
    return outcome;
  }, []);

  const say = useCallback((text: string) => {
    setNotice(text);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setNotice(null);
      timer.current = null;
    }, NOTICE_MS);
  }, []);

  return useMemo(
    () => ({ playlists, error, edit, notice, say }),
    [playlists, error, edit, notice, say],
  );
}

/** Writes a playlist to a M3U8 file the user picks; what to say, or null when the dialog was closed. */
export async function exportPlaylist(id: number, options: ExportOptions): Promise<string | null> {
  const done = await invoke<{ tracks: number } | null>("playlist_export", { id, options });
  return done && exportedText(done.tracks);
}

/**
 * Reads a file the user picks (M3U, or Ongaku's backup), finds its tracks
 * among `tracks` and makes its playlists; what it did, or null when the
 * dialog was closed.
 */
export async function importPlaylists(
  tracks: Track[],
  edit: PlaylistsApi["edit"],
): Promise<ImportReport | null> {
  const file = await invoke<Imported | null>("playlist_import");
  if (!file) return null;
  const read: { name: string; total: number; found: Found }[] =
    file.kind === "m3u"
      ? [
          {
            name: file.name,
            total: file.entries.length,
            found: findM3uTracks(tracks, file.entries),
          },
        ]
      : file.playlists.map((p) => ({
          name: p.name,
          total: p.tracks.length,
          found: findOngakuTracks(tracks, p.tracks),
        }));
  const report: ImportReport = {
    lists: [],
    leftOut: file.kind === "m3u" ? file.leftOut : [],
    moreLeftOut: file.kind === "m3u" ? file.moreLeftOut : 0,
    beyond: file.kind === "m3u" ? file.beyond : 0,
  };
  for (const list of read) {
    const outcome = await edit({ kind: "import", name: list.name, tracks: list.found.ids });
    const id = createdId(outcome);
    // The name it took: numbered when another had it.
    const made = outcome.playlists.playlists.find((p) => p.id === id);
    report.lists.push({
      name: made?.name ?? list.name,
      id,
      total: list.total,
      found: list.found,
    });
  }
  return report;
}
