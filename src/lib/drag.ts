// Dragging by the pointer's events: Tauri keeps HTML's drag and drop for the
// files of Windows (DropZone.tsx).
import type { PointerEvent as ReactPointerEvent } from "react";

/** Moved this far, in pixels, a press is a drag. */
export const DRAG_START = 5;
/** This close to the top or the bottom of a list, a drag scrolls it. */
export const DRAG_EDGE = 32;
/** How far it scrolls at each move. */
const DRAG_SCROLL = 24;

/** The click a drop makes is not a click on what was dragged: it would open or play it. */
export function swallowClick() {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, true);
  setTimeout(() => {
    window.removeEventListener("click", swallow, true);
  }, 0);
}

/** A drag at this height scrolls what it is over, near its top or its bottom. */
export function scrollAtEdge(list: HTMLElement, y: number) {
  const { top, bottom, height } = list.getBoundingClientRect();
  if (height === 0) return;
  if (y < top + DRAG_EDGE) list.scrollTop -= DRAG_SCROLL;
  else if (y > bottom - DRAG_EDGE) list.scrollTop += DRAG_SCROLL;
}

interface Drag {
  /** At each move: what is under the pointer, and where it is. */
  over: (under: Element | null, y: number, x: number) => void;
  /** Where it is let go. */
  drop: (under: Element | null, y: number, x: number) => void;
  /** Let go, or given up by Escape. */
  end: () => void;
}

/**
 * Follows a press of the main button until it is let go: a drag once it moved
 * far enough, else the click it is. Escape gives the drag up.
 */
export function followDrag(event: ReactPointerEvent, { over, drop, end }: Drag) {
  if (event.button !== 0) return;
  const { clientX, clientY } = event;
  let dragging = false;
  const under = (e: PointerEvent) => document.elementFromPoint(e.clientX, e.clientY);
  const move = (e: PointerEvent) => {
    if (!dragging && Math.hypot(e.clientX - clientX, e.clientY - clientY) < DRAG_START) return;
    dragging = true;
    over(under(e), e.clientY, e.clientX);
  };
  // A cover pressed: the browser would drag the image itself, and end this.
  const keep = (e: Event) => {
    e.preventDefault();
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("dragstart", keep);
    if (dragging) end();
  };
  const up = (e: PointerEvent) => {
    stop();
    if (!dragging) return;
    swallowClick();
    drop(under(e), e.clientY, e.clientX);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!dragging || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    stop();
    // The button is still down: letting it go is no click either.
    window.addEventListener("pointerup", swallowClick, { once: true });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("dragstart", keep);
}
