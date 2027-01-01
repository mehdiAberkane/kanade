import { useEffect, useRef, useState } from "react";
import {
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
  sleepText,
  useAudio,
  type Control,
  type Playable,
  type PlayerState,
  type Sleeping,
} from "../lib/audio";
import { alwaysDark, cachedAppearance, wavesOf } from "../lib/appearance";
import { useCover } from "../lib/covers";
import { focusOf, keyAction } from "../lib/keys";
import { useKeys } from "../lib/useKeys";
import { closeMini, nextShown, onTop, pin, turnNext } from "../lib/mini";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useNow } from "../lib/usePlayerSetting";
import { FavoriteButton } from "./FavoriteButton";
import { Icon } from "./Icon";
import { Progress } from "./NowPlaying";
import { useVolumeWheel } from "../lib/volume";
import { useComing } from "./Coming";
import { Volume } from "./Volume";
import { switchTimeShown } from "../lib/timeShown";
import { askFavorite } from "../lib/favorite";

/**
 * The mini player (KAN-78), the whole page of its window: the track
 * playing over its cover, where it is, the player's buttons and its heart;
 * the volume, which a wheel turned anywhere changes, and what comes next
 * once asked for (KAN-219).
 * The window is moved by any part that is not a button; it stays above
 * the others unless unpinned, and « Ouvrir Kanade » closes it and brings
 * the main window back.
 */
export function MiniPlayer() {
  const { state, control, error } = useAudio();
  const keys = useKeys();
  const { map } = keys;
  const current = state?.current ?? null;
  /** Nothing to drive until a track is loaded, but « Lecture » if some wait. */
  const idle = current === null;
  const shuffle = state?.shuffle ?? false;
  const repeat = state?.repeat ?? "off";
  const [pinned, setPinned] = useState(onTop);
  const [next, setNext] = useState(nextShown);
  /** The window is changing its height: one change at a time. */
  const turning = useRef(false);
  const wheel = useVolumeWheel(state, control);
  const [loud, setLoud] = useState(0);
  // The wheel's volume is seen for a moment, its button not being hovered.
  useEffect(() => {
    if (loud === 0) return;
    const seen = setTimeout(() => {
      setLoud(0);
    }, SEEN_MS);
    return () => {
      clearTimeout(seen);
    };
  }, [loud]);
  // The sound's waves (KAN-79), as the main window chose them; read once.
  const [appearance] = useState(() => alwaysDark(cachedAppearance()));
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  const waves = appearance.waves && !appearance.reduceMotion && !fewer;
  // What the player says (a track passed, the output gone), in place of
  // the artist: the window has no room for more.
  const notice = error ?? (state?.notice ? noticeText(state.notice) : null);

  // The player's keys (KAN-75), those that drive it through audio_control:
  // the mini has no other command (KAN-89), so no search, no files to
  // open, no time to type; and those of its clock and its heart.
  useEffect(() => {
    if (!state) return;
    const onKey = (event: KeyboardEvent) => {
      const action = keyAction(event, focusOf(event.target), state, true, map);
      if (action?.kind === "control") control(action.control);
      else if (action?.kind === "clock") switchTimeShown();
      else if (action?.kind === "favorite") askFavorite();
      else if (action?.kind !== "held") return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [state, control, map]);

  return (
    <main
      className="mini"
      aria-label="Mini-lecteur Kanade"
      data-next={next ?? undefined}
      data-tauri-drag-region
      onWheel={(event) => {
        wheel(event);
        if (!event.ctrlKey) setLoud(event.timeStamp);
      }}
    >
      {current?.hasCover && <MiniCover track={current} />}
      <div className="mini-player" data-tauri-drag-region>
        <div className="mini-head" data-tauri-drag-region>
          <span className="mini-brand" data-tauri-drag-region>
            <Icon name="music" size={16} /> Kanade
          </span>
          {state?.sleep && <MiniSleep sleep={state.sleep} />}
          {state && (
            <div className="mini-volume" data-open={loud > 0 || undefined}>
              <Volume state={state} control={control} button="mini-btn" icon={16} />
            </div>
          )}
          <button
            type="button"
            className="mini-btn"
            aria-label="Garder au-dessus des autres fenêtres"
            aria-pressed={pinned}
            title={pinned ? "Ne plus garder au-dessus" : "Garder au-dessus des autres fenêtres"}
            onClick={() => {
              setPinned(!pinned);
              pin(!pinned).catch(() => {
                // The window would not: as it was.
                setPinned(pinned);
              });
            }}
          >
            <Icon name="pin" size={16} filled={pinned} />
          </button>
          <button
            type="button"
            className="mini-btn"
            aria-label="Ouvrir Kanade"
            title="Ouvrir Kanade (fermer le mini-lecteur)"
            onClick={() => {
              void closeMini();
            }}
          >
            <Icon name="expand" size={16} />
          </button>
        </div>
        <div className="mini-track" data-tauri-drag-region>
          <div className="mini-titles" data-tauri-drag-region>
            <span className="mini-title" data-tauri-drag-region>
              {current ? current.title || "Morceau introuvable" : "Rien en cours"}
            </span>
            {notice ? (
              <span className="mini-notice" role="status" title={notice} data-tauri-drag-region>
                {notice}
              </span>
            ) : (
              <span className="mini-artist" data-tauri-drag-region>
                {[current?.artist, current?.album].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>
          <FavoriteButton id={current?.id ?? null} className="mini-btn mini-heart" />
        </div>
        {state && !idle && (
          <Progress state={state} control={control} waves={waves && wavesOf(appearance)} />
        )}
        <div className="mini-buttons">
          <button
            type="button"
            className="mini-btn"
            aria-label="Lecture aléatoire"
            aria-pressed={shuffle}
            title={keys.hint("Lecture aléatoire", "shuffle")}
            disabled={idle}
            onClick={() => {
              control({ action: "shuffle", shuffle: !shuffle });
            }}
          >
            <Icon name="shuffle" />
          </button>
          <button
            type="button"
            className="mini-btn"
            aria-label="Précédent"
            title={keys.hint("Précédent", "previous")}
            disabled={idle}
            onClick={() => {
              control({ action: "previous" });
            }}
          >
            <Icon name="previous" />
          </button>
          <button
            type="button"
            className="mini-btn mini-play"
            aria-label={state?.playing ? "Pause" : "Lecture"}
            title={keys.hint(state?.playing ? "Pause" : "Lecture", "toggle")}
            disabled={idle && !state?.queueLength}
            onClick={() => {
              control({ action: "toggle" });
            }}
          >
            <Icon name={state?.playing ? "pause" : "play"} size={24} />
          </button>
          <button
            type="button"
            className="mini-btn"
            aria-label="Suivant"
            title={keys.hint("Suivant", "next")}
            disabled={idle}
            onClick={() => {
              control({ action: "next" });
            }}
          >
            <Icon name="next" />
          </button>
          <button
            type="button"
            className="mini-btn"
            aria-label={REPEAT_LABELS[repeat]}
            aria-pressed={repeat !== "off"}
            title={keys.hint(REPEAT_LABELS[repeat], "repeat")}
            disabled={idle}
            onClick={() => {
              control({ action: "repeat", repeat: nextRepeat(repeat) });
            }}
          >
            <Icon name={repeat === "one" ? "repeatOne" : "repeat"} />
          </button>
          <button
            type="button"
            className="mini-btn mini-more"
            aria-label="Morceaux suivants"
            aria-expanded={next !== null}
            title={
              next === null ? "Montrer les morceaux suivants" : "Masquer les morceaux suivants"
            }
            onClick={() => {
              if (turning.current) return;
              turning.current = true;
              turnNext(next)
                .then(setNext, () => {
                  // The window would not: as it was.
                })
                .finally(() => {
                  turning.current = false;
                });
            }}
          >
            <Icon name={next === null ? "down" : "up"} />
          </button>
        </div>
      </div>
      {state && next && <MiniNext state={state} control={control} />}
    </main>
  );
}

/** The tracks shown after the one playing, and a click away. */
const NEXT = 5;
/** How long the volume changed by the wheel is seen. */
const SEEN_MS = 1200;

/** What comes next, in the order it will play (KAN-219): a click plays one. */
function MiniNext({ state, control }: { state: PlayerState; control: (c: Control) => void }) {
  const coming = useComing(state, NEXT);
  return (
    <section className="mini-next" aria-label="Ensuite" data-tauri-drag-region>
      {coming.length === 0 ? (
        <p data-tauri-drag-region>Rien à la suite.</p>
      ) : (
        <ol>
          {coming.map((track, i) => (
            <li key={i}>
              <button
                type="button"
                className="mini-next-play"
                title="Lire ce morceau"
                onClick={() => {
                  control({ action: "jump", position: track.position, id: track.id });
                }}
              >
                {track.title || "Morceau introuvable"}
                {track.artist && <span> · {track.artist}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The cover of the track playing, behind it all. */
function MiniCover({ track }: { track: Playable }) {
  const url = useCover(track.id, 0, "large");
  return url ? <img className="mini-cover" src={url} alt="" /> : null;
}

/** The sleep timer set (KAN-92), counted down: set and turned off from Kanade. */
function MiniSleep({ sleep }: { sleep: Sleeping }) {
  const now = useNow(sleep.kind === "minutes");
  return (
    <span className="mini-sleep" title="Minuterie de mise en veille" data-tauri-drag-region>
      <Icon name="sleep" size={16} /> {sleepText(sleep, now)}
    </span>
  );
}
