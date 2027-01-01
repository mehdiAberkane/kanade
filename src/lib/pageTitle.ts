// Where the keyboard is once a page opens (KAN-191): on its title, so that a
// screen reader says it, the keys of the player answer, and Tab goes on from
// there. Not when the page already put it somewhere (a track shown, a folder
// left), nor when one is typing.
import { useEffect, useRef } from "react";
import { windowOpen } from "./keys";
import type { Page } from "./navigation";

/**
 * Puts the keyboard on the title of the page, at each other page, and when
 * what had it left with the place left (`id`, its number).
 */
export function usePageTitle(page: Page, id: number): void {
  const seen = useRef({ page, id });
  useEffect(() => {
    const before = seen.current;
    seen.current = { page, id };
    if (before.id === id) return;
    const at = document.activeElement;
    const main = document.querySelector("main");
    const lost = at === null || at === document.body;
    if (!main || windowOpen() || (!lost && before.page === page)) return;
    if (main.contains(at) || at?.matches("input, textarea")) return;
    // A page that is still reading has no title yet: the page itself.
    const title = main.querySelector("h1") ?? main;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [page, id]);
}
