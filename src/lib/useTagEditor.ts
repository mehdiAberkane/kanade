// The tag editor as the music's page runs it (KAN-7): which tracks it edits,
// the change written with its progress and its report, and the last change,
// which the track menu offers to undo. Its window also writes Kanade's
// ratings into the files (KAN-49), and the tags found on MusicBrainz
// (KAN-30), each a change of tags undone the same way.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText } from "./libraries";
import type { OnlineField } from "./online";
import {
  TAGS_PROGRESS,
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
  /** Opens the editor on these tracks. */
  edit: (tracks: Track[]) => void;
  /** Asks to write the ratings of these tracks into their files (KAN-49). */
  rate: (tracks: Track[]) => void;
  /** Searches the tags of these tracks' album on MusicBrainz (KAN-30). */
  lookup: (tracks: Track[]) => void;
  /** Undoes the last change; its report shows in the editor's window. */
  undo: () => void;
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

/** `onWritten` reads the list again once files changed. */
export function useTagEditor(onWritten: () => void) {
  /** The tracks the editor opened on, null when it is closed. */
  const [tracks, setTracks] = useState<Track[] | null>(null);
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
      ],
      [],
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
        if (report.written > 0) onWritten();
      } catch (e) {
        setRun({ ...kind, progress: null, report: null, error: errorText(e) });
      }
      readLast();
    },
    [onWritten, readLast],
  );

  const edit = useCallback((chosen: Track[]) => {
    setRun(null);
    setRatings(null);
    setOnline(null);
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

  const editing = useMemo<TagEditing>(
    () => ({ edit, rate, lookup, undo, last }),
    [edit, rate, lookup, undo, last],
  );

  return {
    editing,
    /** The editor's window, when open. */
    open: tracks !== null || ratings !== null || online !== null,
    tracks: tracks ?? [],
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
