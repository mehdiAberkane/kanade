// The health reports ignored and the groups said not to be duplicates
// (KAN-28, KAN-9), as the Santé and Doublons pages share them: kept in the
// database as one list, written whole on each change.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "./libraries";

/** The set with `key` added, or taken out when it was there. */
function flipped(set: Set<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/**
 * The keys ignored, and how to ignore one or show it again. Each change shows
 * at once; the writes go one after the other, each with every change made
 * before it, so two clicks never end in the database in the wrong order, and
 * a write refused undoes its own change only (KAN-89).
 */
export function useIgnored(setFailure: (failure: string | null) => void) {
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  /** What the database is to hold once the writes queued are done. */
  const wanted = useRef<Set<string>>(new Set());
  /** The read, then each write, in turn. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Changes not yet written: the screen shows them already. */
  const waiting = useRef(0);

  useEffect(() => {
    queue.current = invoke<string[]>("health_ignored_get").then(
      (kept) => {
        wanted.current = new Set(kept);
        // Changes made meanwhile come after the read, and show it at their end.
        if (waiting.current === 0) setIgnored(new Set(kept));
      },
      (e: unknown) => {
        setFailure(errorText(e));
      },
    );
  }, [setFailure]);

  const toggle = useCallback(
    (key: string): Promise<void> => {
      setIgnored((now) => flipped(now, key));
      setFailure(null);
      waiting.current += 1;
      const written = queue.current.then(async () => {
        wanted.current = flipped(wanted.current, key);
        try {
          await invoke("health_ignored_set", { ignored: [...wanted.current] });
        } catch (e) {
          // Only this change is undone: those queued after it stay.
          wanted.current = flipped(wanted.current, key);
          setFailure(errorText(e));
        }
        waiting.current -= 1;
        // The last write done: the screen shows what the database holds.
        if (waiting.current === 0) setIgnored(new Set(wanted.current));
      });
      queue.current = written;
      return written;
    },
    [setFailure],
  );

  return { ignored, toggle };
}
