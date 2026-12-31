import { useCallback, useEffect, useRef, useState } from "react";

/**
 * `onClose`, then the keyboard back to what had it as the menu opened. The
 * same function each time, whatever `onClose` is.
 */
export function useGiveBack(onClose: () => void): () => void {
  const [from] = useState(() => document.activeElement as HTMLElement);
  const closed = useRef(onClose);
  useEffect(() => {
    closed.current = onClose;
  }, [onClose]);
  return useCallback(() => {
    closed.current();
    from.focus({ preventScroll: true });
  }, [from]);
}
