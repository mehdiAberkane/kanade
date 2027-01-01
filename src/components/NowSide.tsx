// The médiathèque's « En cours » column (KAN-66), across the page from the
// menu: the track playing, large, the list it is played from (KAN-96) and
// what comes next. Hidden by its « × » or the player's button. Its cover and
// « Ensuite » are the player's own when it is a column (KAN-155, KAN-156),
// and the Scène's (KAN-158).
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Side } from "../lib/arrangement";
import { useAudio, type ComingTrack, type Playable, type PlayerState } from "../lib/audio";
import { useCover } from "../lib/covers";
import { whileLive } from "../lib/live";
import { jumpTo, showQueue, useQueueMenu } from "../lib/queue";
import { ColumnEdge } from "./ColumnEdge";
import { GoToLink } from "./GoToLink";
import { Icon } from "./Icon";
import { PlayingFrom } from "./PlayingFrom";

/** The tracks shown after the one playing. */
const NEXT = 3;
const NONE: ComingTrack[] = [];

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/** Shown while a track plays, unless hidden (`open`). */
export function NowSide({
  open,
  side,
  onClose,
}: {
  open: boolean;
  side: Side;
  onClose: () => void;
}) {
  const { state } = useAudio();
  const current = state?.current;
  if (!open || !current) return null;

  const edge = <ColumnEdge column="now" side={side} label="Largeur de la colonne En cours" />;
  const column = (
    <aside
      className="now-column"
      aria-label="En cours"
      // Files dropped on it play at once (KAN-74, DropZone).
      data-drop="play"
    >
      <div className="now-column-head">
        <h2>En cours</h2>
        <button
          type="button"
          className="round-btn"
          aria-label="Masquer la colonne En cours"
          title="Masquer"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <BigCover track={current} />
      <div className="now-column-titles">
        {/* Each opens its album's or its artist's page (KAN-93). */}
        <p className="now-column-title">
          <GoToLink track={current} kind="album" text={titleOf(current)} />
        </p>
        {current.artist && (
          <p className="now-column-artist">
            <GoToLink track={current} kind="artist" text={current.artist} />
          </p>
        )}
        {current.album && (
          <p className="hint">
            <GoToLink track={current} kind="album" text={current.album} />
          </p>
        )}
      </div>
      <PlayingFrom origin={state.origin} />
      <Coming state={state} />
    </aside>
  );
  return (
    <>
      {side === "right" && edge}
      {column}
      {side === "left" && edge}
    </>
  );
}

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

/**
 * « Ensuite »: the next tracks, `most` of them. A click plays one, a right
 * click opens the menu of its row in the queue, which a link shows whole
 * (KAN-175).
 */
export function Coming({ state, most = NEXT }: { state: PlayerState; most?: number }) {
  const coming = useComing(state, most);
  const openMenu = useQueueMenu();
  if (coming.length === 0) return null;

  return (
    <section className="card now-card" aria-label="Ensuite">
      <div className="now-card-head">
        <h3>Ensuite</h3>
        <button type="button" className="link-btn" onClick={showQueue}>
          Voir la file
        </button>
      </div>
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
    </section>
  );
}

/** The cover of the track playing, as large as the column. */
export function BigCover({ track }: { track: Playable }) {
  return <CoverFrame url={useCover(track.id, 0, "large")} />;
}

/** Without a cover, or with nothing playing: a note in its place. */
export function CoverFrame({ url }: { url: string | null | undefined }) {
  return (
    // What a palette draws around it: Papier's tape, Momiji's record.
    <div className="now-column-frame">
      {url ? (
        <img className="now-column-cover" src={url} alt="" />
      ) : (
        <span className="now-column-cover now-cover-none" aria-hidden="true">
          <Icon name="music" size={64} />
        </span>
      )}
    </div>
  );
}
