// The médiathèque's « En cours » column (KAN-66), across the page from the
// menu: the track playing, large, the list it is played from (KAN-96), what
// comes next, its album and its artist (KAN-220). Hidden by its « × » or the
// player's button. Its cover is the player's own when it is a column
// (KAN-155, KAN-156), and the Scène's (KAN-158).
import type { CSSProperties, ReactNode } from "react";
import type { Side } from "../lib/arrangement";
import { useAudio, type Playable } from "../lib/audio";
import { useCover } from "../lib/covers";
import { useStage } from "../lib/stage";
import { useKeys } from "../lib/useKeys";
import { ColumnEdge } from "./ColumnEdge";
import { titleOf } from "./Coming";
import { GoToLink } from "./GoToLink";
import { Icon } from "./Icon";
import { NowCards } from "./NowCards";
import { PlayingFrom } from "./PlayingFrom";
import { CoverTint } from "./CoverTint";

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
      <NowCards state={state} current={current}>
        {(cover) => (
          <>
            <CoverTint place="now" id={current.id} />
            <BigCover track={current} width={cover} opens />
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
          </>
        )}
      </NowCards>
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

/**
 * The cover of the track playing, as large as the column, or as `width` says.
 * `opens`: a click on it shows the Scène, whose own does not.
 */
export function BigCover({
  track,
  width,
  opens = false,
}: {
  track: Playable;
  width?: string;
  opens?: boolean;
}) {
  return <CoverFrame url={useCover(track.id, 0, "large")} width={width} opens={opens} />;
}

/** Without a cover, or with nothing playing: a note in its place. */
export function CoverFrame({
  url,
  width,
  opens = false,
}: {
  url: string | null | undefined;
  width?: string;
  opens?: boolean;
}) {
  // What a palette draws around it: Papier's tape, Momiji's record.
  const frame = { className: "now-column-frame", style: { width } };
  const cover = url ? (
    <img className="now-column-cover" src={url} alt="" />
  ) : (
    <span className="now-column-cover now-cover-none" aria-hidden="true">
      <Icon name="music" />
    </span>
  );
  return opens ? <ToStage {...frame}>{cover}</ToStage> : <div {...frame}>{cover}</div>;
}

/** The cover of the track playing: a click on it shows the Scène (KAN-183). */
export function ToStage({
  className,
  style,
  children,
}: {
  className: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const { toggle } = useStage();
  const keys = useKeys();
  return (
    <button
      type="button"
      className={`cover-btn ${className}`}
      style={style}
      aria-label="Ouvrir la Scène"
      title={keys.hint("Ouvrir la Scène", "stage")}
      onClick={toggle}
    >
      {children}
    </button>
  );
}
