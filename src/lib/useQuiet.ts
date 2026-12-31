import { useCallback, useEffect, useRef, useState } from "react";

/** How long an undo runs before its window opens. */
const QUIET_MS = 400;

/**
 * An undo asked from a notice or a menu (KAN-176) is most often over at
 * once: its window, with the progress and « Arrêter », opens only for one
 * that lasts.
 */
export function useQuiet(): { quiet: boolean; begin: () => void; end: () => void } {
  const [quiet, setQuiet] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const end = useCallback(() => {
    window.clearTimeout(timer.current);
    setQuiet(false);
  }, []);
  const begin = useCallback(() => {
    window.clearTimeout(timer.current);
    setQuiet(true);
    timer.current = window.setTimeout(end, QUIET_MS);
  }, [end]);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  return { quiet, begin, end };
}
