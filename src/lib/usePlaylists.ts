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
import { say } from "./notices";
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
import { editGesture, importGesture, type Editor } from "./playlistUndo";
import type { Rule } from "./rules";
import type { Track } from "./tracks";
import { did, type Gesture } from "./undo";
import { useTauriEvents } from "./useLibraries";

/** Changes of the tracks this close together read the playlists once. */
const CALM_MS = 500;

export interface PlaylistsApi {
  /** null until the first answer. */
  playlists: Playlists | null;
  error: string | null;
  /**
   * Makes an edit, which Ctrl+Z undoes (KAN-215); refused, rejects with the
   * Rust side's error (messageOf tells it).
   */
  edit: (edit: PlaylistEdit) => Promise<Edited>;
  /** Makes one that is part of something larger, which is undone as a whole. */
  editor: Editor;
  /** Reads them again: the size of the automatic playlists changed. */
  refresh: () => Promise<void>;
  /** What the last import did, shown on their page until it is closed. */
  report: ImportReport | null;
  tell: (report: ImportReport | null) => void;
}

/** What an edit did, and what undoes it; null when it changed nothing. */
type Edited = EditOutcome & { gesture: Gesture | null };

export const PlaylistsContext = createContext<PlaylistsApi | null>(null);

/** The playlists, where the app gives them; null in a list on its own. */
export function usePlaylists(): PlaylistsApi | null {
  return useContext(PlaylistsContext);
}

/** The app's playlists: read once, then again when a library changes. */
export function usePlaylistsState(): PlaylistsApi {
  const [playlists, setPlaylists] = useState<Playlists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, tell] = useState<ImportReport | null>(null);
  const calm = useRef<number | null>(null);
  /**
   * Counts the reads asked and the edits answered: a read answered after a
   * newer one, or after an edit, is left (KAN-89). It would undo on screen
   * the playlist just changed.
   */
  const asked = useRef(0);
  /** As the last answer gave them: what an edit then changes. */
  const held = useRef<Playlists | null>(null);

  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    const answer = await invoke<Playlists>("playlists_get").then(
      (found) => ({ found, error: null }),
      (e: unknown) => ({ found: null, error: errorText(e) }),
    );
    if (turn !== asked.current) return;
    if (answer.found) {
      held.current = answer.found;
      setPlaylists(answer.found);
    }
    setError(answer.error);
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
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

  const editor = useMemo<Editor>(
    () => ({
      now: () => held.current,
      send: async (change) => {
        const outcome = await invoke<EditOutcome>("playlists_edit", { edit: change });
        // The playlists as the edit left them: a read under way is older.
        asked.current += 1;
        held.current = outcome.playlists;
        setPlaylists(outcome.playlists);
        return outcome;
      },
    }),
    [],
  );
  const edit = useCallback(
    async (change: PlaylistEdit) => {
      const before = held.current;
      const outcome = await editor.send(change);
      const gesture = before && editGesture(change, before, outcome, editor);
      if (gesture) did(gesture);
      return { ...outcome, gesture };
    },
    [editor],
  );

  return useMemo(
    () => ({ playlists, error, edit, editor, refresh, report, tell }),
    [playlists, error, edit, editor, refresh, report],
  );
}

/**
 * Makes edits for a page or a menu, which wait for nothing: what went wrong
 * is said, and the answer is null. `take` is for one that takes something:
 * it is said, « Annuler » beside it (KAN-176).
 */
export function editsSaid(edit: PlaylistsApi["edit"]) {
  const run = async (change: PlaylistEdit) => {
    try {
      return await edit(change);
    } catch (e) {
      say({ text: messageOf(e), error: true });
      return null;
    }
  };
  const take = async (change: PlaylistEdit) => {
    const done = await run(change);
    if (done?.gesture) say({ text: done.gesture.done, gesture: done.gesture });
    return done;
  };
  return { run, take };
}

/** A notice about a playlist, which offers to open it, and to undo what was done to it. */
export function sayOf(text: string, list: number, gesture: Gesture | null): void {
  say({
    text,
    gesture,
    action: {
      label: "Ouvrir la liste",
      run: (go) => {
        go({ page: "playlists", list: { kind: "playlist", id: list } });
      },
    },
  });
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
  editor: Editor,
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
    const outcome = await editor.send({
      kind: "import",
      name: list.name,
      tracks: list.found.ids,
    });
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
    for (const list of file.ruleLists) report.rules.push(await importRule(list, editor));
  }
  const made = [...report.lists, ...report.rules].flatMap(({ id }) => (id === null ? [] : [id]));
  if (made.length > 0) did(importGesture(made, editor));
  return report;
}

/** A playlist by rule of Ongaku's made again; one refused is told, the others go on. */
async function importRule(
  list: { name: string; rule: Rule },
  { send }: Editor,
): Promise<ImportedRule> {
  // Ongaku's rules name one folder at most.
  const folder = list.rule.folders?.[0]?.folder ?? null;
  try {
    const outcome = await send({ kind: "importRule", name: list.name, rule: list.rule });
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
