// Tracks carried by the pointer (KAN-184): dragged from a list onto a playlist
// of the left column, or onto the queue. Kept apart from the list they come
// from: it is not drawn again at each move.
import { useSyncExternalStore } from "react";
import { count } from "./libraries";

/** What takes the tracks let go over it. It says so on its element (`takes`). */
export type Taker = { kind: "playlist"; id: number; name: string } | { kind: "queue" };

export interface Carried {
  /** How many tracks. */
  tracks: number;
  /** Where the pointer is. */
  x: number;
  y: number;
  taker: Taker | null;
  /** Where what takes them is on screen, to be drawn around. */
  box: DOMRect | null;
}

/** What the element of a taker says: a playlist, else the queue. */
export const takes = (playlist?: { id: number; name: string }) => ({
  "data-takes": playlist ? String(playlist.id) : "queue",
  "data-takes-name": playlist?.name,
});

/** What takes tracks there, and its element. */
export function takerAt(under: Element | null): { taker: Taker; element: HTMLElement } | null {
  const element = under?.closest<HTMLElement>("[data-takes]");
  if (!element) return null;
  const { takes: id, takesName: name = "" } = element.dataset;
  const taker: Taker =
    id === "queue" ? { kind: "queue" } : { kind: "playlist", id: Number(id), name };
  return { taker, element };
}

/** What is said beside the pointer: how many, and what letting go does. */
export function carriedText({ tracks, taker }: Pick<Carried, "tracks" | "taker">): string {
  const many = count(tracks, "morceau", "morceaux");
  if (!taker) return many;
  return taker.kind === "queue"
    ? `Ajouter ${many} à la file d'attente`
    : `Ajouter ${many} à « ${taker.name} »`;
}

let carried: Carried | null = null;
const watchers = new Set<() => void>();

/** The tracks carried now, null once let go. */
export function carry(next: Carried | null): void {
  carried = next;
  for (const watcher of watchers) watcher();
}

export function useCarried(): Carried | null {
  return useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => carried,
  );
}
