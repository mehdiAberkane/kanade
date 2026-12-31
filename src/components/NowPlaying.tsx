import { useEffect, useState } from "react";
import {
  appliedText,
  clock,
  lastingText,
  useAudio,
  usePosition,
  type Audio,
  type Control,
  type Playable,
  type PlayerState,
} from "../lib/audio";
import { wavesOf } from "../lib/appearance";
import type { Side } from "../lib/arrangement";
import { useCover } from "../lib/covers";
import { useAppearance, useLibraryLayout } from "../lib/useAppearance";
import { formatNumber } from "../lib/libraries";
import { playerRefused } from "../lib/notices";
import { SHOW_QUEUE } from "../lib/queue";
import { switchTimeShown, useTimeShown } from "../lib/timeShown";
import { openMini } from "../lib/mini";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useBuiltinChosen } from "../lib/usePlayer";
import { useGoTo } from "../lib/reveal";
import { useStage } from "../lib/stage";
import { ColumnEdge } from "./ColumnEdge";
import { FavoriteButton } from "./FavoriteButton";
import { GoToLink } from "./GoToLink";
import { Icon, type IconName } from "./Icon";
import { BigCover, Coming, CoverFrame } from "./NowSide";
import { goOn, PlayerButtons } from "./PlayerButtons";
import { PlayingFrom } from "./PlayingFrom";
import { QueuePanel } from "./QueuePanel";
import { SettingsLinks } from "./SettingsLinks";
import { SleepMenu } from "./SleepMenu";
import { Slider } from "./Slider";
import { Waves } from "./Waves";

interface Place {
  /** The médiathèque's « En cours » column (KAN-66), and its button here. */
  column?: { shown: boolean; toggle: () => void };
  /** Platine's column, at the left. */
  deck?: boolean;
  /** The side of the window it is a column at. */
  tall?: Side;
  /** A block of the Modules layout, its cover as large as it can be or small. */
  block?: "big" | "small";
}

/**
 * The built-in player's bar, at the bottom of every page (KAN-8), or at the
 * top: the track playing with its cover, the buttons, where it is, the
 * volume, and the queue. Or the same in a column at one side of the
 * médiathèque, its cover large and what comes next under it (KAN-155), or in
 * Platine's, larger (KAN-156). Hidden until something is in the queue, except
 * in Platine.
 */
export function NowPlaying(place: Omit<Place, "block">) {
  return <Player audio={useAudio(playerRefused)} {...place} />;
}

/**
 * The same as a block of the Modules layout (KAN-157), which has the queue in
 * another. `big`: it has the height for a large cover.
 */
export function PlayerBlock({ audio, big }: { audio: Audio; big: boolean }) {
  return <Player audio={audio} block={big ? "big" : "small"} />;
}

function Player({
  audio: { state, control },
  column,
  deck = false,
  tall = deck ? "left" : undefined,
  block,
}: Place & { audio: Audio }) {
  const [queueOpen, setQueueOpen] = useState(false);
  // « Voir la file », wherever « Ensuite » is (KAN-175).
  useEffect(() => {
    const show = () => {
      setQueueOpen(true);
    };
    window.addEventListener(SHOW_QUEUE, show);
    return () => {
      window.removeEventListener(SHOW_QUEUE, show);
    };
  }, []);
  // In the médiathèque, icons of the theme's colours rather than emojis (KAN-66).
  const icons = useLibraryLayout();
  const glyph = (name: IconName, text: string) => (icons ? <Icon name={name} size={18} /> : text);
  // The sound's waves behind it (KAN-79), unless animations are fewer.
  const { appearance } = useAppearance();
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Not behind the Scène, which has its own (KAN-158): the sound is measured
  // for one place of the window at a time.
  const stage = useStage();
  const waves = appearance.waves && !appearance.reduceMotion && !fewer && !stage.open;
  // « Montrer le morceau en cours » (KAN-93), Maj+J too.
  const { showPlaying } = useGoTo();
  if (!state || (state.current === null && state.queueLength === 0)) {
    if (block) return state && <EmptyBlock />;
    return deck ? <EmptyDeck known={state !== null} /> : null;
  }
  const { current } = state;
  const lasting = lastingText(state);

  const behind = waves && <Waves colours={wavesOf(appearance)} />;
  /** The cover large, over the rest. */
  const large = tall !== undefined || block === "big";
  /** The waves behind the whole player rather than its buttons. */
  const wide = deck || block === "big";
  const parts = (
    <>
      {current && large && (
        <div className="now-cover-space">
          <BigCover track={current} />
        </div>
      )}
      <div className="now-track">
        {current && !large && <NowCover track={current} />}
        <div className="now-titles">
          {current ? (
            <GoToLink track={current} kind="album" text={titleOf(current)} className="now-title" />
          ) : (
            <span className="now-title">Rien en cours</span>
          )}
          <span className="now-artist">
            {current?.artist && <GoToLink track={current} kind="artist" text={current.artist} />}
            {current?.artist && current.album && <span className="now-dot"> · </span>}
            {current?.album && <GoToLink track={current} kind="album" text={current.album} />}
          </span>
        </div>
        {current && (
          <div className="now-marks">
            <FavoriteButton
              id={current.id}
              className="now-btn now-heart"
              glyph={icons ? undefined : (on) => (on ? "♥" : "♡")}
            />
            {showPlaying && (
              <button
                type="button"
                className="now-btn"
                aria-label="Montrer le morceau en cours"
                title="Montrer le morceau en cours, dans la liste d'où il est lu (Maj+J)"
                onClick={showPlaying}
              >
                {glyph("locate", "◎")}
              </button>
            )}
          </div>
        )}
      </div>
      {tall && <PlayingFrom origin={state.origin} />}
      <div className="now-center">
        {(tall ?? block) && !wide && behind}
        <PlayerButtons state={state} control={control} glyph={glyph} onGoOn={goOn} />
        <Progress state={state} control={control} />
      </div>
      <div className="now-side">
        <button
          type="button"
          className="now-btn"
          aria-label={state.muted ? "Remettre le son" : "Couper le son"}
          aria-pressed={state.muted}
          title={state.muted ? "Remettre le son" : "Couper le son"}
          onClick={() => {
            control({ action: "mute", muted: !state.muted });
          }}
        >
          {state.muted || state.volume === 0 ? glyph("mute", "🔇") : glyph("volume", "🔊")}
        </button>
        <Slider
          className="now-volume"
          aria-label="Volume"
          title={state.gain ? appliedText(state.gain) : undefined}
          min={0}
          max={100}
          value={Math.round(state.volume * 100)}
          onChange={(event) => {
            control({ action: "volume", volume: Number(event.target.value) / 100 });
          }}
        />
        <SleepMenu
          sleep={state.sleep}
          control={control}
          glyph={glyph("sleep", "🌙")}
          floating={block !== undefined}
        />
        {column && (
          <button
            type="button"
            className="now-btn now-panel"
            aria-label="Colonne En cours"
            aria-pressed={column.shown}
            title={column.shown ? "Masquer la colonne En cours" : "Afficher la colonne En cours"}
            onClick={column.toggle}
          >
            <Icon name="panel" size={18} />
          </button>
        )}
        <button
          type="button"
          className="now-btn"
          aria-label="Mini-lecteur"
          title="Mini-lecteur : une petite fenêtre à la place de Kanade"
          onClick={() => {
            openMini().catch(() => {
              // No second window: Kanade stays as it is.
            });
          }}
        >
          {glyph("mini", "⧉")}
        </button>
        <button
          type="button"
          className="now-btn"
          aria-label="Scène"
          title="Scène : la musique en plein écran (F11)"
          onClick={stage.toggle}
        >
          {glyph("stage", "⛶")}
        </button>
        {!block && (
          <button
            type="button"
            className="now-btn"
            aria-label="File d'attente"
            aria-expanded={queueOpen}
            title="File d'attente"
            onClick={() => {
              setQueueOpen(!queueOpen);
            }}
          >
            {glyph("queue", "☰")}
            <span className="now-count">{formatNumber(state.queueLength)}</span>
          </button>
        )}
      </div>
      {lasting && (
        <p className="now-notice" role="status">
          {lasting}
        </p>
      )}
    </>
  );
  const queue = queueOpen && (
    <QueuePanel
      state={state}
      control={control}
      onClose={() => {
        setQueueOpen(false);
      }}
    />
  );

  if (block) {
    // Dressed as a column (App.css, the palettes), Platine's when it is large.
    return (
      <div className={block === "big" ? "now-block now-tall now-deck" : "now-block"}>
        {wide && behind}
        <div className="now-body">{parts}</div>
      </div>
    );
  }
  // Files dropped on it play at once (KAN-74, DropZone).
  if (!tall) {
    return (
      <section className="now-playing" aria-label="Lecteur" data-drop="play">
        {behind}
        {parts}
        {queue}
      </section>
    );
  }
  // Platine's column follows the window's width.
  const edge = !deck && <ColumnEdge column="now" side={tall} label="Largeur du lecteur" />;
  return (
    <>
      {tall === "right" && edge}
      {/* A column of the médiathèque as « En cours » is, for the palettes too. */}
      <section
        className={deck ? "now-column now-tall now-deck" : "now-column now-tall"}
        aria-label="Lecteur"
        data-side={tall}
        data-drop="play"
      >
        {wide && behind}
        {/* It scrolls in a low window; the queue and the menu open beside it. */}
        <div className="now-body">
          {parts}
          <Coming state={state} most={deck ? DECK_NEXT : undefined} />
        </div>
        {queue}
      </section>
      {tall === "left" && edge}
    </>
  );
}

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/** The next tracks asked for in Platine: as many as fit are shown (App.css). */
const DECK_NEXT = 12;

/**
 * Platine's column with nothing in the queue: its place is kept, and files
 * dropped on it play. Not with another player, which leaves it to the page.
 * `known`: the player has answered, and has nothing to play.
 */
function EmptyDeck({ known }: { known: boolean }) {
  const builtin = useBuiltinChosen();
  if (!builtin) return null;
  return (
    <section
      className="now-column now-tall now-deck"
      aria-label="Lecteur"
      data-side="left"
      data-drop="play"
    >
      <div className="now-body">
        <div className="now-cover-space">
          <CoverFrame url={null} />
        </div>
        {known && (
          <div className="now-titles">
            <span className="now-title">Rien en cours</span>
            <p className="hint">Double-clique sur un morceau, ou dépose des fichiers ici.</p>
          </div>
        )}
      </div>
    </section>
  );
}

/** The player's block with nothing in the queue, or with another player. */
function EmptyBlock() {
  const builtin = useBuiltinChosen();
  return (
    <div className="now-block-empty">
      <span className="now-title">Rien en cours</span>
      <p className="hint">
        <SettingsLinks>
          {builtin
            ? "Double-clique sur un morceau, ou dépose des fichiers ici."
            : "Un autre lecteur est choisi : les morceaux s'ouvrent dans le sien. Il se change dans Réglages › Lecture."}
        </SettingsLinks>
      </p>
    </div>
  );
}

function NowCover({ track }: { track: Playable }) {
  const url = useCover(track.id, 0, "small");
  return (
    // What a palette draws around it: Momiji's record.
    <span className="now-cover-frame">
      {url ? (
        <img className="now-cover" src={url} alt="" />
      ) : (
        <span className="now-cover now-cover-none" aria-hidden="true">
          ♪
        </span>
      )}
    </span>
  );
}

/**
 * Where the track is, and the bar to move in it. Only this part hears the
 * position: the rest of the window is not drawn again for it. The mini
 * player has it too (KAN-78).
 */
export function Progress({
  state,
  control,
}: {
  state: PlayerState;
  control: (c: Control) => void;
}) {
  const heard = usePosition(state);
  const timeShown = useTimeShown();
  /** Where the user drags to, until they let go. */
  const [dragged, setDragged] = useState<number | null>(null);
  const duration = state.current?.durationMs ?? 0;
  const at = Math.min(dragged ?? heard, duration);
  const commit = () => {
    if (dragged === null) return;
    control({ action: "seek", ms: dragged });
    setDragged(null);
  };
  return (
    <div className="now-progress">
      <span className="now-time">{clock(at)}</span>
      <Slider
        aria-label="Position dans le morceau"
        aria-valuetext={`${clock(at)} sur ${clock(duration)}`}
        min={0}
        max={Math.max(duration, 1)}
        step={1000}
        value={at}
        disabled={duration === 0}
        onChange={(event) => {
          setDragged(Number(event.target.value));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      {/* The time left or the length, as in Winamp: a click or Ctrl+T (KAN-75). */}
      <button
        type="button"
        className="now-time now-time-switch"
        aria-label={
          timeShown === "left"
            ? `Temps restant ${clock(duration - at)}, afficher la durée`
            : `Durée ${clock(duration)}, afficher le temps restant`
        }
        title="Temps restant ou durée (Ctrl+T)"
        onClick={switchTimeShown}
      >
        {timeShown === "left" ? `-${clock(duration - at)}` : clock(duration)}
      </button>
    </div>
  );
}
