// What a button says under the mouse, said under the keyboard too (KAN-191).
// The browser shows a `title` to the mouse alone: here, a moment after the
// keys bring the focus on one, its words come under it. A screen reader
// already reads them: this is only to be seen.
// It knows whether the keyboard leads, and says it for the lists (data-keys,
// KAN-203): a click gives one the focus without a ring, and the browser
// leaves it so when the arrows then move its row.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeBeside, placeUnder, putMenu } from "../lib/menuPlace";

/** How long the focus rests on a button before its words show, as for the mouse. */
export const TIP_MS = 500;

/** The keys that move the focus, or the row of a list. */
const MOVES = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

interface Tip {
  on: HTMLElement;
  text: string;
}

/** What is left to say of a button: nothing when it already shows its `title`. */
function hintOf(on: HTMLElement): string {
  return on.title === on.textContent.trim() ? "" : on.title;
}

export function FocusTips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    /** The last thing used was the keyboard: a click shows nothing more. */
    let keyboard = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      setTip(null);
    };
    const root = document.documentElement;
    const onKey = (event: KeyboardEvent) => {
      keyboard = true;
      if (MOVES.has(event.key)) root.dataset.keys = "";
      hide();
    };
    const onPointer = () => {
      keyboard = false;
      delete root.dataset.keys;
      hide();
    };
    const onFocus = (event: FocusEvent) => {
      hide();
      const on = event.target as HTMLElement;
      if (!keyboard || !hintOf(on)) return;
      timer = setTimeout(() => {
        // Read now: what it says may have changed since (« Pause »).
        setTip({ on, text: hintOf(on) });
      }, TIP_MS);
    };
    /** The button went from under its words. */
    const onMove = () => {
      setTip(null);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", hide);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      clearTimeout(timer);
      delete root.dataset.keys;
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip) return;
    const button = tip.on.getBoundingClientRect();
    // Beside an entry of a menu: under it, they would hide the next one.
    const place = tip.on.closest('[role="menu"]') ? placeBeside : placeUnder;
    putMenu(box.current as HTMLDivElement, (size, view) => place(button, size, view));
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={box} className="focus-tip" aria-hidden="true">
      {tip.text}
    </div>,
    document.body,
  );
}
