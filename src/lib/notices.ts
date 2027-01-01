// The notices of the window (KAN-176): what a gesture did, what runs in the
// background. All are said here, from anywhere, and shown by one component
// (Notices.tsx) in one place, for one length of time. A page keeps its own
// lines for what lasts (a list that cannot be read).
import { useEffect, useRef, useSyncExternalStore } from "react";
import { errorText } from "./libraries";
import type { Navigation } from "./navigation";
import type { Gesture } from "./undo";

/** How long a passing notice stays, the same for all. */
export const NOTICE_MS = 8000;
/** The notices shown at once. */
export const MOST = 3;
/** The key of what the built-in player says: its last word only. */
export const PLAYER = "player";
/** The key of what left the queue, gone once « Annuler » can no longer put it back. */
export const REMOVED = "removed";

export interface NoticeAction {
  label: string;
  /**
   * What the button does; `go` goes to a page. Awaited, the button waiting
   * with it, then a passing notice leaves. What it throws is said.
   */
  run: (go: Navigation["go"]) => unknown;
  /** The button of the main colour: the notice is there to offer it. */
  primary?: boolean;
  disabled?: boolean;
}

export interface Notice {
  /** One notice of a key at a time: said again, it takes the other's place. */
  key?: string;
  /** Its lines. « Réglages › … » in them is a link. */
  text: string | string[];
  error?: boolean;
  action?: NoticeAction;
  /** What was done, which can be undone (KAN-215): « Annuler » shows too. */
  gesture?: Gesture | null;
}

/** A notice that stays: what it tells goes on, or waits for the user. */
export interface Standing extends Notice {
  /** Its cross; none while what it tells of runs. */
  onClose?: () => void;
}

export interface Shown extends Standing {
  /** Its own: said again, a notice is another one. */
  id: number;
  stays: boolean;
}

let notices: Shown[] = [];
let last = 0;
const watchers = new Set<() => void>();

function change(next: Shown[]) {
  notices = next;
  for (const watcher of watchers) watcher();
}

/** Whether a notice of `key` is shown. */
export function isSaid(key: string): boolean {
  return notices.some((n) => n.key === key);
}

function sameText(a: Notice, b: Notice): boolean {
  return [a.text].flat().join("\n") === [b.text].flat().join("\n");
}

/**
 * Says it for a while, over the ones before. Past `MOST`, the oldest that
 * pass leave first: what was just said always shows.
 */
export function say(notice: Notice): void {
  last += 1;
  const others = notices.filter((n) =>
    notice.key === undefined ? n.stays || !sameText(n, notice) : n.key !== notice.key,
  );
  const standing = others.filter((n) => n.stays);
  const passing = [...others.filter((n) => !n.stays), { ...notice, id: last, stays: false }];
  change([...standing, ...passing.slice(-Math.max(1, MOST - standing.length))]);
}

/** A button of the player that did not answer. */
export function playerRefused(e: unknown): void {
  say({ key: PLAYER, text: errorText(e), error: true });
}

/** Takes away the notice of `key`. */
export function hush(key: string): void {
  if (isSaid(key)) change(notices.filter((n) => n.key !== key));
}

/** Takes away what said this gesture: it is undone. */
export function hushGesture(gesture: Gesture): void {
  if (notices.some((n) => n.gesture === gesture)) {
    change(notices.filter((n) => n.gesture !== gesture));
  }
}

/** Takes away one notice: closed, its time over, or its action done. */
export function dismiss(id: number): void {
  if (notices.some((n) => n.id === id)) change(notices.filter((n) => n.id !== id));
}

/** The notices shown: those that stay first, then the newest last. */
export function useNotices(): Shown[] {
  return useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => notices,
  );
}

/**
 * A notice shown as long as its owner gives one (null: none), its text and
 * its button following: the analysis of the loudness, an update that did
 * not install.
 */
export function useStanding(key: string, notice: Omit<Standing, "key"> | null): void {
  const id = useRef<number | null>(null);
  // At each drawing of its owner: its button does what it does now.
  useEffect(() => {
    if (!notice) {
      if (id.current !== null) hush(key);
      id.current = null;
      return;
    }
    id.current ??= last += 1;
    const shown: Shown = { ...notice, key, id: id.current, stays: true };
    const at = notices.findIndex((n) => n.id === shown.id);
    if (at >= 0) change(notices.map((n, i) => (i === at ? shown : n)));
    else {
      const others = notices.filter((n) => n.key !== key);
      change([...others.filter((n) => n.stays), shown, ...others.filter((n) => !n.stays)]);
    }
  });
  useEffect(
    () => () => {
      id.current = null;
      hush(key);
    },
    [key],
  );
}
