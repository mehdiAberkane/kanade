import { useEffect, type ReactNode } from "react";
import { windowOpen } from "../lib/keys";
import { Icon } from "./Icon";

interface Props {
  /** What is open: the page's name, or « Album ». */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * What opens over the wall of covers (KAN-159): an album or a page. Escape,
 * its cross or a click on the wall around it closes it.
 */
export function WallPanel({ label, onClose, children }: Props) {
  // On the window, after the document: an artist's page, a menu or a field
  // that takes the key for itself has already marked it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || windowOpen()) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <>
      <div className="wall-scrim" role="presentation" onClick={onClose} />
      <section className="wall-panel" aria-label={label}>
        <button
          type="button"
          className="round-btn wall-close"
          aria-label="Revenir au mur"
          title="Revenir au mur (Échap)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
        <div className="center-column">{children}</div>
      </section>
    </>
  );
}
