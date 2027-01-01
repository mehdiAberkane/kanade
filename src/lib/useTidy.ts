// The tidying as the music's page runs it (KAN-29): which tracks it tidies,
// the preview of their new paths, the tidying with its progress and its
// report, and the last tidying, which the track menu offers to undo. One
// that moved every file closes the window and is said, with « Annuler »
// (KAN-176); one that left some keeps it open to say which. Each is a
// gesture Ctrl+Z undoes (KAN-215).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText } from "./libraries";
import { say } from "./notices";
import {
  isWhole,
  reportText,
  reportTitle,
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
import { againAction, did, lastOf, takeBack, type Gesture } from "./undo";
import { useAlive } from "./useAlive";
import { useTauriEvents } from "./useLibraries";
import { useQuiet } from "./useQuiet";

/** What the track menu can do with the files' places. */
export interface Tidying {
  /** Opens the tidying on these tracks. */
  tidy: (tracks: Track[]) => void;
  /** Puts back the files of the last tidying, and says what came of it. */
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

/** The last tidying said takes the place of the one before. */
const KEY = "tidy";
/** Said once files moved: the last tidying is another, wherever it is offered. */
const TIDIED = "kanade:tidied";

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
  useEffect(() => {
    readState();
    window.addEventListener(TIDIED, readState);
    return () => {
      window.removeEventListener(TIDIED, readState);
    };
  }, [readState]);
  const alive = useAlive();
  const { quiet, begin, end } = useQuiet();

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

  const close = useCallback(() => {
    setTracks(null);
    setRun(null);
  }, []);

  /**
   * Tidies, and says it: `made` is what undoes it. Without it, it is the
   * undo itself, of the gesture `undone`. Whether files moved.
   */
  const start = useCallback(
    async (
      command: string,
      args?: Record<string, unknown>,
      { made, undone }: { made?: (text: string) => Gesture; undone?: Gesture } = {},
    ) => {
      const undo = !made;
      let moved = false;
      setRun({ undo, progress: null, report: null, error: null });
      try {
        const report = await invoke<TidyReport>(command, args);
        moved = report.moved + report.neighbours > 0;
        if (moved) onMoved();
        const text = `${reportTitle(report, undo)} : ${reportText(report, undo)}.`;
        const gesture = moved ? made?.(text) : undefined;
        if (gesture) did(gesture);
        if (!isWhole(report) && alive.current) {
          setRun({ undo, progress: null, report, error: null });
        } else {
          close();
          const action = moved ? againAction(undone) : undefined;
          say({ key: KEY, text, error: !isWhole(report), gesture, action });
        }
      } catch (e) {
        if (undo) {
          close();
          say({ key: KEY, text: errorText(e), error: true });
        } else {
          setRun({ undo, progress: null, report: null, error: errorText(e) });
        }
      }
      window.dispatchEvent(new Event(TIDIED));
      return moved;
    },
    [onMoved, close, alive],
  );
  /** Runs what was asked from a notice, a key or a menu: its window opens if it lasts. */
  const quietly = useCallback(
    async (doing: () => Promise<boolean>) => {
      setTracks([]);
      begin();
      const moved = await doing();
      end();
      return moved;
    },
    [begin, end],
  );
  /** Puts everything back. */
  const undoNow = useCallback(
    (undone?: Gesture) => quietly(() => start("tidy_undo", undefined, { undone })),
    [quietly, start],
  );
  const apply = useCallback(
    (ids: number[], template: string) => {
      const go = () =>
        start(
          "tidy_apply",
          { ids, template },
          {
            made: (text) => {
              const gesture: Gesture = {
                kind: "tidy",
                done: text,
                undone: null,
                undo: () => undoNow(gesture),
                redo: () => quietly(go),
                renews: true,
              };
              return gesture;
            },
          },
        );
      void go();
    },
    [start, undoNow, quietly],
  );

  const tidy = useCallback((chosen: Track[]) => {
    setRun(null);
    setTracks(chosen);
  }, []);
  const undo = useCallback(() => {
    const gesture = lastOf("tidy");
    void (gesture ? takeBack(gesture) : undoNow());
  }, [undoNow]);
  const last = state?.last ?? null;
  const tidying = useMemo<Tidying>(() => ({ tidy, undo, last }), [tidy, undo, last]);

  return {
    tidying,
    /** The window, when open. */
    open: !quiet && tracks !== null,
    tracks: tracks ?? [],
    run,
    templates: state?.templates ?? [],
    /** The template last used, or the one proposed first. */
    template: state?.template ?? "",
    apply,
    undo,
    cancel: () => {
      invoke("tidy_cancel").catch(() => {
        // Not stopped: the tidying goes to its end, and says so.
      });
    },
    close,
  };
}
