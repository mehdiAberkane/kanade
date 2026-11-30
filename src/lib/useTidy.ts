// The tidying as the music's page runs it (KAN-29): which tracks it tidies,
// the preview of their new paths, the tidying with its progress and its
// report, and the last tidying, which the track menu offers to undo.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText } from "./libraries";
import {
  templateProblemText,
  TIDY_PROGRESS,
  type TemplateProblem,
  type TidyChange,
  type TidyPreview,
  type TidyProgress,
  type TidyReport,
  type TidyState,
} from "./tidy";
import type { Track } from "./tracks";
import { useTauriEvents } from "./useLibraries";

/** What the track menu can do with the files' places. */
export interface Tidying {
  /** Opens the tidying on these tracks. */
  tidy: (tracks: Track[]) => void;
  /** Puts back the files of the last tidying; its report shows in the window. */
  undo: () => void;
  /** The tidying an undo would undo, null when there is none. */
  last: TidyChange | null;
}

export const TidyingContext = createContext<Tidying | null>(null);

/** The tidying of the page, null outside the music's page. */
export function useTidying(): Tidying | null {
  return useContext(TidyingContext);
}

/** A tidying, or its undo, running, then done. */
export interface TidyRun {
  undo: boolean;
  progress: TidyProgress | null;
  report: TidyReport | null;
  error: string | null;
}

/** The preview of a template: being made, made, or why it cannot be. */
export type PreviewState =
  | { state: "loading" }
  | { state: "ready"; preview: TidyPreview }
  | { state: "error"; message: string };

/** How long the template rests before its preview is asked: typing goes on. */
const PREVIEW_DELAY_MS = 250;

function templateProblem(error: unknown): TemplateProblem | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, problem } = error as { code?: unknown; problem?: TemplateProblem };
  return code === "invalid_template" && problem ? problem : null;
}

/** The preview of tidying `ids` with `template`, asked again when it changes. */
export function usePreview(ids: number[], template: string): PreviewState {
  const [state, setState] = useState<PreviewState>({ state: "loading" });
  useEffect(() => {
    let live = true;
    setState({ state: "loading" });
    const timer = setTimeout(() => {
      invoke<TidyPreview>("tidy_preview", { ids, template }).then(
        (preview) => {
          if (live) setState({ state: "ready", preview });
        },
        (e: unknown) => {
          const problem = templateProblem(e);
          const message = problem ? templateProblemText(problem) : errorText(e);
          if (live) setState({ state: "error", message });
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ids, template]);
  return state;
}

/** `onMoved` reads the list again once files moved. */
export function useTidy(onMoved: () => void) {
  /** The tracks the window opened on, null when it is closed. */
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [run, setRun] = useState<TidyRun | null>(null);
  const [state, setState] = useState<TidyState | null>(null);

  const readState = useCallback(() => {
    invoke<TidyState>("tidy_state").then(setState, () => {
      // Not read: no undo offered, no template proposed.
    });
  }, []);
  useEffect(readState, [readState]);

  useTauriEvents(
    useCallback(
      () => [
        listen<TidyProgress>(TIDY_PROGRESS, (event) => {
          setRun((current) => current && { ...current, progress: event.payload });
        }),
      ],
      [],
    ),
  );

  const start = useCallback(
    async (undo: boolean, command: string, args?: Record<string, unknown>) => {
      setRun({ undo, progress: null, report: null, error: null });
      try {
        const report = await invoke<TidyReport>(command, args);
        setRun({ undo, progress: null, report, error: null });
        if (report.moved + report.neighbours > 0) onMoved();
      } catch (e) {
        setRun({ undo, progress: null, report: null, error: errorText(e) });
      }
      readState();
    },
    [onMoved, readState],
  );

  const tidy = useCallback((chosen: Track[]) => {
    setRun(null);
    setTracks(chosen);
  }, []);
  const undo = useCallback(() => {
    setTracks([]);
    void start(true, "tidy_undo");
  }, [start]);
  const last = state?.last ?? null;
  const tidying = useMemo<Tidying>(() => ({ tidy, undo, last }), [tidy, undo, last]);

  return {
    tidying,
    /** The window, when open. */
    open: tracks !== null,
    tracks: tracks ?? [],
    run,
    templates: state?.templates ?? [],
    /** The template last used, or the one proposed first. */
    template: state?.template ?? "",
    apply: (ids: number[], template: string) => void start(false, "tidy_apply", { ids, template }),
    undo,
    cancel: () => {
      invoke("tidy_cancel").catch(() => {
        // Not stopped: the tidying goes to its end, and says so.
      });
    },
    close: () => {
      setTracks(null);
      setRun(null);
    },
  };
}
