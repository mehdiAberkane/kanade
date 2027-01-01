// What the window does with the rows of the player's queue (KAN-175): its
// panel, « Ensuite » and their menu. A row is named by its place and its
// track, so that Rust acts on it only if it is still there (KAN-89).
import { createContext, useContext } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Control, PlayerState } from "./audio";
import { count } from "./libraries";
import { playerRefused, REMOVED, say } from "./notices";
import { did, type Gesture } from "./undo";

export interface QueueRow {
  /** Its place in the queue, from 0. */
  position: number;
  /** Its track. */
  id: number;
}

/**
 * The rows chosen: the track at each place, so that a row whose track moved
 * since is no longer one of them.
 */
export interface Chosen {
  at: ReadonlyMap<number, number>;
  /** Where a range starts (Shift + click). */
  anchor: number | null;
}

export const NONE_CHOSEN: Chosen = { at: new Map(), anchor: null };

const chosenOf = (rows: QueueRow[], anchor: number | null): Chosen => ({
  at: new Map(rows.map((row) => [row.position, row.id])),
  anchor,
});

/** The rows chosen among `rows`, the part of the queue shown, in its order. */
export function chosenRows(chosen: Chosen, rows: QueueRow[]): QueueRow[] {
  return rows.filter((row) => chosen.at.get(row.position) === row.id);
}

/**
 * A row clicked with Ctrl (added, or taken away) or Shift (every row from
 * the last one clicked), as in a list of tracks.
 */
export function chooseRow(chosen: Chosen, rows: QueueRow[], row: QueueRow, shift: boolean): Chosen {
  const before = chosenRows(chosen, rows);
  const { anchor } = chosen;
  if (shift && anchor !== null && rows.some((r) => r.position === anchor)) {
    const [first, last] = [Math.min(anchor, row.position), Math.max(anchor, row.position)];
    return chosenOf(
      rows.filter((r) => r.position >= first && r.position <= last),
      anchor,
    );
  }
  const others = before.filter((r) => r.position !== row.position);
  return chosenOf(others.length < before.length ? others : [...before, row], row.position);
}

/** Where `rows` are once moved together before the row at `before`. */
export function movedRows(rows: QueueRow[], before: number): QueueRow[] {
  const above = rows.filter((row) => row.position < before).length;
  return rows.map((row, i) => ({ position: before - above + i, id: row.id }));
}

/** Before which row `rows` go, moved one step up (-1) or down; null when they cannot. */
export function stepped(rows: QueueRow[], step: -1 | 1, length: number): number | null {
  const first = rows[0].position;
  const last = rows[rows.length - 1].position;
  if (step < 0) return first === 0 ? null : first - 1;
  return last >= length - 1 ? null : last + 2;
}

/** Whether `rows` moved before the row at `before` changes anything. */
export function moves(rows: QueueRow[], before: number): boolean {
  return movedRows(rows, before).some((row, i) => row.position !== rows[i].position);
}

const send = (control: Control) => invoke<PlayerState>("audio_control", { control });

const CHANGED = "La file d'attente a changé depuis : rien n'en est retiré.";

/** Plays a row of the queue now. */
export function jumpTo({ position, id }: QueueRow): void {
  send({ action: "jump", position, id }).catch(playerRefused);
}

/**
 * Takes rows out of the queue, « Annuler » offered (KAN-176). `length`: how
 * many the queue has; `title`: the row's, when there is one only.
 */
export function takeOut(
  control: { action: "clear" } | Extract<Control, { action: "remove" | "removeAfter" }>,
  length: number,
  title?: string,
): void {
  send(control).then((left) => {
    const gone = length - left.queueLength;
    // The rows had moved, or a click came twice: nothing left the queue.
    if (gone <= 0) return;
    const text =
      left.queueLength === 0
        ? `File d'attente vidée : ${count(gone, "morceau", "morceaux")}.`
        : gone === 1 && title !== undefined
          ? `« ${title} » retiré de la file d'attente.`
          : `${count(gone, "morceau retiré", "morceaux retirés")} de la file d'attente.`;
    const gesture: Gesture = {
      kind: "queue",
      done: text,
      undone:
        gone === 1 && title !== undefined
          ? `« ${title} » remis dans la file d'attente.`
          : `${count(gone, "morceau remis", "morceaux remis")} dans la file d'attente.`,
      undo: () => send({ action: "refill" }),
      redo: async () => {
        // Rust takes the rows still at their place; « Vider » takes any.
        const { queueLength } = await invoke<PlayerState>("audio_state");
        const same = control.action !== "clear" || queueLength === length;
        if (!same || (await send(control)).queueLength === queueLength) {
          throw new Error(CHANGED);
        }
      },
    };
    did(gesture);
    say({ key: REMOVED, text, gesture });
  }, playerRefused);
}

/** Tracks added at the end of the queue (KAN-184): what is said, and undone. */
export function addedGesture(rows: QueueRow[]): Gesture {
  return {
    kind: "queue",
    done: `${count(rows.length, "morceau ajouté", "morceaux ajoutés")} à la file d'attente.`,
    undone: `${count(rows.length, "morceau retiré", "morceaux retirés")} de la file d'attente.`,
    undo: async () => {
      const { queueLength } = await invoke<PlayerState>("audio_state");
      // Rust takes the rows still at their place.
      if ((await send({ action: "remove", rows })).queueLength === queueLength) {
        throw new Error(CHANGED);
      }
    },
    redo: () => send({ action: "refill" }),
  };
}

/** Said by « Voir la file »: the player opens its queue. */
export const SHOW_QUEUE = "kanade:queue";

export function showQueue(): void {
  window.dispatchEvent(new Event(SHOW_QUEUE));
}

/** The menu asked for on a row of the queue, wherever it is shown. */
export interface QueueMenuAsked {
  x: number;
  y: number;
  /** The rows it is about, in the queue's order, and the one it opened on. */
  rows: QueueRow[];
  focus: QueueRow;
  title: string;
  /** How many tracks the queue has. */
  length: number;
  /** Whether the rows shown under it are those under it in the queue: « Retirer la suite ». */
  under: boolean;
  /** Whether Delete takes them out, from where they are shown. */
  deletes?: boolean;
  /** Once it goes to a page: the queue's panel closes. */
  onGo?: () => void;
}

export const QueueMenuContext = createContext<(asked: QueueMenuAsked) => void>(() => undefined);

export function useQueueMenu(): (asked: QueueMenuAsked) => void {
  return useContext(QueueMenuContext);
}
