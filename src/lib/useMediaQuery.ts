// Whether a media query of the window matches, followed as it changes:
// Windows' theme, its fewer animations.
import { useEffect, useMemo, useState } from "react";

export function useMediaQuery(query: string): boolean {
  // jsdom (the component tests) has no matchMedia, despite its types.
  const list = useMemo(
    () => (typeof window.matchMedia === "function" ? window.matchMedia(query) : null),
    [query],
  );
  const [matches, setMatches] = useState(() => list?.matches ?? false);
  useEffect(() => {
    if (!list) return;
    const change = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    list.addEventListener("change", change);
    return () => {
      list.removeEventListener("change", change);
    };
  }, [list]);
  return matches;
}
