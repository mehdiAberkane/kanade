import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { placeMenu, placeUnder, putMenu } from "../lib/menuPlace";
import { columnById, defaultColumns, type TrackView } from "../lib/tracks";
import { Icon } from "./Icon";
import { SettingBox } from "./SettingBox";

/** Where the panel is open: under its button, or at the pointer; closed (null). */
export type ColumnsAt = "button" | { x: number; y: number } | null;

/** Which columns the list shows, and in what order. */
export function ColumnsMenu({
  view,
  onView,
  at,
  onAt,
  sorts,
}: {
  view: TrackView;
  onView: (view: TrackView) => void;
  at: ColumnsAt;
  onAt: (at: ColumnsAt) => void;
  /** The list sorts by its columns: not a playlist, in its own order. */
  sorts: boolean;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = at !== null;

  // Under its button or at the pointer, in the window; before it is drawn.
  useLayoutEffect(() => {
    if (at === null) return;
    const opened = panel.current as HTMLDivElement;
    const put = () => {
      putMenu(opened, (size, view) =>
        at === "button"
          ? placeUnder((button.current as HTMLButtonElement).getBoundingClientRect(), size, view)
          : placeMenu(at.x, at.y, size, view),
      );
    };
    put();
    opened.focus();
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("resize", put);
    };
  }, [at]);

  // Échap closes the panel, wherever the focus is; so does a press outside.
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The panel only: not a step back of the page it is on.
      event.preventDefault();
      onAt(null);
      button.current?.focus();
    };
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) onAt(null);
    };
    // Captured: before the page's own Escape, which then sees it handled.
    document.addEventListener("keydown", escape, true);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("mousedown", outside);
    };
  }, [open, onAt]);

  function move(from: number, to: number) {
    const columns = view.columns.slice();
    const [moved] = columns.splice(from, 1);
    columns.splice(to, 0, moved);
    onView({ ...view, columns });
  }

  const choices = open && (
    <div
      ref={panel}
      id={id}
      className="columns-panel"
      role="group"
      tabIndex={-1}
      aria-label="Colonnes de la liste"
    >
      {sorts && (
        <p className="columns-sort">
          <SettingBox name="ignoreArticles" title="Articles ignorés : The, A, An, Le, La, Les, L'.">
            Trier sans les articles (« The Beatles » à B)
          </SettingBox>
        </p>
      )}
      <ul>
        {view.columns.map((column, i) => {
          const label = columnById(column.id)?.label ?? column.id;
          return (
            <li key={column.id}>
              <label>
                <input
                  type="checkbox"
                  checked={column.visible}
                  // The title stays: a list without it says nothing.
                  disabled={column.id === "title"}
                  onChange={(event) => {
                    onView({
                      ...view,
                      columns: view.columns.map((c) =>
                        c.id === column.id ? { ...c, visible: event.target.checked } : c,
                      ),
                    });
                  }}
                />
                {label}
              </label>
              <button
                type="button"
                className="btn btn-small btn-quiet icon"
                aria-label={`Monter ${label}`}
                disabled={i === 0}
                onClick={() => {
                  move(i, i - 1);
                }}
              >
                <Icon name="up" size={16} />
              </button>
              <button
                type="button"
                className="btn btn-small btn-quiet icon"
                aria-label={`Descendre ${label}`}
                disabled={i === view.columns.length - 1}
                onClick={() => {
                  move(i, i + 1);
                }}
              >
                <Icon name="down" size={16} />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="hint">
        Dans la liste : glisse un en-tête pour déplacer sa colonne, ou son bord pour l’élargir
        (double clic : largeur automatique). Maj+clic trie ensuite par une seconde colonne.
      </p>
      <div className="library-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onView({ ...view, columns: defaultColumns(view.covers ?? false) });
          }}
        >
          Rétablir les colonnes
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onAt(null);
            button.current?.focus();
          }}
        >
          Fermer
        </button>
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn action-btn"
        aria-label="Colonnes"
        title="Choisir les colonnes et leur ordre"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          onAt(open ? null : "button");
        }}
      >
        <Icon name="columns" size={16} />
        <span className="action-word">Colonnes</span>
      </button>
      {/* On the page itself: a panel of glass would place it from its own
          corner, not the window's (KAN-136). */}
      {choices && createPortal(choices, document.body)}
    </>
  );
}
