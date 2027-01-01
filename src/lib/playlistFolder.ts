// The folder of playlists kept up to date (KAN-57, playlist_folder.rs):
// each playlist written there as a M3U8 file, for other players. The
// folder comes from Windows' dialog, opened on the Rust side: the interface
// shows its path, never sends one.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { count, messageOf, scanDate } from "./libraries";
import { useTauriEvents } from "./useLibraries";
import { told } from "./windowsError";

/** Where the folder stands. */
export interface FolderState {
  /** Shown, never sent back. */
  folder: string | null;
  /** Files of playlists there, up to date. */
  files: number;
  /** Playlists whose file is left alone: one of that name Kanade did not write, or changed since. */
  conflicts: string[];
  /** Why the last update failed (the folder gone, refused). */
  error: string | null;
  updatedMs: number | null;
}

/** Told by the Rust side each time the folder is brought up to date. */
export const PLAYLIST_FOLDER_EVENT = "playlist-folder";

/** « 6 listes à jour, le 6 déc. 2026, 15:30 ». */
export function folderLine(state: FolderState): string | null {
  if (state.folder === null) return null;
  if (state.error !== null) {
    return `Impossible d'écrire dans ce dossier (${told(state.error)}) : Kanade réessaie toutes les minutes.`;
  }
  if (state.updatedMs === null) return "Mise à jour en cours…";
  return `${count(state.files, "liste à jour", "listes à jour")}, le ${scanDate(state.updatedMs)}.`;
}

export interface PlaylistFolderApi {
  /** null until the first answer. */
  state: FolderState | null;
  failure: string | null;
  /** Opens Windows' dialog. */
  pick: () => Promise<void>;
  clear: () => Promise<void>;
}

/** The folder of playlists, followed as the Rust side brings it up to date. */
export function usePlaylistFolder(): PlaylistFolderApi {
  const [state, setState] = useState<FolderState | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    invoke<FolderState>("playlist_folder_get").then(setState, (e: unknown) => {
      setFailure(messageOf(e));
    });
  }, []);

  useTauriEvents(
    useCallback(
      () => [
        listen<FolderState>(PLAYLIST_FOLDER_EVENT, ({ payload }) => {
          setState(payload);
        }),
      ],
      [],
    ),
  );

  const run = useCallback(async (command: string) => {
    setFailure(null);
    try {
      const next = await invoke<FolderState | null>(command);
      // The dialog closed: nothing changes.
      if (next) setState(next);
    } catch (e) {
      setFailure(messageOf(e));
    }
  }, []);

  return {
    state,
    failure,
    pick: () => run("playlist_folder_pick"),
    clear: () => run("playlist_folder_clear"),
  };
}
