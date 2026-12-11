import { useEffect, useState } from "react";
import {
  nextRepeat,
  noticeText,
  REPEAT_LABELS,
  sleepText,
  useAudio,
  type Playable,
  type Sleeping,
} from "../lib/audio";
import { alwaysDark, cachedAppearance, wavesOf } from "../lib/appearance";
import { useCover } from "../lib/covers";
import { focusOf, keyAction } from "../lib/keys";
import { closeMini, onTop, pin, useFavorite } from "../lib/mini";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useNow } from "../lib/usePlayerSetting";
import { Icon } from "./Icon";
import { Progress } from "./NowPlaying";
import { Waves } from "./Waves";

/**
 * The mini player (KAN-78), the whole page of its window: the track
 * playing over its cover, where it is, the player's buttons and its heart.
 * The window is moved by any part that is not a button; it stays above
 * the others unless unpinned, and « Ouvrir Kanade » closes it and brings
 * the main window back.
 */
export function MiniPlayer() {
  const { state, control, error } = useAudio();
  const current = state?.current ?? null;
  /** Nothing to drive until a track is loaded. */
  const idle = current === null;
  const shuffle = state?.shuffle ?? false;
  const repeat = state?.repeat ?? "off";
  const { favorite, toggle } = useFavorite(current?.id ?? null);
  const [pinned, setPinned] = useState(onTop);
  // The waves behind it (KAN-79), as the main window chose them; read once.
  const [appearance] = useState(() => alwaysDark(cachedAppearance()));
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  const waves = appearance.waves && !appearance.reduceMotion && !fewer;
  // What the player says (a track passed, the output gone), in place of
  // the artist: the window has no room for more.
  const notice = error ?? (state?.notice ? noticeText(state.notice) : null);

  // The player's keys (KAN-75), those that drive it through audio_control:
  // the mini has no other command (KAN-89), so no search, no files to
  // open, no time to type.
  useEffect(() => {
    if (!state) return;
    const onKey = (event: KeyboardEvent) => {
      const action = keyAction(event, focusOf(event.target), state, true);
      if (action?.kind !== "control") return;
      event.preventDefault();
      control(action.control);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [state, control]);

  return (
    <main className="mini" aria-label="Mini-lecteur Kanade" data-tauri-drag-region>
      {current?.hasCover && <MiniCover track={current} />}
      {waves && <Waves colours={wavesOf(appearance)} />}
      <div className="mini-head" data-tauri-drag-region>
        <span className="mini-brand" data-tauri-drag-region>
          <span aria-hidden="true">♪</span> Kanade
        </span>
        {state?.sleep && <MiniSleep sleep={state.sleep} />}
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
      {state && !idle && <Progress state={state} control={control} />}
      <div className="mini-buttons">
        <button
          type="button"
          className="mini-btn"
          aria-label="Lecture aléatoire"
          aria-pressed={shuffle}
          title="Lecture aléatoire"
          disabled={idle}
          onClick={() => {
            control({ action: "shuffle", shuffle: !shuffle });
          }}
        >
          <Icon name="shuffle" size={18} />
        </button>
        <button
          type="button"
          className="mini-btn"
          aria-label="Précédent"
          title="Précédent"
          disabled={idle}
          onClick={() => {
            control({ action: "previous" });
          }}
        >
          <Icon name="previous" size={18} />
        </button>
        <button
          type="button"
          className="mini-btn mini-play"
          aria-label={state?.playing ? "Pause" : "Lecture"}
          title={state?.playing ? "Pause" : "Lecture"}
          disabled={idle}
          onClick={() => {
            control({ action: "toggle" });
          }}
        >
          <Icon name={state?.playing ? "pause" : "play"} size={22} />
        </button>
        <button
          type="button"
          className="mini-btn"
          aria-label="Suivant"
          title="Suivant"
          disabled={idle}
          onClick={() => {
            control({ action: "next" });
          }}
        >
          <Icon name="next" size={18} />
        </button>
        <button
          type="button"
          className="mini-btn"
          aria-label={REPEAT_LABELS[repeat]}
          aria-pressed={repeat !== "off"}
          title={REPEAT_LABELS[repeat]}
          disabled={idle}
          onClick={() => {
            control({ action: "repeat", repeat: nextRepeat(repeat) });
          }}
        >
          <Icon name={repeat === "one" ? "repeatOne" : "repeat"} size={18} />
        </button>
        <button
          type="button"
          className="mini-btn mini-heart"
          aria-label="Favori"
          aria-pressed={favorite ?? false}
          title={favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
          disabled={favorite === null}
          onClick={toggle}
        >
          <Icon name="heart" size={18} filled={favorite ?? false} />
        </button>
      </div>
    </main>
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
      <Icon name="sleep" size={14} /> {sleepText(sleep, now)}
    </span>
  );
}
