// The tag editor as the music's page runs it (KAN-7): which tracks it edits,
// the change written with its progress and its report, and the last change,
// which the track menu offers to undo. Its window also writes Kanade's
// ratings into the files (KAN-49), and the tags found on MusicBrainz
// (KAN-30), each a change of tags undone the same way. The history of the
// changes (KAN-54) undoes an older one; the Santé page opens the editor
// with the values a report proposes.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, LIBRARY_EVENTS } from "./libraries";
import type { OnlineField } from "./online";
import {
  TAGS_PROGRESS,
  type EachValues,
  type FileFields,
  type TagChange,
  type TagProgress,
  type TagReport,
  type TagValues,
} from "./tags";
import type { Track } from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** What the track menu can do with the tags. */
export interface TagEditing {
  /** Opens the editor on these tracks, `fills` already in its form. */
  edit: (tracks: Track[], fills?: EachValues) => void;
  /** Asks to write the ratings of these tracks into their files (KAN-49). */
  rate: (tracks: Track[]) => void;
  /** Searches the tags of these tracks' album on MusicBrainz (KAN-30). */
  lookup: (tracks: Track[]) => void;
  /** Undoes the last change; its report shows in the editor's window. */
  undo: () => void;
  /** Opens the history of the changes of tags (KAN-54). */
  history: () => void;
  /** The change an undo would undo, null when there is none. */
  last: TagChange | null;
}

export const TagEditingContext = createContext<TagEditing | null>(null);

/** The tag editor of the page, null outside the music's page. */
export function useTagEditing(): TagEditing | null {
  return useContext(TagEditingContext);
}

/** A change being written, then written. */
export interface TagRun {
  undo: boolean;
  /** The ratings written into the files (KAN-49), not the editor's fields. */
  ratings: boolean;
  progress: TagProgress | null;
  report: TagReport | null;
  error: string | null;
}

/** The ratings to write: of these tracks, or of every rated one (null). */
export interface RatingsTarget {
  tracks: Track[] | null;
}

const NO_FILLS: EachValues = {};

/** `onWritten` reads the list again once files changed. */
export function useTagEditor(onWritten: () => void) {
  /** The tracks the editor opened on, null when it is closed. */
  const [tracks, setTracks] = useState<Track[] | null>(null);
  /** The values its form opens with (KAN-54). */
  const [fills, setFills] = useState<EachValues>(NO_FILLS);
  /** Whether the history of the changes is open (KAN-54). */
  const [history, setHistory] = useState(false);
  /** The ratings it was opened to write, null otherwise. */
  const [ratings, setRatings] = useState<RatingsTarget | null>(null);
  /** The tracks whose tags it searches online, null otherwise. */
  const [online, setOnline] = useState<Track[] | null>(null);
  const [run, setRun] = useState<TagRun | null>(null);
  const [last, setLast] = useState<TagChange | null>(null);

  const readLast = useCallback(() => {
    invoke<TagChange | null>("tags_last_change").then(setLast, () => {
      // Not read: no undo offered, nothing else lost.
    });
  }, []);
  useEffect(readLast, [readLast]);

  useTauriEvents(
    useCallback(
      () => [
        listen<TagProgress>(TAGS_PROGRESS, (event) => {
          setRun((current) => current && { ...current, progress: event.payload });
        }),
        // A change written or undone elsewhere (the loudness's analysis,
        // another page): the last change is another one.
        listen(LIBRARY_EVENTS.changed, readLast),
      ],
      [readLast],
    ),
  );

  const start = useCallback(
    async (
      kind: Pick<TagRun, "undo" | "ratings">,
      command: string,
      args?: Record<string, unknown>,
    ) => {
      setRun({ ...kind, progress: null, report: null, error: null });
      try {
        const report = await invoke<TagReport>(command, args);
        setRun({ ...kind, progress: null, report, error: null });
        // An undo says it to the whole window: `libraries-changed`.
        if (report.written > 0 && !kind.undo) onWritten();
      } catch (e) {
        setRun({ ...kind, progress: null, report: null, error: errorText(e) });
      }
      readLast();
    },
    [onWritten, readLast],
  );

  const edit = useCallback((chosen: Track[], filled: EachValues = NO_FILLS) => {
    setRun(null);
    setRatings(null);
    setOnline(null);
    setFills(filled);
    setTracks(chosen);
  }, []);
  const rate = useCallback((chosen: Track[] | null) => {
    setRun(null);
    setTracks(null);
    setOnline(null);
    setRatings({ tracks: chosen });
  }, []);
  const lookup = useCallback((chosen: Track[]) => {
    setRun(null);
    setTracks(null);
    setRatings(null);
    setOnline(chosen);
  }, []);
  const undo = useCallback(() => {
    setTracks([]);
    setOnline(null);
    void start({ undo: true, ratings: false }, "tags_undo");
  }, [start]);
  const showHistory = useCallback(() => {
    setHistory(true);
  }, []);

  const editing = useMemo<TagEditing>(
    () => ({ edit, rate, lookup, undo, history: showHistory, last }),
    [edit, rate, lookup, undo, showHistory, last],
  );

  return {
    editing,
    /** The editor's window, when open. */
    open: tracks !== null || ratings !== null || online !== null,
    tracks: tracks ?? [],
    /** The values the form opens with. */
    fills,
    /** Whether the history of the changes is open. */
    historyOpen: history,
    closeHistory: () => {
      setHistory(false);
    },
    /** Undoes a change of the history, older than the last maybe. */
    undoChange: (change: number) => {
      setHistory(false);
      setRatings(null);
      setOnline(null);
      setTracks([]);
      void start({ undo: true, ratings: false }, "tags_undo", { change });
    },
    /** The ratings it was opened to write, null when it edits tags. */
    ratings,
    /** The tracks whose tags it searches online, null otherwise. */
    online,
    run,
    /** Writes the fields touched into these tracks. */
    write: (ids: number[], values: TagValues) =>
      void start({ undo: false, ratings: false }, "tags_write", { ids, fields: values }),
    /** Writes each file's own fields, once a tool of the editor gave them (KAN-53). */
    writeEach: (files: FileFields[]) =>
      void start({ undo: false, ratings: false }, "tags_write_each", { files }),
    /** Writes the ratings of these tracks, or of every rated one (null). */
    writeRatings: (ids: number[] | null) =>
      void start({ undo: false, ratings: true }, "tags_write_ratings", ids === null ? {} : { ids }),
    /** Writes the fields of an edition found online, by its identifier. */
    writeOnline: (release: string, fields: OnlineField[]) =>
      void start({ undo: false, ratings: false }, "musicbrainz_write", { release, fields }),
    /** Asks to write the ratings of every rated track (Réglages). */
    rateAll: () => {
      rate(null);
    },
    undo,
    cancel: () => {
      invoke("tags_cancel").catch(() => {
        // Not stopped: the change goes to its end, and says so.
      });
    },
    close: () => {
      setTracks(null);
      setRatings(null);
      setOnline(null);
      setRun(null);
    },
  };
}
