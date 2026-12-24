// The edge between a column of the médiathèque and what is beside it
// (KAN-155): dragged, or moved with the arrows, it makes the column wider or
// narrower; a double click gives it its first width back.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  applyWidths,
  clampWidth,
  FIRST_WIDTHS,
  WIDTH_OF,
  WIDTHS,
  type Column,
  type Side,
} from "../lib/arrangement";
import { useAppearance } from "../lib/useAppearance";

/** How far an arrow moves it, in pixels. */
const STEP = 16;

/** The width of the column an edge is beside, less than chosen in a narrow window. */
function widthBeside(edge: HTMLElement | null, side: Side): number {
  const column = side === "left" ? edge?.previousElementSibling : edge?.nextElementSibling;
  return column instanceof HTMLElement ? column.offsetWidth : 0;
}

export function ColumnEdge({
  column,
  side,
  label,
}: {
  column: Column;
  /** Where the column is: its edge comes after it at the left, before it at the right. */
  side: Side;
  label: string;
}) {
  const { appearance, update } = useAppearance();
  const { arrangement } = appearance;
  const { field, variable } = WIDTH_OF[column];
  const chosen = arrangement[field];
  const edge = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; width: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [shown, setShown] = useState(FIRST_WIDTHS[column]);
  const [least, most] = WIDTHS[column];
  const away = side === "left" ? 1 : -1;

  const measured = () => widthBeside(edge.current, side) || (chosen ?? FIRST_WIDTHS[column]);

  // Once the page has the new width.
  useEffect(() => {
    setShown(widthBeside(edge.current, side) || (chosen ?? FIRST_WIDTHS[column]));
  }, [chosen, column, side]);

  /** Shown at once, on <html> alone: the page is not drawn again at each move. */
  function show(width: number): number {
    const kept = clampWidth(column, width);
    document.documentElement.style.setProperty(variable, `${String(kept)}px`);
    return kept;
  }

  /** Kept as the window shows it, never wider than what was seen. */
  function keep(width: number) {
    const wanted = show(width);
    const kept = clampWidth(column, widthBeside(edge.current, side) || wanted);
    update({ arrangement: { ...arrangement, [field]: kept } });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { from: event.clientX, width: measured(), moved: false };
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const going = drag.current;
    if (!going || (!going.moved && event.clientX === going.from)) return;
    going.moved = true;
    show(going.width + (event.clientX - going.from) * away);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const going = drag.current;
    drag.current = null;
    setDragging(false);
    if (going?.moved) keep(going.width + (event.clientX - going.from) * away);
  }

  /** Windows took the pointer: as it was. */
  function onPointerCancel() {
    drag.current = null;
    setDragging(false);
    applyWidths(document.documentElement, arrangement);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Alt+← and Alt+→ are the history's (App).
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const width = {
      ArrowLeft: measured() - STEP * away,
      ArrowRight: measured() + STEP * away,
      Home: least,
      End: most,
    }[event.key];
    if (width === undefined) return;
    // Not the player's ← and → (KAN-75).
    event.preventDefault();
    keep(width);
  }

  return (
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- a separator that takes the focus and has a value is a widget (WAI-ARIA, « window splitter »); the rule only knows the still one
    <div
      ref={edge}
      className={dragging ? "column-edge dragging" : "column-edge"}
      data-column={column}
      data-side={side}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuenow={shown}
      aria-valuetext={`${String(shown)} pixels`}
      // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- the same: the arrows move it
      tabIndex={0}
      title="Glisser pour changer la largeur, double clic pour revenir à celle d'origine"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onFocus={() => {
        // The window may have changed since.
        setShown(measured());
      }}
      onDoubleClick={() => {
        update({ arrangement: { ...arrangement, [field]: null } });
      }}
    />
  );
}
