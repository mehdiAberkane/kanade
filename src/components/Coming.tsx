// « Ensuite »: what the player plays next, in the « En cours » column
// (KAN-66), the player as a column (KAN-155), the Scène (KAN-158) and the
// mini player (KAN-219).
import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ComingTrack, Playable, PlayerState } from "../lib/audio";
import { whileLive } from "../lib/live";
import { jumpTo, showQueue, useQueueMenu } from "../lib/queue";
import { Icon } from "./Icon";

/** The tracks shown after the one playing, where nothing else is said. */
export const NEXT = 3;
const NONE: ComingTrack[] = [];

export const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/** The next tracks, `most` of them, in the order they will play: none until told. */
export function useComing(state: PlayerState, most: number): ComingTrack[] {
  const { at, queueVersion: version, repeat } = state;
  // Repeated, the queue's start follows its end.
  const asked = `${String(at)}|${String(version)}|${repeat}`;
  const [next, setNext] = useState(NONE);

  // In the order they play, shuffled too: not the queue's (KAN-71). Those
  // before stay until the answer: a row clicked keeps the keyboard.
  useEffect(
    () =>
      whileLive(invoke<ComingTrack[]>("audio_coming", { count: most }), setNext, () => {
        // No queue to show: the column says nothing of it.
        setNext(NONE);
      }),
    [asked, most],
  );
  return next;
}

/** Whether a card shows what it holds, and what turns it. */
export interface Folding {
  open: boolean;
  turn: () => void;
}

/** A card of what plays; with `folding`, its title folds it (KAN-220). */
export function NowCard({
  title,
  tool,
  folding,
  children,
}: {
  title: string;
  tool?: ReactNode;
  folding?: Folding;
  children: ReactNode;
}) {
  const open = folding?.open ?? true;
  return (
    <section className="card now-card" aria-label={title}>
      <div className="now-card-head">
        <h3>
          {folding ? (
            <button
              type="button"
              className="now-card-fold"
              aria-expanded={open}
              onClick={folding.turn}
            >
              {title} <Icon name={open ? "up" : "down"} size={16} />
            </button>
          ) : (
            title
          )}
        </h3>
        {tool}
      </div>
      {open && children}
    </section>
  );
}

/**
 * The tracks `coming` in their card. A click plays one, a right click opens
 * the menu of its row in the queue, which a link shows whole (KAN-175).
 */
export function NextCard({
  state,
  coming,
  folding,
}: {
  state: PlayerState;
  coming: ComingTrack[];
  folding?: Folding;
}) {
  const openMenu = useQueueMenu();
  return (
    <NowCard
      title="Ensuite"
      folding={folding}
      tool={
        <button type="button" className="link-btn" onClick={showQueue}>
          Voir la file
        </button>
      }
    >
      <ol className="now-next">
        {coming.map((t, i) => {
          const row = { position: t.position, id: t.id };
          return (
            <li key={i} className={t.skip ? "dim" : undefined}>
              <button
                type="button"
                className="now-next-play"
                title="Lire ce morceau"
                onClick={() => {
                  jumpTo(row);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu({
                    x: event.clientX,
                    y: event.clientY,
                    rows: [row],
                    focus: row,
                    title: titleOf(t),
                    length: state.queueLength,
                    // Shuffled, those under it here are others.
                    under: !state.shuffle,
                  });
                }}
              >
                <span className="now-next-title">{titleOf(t)}</span>
                {t.artist && <span className="now-next-artist">{t.artist}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </NowCard>
  );
}

/** « Ensuite » by itself, `most` tracks of it; nothing at the queue's end. */
export function Coming({ state, most = NEXT }: { state: PlayerState; most?: number }) {
  const coming = useComing(state, most);
  return coming.length > 0 && <NextCard state={state} coming={coming} />;
}
