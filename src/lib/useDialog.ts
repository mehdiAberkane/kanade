// What every window of Kanade does with the keyboard and the mouse
// (KAN-177, Dialog.tsx): its first answer has the focus, and what had it
// before gets it back; Tab stays inside; Escape and a click beside it close
// it, unless files are being written.
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

const WINDOW = '[aria-modal="true"]';
/** What Tab stops on; of a group of radio buttons, the one checked. */
const CONTROLS = ["a[href]", "button", "select", "input:not([type=radio])", "input:checked"]
  .map((control) => `${control}:not(:disabled)`)
  .join(", ");

type Box = RefObject<HTMLElement | null>;

/** What had the focus before each window open. */
const openers = new WeakMap<Element, HTMLElement | null>();

/**
 * Puts the focus on the first answer of `box` (`data-first`), else on its
 * first control, else on the box itself; again at each `step` of what it
 * shows. Set in the same commit as what it focuses: the focus is never left
 * on the page in between, where a key typed would be lost.
 */
export function useFirstFocus(box: Box, step?: string) {
  useLayoutEffect(() => {
    const shown = box.current as HTMLElement;
    const first =
      shown.querySelector<HTMLElement>("[data-first]:not(:disabled)") ??
      shown.querySelector<HTMLElement>(CONTROLS) ??
      shown;
    first.focus();
  }, [box, step]);
}

interface Options {
  /** Files are being written: neither Escape nor a click beside it closes it. */
  busy: boolean;
  step: string | undefined;
  onClose: () => void;
}

/** `box` is the window, in its backdrop. */
export function useDialog(box: Box, { busy, step, onClose }: Options) {
  // Taken at the first render, before a panel inside takes the focus. In a
  // window that this one replaces, what opened that one gets it back.
  const [opener] = useState(() => {
    const active = document.activeElement as HTMLElement | null;
    const inside = active?.closest(WINDOW);
    return { active, before: inside ? openers.get(inside) : null };
  });
  useLayoutEffect(() => {
    const { active, before } = opener;
    openers.set(box.current as HTMLElement, before ?? active);
    return () => {
      (active?.isConnected ? active : before)?.focus();
    };
  }, [box, opener]);

  useFirstFocus(box, step);

  // Captured: before the page's own Escape (an album's « back »).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const shown = box.current as HTMLElement;
      // Two of them: the keys are the last one's.
      if ([...document.querySelectorAll(WINDOW)].pop() !== shown) return;
      const at = document.activeElement as HTMLElement;
      if (event.key === "Escape") {
        // A panel inside closes itself first (TagTools).
        if (at.closest("[data-escape]")) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      } else if (event.key === "Tab") {
        // The browser goes from one control to the next; past the last one,
        // or from outside, back to the first.
        const controls = [...shown.querySelectorAll<HTMLElement>(CONTROLS)];
        if (event.shiftKey) controls.reverse();
        if (at !== controls[controls.length - 1] && at !== shown && shown.contains(at)) return;
        event.preventDefault();
        if (controls.length > 0) controls[0].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [box, busy, onClose]);

  // Pressed and let go beside it: a text selected from inside and let go
  // outside closes nothing. Nor does a click while something typed would be
  // lost (`data-unsaved`): Escape and « Annuler » say it more clearly.
  useEffect(() => {
    const shown = box.current as HTMLElement;
    const backdrop = shown.parentElement as HTMLElement;
    let pressed = false;
    const down = (event: MouseEvent) => {
      pressed = event.target === backdrop;
      // The focus stays where it is.
      if (pressed) event.preventDefault();
    };
    const click = (event: MouseEvent) => {
      if (!pressed || event.target !== backdrop) return;
      if (!busy && !shown.querySelector("[data-unsaved]")) onClose();
    };
    backdrop.addEventListener("mousedown", down);
    backdrop.addEventListener("click", click);
    return () => {
      backdrop.removeEventListener("mousedown", down);
      backdrop.removeEventListener("click", click);
    };
  }, [box, busy, onClose]);
}
