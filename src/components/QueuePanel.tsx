import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { clock, type Audio, type Control, type Playable, type PlayerState } from "../lib/audio";
import { windowOpen } from "../lib/keys";
import { count, errorText } from "../lib/libraries";
import { whileLive } from "../lib/live";
import { say } from "../lib/notices";
import { addedText, nameTaken } from "../lib/playlists";
import {
  chooseRow,
  chosenRows,
  movedRows,
  moves,
  NONE_CHOSEN,
  stepped,
  takeOut,
  useQueueMenu,
  type QueueRow,
} from "../lib/queue";
import { usePlaylists } from "../lib/usePlaylists";
import { Icon, type IconName } from "./Icon";
import { NameForm } from "./NameForm";
import { PlayingFrom } from "./PlayingFrom";
import { DRAG_EDGE, DRAG_START } from "./TrackTable";

/** How the queue is shown around the track playing: this much before, and after. */
const BEFORE = 20;
const AFTER = 200;
/** How far the queue scrolls at each move of a row dragged near its edge. */
const DRAG_SCROLL = 24;

/** Rows of the queue dragged (KAN-114): their places, and the place they would go before. */
interface Dragged {
  rows: ReadonlySet<number>;
  before: number;
}

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/**
 * Before which row of the queue `clientY` is: the first one whose middle is
 * under it, or after the last one shown.
 */
function placeAt(list: HTMLElement, clientY: number): number {
  const rows = [...list.querySelectorAll("li")];
  const index = rows.findIndex((row) => {
    const box = row.getBoundingClientRect();
    return clientY < box.top + box.height / 2;
  });
  return Number(list.dataset.from) + (index < 0 ? rows.length : index);
}

/** The click a drop makes is not a click on the row: it would play it. */
function swallowClick() {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, true);
  setTimeout(() => {
    window.removeEventListener("click", swallow, true);
  }, 0);
}

/** The queue as a block of the Modules layout (KAN-157), always shown. */
export function QueueBlock({ audio: { state, control } }: { audio: Audio }) {
  if (!state) return null;
  if (state.queueLength === 0) {
    return <p className="hint queue-none">La file d'attente est vide.</p>;
  }
  return <QueuePanel state={state} control={control} />;
}

/**
 * The queue around the track playing (a list of 50,000 is shown a part at a
 * time): the track playing marked, each one to play, move or remove, several
 * at once when chosen with Ctrl or Shift (KAN-175). Opened by the player's
 * button and closed (`onClose`), or a block that stays.
 */
export function QueuePanel({
  state,
  control,
  onClose,
}: {
  state: PlayerState;
  control: (c: Control) => void;
  onClose?: () => void;
}) {
  /** The part shown, and where it starts: `from` until the next one comes. */
  const [part, setPart] = useState<{ from: number; entries: Playable[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Naming the playlist the queue is saved as (KAN-31). */
  const [saving, setSaving] = useState(false);
  const [choice, setChoice] = useState(NONE_CHOSEN);
  const playlists = usePlaylists();
  const openMenu = useQueueMenu();
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const wanted = Math.max(0, (state.at ?? 0) - BEFORE);
  const from = part?.from ?? wanted;
  const version = state.queueVersion;
  const length = state.queueLength;
  const entries = part?.entries ?? [];
  const rows: QueueRow[] = entries.map((track, n) => ({ position: from + n, id: track.id }));
  const titles = new Map(entries.map((track) => [track.id, titleOf(track)]));
  const chosen = chosenRows(choice, rows);
  const [dragged, setDragged] = useState<Dragged | null>(null);
  /** Ends a drag going on: the panel closed under it moves nothing. */
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      endDrag.current?.();
    },
    [],
  );
  /** What takes the keyboard once the queue changed: the button of a row, by its place. */
  const next = useRef<{ position: number; button: string } | null>(null);
  const focusRow = (position: number, button = "queue-play") => {
    const row = list.current?.querySelector(`li[data-at="${String(position)}"]`);
    row?.querySelector<HTMLElement>(`.${button}`)?.focus();
  };

  /** The rows an action on `row` is about: those chosen, when it is one of them. */
  const about = (row: QueueRow) =>
    chosen.some((r) => r.position === row.position) ? chosen : [row];

  /** Moves `moved` before the row at `before`; they stay chosen. */
  function move(moved: QueueRow[], before: number) {
    control({ action: "move", rows: moved, before });
    if (moved === chosen) {
      setChoice({
        at: new Map(movedRows(moved, before).map((row) => [row.position, row.id])),
        anchor: null,
      });
    }
  }

  /** One step up or down, the keyboard staying on `button` of `row`. */
  function moveBy(row: QueueRow, step: -1 | 1, button: string) {
    const moved = about(row);
    const before = stepped(moved, step, length);
    if (before === null) return;
    const at = movedRows(moved, before)[moved.findIndex((r) => r.position === row.position)];
    next.current = { position: at.position, button };
    move(moved, before);
  }

  /** The keyboard goes to the row that takes the place of the first one gone. */
  function remove(gone: QueueRow[], button: string) {
    next.current = { position: Math.min(gone[0].position, length - gone.length - 1), button };
    takeOut({ action: "remove", rows: gone }, length, titles.get(gone[0].id));
    setChoice(NONE_CHOSEN);
  }

  useLayoutEffect(() => {
    if (!next.current) return;
    const { position, button } = next.current;
    next.current = null;
    // Unless the user went elsewhere meanwhile.
    const { activeElement } = document;
    if (activeElement !== document.body && !list.current?.contains(activeElement)) return;
    focusRow(position, button);
  }, [part]);

  /**
   * A row pressed then moved is dragged, and dropped between two rows
   * (KAN-114), those chosen with it. Pointer events, not HTML drag and drop:
   * Tauri takes the drops of the window for files (DropZone). ↑, ↓ and ✕
   * are pressed, and stay for the keyboard.
   */
  function onPointerDown(event: PointerEvent<HTMLOListElement>) {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest(".now-btn")) return;
    const element = target.closest<HTMLElement>("li[data-at]");
    if (!element) return;
    const moved = about({
      position: Number(element.dataset.at),
      id: Number(element.dataset.id),
    });
    const places = new Set(moved.map((row) => row.position));
    const list = event.currentTarget;
    const startY = event.clientY;
    let moving = false;
    const drag = (e: globalThis.PointerEvent) => {
      if (!moving && Math.abs(e.clientY - startY) < DRAG_START) return;
      moving = true;
      setDragged({ rows: places, before: placeAt(list, e.clientY) });
      const box = list.getBoundingClientRect();
      if (box.height === 0) return;
      if (e.clientY < box.top + DRAG_EDGE) list.scrollTop -= DRAG_SCROLL;
      else if (e.clientY > box.bottom - DRAG_EDGE) list.scrollTop += DRAG_SCROLL;
    };
    const end = () => {
      window.removeEventListener("pointermove", drag);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      endDrag.current = null;
      setDragged(null);
    };
    const up = (e: globalThis.PointerEvent) => {
      end();
      if (!moving) return;
      swallowClick();
      const before = placeAt(list, e.clientY);
      if (moves(moved, before)) move(moved, before);
    };
    window.addEventListener("pointermove", drag);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    endDrag.current = end;
  }

  /** A click plays the row; with Ctrl or Shift, it chooses it. */
  function onRow(event: MouseEvent, row: QueueRow) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      setChoice(chooseRow(choice, rows, row, event.shiftKey));
      return;
    }
    setChoice(NONE_CHOSEN);
    control({ action: "jump", ...row });
  }

  /** As in a list of tracks: Ctrl+Space, Delete, Alt+↑ and Alt+↓. */
  function onRowKey(event: KeyboardEvent, row: QueueRow) {
    if (event.key === " " && (event.ctrlKey || event.metaKey)) {
      setChoice(chooseRow(choice, rows, row, false));
    } else if (event.key === "Delete") remove(about(row), "queue-play");
    else if (event.altKey && event.key === "ArrowUp") moveBy(row, -1, "queue-play");
    else if (event.altKey && event.key === "ArrowDown") moveBy(row, 1, "queue-play");
    else return;
    event.preventDefault();
  }

  function onContextMenu(event: MouseEvent, row: QueueRow, title: string) {
    event.preventDefault();
    openMenu({
      x: event.clientX,
      y: event.clientY,
      rows: about(row),
      focus: row,
      title,
      length,
      under: true,
      deletes: true,
      onGo: onClose,
    });
  }

  // An answer for an older queue, come after a newer one, is left (KAN-89).
  useEffect(
    () =>
      whileLive(
        invoke<Playable[]>("audio_queue", { from: wanted, count: BEFORE + AFTER }),
        (entries) => {
          setPart({ from: wanted, entries });
        },
        (e) => {
          setError(errorText(e));
        },
      ),
    [wanted, version],
  );

  // A block follows the track playing: it comes under the one before it, once
  // the part around it is there (the rows of the last one are others).
  const playing = `${String(state.at)}:${String(state.current?.id)}`;
  const followed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (onClose || part?.from !== wanted || !list.current || followed.current === playing) return;
    const row = list.current.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row) return;
    followed.current = playing;
    const above = row.getBoundingClientRect().top - list.current.getBoundingClientRect().top;
    list.current.scrollTop += above - row.offsetHeight;
  }, [onClose, part, wanted, playing]);

  const opened = onClose !== undefined;
  useEffect(() => {
    if (!opened) return;
    const before = document.activeElement as HTMLElement;
    panel.current?.focus();
    return () => {
      // Closed with the keyboard in it: back where it was.
      if (document.activeElement === document.body) before.focus({ preventScroll: true });
    };
  }, [opened]);

  const choosing = chosen.length > 0;
  useEffect(() => {
    if (!opened && !choosing) return;
    // Escape lets the rows chosen go, then closes the panel; the page under
    // it does not go back too. A window or a menu over it has it first.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || windowOpen()) return;
      if (!opened && !panel.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      if (choosing) setChoice(NONE_CHOSEN);
      else onClose?.();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [opened, choosing, onClose]);

  // Let go from the head, whose buttons then go: the keyboard is back on them.
  const firstChosen = useRef(0);
  useEffect(() => {
    if (choosing) firstChosen.current = chosen[0].position;
  });
  useEffect(() => {
    if (!choosing) return;
    return () => {
      if (document.activeElement === document.body) focusRow(firstChosen.current);
    };
  }, [choosing]);

  const last = length - 1;
  const shown = rows.length;
  const after = length - from - shown;
  const origin = <PlayingFrom origin={state.origin} onGo={onClose} />;
  /** A button of the panel's head: its icon, its words in its tooltip. */
  const headButton = (icon: IconName, label: string, onClick: () => void) => (
    <button type="button" className="round-btn" aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
  const chosenText = count(chosen.length, "morceau choisi", "morceaux choisis");
  return (
    <div
      ref={panel}
      className={onClose ? "queue-panel" : "queue-block"}
      role={onClose && "dialog"}
      aria-label={onClose && "File d'attente"}
      tabIndex={onClose && -1}
    >
      {/* The rows chosen take the place of the title: none of them moves. */}
      {choosing ? (
        <div key="chosen" className="queue-head">
          <p className="queue-chosen" role="status">
            {chosenText}
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              remove(chosen, "queue-play");
            }}
          >
            Retirer
          </button>
          {headButton("close", "Ne rien choisir", () => {
            setChoice(NONE_CHOSEN);
          })}
        </div>
      ) : (
        <div key="queue" className="queue-head">
          {onClose ? <h2>File d'attente</h2> : origin}
          {playlists &&
            headButton("save", "Enregistrer comme liste…", () => {
              setSaving(true);
            })}
          {headButton("empty", "Vider la file d'attente", () => {
            takeOut({ action: "clear" }, length);
            // Else it would open by itself over the next queue.
            onClose?.();
          })}
          {onClose && headButton("close", "Fermer", onClose)}
        </div>
      )}
      {onClose && origin}
      {saving && playlists && (
        <NameForm
          label="Nom de la nouvelle liste"
          submitLabel="Enregistrer"
          taken={(name) => nameTaken(playlists.playlists?.playlists ?? [], name)}
          onSubmit={async (name) => {
            // The whole queue, not only the part shown: its ids only.
            const tracks = await invoke<number[]>("audio_queue_ids");
            const outcome = await playlists.edit({ kind: "create", name, folder: null, tracks });
            say({ text: addedText(name, outcome) });
            setSaving(false);
          }}
          onCancel={() => {
            setSaving(false);
          }}
        />
      )}
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
      {from > 0 && (
        <p className="hint">{count(from, "morceau joué avant", "morceaux joués avant")}</p>
      )}
      <ol
        ref={list}
        className={dragged ? "queue-list dragging" : "queue-list"}
        start={from + 1}
        data-from={from}
        onPointerDown={onPointerDown}
      >
        {entries.map((track, n) => {
          const row = rows[n];
          const i = row.position;
          const mark =
            dragged?.before === i
              ? "before"
              : dragged?.before === i + 1 && n === shown - 1
                ? "after"
                : undefined;
          const isChosen = choice.at.get(i) === track.id;
          const classes = [
            track.skip && "dim",
            isChosen && "chosen",
            dragged?.rows.has(i) && "dragged",
          ].filter(Boolean);
          /** What its buttons are about: the rows chosen, when it is one. */
          const what =
            isChosen && chosen.length > 1 ? `les ${chosenText}` : `« ${titleOf(track)} »`;
          const menu = (event: MouseEvent) => {
            onContextMenu(event, row, titleOf(track));
          };
          const rowButton = (
            name: "up" | "down" | "close",
            label: string,
            disabled: boolean,
            onClick: () => void,
          ) => (
            <button
              type="button"
              className={`now-btn queue-${name}`}
              aria-label={label}
              title={label}
              disabled={disabled}
              onClick={onClick}
              onContextMenu={menu}
            >
              <Icon name={name} size={16} />
            </button>
          );
          return (
            <li
              key={`${String(i)}:${String(track.id)}`}
              className={classes.length > 0 ? classes.join(" ") : undefined}
              aria-current={i === state.at ? "true" : undefined}
              data-at={i}
              data-id={track.id}
              data-drop={mark}
            >
              <button
                type="button"
                className="queue-play"
                title="Lire ce morceau. Glisser pour le déplacer, Ctrl ou Maj + clic pour en choisir plusieurs."
                onClick={(event) => {
                  onRow(event, row);
                }}
                onKeyDown={(event) => {
                  onRowKey(event, row);
                }}
                onContextMenu={menu}
              >
                <span className="queue-title">{titleOf(track)}</span>
                <span className="queue-artist">{track.artist}</span>
                <span className="queue-time">
                  {track.durationMs === null ? "" : clock(track.durationMs)}
                </span>
                {isChosen && <span className="sr-only">Choisi</span>}
              </button>
              {rowButton("up", `Monter ${what}`, i === 0, () => {
                moveBy(row, -1, "queue-up");
              })}
              {rowButton("down", `Descendre ${what}`, i === last, () => {
                moveBy(row, 1, "queue-down");
              })}
              {rowButton("close", `Retirer ${what} de la file`, false, () => {
                remove(about(row), "queue-close");
              })}
            </li>
          );
        })}
      </ol>
      {after > 0 && (
        <p className="hint">{count(after, "autre morceau", "autres morceaux")} ensuite</p>
      )}
    </div>
  );
}
