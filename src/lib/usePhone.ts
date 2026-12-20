// « Envoyer vers le téléphone » (KAN-61), from a track's menu, an album's,
// an artist's or a playlist's page. Held by App: the sending starts at
// once, without a window, and goes on while another page is shown; a
// notice at the bottom of the window tells where it stands, then its
// report. The phone's state (found, chosen, the files on their way) is
// read again whenever the window comes back to the front: a phone is
// linked or unlinked outside Kanade.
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
import { errorText } from "./libraries";
import { useTauriEvents } from "./useLibraries";
import { PHONE_EVENTS, type Following, type PhoneState } from "./phone";
import type { SendProgress, SendReport } from "./send";
import type { Track } from "./tracks";

export interface PhoneTarget {
  tracks: Track[];
  /** Playlists sent along, as M3U8 files if the setting says so. */
  playlists?: number[];
  /** What is sent, for the notice. */
  title: string;
}

export type PhoneRun =
  | { kind: "running"; title: string; progress: SendProgress | null }
  | { kind: "done"; title: string; report: SendReport }
  | { kind: "failed"; title: string; error: string };

export interface Phoning {
  /** Null until read. */
  state: PhoneState | null;
  /** Whether a sending to the phone runs. */
  busy: boolean;
  send: (target: PhoneTarget) => void;
  /** The state a setting gave back. */
  replace: (state: PhoneState) => void;
}

export const PhoneContext = createContext<Phoning | null>(null);

/** The phone to send to; null outside App. */
export function usePhoning(): Phoning | null {
  return useContext(PhoneContext);
}

export function usePhone() {
  const [state, setState] = useState<PhoneState | null>(null);
  const [run, setRun] = useState<PhoneRun | null>(null);
  const [shown, setShown] = useState(false);
  /** The tracks' titles, for the report. */
  const [titles, setTitles] = useState(new Map<number, string>());
  const running = useRef(false);

  const read = useCallback(() => {
    invoke<PhoneState>("phone_get").then(setState, () => undefined);
  }, []);

  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
    };
  }, [read]);

  useTauriEvents(
    useCallback(
      () => [
        listen<Following>(PHONE_EVENTS.following, ({ payload }) => {
          setState((before) => before && { ...before, following: payload });
        }),
      ],
      [],
    ),
  );

  const send = useCallback(
    async (target: PhoneTarget) => {
      if (running.current) return;
      running.current = true;
      const { title } = target;
      setTitles(new Map(target.tracks.map((t) => [t.id, t.title])));
      setShown(false);
      setRun({ kind: "running", title, progress: null });
      // Heard until the report: unlistened then, no progress comes after it.
      const unlisten = await listen<SendProgress>(PHONE_EVENTS.progress, (event) => {
        setRun({ kind: "running", title, progress: event.payload });
      });
      try {
        const report = await invoke<SendReport>("phone_send", {
          request: { ids: target.tracks.map((t) => t.id), playlists: target.playlists ?? [] },
        });
        setRun({ kind: "done", title, report });
      } catch (e) {
        setRun({ kind: "failed", title, error: errorText(e) });
      } finally {
        unlisten();
        running.current = false;
        read();
      }
    },
    [read],
  );

  const phoning = useMemo<Phoning>(
    () => ({
      state,
      busy: run?.kind === "running",
      send: (target) => void send(target),
      replace: setState,
    }),
    [state, run, send],
  );

  const cancel = useCallback(() => {
    void invoke("send_cancel");
  }, []);

  const show = useCallback(() => {
    setShown(true);
  }, []);

  /** The report seen: the notice goes. */
  const dismiss = useCallback(() => {
    setShown(false);
    setRun(null);
  }, []);

  return { phoning, run, shown, titles, cancel, show, dismiss };
}
