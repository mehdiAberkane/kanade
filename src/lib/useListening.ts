// The listening history (KAN-50) as `listening_history` gives it, made
// ready to count, and read again when a listen is written (`track-heard`)
// or the data imported (`libraries-changed`).
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { PLAYER_EVENTS } from "./audio";
import { errorText, LIBRARY_EVENTS } from "./libraries";
import { prepare, type History, type Listening } from "./listening";
import { useTauriEvents } from "./useLibraries";

interface Read {
  /** null until the first answer, and when it failed. */
  listening: Listening | null;
  error: string | null;
}

export function useListening(): Read {
  const [read, setRead] = useState<Read>({ listening: null, error: null });
  /**
   * The last read asked; moved on when the page goes too. An answer for
   * an earlier one is old: another is on its way, or nobody waits.
   */
  const asked = useRef(0);

  const ask = useCallback(() => {
    asked.current += 1;
    const mine = asked.current;
    void invoke<History>("listening_history")
      .then(
        (history): Read => ({ listening: prepare(history), error: null }),
        (e: unknown): Read => ({ listening: null, error: errorText(e) }),
      )
      .then((answer) => {
        if (mine === asked.current) setRead(answer);
      });
  }, []);

  useEffect(() => {
    ask();
    return () => {
      asked.current += 1;
    };
  }, [ask]);

  useTauriEvents(
    useCallback(
      () => [listen(PLAYER_EVENTS.heard, ask), listen(LIBRARY_EVENTS.changed, ask)],
      [ask],
    ),
  );

  return read;
}
