// What was last done, undone by Ctrl+Z and done again by Ctrl+Maj+Z
// (KAN-215): one stack for the window, whatever page did it. What can be
// undone goes on it (`did`), from the lists, the queue, the favourites and
// ratings to the files; a notice's « Annuler » and the entries of the menus
// take it from there too, so nothing is undone twice.
//
// In memory: closed, Kanade starts with none. The Rust side still keeps the
// last changes of the files: the menus undo those of another day.
import { messageOf } from "./libraries";
import { hush, hushGesture, say, type NoticeAction } from "./notices";

/** Gestures kept, the last ones; as many as playlists/undo.rs keeps. */
export const MOST = 50;

export type GestureKind = "list" | "queue" | "marks" | "tags" | "tidy" | "trash" | "cover" | "keys";

export interface Gesture {
  kind: GestureKind;
  /** The change of tags it made (`TagChange.id`). */
  change?: number;
  /** What was done, as it is said: « 3 morceaux retirés de « Soirée ». » */
  done: string;
  /** What to say once undone; null when `undo` and `redo` say it themselves. */
  undone: string | null;
  /** false: nothing was undone, and it said so. */
  undo: () => Promise<unknown>;
  /** Does it again; without it, it cannot be. */
  redo?: () => Promise<unknown>;
  /** `redo` makes another gesture (`did`), which takes the place of this one. */
  renews?: true;
  /** What the notice offers then, in the place of « Rétablir » or « Annuler ». */
  offer?: (way: "undo" | "redo") => NoticeAction | undefined;
}

/** What Ctrl+Z and Ctrl+Maj+Z say: one at a time. */
const KEY = "undo";
/** Files take a while: it is said past this. */
const LONG_MS = 400;

let done: Gesture[] = [];
let undone: Gesture[] = [];
/** A gesture done again makes its own: what was undone before it stays. */
let again = false;
/** One at a time, in the order asked: each starts from what the one before left. */
let turn: Promise<void> = Promise.resolve();

const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

/** Something was done, that can be undone. */
export function did(gesture: Gesture): void {
  done = [...done, gesture].slice(-MOST);
  if (!again) undone = [];
}

/** It was undone elsewhere: by the window that did it. */
export function drop(gesture: Gesture | undefined): void {
  done = done.filter((g) => g !== gesture);
}

/** Those of a kind can no longer be undone: another queue plays, one sending to the bin at a time. */
export function forget(kind: GestureKind): void {
  done = done.filter((g) => g.kind !== kind);
}

/** What Ctrl+Z would undo, and Ctrl+Maj+Z do again. */
export const nextUndo = (): Gesture | undefined => last(done);
export const nextRedo = (): Gesture | undefined => last(undone);

/** The last gesture of a kind, or the one that made this change of tags. */
export function lastOf(kind: GestureKind, change?: number): Gesture | undefined {
  return last(done.filter((g) => g.kind === kind && (change === undefined || g.change === change)));
}

/** « Rétablir » in the notice of what was undone, if it can be done again. */
export function againAction(gesture?: Gesture): NoticeAction | undefined {
  return gesture?.redo && { label: "Rétablir", run: () => doAgain(gesture) };
}

/** Runs it, `text` said after it; whether it went well. */
async function run(doIt: () => Promise<unknown>, text: string | null): Promise<boolean> {
  const long =
    text === null
      ? undefined
      : setTimeout(() => {
          say({ key: KEY, text: "En cours…" });
        }, LONG_MS);
  try {
    return (await doIt()) !== false;
  } catch (e) {
    say({ key: KEY, text: messageOf(e), error: true });
    return false;
  } finally {
    clearTimeout(long);
  }
}

/** Ctrl+Z: undoes the last gesture, or this one (its notice's « Annuler »). */
export function takeBack(one?: Gesture): Promise<void> {
  const next = async () => {
    const gesture = one ?? nextUndo();
    if (!gesture) {
      say({ key: KEY, text: "Rien à annuler." });
      return;
    }
    // Undone already, or too late for it.
    if (!done.includes(gesture)) return;
    done = done.filter((g) => g !== gesture);
    hushGesture(gesture);
    hush(KEY);
    if (!(await run(gesture.undo, gesture.undone))) return;
    if (gesture.redo) undone = [...undone, gesture];
    if (gesture.undone === null) return;
    say({
      key: KEY,
      text: gesture.undone,
      action: gesture.offer?.("undo") ?? againAction(gesture),
    });
  };
  turn = turn.then(next);
  return turn;
}

/** Ctrl+Maj+Z: does again the last gesture undone, or this one. */
export function doAgain(one?: Gesture): Promise<void> {
  const next = async () => {
    const gesture = one ?? nextRedo();
    if (!gesture) {
      say({ key: KEY, text: "Rien à rétablir." });
      return;
    }
    const { redo } = gesture;
    if (!redo || !undone.includes(gesture)) return;
    undone = undone.filter((g) => g !== gesture);
    hush(KEY);
    again = true;
    const went = await run(redo, gesture.renews ? null : gesture.done);
    again = false;
    if (!went || gesture.renews) return;
    done = [...done, gesture];
    const action = gesture.offer?.("redo");
    say({ key: KEY, text: gesture.done, action, gesture });
  };
  turn = turn.then(next);
  return turn;
}
