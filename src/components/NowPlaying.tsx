import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  appliedText,
  clock,
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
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
import { count, errorText, formatNumber } from "../lib/libraries";
import { whileLive } from "../lib/live";
import { addedText, nameTaken } from "../lib/playlists";
import { switchTimeShown, useTimeShown } from "../lib/timeShown";
import { openMini } from "../lib/mini";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useBuiltinChosen } from "../lib/usePlayer";
import { usePlaylists } from "../lib/usePlaylists";
import { useGoTo } from "../lib/reveal";
import { ColumnEdge } from "./ColumnEdge";
import { GoToLink } from "./GoToLink";
import { Icon, type IconName } from "./Icon";
import { NameForm } from "./NameForm";
import { BigCover, Coming, CoverFrame } from "./NowSide";
import { PlayElsewhere } from "./PlayElsewhere";
import { PlayingFrom } from "./PlayingFrom";
import { SleepLeft, SleepMenu } from "./SleepMenu";
import { DRAG_EDGE, DRAG_START } from "./TrackTable";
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
  return <Player audio={useAudio()} {...place} />;
}

/**
 * The same as a block of the Modules layout (KAN-157), which has the queue in
 * another. `big`: it has the height for a large cover.
 */
export function PlayerBlock({ audio, big }: { audio: Audio; big: boolean }) {
  return <Player audio={audio} block={big ? "big" : "small"} />;
}

function Player({
  audio: { state, control, error },
  column,
  deck = false,
  tall = deck ? "left" : undefined,
  block,
}: Place & { audio: Audio }) {
  const [queueOpen, setQueueOpen] = useState(false);
  /** « Continuer dans le même esprit » found nothing, for this queue. */
  const [notFound, setNotFound] = useState<{ version: number; text: string } | null>(null);
  // In the médiathèque, icons of the theme's colours rather than emojis (KAN-66).
  const icons = useLibraryLayout();
  const glyph = (name: IconName, text: string) => (icons ? <Icon name={name} size={18} /> : text);
  // The sound's waves behind it (KAN-79), unless animations are fewer.
  const { appearance } = useAppearance();
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  const waves = appearance.waves && !appearance.reduceMotion && !fewer;
  // « Montrer le morceau en cours » (KAN-93), Maj+J too.
  const { showPlaying } = useGoTo();
  if (!state || (state.current === null && state.queueLength === 0)) {
    if (block) return state && <EmptyBlock />;
    return deck ? <EmptyDeck known={state !== null} /> : null;
  }
  const { current, queueVersion: version } = state;
  // Said of the queue it was asked for only.
  const unchanged = notFound?.version === version && state.ended;
  const problem = error ?? (unchanged ? notFound.text : null);

  function goOn() {
    setNotFound(null);
    invoke<number>("audio_continue").then(
      (added) => {
        if (added === 0) setNotFound({ version, text: "Aucun autre morceau à ajouter." });
      },
      (e: unknown) => {
        setNotFound({ version, text: errorText(e) });
      },
    );
  }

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
        {showPlaying && (
          <button
            type="button"
            className="now-btn now-locate"
            aria-label="Montrer le morceau en cours"
            title="Montrer le morceau en cours, dans la liste d'où il est lu (Maj+J)"
            onClick={showPlaying}
          >
            {glyph("locate", "◎")}
          </button>
        )}
      </div>
      {tall && <PlayingFrom origin={state.origin} />}
      <div className="now-center">
        {(tall ?? block) && !wide && behind}
        <div className="now-buttons">
          <button
            type="button"
            className="now-btn"
            aria-label="Lecture aléatoire"
            aria-pressed={state.shuffle}
            title="Lecture aléatoire"
            onClick={() => {
              control({ action: "shuffle", shuffle: !state.shuffle });
            }}
          >
            {glyph("shuffle", "⤮")}
          </button>
          <button
            type="button"
            className="now-btn"
            aria-label="Précédent"
            title="Précédent"
            onClick={() => {
              control({ action: "previous" });
            }}
          >
            {glyph("previous", "⏮")}
          </button>
          <button
            type="button"
            className="now-btn now-play"
            aria-label={state.playing ? "Pause" : "Lecture"}
            title={state.playing ? "Pause" : "Lecture"}
            disabled={current === null}
            onClick={() => {
              control({ action: "toggle" });
            }}
          >
            {state.playing ? glyph("pause", "⏸") : glyph("play", "▶")}
          </button>
          <button
            type="button"
            className="now-btn"
            aria-label="Suivant"
            title="Suivant"
            onClick={() => {
              control({ action: "next" });
            }}
          >
            {glyph("next", "⏭")}
          </button>
          <button
            type="button"
            className={`now-btn${state.repeat === "one" ? " now-repeat-one" : ""}`}
            aria-label={REPEAT_LABELS[state.repeat]}
            aria-pressed={state.repeat !== "off"}
            title={REPEAT_LABELS[state.repeat]}
            onClick={() => {
              control({ action: "repeat", repeat: nextRepeat(state.repeat) });
            }}
          >
            {state.repeat === "one" ? glyph("repeatOne", "🔂") : glyph("repeat", "🔁")}
          </button>
          {state.stopAfter && (
            // Ctrl+V (KAN-75): said, and undone here.
            <button
              type="button"
              className="now-stop-after"
              title="Ne plus s'arrêter après ce morceau (Ctrl+V)"
              onClick={() => {
                control({ action: "stopAfter", on: false });
              }}
            >
              Arrêt après ce morceau <span aria-hidden="true">✕</span>
            </button>
          )}
          {state.sleep && <SleepLeft sleep={state.sleep} control={control} />}
          {state.ended && (
            // KAN-95: the queue is over; tracks close to its last one go on.
            <button
              type="button"
              className="now-stop-after"
              title="Ajouter des morceaux proches du dernier, et les lire"
              onClick={goOn}
            >
              Continuer dans le même esprit
            </button>
          )}
        </div>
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
        <input
          type="range"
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
      {(problem ?? state.notice) && (
        <p className="now-notice" role="status">
          {problem ?? (state.notice && noticeText(state.notice))}
          {!problem && state.notice?.kind === "skipped" && state.notice.reason === "format" && (
            <PlayElsewhere key={state.notice.id} ids={[state.notice.id]} />
          )}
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
        {builtin
          ? "Double-clique sur un morceau, ou dépose des fichiers ici."
          : "Un autre lecteur est choisi : les morceaux s'ouvrent dans le sien. Il se change dans Réglages › Lecture."}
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
      <input
        type="range"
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

/** The queue shown before the track playing, and after it. */
const BEFORE = 20;
const AFTER = 200;
/** How far the queue scrolls at each move of a row dragged near its edge. */
const DRAG_SCROLL = 24;

/** A row of the queue dragged (KAN-114): its place, and the place it would go before. */
interface Dragged {
  at: number;
  before: number;
}

/**
 * The place in the queue a row dropped at `clientY` goes before: the first
 * row shown whose middle is under it, else after the last one shown.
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
  const swallow = (event: MouseEvent) => {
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
 * time): the track playing marked, each one to play, move or remove. Opened
 * by the player's button and closed (`onClose`), or a block that stays.
 */
function QueuePanel({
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
  const playlists = usePlaylists();
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const wanted = Math.max(0, (state.at ?? 0) - BEFORE);
  const from = part?.from ?? wanted;
  const version = state.queueVersion;
  const [dragged, setDragged] = useState<Dragged | null>(null);
  /** Ends a drag going on: the panel closed under it moves nothing. */
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      endDrag.current?.();
    },
    [],
  );

  /**
   * A row pressed then moved is dragged, and dropped between two rows
   * (KAN-114). Pointer events, not HTML drag and drop: Tauri takes the
   * drops of the window for files (DropZone). ↑, ↓ and ✕ are pressed, and
   * stay for the keyboard.
   */
  function onPointerDown(event: PointerEvent<HTMLOListElement>) {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest(".now-btn")) return;
    const row = target.closest<HTMLElement>("li[data-at]");
    if (!row) return;
    const at = Number(row.dataset.at);
    const id = Number(row.dataset.id);
    const list = event.currentTarget;
    const startY = event.clientY;
    let moving = false;
    const move = (e: globalThis.PointerEvent) => {
      if (!moving && Math.abs(e.clientY - startY) < DRAG_START) return;
      moving = true;
      setDragged({ at, before: placeAt(list, e.clientY) });
      const box = list.getBoundingClientRect();
      if (box.height === 0) return;
      if (e.clientY < box.top + DRAG_EDGE) list.scrollTop -= DRAG_SCROLL;
      else if (e.clientY > box.bottom - DRAG_EDGE) list.scrollTop += DRAG_SCROLL;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      endDrag.current = null;
      setDragged(null);
    };
    const up = (e: globalThis.PointerEvent) => {
      end();
      if (!moving) return;
      swallowClick();
      // Rust takes it out, then puts it back where it goes.
      const before = placeAt(list, e.clientY);
      const to = before > at ? before - 1 : before;
      if (to !== at) control({ action: "move", from: at, to, id });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    endDrag.current = end;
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

  useEffect(() => {
    if (!onClose) return;
    panel.current?.focus();
    // Escape closes it, and the page under it does not go back too.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const last = state.queueLength - 1;
  const shown = part?.entries.length ?? 0;
  const after = state.queueLength - from - shown;
  return (
    <div
      ref={panel}
      className={onClose ? "queue-panel" : "queue-block"}
      role={onClose && "dialog"}
      aria-label={onClose && "File d'attente"}
      tabIndex={onClose && -1}
    >
      <div className="queue-head">
        {onClose && <h2>File d'attente</h2>}
        {playlists && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSaving(true);
            }}
          >
            Enregistrer comme liste…
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => {
            control({ action: "clear" });
          }}
        >
          Vider
        </button>
        {onClose && (
          <button type="button" className="btn" onClick={onClose}>
            Fermer
          </button>
        )}
      </div>
      <PlayingFrom origin={state.origin} onGo={onClose} />
      {saving && playlists && (
        <NameForm
          label="Nom de la nouvelle liste"
          submitLabel="Enregistrer"
          taken={(name) => nameTaken(playlists.playlists?.playlists ?? [], name)}
          onSubmit={async (name) => {
            // The whole queue, not only the part shown: its ids only.
            const tracks = await invoke<number[]>("audio_queue_ids");
            const outcome = await playlists.edit({ kind: "create", name, folder: null, tracks });
            playlists.say(addedText(name, outcome));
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
        {part?.entries.map((track, n) => {
          const i = from + n;
          const mark =
            dragged?.before === i
              ? "before"
              : dragged?.before === i + 1 && n === shown - 1
                ? "after"
                : undefined;
          const classes = [track.skip && "dim", dragged?.at === i && "dragged"].filter(Boolean);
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
                title="Glisser pour le déplacer dans la file"
                onClick={() => {
                  control({ action: "jump", position: i, id: track.id });
                }}
              >
                <span className="queue-title">{titleOf(track)}</span>
                <span className="queue-artist">{track.artist}</span>
                <span className="queue-time">
                  {track.durationMs === null ? "" : clock(track.durationMs)}
                </span>
              </button>
              <button
                type="button"
                className="now-btn"
                aria-label={`Monter « ${titleOf(track)} »`}
                disabled={i === 0}
                onClick={() => {
                  control({ action: "move", from: i, to: i - 1, id: track.id });
                }}
              >
                ↑
              </button>
              <button
                type="button"
                className="now-btn"
                aria-label={`Descendre « ${titleOf(track)} »`}
                disabled={i === last}
                onClick={() => {
                  control({ action: "move", from: i, to: i + 1, id: track.id });
                }}
              >
                ↓
              </button>
              <button
                type="button"
                className="now-btn"
                aria-label={`Retirer « ${titleOf(track)} » de la file`}
                onClick={() => {
                  control({ action: "remove", position: i, id: track.id });
                }}
              >
                ✕
              </button>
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
