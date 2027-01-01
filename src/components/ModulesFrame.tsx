// The Modules layout (KAN-157): the player, the equalizer, the queue and the
// library as blocks in one to three columns, after the separate windows of
// the players of the nineties. A title bar moves each one, folds it to that
// title or hides it; « Modules », in the top bar, puts one back. What goes
// where is worked out in lib/modules.ts.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useAudio } from "../lib/audio";
import { formatNumber } from "../lib/libraries";
import { playerRefused } from "../lib/notices";
import {
  fitted,
  folding,
  growing,
  hiding,
  MODULES,
  noRoomForThree,
  noRoomForTwo,
  placed,
  placeText,
  shownColumns,
  spotAfter,
  spotAt,
  widthOf,
  type ColumnBox,
  type ModuleId,
  type Modules,
  type Move,
  type Spot,
} from "../lib/modules";
import { useAppearance } from "../lib/useAppearance";
import { useMediaQuery } from "../lib/useMediaQuery";
import { EqualizerBlock } from "./EqualizerSettings";
import { Icon } from "./Icon";
import { PlayerBlock } from "./NowPlaying";
import { QueueBlock } from "./QueuePanel";
import { DRAG_START } from "./TrackTable";

const MOVES: Partial<Record<string, Move>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** How far to a side a block is pulled before it may make a column of its own. */
const SIDEWAYS = 24;

/** A block dragged, and where it would go: null where it already is. */
interface Dragged {
  id: ModuleId;
  spot: Spot | null;
  /** The line that shows it, from the corner of the frame. */
  line: { left: number; top: number; width: number; height: number } | null;
}

/** `library`: the pages and the page shown, the same element wherever it goes. */
export function ModulesFrame({ library }: { library: ReactNode }) {
  const { appearance, update } = useAppearance();
  const { modules: kept, textSize } = appearance;
  const audio = useAudio(playerRefused);
  const three = !useMediaQuery(noRoomForThree(textSize));
  const two = !useMediaQuery(noRoomForTwo(textSize));
  const most = two ? (three ? 3 : 2) : 1;
  /** As this window shows them: in fewer columns when it is narrow. */
  const modules = useMemo(() => fitted(kept, most), [kept, most]);
  const frame = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Dragged | null>(null);
  /** Where the block just moved with the keyboard is, for who does not see it. */
  const [said, setSaid] = useState("");

  const change = (next: Modules) => {
    update({ modules: next });
  };

  // A block that changes places keeps the keyboard on its handle.
  const moved = useRef<ModuleId | null>(null);
  useLayoutEffect(() => {
    if (!moved.current) return;
    frame.current
      ?.querySelector<HTMLElement>(`[data-module="${moved.current}"] .module-grip`)
      ?.focus();
    moved.current = null;
  }, [modules]);

  function onArrow(event: KeyboardEvent, id: ModuleId) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const move = MOVES[event.key];
    if (!move) return;
    // Not the player's arrows (KAN-75).
    event.preventDefault();
    const spot = spotAfter(modules, id, move, most);
    if (!spot) return;
    const next = placed(modules, id, spot);
    moved.current = id;
    setSaid(placeText(next, id));
    change(next);
  }

  /** Ends a drag going on: the layout changed under it moves nothing. */
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      endDrag.current?.();
    },
    [],
  );

  /**
   * Pointer events, not HTML drag and drop: Tauri takes the drops of the
   * window for files (DropZone). The blocks stay where they are until the
   * drop: only the line is drawn again.
   */
  function onPointerDown(event: PointerEvent<HTMLElement>, id: ModuleId) {
    if (event.button !== 0 || !frame.current) return;
    if ((event.target as HTMLElement).closest("button:not(.module-grip)")) return;
    const area = frame.current;
    const start = { x: event.clientX, y: event.clientY };
    let current: Dragged | null = null;
    const move = (e: globalThis.PointerEvent) => {
      const across = Math.abs(e.clientX - start.x);
      if (!current && Math.max(across, Math.abs(e.clientY - start.y)) < DRAG_START) return;
      const boxes = boxesOf(area);
      const at = { x: e.clientX, y: e.clientY, sideways: across >= SIDEWAYS };
      const spot = spotAt(modules, boxes, id, at, most);
      if (current && sameSpot(current.spot, spot)) return;
      current = { id, spot, line: spot && lineOf(area, boxes, spot) };
      setDragged(current);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      document.removeEventListener("keydown", onKey, true);
      endDrag.current = null;
      setDragged(null);
    };
    const up = () => {
      end();
      if (current?.spot) change(placed(modules, id, current.spot));
    };
    // Escape leaves it where it was, and the page does not go back too.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    document.addEventListener("keydown", onKey, true);
    endDrag.current = end;
  }

  const block = (id: ModuleId, grows: boolean) => {
    const folded = modules.folded.includes(id);
    return (
      <Module
        key={id}
        id={id}
        folded={folded}
        hidden={modules.hidden.includes(id)}
        grows={grows}
        dragged={dragged?.id === id}
        count={id === "queue" ? (audio.state?.queueLength ?? 0) : 0}
        onArrow={onArrow}
        onPointerDown={onPointerDown}
        onFold={() => {
          change(folding(kept, id, !folded));
        }}
        onHide={() => {
          change(hiding(kept, id, true));
          // Where it is put back.
          document.querySelector<HTMLElement>(".modules-btn")?.focus();
        }}
      >
        {id === "library" ? (
          // Folded or hidden, it keeps its scroll and what is chosen in it.
          <div className="module-body" hidden={folded}>
            {library}
          </div>
        ) : (
          !folded && (
            <div className="module-body">
              {id === "player" && <PlayerBlock audio={audio} big={grows} />}
              {id === "equalizer" && <EqualizerBlock audio={audio} />}
              {id === "queue" && <QueueBlock audio={audio} />}
            </div>
          )
        )}
      </Module>
    );
  };

  /** Its blocks; the library stays the same element among them, never moved. */
  const column = (ids: ModuleId[], key: string) => {
    const seen = ids.filter((id) => !modules.hidden.includes(id));
    const grows = growing(modules, seen);
    const at = ids.indexOf("library");
    const blocks = (some: ModuleId[]) =>
      some.filter((id) => seen.includes(id)).map((id) => block(id, grows.includes(id)));
    return (
      <div
        key={key}
        className="modules-column"
        data-width={widthOf(modules, seen)}
        hidden={seen.length === 0}
      >
        {blocks(ids.slice(0, Math.max(at, 0)))}
        {at >= 0 && block("library", grows.includes("library"))}
        {blocks(ids.slice(at + 1))}
      </div>
    );
  };

  const at = modules.columns.findIndex((ids) => ids.includes("library"));
  return (
    <div ref={frame} className={dragged ? "modules dragging" : "modules"}>
      {modules.columns.slice(0, at).map((ids, i) => column(ids, `before-${String(i)}`))}
      {column(modules.columns[at], "library")}
      {modules.columns.slice(at + 1).map((ids, i) => column(ids, `after-${String(i)}`))}
      {shownColumns(modules).length === 0 && (
        <p className="hint modules-none">
          Tous les blocs sont cachés. Le menu « Modules », en haut, les remet.
        </p>
      )}
      {dragged?.line && <div className="modules-line" style={dragged.line} />}
      <p className="sr-only" role="status">
        {said}
      </p>
    </div>
  );
}

/** A block: its title bar, then what it holds. */
function Module({
  id,
  folded,
  hidden,
  grows,
  dragged,
  count,
  onArrow,
  onPointerDown,
  onFold,
  onHide,
  children,
}: {
  id: ModuleId;
  folded: boolean;
  hidden: boolean;
  /** It takes the height the others leave. */
  grows: boolean;
  dragged: boolean;
  /** Beside its title: the tracks of the queue. Not shown at 0. */
  count: number;
  onArrow: (event: KeyboardEvent, id: ModuleId) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>, id: ModuleId) => void;
  onFold: () => void;
  onHide: () => void;
  children: ReactNode;
}) {
  const { label, the } = MODULES.find((m) => m.id === id) ?? MODULES[0];
  const title = `module-${id}`;
  return (
    <section
      className={id === "library" ? "module center-column" : "module"}
      aria-labelledby={title}
      data-module={id}
      data-grows={grows ? "" : undefined}
      data-dragged={dragged ? "" : undefined}
      // Files dropped on the player play at once (KAN-74, DropZone).
      data-drop={id === "player" ? "play" : undefined}
      hidden={hidden}
    >
      <header
        className="module-title"
        onPointerDown={(event) => {
          onPointerDown(event, id);
        }}
      >
        <button
          type="button"
          className="module-grip"
          aria-label={`Déplacer ${the}`}
          title="Glisser, ou les flèches du clavier"
          onKeyDown={(event) => {
            onArrow(event, id);
          }}
        >
          <Icon name="grip" size={16} />
        </button>
        <h2 id={title}>{label}</h2>
        {count > 0 && <span className="nav-count">{formatNumber(count)}</span>}
        <button
          type="button"
          className="module-btn"
          aria-label={`${folded ? "Déplier" : "Replier"} ${the}`}
          title={folded ? "Déplier" : "Replier"}
          onClick={onFold}
        >
          <Icon name={folded ? "down" : "up"} size={16} />
        </button>
        <button
          type="button"
          className="module-btn"
          aria-label={`Cacher ${the}`}
          title="Cacher (le menu « Modules » le remet)"
          onClick={onHide}
        >
          <Icon name="close" size={16} />
        </button>
      </header>
      {children}
    </section>
  );
}

/** Where the columns shown and their blocks are in the window. A column is as wide as
 * its blocks: its scroll bar is in the gap beside it. */
function boxesOf(frame: HTMLElement): ColumnBox[] {
  return [...frame.querySelectorAll<HTMLElement>(".modules-column:not([hidden])")].map((column) => {
    const blocks = [...column.querySelectorAll<HTMLElement>(".module:not([hidden])")];
    const { left, right } = [...blocks, column][0].getBoundingClientRect();
    const modules = blocks.map((module) => {
      const { top, bottom } = module.getBoundingClientRect();
      return { id: module.dataset.module as ModuleId, top, bottom };
    });
    return { left, right, modules };
  });
}

const sameSpot = (a: Spot | null, b: Spot | null) =>
  a?.beside === b?.beside && a?.where === b?.where;

/** How thick the line is, in pixels, in the middle of the gap between two blocks. */
const LINE = 4;
const GAP = 8;

/** The line that shows a spot: between two blocks, or between two columns. */
function lineOf(frame: HTMLElement, boxes: ColumnBox[], { beside, where }: Spot): Dragged["line"] {
  const column = boxes.find((box) => box.modules.some((m) => m.id === beside));
  const module = column?.modules.find((m) => m.id === beside);
  if (!column || !module) return null;
  const { left, top, height } = frame.getBoundingClientRect();
  const away = (GAP + LINE) / 2;
  if (where === "left" || where === "right") {
    const x = where === "left" ? column.left - away : column.right + away - LINE;
    return { left: x - left, top: 0, width: LINE, height };
  }
  const y = where === "above" ? module.top - away : module.bottom + away - LINE;
  return {
    left: column.left - left,
    top: y - top,
    width: column.right - column.left,
    height: LINE,
  };
}
