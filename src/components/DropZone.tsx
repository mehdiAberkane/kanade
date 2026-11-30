import { useCallback, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { COVER_EVENTS, coverDrop, type CoverDropped } from "../lib/coverEdit";
import { dropLines, errorText, LIBRARY_EVENTS, type DropReport } from "../lib/libraries";
import { useTauriEvents } from "../lib/useLibraries";

/**
 * A folder dragged over the window: a veil says it will become a library.
 * Windows hands the dropped paths to the Rust side, which checks and adds
 * them, then says here what it did. While a cover window is open, an image
 * dropped becomes the cover (KAN-33).
 */
export function DropZone() {
  /** What a drop would do, while something is dragged over the window. */
  const [over, setOver] = useState<"library" | "cover" | null>(null);
  const [lines, setLines] = useState<string[]>([]);

  useTauriEvents(
    useCallback(
      () => [
        listen("tauri://drag-enter", () => {
          setOver(coverDrop.open ? "cover" : "library");
        }),
        listen("tauri://drag-leave", () => {
          setOver(null);
        }),
        listen("tauri://drag-drop", () => {
          setOver(null);
        }),
        listen<DropReport>(LIBRARY_EVENTS.dropped, ({ payload }) => {
          setLines(dropLines(payload));
        }),
        // An image with no cover window to take it.
        listen<CoverDropped>(COVER_EVENTS.dropped, ({ payload }) => {
          if (coverDrop.open) return;
          setLines([
            payload.error
              ? errorText(payload.error)
              : "Pour changer une pochette, ouvre « Pochette… » sur un album, puis dépose l'image dessus.",
          ]);
        }),
      ],
      [],
    ),
  );

  return (
    <>
      {over && (
        <div className="drop-overlay" aria-hidden="true">
          <p>
            {over === "cover"
              ? "Dépose l'image pour en faire la pochette"
              : "Dépose un dossier pour l'ajouter comme bibliothèque"}
          </p>
        </div>
      )}
      {lines.length > 0 && (
        <div className="drop-notice" role="status">
          <ul>
            {lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <button
            className="btn"
            onClick={() => {
              setLines([]);
            }}
          >
            Fermer
          </button>
        </div>
      )}
    </>
  );
}
