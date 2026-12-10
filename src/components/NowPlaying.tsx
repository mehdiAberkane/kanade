import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  appliedText,
  clock,
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
  useAudio,
  usePosition,
  type Control,
  type Playable,
  type PlayerState,
} from "../lib/audio";
import { useCover } from "../lib/covers";
import { useAppearance, useLibraryLayout } from "../lib/useAppearance";
import { count, errorText, formatNumber } from "../lib/libraries";
import { whileLive } from "../lib/live";
import { addedText, nameTaken } from "../lib/playlists";
import { switchTimeShown, useTimeShown } from "../lib/timeShown";
import { useLyrics } from "../lib/useLyrics";
import { openMini } from "../lib/mini";
import { useMediaQuery } from "../lib/useMediaQuery";
import { usePlaylists } from "../lib/usePlaylists";
import { useGoTo } from "../lib/reveal";
import { GoToLink } from "./GoToLink";
import { Icon, type IconName } from "./Icon";
import { NameForm } from "./NameForm";
import { PlayingFrom } from "./PlayingFrom";
import { SleepLeft, SleepMenu } from "./SleepMenu";
import { Waves } from "./Waves";

/**
 * The built-in player's bar, at the bottom of every page (KAN-8): the track
 * playing with its cover, the buttons, where it is, the volume, and the
 * queue. Hidden until something is in the queue.
 */
export function NowPlaying({
  column,
}: {
  /** The médiathèque's « En cours » column (KAN-66), and its button here. */
  column?: { shown: boolean; toggle: () => void };
} = {}) {
  const { state, control, error } = useAudio();
  const [queueOpen, setQueueOpen] = useState(false);
  const lyrics = useLyrics();
  // In the médiathèque, icons of the theme's colours rather than emojis (KAN-66).
  const icons = useLibraryLayout();
  const glyph = (name: IconName, text: string) => (icons ? <Icon name={name} size={18} /> : text);
  // The sound's waves behind it (KAN-79), unless animations are fewer.
  const { appearance } = useAppearance();
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  const waves = appearance.waves && !appearance.reduceMotion && !fewer;
  // « Montrer le morceau en cours » (KAN-93), Maj+J too.
  const { showPlaying } = useGoTo();
  if (!state || (state.current === null && state.queueLength === 0)) return null;
  const { current } = state;

  return (
    // Files dropped on it play at once (KAN-74, DropZone).
    <section className="now-playing" aria-label="Lecteur" data-drop="play">
      {waves && <Waves />}
      <div className="now-track">
        {current && <NowCover track={current} />}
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
      <div className="now-center">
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
        <SleepMenu sleep={state.sleep} control={control} glyph={glyph("sleep", "🌙")} />
        {lyrics && (
          <button
            type="button"
            className="now-btn"
            aria-label="Paroles"
            aria-expanded={lyrics.target !== null}
            title="Paroles"
            onClick={() => {
              // Open on a track of the list: back to the one playing.
              if (lyrics.target?.follow) lyrics.close();
              else lyrics.open({ follow: true });
            }}
          >
            {glyph("lyrics", "🎤")}
          </button>
        )}
        {column && (
          <button
            type="button"
            className="now-btn"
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
      </div>
      {(error ?? state.notice) && (
        <p className="now-notice" role="status">
          {error ?? (state.notice && noticeText(state.notice))}
        </p>
      )}
      {queueOpen && (
        <QueuePanel
          state={state}
          control={control}
          onClose={() => {
            setQueueOpen(false);
          }}
        />
      )}
    </section>
  );
}

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

function NowCover({ track }: { track: Playable }) {
  const url = useCover(track.id, 0, "small");
  return url ? (
    <img className="now-cover" src={url} alt="" />
  ) : (
    <span className="now-cover now-cover-none" aria-hidden="true">
      ♪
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

/**
 * The queue around the track playing (a list of 50,000 is shown a part at a
 * time): the track playing marked, each one to play, move or remove.
 */
function QueuePanel({
  state,
  control,
  onClose,
}: {
  state: PlayerState;
  control: (c: Control) => void;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<Playable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Naming the playlist the queue is saved as (KAN-31). */
  const [saving, setSaving] = useState(false);
  const playlists = usePlaylists();
  const panel = useRef<HTMLDivElement>(null);
  const from = Math.max(0, (state.at ?? 0) - BEFORE);
  const version = state.queueVersion;

  // An answer for an older queue, come after a newer one, is left (KAN-89).
  useEffect(
    () =>
      whileLive(
        invoke<Playable[]>("audio_queue", { from, count: BEFORE + AFTER }),
        setEntries,
        (e) => {
          setError(errorText(e));
        },
      ),
    [from, version],
  );

  useEffect(() => {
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
  const after = state.queueLength - from - (entries?.length ?? 0);
  return (
    <div
      ref={panel}
      className="queue-panel"
      role="dialog"
      aria-label="File d'attente"
      tabIndex={-1}
    >
      <div className="queue-head">
        <h2>File d'attente</h2>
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
        <button type="button" className="btn" onClick={onClose}>
          Fermer
        </button>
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
      <ol className="queue-list" start={from + 1}>
        {entries?.map((track, n) => {
          const i = from + n;
          return (
            <li
              key={`${String(i)}:${String(track.id)}`}
              className={track.skip ? "dim" : undefined}
              aria-current={i === state.at ? "true" : undefined}
            >
              <button
                type="button"
                className="queue-play"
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
