// Whether a media query of the window matches, followed as it changes:
// Windows' theme, its fewer animations.
import { useEffect, useMemo, useState } from "react";

export function useMediaQuery(query: string): boolean {
  // WebView2 has it, and jsdom since 31.2 (its lists never match).
  const list = useMemo(() => window.matchMedia(query), [query]);
  const [matches, setMatches] = useState(() => list.matches);
  useEffect(() => {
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
