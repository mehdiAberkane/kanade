import { useEffect, useRef, type RefObject } from "react";

/**
 * Whether what uses it is still in the page: a notice's « Annuler » (KAN-176)
 * can be pressed once the page that offered it is gone.
 */
export function useAlive(): RefObject<boolean> {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}
