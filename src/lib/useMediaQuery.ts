// Whether a media query of the window matches, followed as it changes:
// Windows' theme, its fewer animations, the room a layout needs.
import { useEffect, useMemo, useState } from "react";

export function useMediaQuery(query: string): boolean {
  // WebView2 has it, and jsdom since 31.2 (its lists never match).
  const list = useMemo(() => window.matchMedia(query), [query]);
  /** What was last heard, of the query it was heard for. */
  const [heard, setHeard] = useState<{ list: MediaQueryList; matches: boolean } | null>(null);
  useEffect(() => {
    const change = (event: MediaQueryListEvent) => {
      setHeard({ list, matches: event.matches });
    };
    list.addEventListener("change", change);
    return () => {
      list.removeEventListener("change", change);
    };
  }, [list]);
  return heard?.list === list ? heard.matches : list.matches;
}
