import { carriedText, useCarried } from "../lib/carry";

/** How far from the pointer what is said stays. */
const ASIDE = 14;

/**
 * Tracks dragged out of a list (KAN-184): how many, beside the pointer, and
 * what would take them, drawn around. Toward the middle of the window, so
 * that it is read whole over the queue's button, in a corner.
 */
export function CarriedTracks() {
  const carried = useCarried();
  if (!carried) return null;
  const { x, y, box } = carried;
  return (
    <div aria-hidden="true">
      {box && (
        <div
          className="drop-target drop-target-on"
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        />
      )}
      <p
        className="carried"
        style={{
          ...(x > window.innerWidth / 2
            ? { right: window.innerWidth - x + ASIDE }
            : { left: x + ASIDE }),
          ...(y > window.innerHeight / 2
            ? { bottom: window.innerHeight - y + ASIDE }
            : { top: y + ASIDE }),
        }}
      >
        {carriedText(carried)}
      </p>
    </div>
  );
}
