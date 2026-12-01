// « Analyser le volume… » (KAN-35), opened from a track's menu, an album's
// or an artist's page. Held by App: the analysis, which may take hours, goes
// on while its window is closed or another page shown, and a notice at the
// bottom of the window tells where it stands.
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText } from "./libraries";
import {
  LOUDNESS_EVENTS,
  type LoudnessProgress,
  type LoudnessReport,
  type LoudnessRequest,
} from "./loudness";
import type { Track } from "./tracks";

export interface LoudnessTarget {
  tracks: Track[];
  /** What is analysed, for the window's title. */
  title: string;
}

export interface Analysing {
  open: (target: LoudnessTarget) => void;
}

export const LoudnessContext = createContext<Analysing | null>(null);

/** The window to analyse the loudness; null outside App. */
export function useAnalysing(): Analysing | null {
  return useContext(LoudnessContext);
}

export type LoudnessRun =
  | { kind: "running"; progress: LoudnessProgress | null }
  | { kind: "done"; report: LoudnessReport }
  | { kind: "failed"; error: string };

export function useLoudness() {
  const [target, setTarget] = useState<LoudnessTarget | null>(null);
  const [shown, setShown] = useState(false);
  const [run, setRun] = useState<LoudnessRun | null>(null);
  /** The tracks' titles, for the report. */
  const [titles, setTitles] = useState(new Map<number, string>());
  const running = useRef(false);

  const analysing = useMemo<Analysing>(
    () => ({
      open: (next) => {
        // While one runs, its window comes back; else a new one opens.
        if (!running.current) {
          setTarget(next);
          setRun(null);
        }
        setShown(true);
      },
    }),
    [],
  );

  const start = useCallback(async (request: LoudnessRequest, named: Map<number, string>) => {
    running.current = true;
    setTitles(named);
    setRun({ kind: "running", progress: null });
    // Heard until the report: unlistened then, no progress comes after it.
    const unlisten = await listen<LoudnessProgress>(LOUDNESS_EVENTS.progress, (event) => {
      setRun({ kind: "running", progress: event.payload });
    });
    try {
      const report = await invoke<LoudnessReport>("loudness_start", { request });
      setRun({ kind: "done", report });
    } catch (e) {
      setRun({ kind: "failed", error: errorText(e) });
    } finally {
      unlisten();
      running.current = false;
    }
  }, []);

  const cancel = useCallback(() => {
    void invoke("loudness_cancel");
  }, []);

  /** Hidden; once the report is seen, forgotten. */
  const close = useCallback(() => {
    setShown(false);
    if (!running.current) {
      setRun(null);
      setTarget(null);
    }
  }, []);

  const show = useCallback(() => {
    setShown(true);
  }, []);

  return { analysing, target, shown, run, titles, start, cancel, close, show };
}
