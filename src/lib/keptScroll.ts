// The scroll of a page, kept with its place in the history (KAN-167): gone
// back to, it is where it was left. The lists that draw only their rows on
// screen keep their own (TrackTable, AlbumGrid, CoverList).
import { useLayoutEffect, type RefObject } from "react";
import { scrollerOf } from "./follow";
import { useNavigation, type Step } from "./navigation";

/** What a page still reads as it opens makes it taller: its scroll waits this long. */
const REACH_MS = 2000;

/** The scroll of what holds `page`: itself, or on the wall the page around it. */
export function useKeptScroll(page: RefObject<HTMLElement | null>, name: string) {
  const { id, kept, keep } = useNavigation();
  useLayoutEffect(() => {
    // Set: the page is drawn.
    const element = page.current as HTMLElement;
    // None for a page drawn alone, in a test.
    const root = element.closest("main");
    if (!root) return;
    // Asked for each time: what a page starts with changes once it is read.
    const inside = () => element.firstElementChild as HTMLElement;
    const wanted = (kept(name) as number | undefined) ?? 0;
    const until = performance.now() + REACH_MS;
    let frame = 0;
    const reach = () => {
      const around = scrollerOf(inside());
      // Not what scrolls the whole page away, a column of Modules.
      const there = around !== null && root.contains(around);
      if (there) around.scrollTop = wanted;
      const far = Math.abs((there ? around.scrollTop : 0) - wanted) > 1;
      frame = far && performance.now() < until ? requestAnimationFrame(reach) : 0;
    };
    reach();
    // The user scrolls meanwhile: theirs.
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const onScroll = ({ target }: Event) => {
      if (frame === 0 && target instanceof HTMLElement && target.contains(inside())) {
        keep(name, target.scrollTop);
      }
    };
    root.addEventListener("wheel", stop, { passive: true });
    root.addEventListener("pointerdown", stop);
    root.addEventListener("keydown", stop);
    // Captured: a scroll does not bubble.
    root.addEventListener("scroll", onScroll, true);
    return () => {
      stop();
      root.removeEventListener("wheel", stop);
      root.removeEventListener("pointerdown", stop);
      root.removeEventListener("keydown", stop);
      root.removeEventListener("scroll", onScroll, true);
    };
    // Once per place: what it keeps is read as it is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, [id]);
}

/** Escape goes back to the last step of `trail`; nowhere without one. */
export function useEscapeBack(trail: Step[]) {
  const last = trail.length > 0 ? trail[trail.length - 1] : null;
  useLayoutEffect(() => {
    if (!last) return;
    const onKey = (event: KeyboardEvent) => {
      // A menu or a window closes itself on Escape: not the page then.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      last.go();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [last]);
}

/**
 * A page opened over a list, an album's or an artist's: the keyboard goes to
 * its name, Escape goes back, and it is where it was left (KAN-167).
 */
export function useOpenedPage(
  page: RefObject<HTMLElement | null>,
  name: RefObject<HTMLHeadingElement | null>,
  trail: Step[],
) {
  useLayoutEffect(() => {
    // A search typed over it goes on.
    if (!document.activeElement?.matches("input")) name.current?.focus({ preventScroll: true });
    // As it opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as said
  }, []);
  useKeptScroll(page, "scroll");
  useEscapeBack(trail);
}
