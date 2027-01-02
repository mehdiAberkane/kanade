import { type CSSProperties, useEffect, useState } from "react";
import {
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
import { useAppearance } from "../lib/useAppearance";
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
import { Icon } from "./Icon";
import { Coming } from "./Coming";
import { BigCover, CoverFrame, ToStage } from "./NowSide";
import { goOn, PlayerButtons } from "./PlayerButtons";
import { PlayingFrom } from "./PlayingFrom";
import { QueuePanel } from "./QueuePanel";
import { SettingsLinks } from "./SettingsLinks";
import { SleepMenu } from "./SleepMenu";
import { SoundButton } from "./SoundButton";
import { Slider } from "./Slider";
import { Waves } from "./Waves";
import { useKeys } from "../lib/useKeys";
import { Volume } from "./Volume";
import { CoverTint } from "./CoverTint";
import { takes } from "../lib/carry";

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
 * Platine's, larger (KAN-156). Always there (KAN-183), so that the page does
 * not move as the first track plays; with another player chosen, only while
 * something is in the queue.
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
  audio,
  column,
  deck = false,
  tall = deck ? "left" : undefined,
  block,
}: Place & { audio: Audio }) {
  const { state, control } = audio;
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
  // The sound's waves (KAN-79), unless animations are fewer.
  const { appearance } = useAppearance();
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Not under the Scène, which has its own (KAN-158): the sound is measured
  // for one place of the window at a time.
  const stage = useStage();
  const keys = useKeys();
  const waves = appearance.waves && !appearance.reduceMotion && !fewer && !stage.open;
  // « Montrer le morceau en cours » (KAN-93), a key too.
  const { showPlaying } = useGoTo();
  const builtin = useBuiltinChosen();
  const empty = state?.current === null && state.queueLength === 0;
  if (!builtin && (!state || empty)) return block && state ? <OtherPlayer /> : null;
  // Not told yet: the bar comes with what it plays, Platine keeps its place.
  if (!state) return deck ? <UntoldDeck /> : null;
  const { current } = state;
  const lasting = lastingText(state);

  /** The cover large, over the rest. */
  const large = tall !== undefined || block === "big";
  /** Its heart, and the way to its row: always both, greyed when they do
      nothing, so that none moves from one track to the next (KAN-227). */
  const marks = (
    <div className="now-marks">
      <FavoriteButton
        id={current?.id ?? null}
        title={current?.title}
        className="now-btn now-heart"
      />
      <button
        type="button"
        className="now-btn"
        aria-label="Montrer le morceau en cours"
        title={keys.hint("Montrer le morceau en cours, dans la liste d'où il est lu", "reveal")}
        disabled={!showPlaying}
        onClick={showPlaying ?? undefined}
      >
        <Icon name="locate" />
      </button>
    </div>
  );
  /** In the bar, only what changes with the track is on the left, its title as
      long as it is; in a column or a block, they end the title's line. */
  const bar = tall === undefined && block === undefined;
  const parts = (
    <>
      {large && (
        <div className="now-cover-space">
          {current && tall !== undefined && <CoverTint place="now" id={current.id} />}
          {current ? <BigCover track={current} opens /> : <CoverFrame url={null} />}
        </div>
      )}
      <div className="now-track">
        {!large && <NowCover track={current} />}
        <div className="now-titles">
          {current ? (
            <GoToLink track={current} kind="album" text={titleOf(current)} className="now-title" />
          ) : (
            <span className="now-title">Rien en cours</span>
          )}
          {state.at === null && (
            <p className="hint now-hint">{empty ? HOW_TO_PLAY : QUEUE_WAITS}</p>
          )}
          <span className="now-artist">
            {current?.artist && <GoToLink track={current} kind="artist" text={current.artist} />}
            {current?.artist && current.album && <span className="now-dot"> · </span>}
            {current?.album && <GoToLink track={current} kind="album" text={current.album} />}
          </span>
        </div>
        {!bar && marks}
      </div>
      {tall && <PlayingFrom origin={state.origin} />}
      <div className="now-center">
        <PlayerButtons state={state} control={control} onGoOn={goOn} />
        <Progress state={state} control={control} waves={waves && wavesOf(appearance)} />
      </div>
      <div className="now-side">
        {bar && marks}
        <Volume state={state} control={control} />
        <SoundButton audio={audio} state={state} />
        <SleepMenu sleep={state.sleep} control={control} floating={block !== undefined} />
        {column && (
          <button
            type="button"
            className="now-btn now-panel"
            aria-label="Colonne En cours"
            aria-pressed={column.shown}
            title={column.shown ? "Masquer la colonne En cours" : "Afficher la colonne En cours"}
            // It shows a track only.
            disabled={!current}
            onClick={column.toggle}
          >
            <Icon name="panel" />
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
          <Icon name="mini" />
        </button>
        <button
          type="button"
          className="now-btn"
          aria-label="Scène"
          title={keys.hint("Scène : la musique en plein écran", "stage")}
          onClick={stage.toggle}
        >
          <Icon name="stage" />
        </button>
        {!block && (
          <button
            type="button"
            className="now-btn"
            aria-label="File d'attente"
            aria-expanded={queueOpen}
            title="File d'attente"
            {...takes()}
            onClick={() => {
              setQueueOpen(!queueOpen);
            }}
          >
            <Icon name="queue" />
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
        <div className="now-body">{parts}</div>
      </div>
    );
  }
  // Files dropped on it play at once (KAN-74, DropZone).
  if (!tall) {
    return (
      <section className="now-playing" aria-label="Lecteur" data-drop="play">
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

const HOW_TO_PLAY = "Double-clique sur un morceau, ou dépose des fichiers ici.";
const QUEUE_WAITS = "La file d'attente est prête : appuie sur Lecture.";

/** Platine's column until the player answers: its place is kept. */
function UntoldDeck() {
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
      </div>
    </section>
  );
}

/** The player's block with another player chosen, and nothing in the queue. */
function OtherPlayer() {
  return (
    <div className="now-block-empty">
      <span className="now-title">Rien en cours</span>
      <p className="hint">
        <SettingsLinks>
          Un autre lecteur est choisi : les morceaux s'ouvrent dans le sien. Il se change dans
          Réglages › Lecture.
        </SettingsLinks>
      </p>
    </div>
  );
}

const NO_COVER = (
  <span className="now-cover now-cover-none" aria-hidden="true">
    <Icon name="music" />
  </span>
);

/** What a palette draws around it: Momiji's record. */
const FRAME = "now-cover-frame";

/** The bar's cover; its room with nothing playing. */
function NowCover({ track }: { track: Playable | null }) {
  return track ? <TrackCover id={track.id} /> : <span className={FRAME}>{NO_COVER}</span>;
}

function TrackCover({ id }: { id: number }) {
  const url = useCover(id, 0, "small");
  return (
    <ToStage className={FRAME}>
      {url ? <img className="now-cover" src={url} alt="" /> : NO_COVER}
    </ToStage>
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
  waves = false,
}: {
  state: PlayerState;
  control: (c: Control) => void;
  /** The colours of the sound's waves around the bar; false for none. */
  waves?: readonly string[] | false;
}) {
  const heard = usePosition(state);
  const timeShown = useTimeShown();
  const keys = useKeys();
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
      {/* Between the two times, where nothing is written (KAN-211): the waves
          are bright up to here, pale after. */}
      <div
        className="now-reach"
        style={{ "--played": `${String((100 * at) / Math.max(duration, 1))}%` } as CSSProperties}
      >
        {/* Nothing to hear: nothing is measured, its room is there. */}
        {waves && (state.current ? <Waves colours={waves} /> : <span className="now-waves" />)}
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
      </div>
      {/* The time left or the length, as in Winamp: a click or a key (KAN-75). */}
      <button
        type="button"
        className="now-time now-time-switch"
        aria-label={
          timeShown === "left"
            ? `Temps restant ${clock(duration - at)}, afficher la durée`
            : `Durée ${clock(duration)}, afficher le temps restant`
        }
        title={keys.hint("Temps restant ou durée", "clock")}
        onClick={switchTimeShown}
      >
        {timeShown === "left" ? `-${clock(duration - at)}` : clock(duration)}
      </button>
    </div>
  );
}
