// The playlists (KAN-31), read once and kept by the app (App.tsx), changed
// one edit at a time: every page and menu reaches them through the context.
// The export and the import open Windows' dialogs on the Rust side: the
// interface never gives a path. The playlists by rule and the automatic
// ones (KAN-57) are worked out by the Rust side each time they are read:
// read again when the tracks change (a scan, a listen, a heart).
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
import { PLAYER_EVENTS } from "./audio";
import { errorText, LIBRARY_EVENTS, messageOf } from "./libraries";
import { TRACKS_MARKED } from "./marks";
import {
  createdId,
  exportedText,
  findM3uTracks,
  findOngakuTracks,
  type EditOutcome,
  type ExportOptions,
  type Found,
  type Imported,
  type ImportedRule,
  type ImportReport,
  type PlaylistEdit,
  type Playlists,
} from "./playlists";
import type { Rule } from "./rules";
import type { Track } from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** A message at the bottom of the window stays this long. */
const NOTICE_MS = 4000;
/** One with a playlist to open: the time to go there. */
const OPEN_NOTICE_MS = 8000;
/** Changes of the tracks this close together read the playlists once. */
const CALM_MS = 500;

interface PlaylistNotice {
  text: string;
  /** The playlist it offers to open. */
  list: number | null;
}

export interface PlaylistsApi {
  /** null until the first answer. */
  playlists: Playlists | null;
  error: string | null;
  /** Makes an edit; refused, rejects with the Rust side's error (messageOf tells it). */
  edit: (edit: PlaylistEdit) => Promise<EditOutcome>;
  /** A short message at the bottom of the window (« ajoutés à… »). */
  notice: PlaylistNotice | null;
  /** Says it; with the id of a playlist, offers to open it. */
  say: (text: string, list?: number) => void;
  /** Takes the message away: its playlist was opened. */
  hush: () => void;
  /** Reads them again: the size of the automatic playlists changed. */
  refresh: () => Promise<void>;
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
  const [notice, setNotice] = useState<PlaylistNotice | null>(null);
  const timer = useRef<number | null>(null);
  const calm = useRef<number | null>(null);
  /**
   * Counts the reads asked and the edits answered: a read answered after a
   * newer one, or after an edit, is left (KAN-89). It would undo on screen
   * the playlist just changed.
   */
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    const answer = await invoke<Playlists>("playlists_get").then(
      (found) => ({ found, error: null }),
      (e: unknown) => ({ found: null, error: errorText(e) }),
    );
    if (turn !== asked.current) return;
    if (answer.found) setPlaylists(answer.found);
    setError(answer.error);
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (calm.current !== null) window.clearTimeout(calm.current);
    };
  }, [refresh]);

  // A library removed takes its tracks out of the playlists; the tracks
  // added, played or rated change those by rule and the automatic ones.
  useTauriEvents(
    useCallback(() => {
      const soon = () => {
        if (calm.current !== null) window.clearTimeout(calm.current);
        calm.current = window.setTimeout(() => {
          calm.current = null;
          void refresh();
        }, CALM_MS);
      };
      return [
        listen(LIBRARY_EVENTS.changed, () => void refresh()),
        listen(LIBRARY_EVENTS.updated, soon),
        listen(PLAYER_EVENTS.heard, soon),
        listen(TRACKS_MARKED, soon),
      ];
    }, [refresh]),
  );

  const edit = useCallback(async (change: PlaylistEdit) => {
    const outcome = await invoke<EditOutcome>("playlists_edit", { edit: change });
    // The playlists as the edit left them: a read under way is older.
    asked.current += 1;
    setPlaylists(outcome.playlists);
    return outcome;
  }, []);

  const hush = useCallback(() => {
    setNotice(null);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const say = useCallback(
    (text: string, list?: number) => {
      hush();
      setNotice({ text, list: list ?? null });
      timer.current = window.setTimeout(hush, list === undefined ? NOTICE_MS : OPEN_NOTICE_MS);
    },
    [hush],
  );

  return useMemo(
    () => ({ playlists, error, edit, notice, say, hush, refresh }),
    [playlists, error, edit, notice, say, hush, refresh],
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
    rules: [],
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
  if (file.kind === "ongaku") {
    for (const list of file.ruleLists) report.rules.push(await importRule(list, edit));
  }
  return report;
}

/** A playlist by rule of Ongaku's made again; one refused is told, the others go on. */
async function importRule(
  list: { name: string; rule: Rule },
  edit: PlaylistsApi["edit"],
): Promise<ImportedRule> {
  // Ongaku's rules name one folder at most.
  const folder = list.rule.folders?.[0]?.folder ?? null;
  try {
    const outcome = await edit({ kind: "importRule", name: list.name, rule: list.rule });
    const id = createdId(outcome);
    const made = outcome.playlists.playlists.find((p) => p.id === id);
    return {
      name: made?.name ?? list.name,
      id,
      tracks: made?.tracks.length ?? 0,
      folder,
    };
  } catch (e) {
    return { name: list.name, id: null, tracks: 0, folder, refused: messageOf(e) };
  }
}
