// The Scène (KAN-158): the music and nothing else, over the whole screen, to
// be seen from far. A large cover, the title larger still, the sound's waves
// along the bottom. The buttons, the position, the volume, the next tracks
// (KAN-218) and the pointer fade once nothing moves, and the next track is
// announced as this one ends.
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { coverLook, wavesOf } from "../lib/appearance";
import {
  lastingText,
  useAudio,
  usePosition,
  type ComingTrack,
  type Control,
  type Playable,
  type PlayerState,
} from "../lib/audio";
import { useLastCover } from "../lib/covers";
import { windowOpen } from "../lib/keys";
import { playerRefused } from "../lib/notices";
import { useAppearance } from "../lib/useAppearance";
import { useMediaQuery } from "../lib/useMediaQuery";
import { FavoriteButton } from "./FavoriteButton";
import { Icon } from "./Icon";
import { Progress } from "./NowPlaying";
import { useComing } from "./Coming";
import { BigCover, CoverFrame } from "./NowSide";
import { goOn, PlayerButtons } from "./PlayerButtons";
import { Waves } from "./Waves";
import { comboText } from "../lib/combos";
import { useKeys, type Keys } from "../lib/useKeys";
import { jumpTo } from "../lib/queue";
import { GoToLink } from "./GoToLink";
import { Volume } from "./Volume";

/** Nothing moved for this long: what is there to be used fades. */
const STILL_MS = 3000;
/** How long before a track ends the next one is announced. */
const SOON_MS = 15_000;
/** The next tracks asked for: the first the player reads is announced. */
const AHEAD = 5;
/** Those shown, to be played at a click. */
const SHOWN = 3;

/** `onLeave`: Escape and its button. Its key is the window's (PlayerKeys). */
export function Stage({ onLeave }: { onLeave: () => void }) {
  const { state, control } = useAudio(playerRefused);
  const { appearance, theme } = useAppearance();
  const keys = useKeys();
  const fewer = useMediaQuery("(prefers-reduced-motion: reduce)");
  const waves = appearance.waves && !appearance.reduceMotion && !fewer && !appearance.highContrast;
  const current = state?.current ?? null;
  const cover = useLastCover(current?.hasCover ? current.id : null);
  // The palette's own page without a cover, and in high contrast.
  const look = cover === null ? null : coverLook(appearance, theme);

  const stage = useRef<HTMLDivElement>(null);
  const still = useStill(stage);
  useEffect(() => {
    stage.current?.focus();
  }, []);
  // Before every other listener: a panel left open on the page behind, or an
  // album's « back », does not take the key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // F1's list, over the Scène, closes first.
      if (event.key !== "Escape" || windowOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      onLeave();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onLeave]);

  const said = state && lastingText(state);
  return (
    <div
      ref={stage}
      className="stage"
      // Not modal: the player's keys go on working (windowOpen).
      role="dialog"
      aria-label="Scène"
      tabIndex={-1}
      data-still={still || undefined}
      // Files dropped on it play at once (KAN-74, DropZone).
      data-drop="play"
      style={
        look
          ? ({ "--accent": look.accent, "--accent-text": look.accentText } as CSSProperties)
          : undefined
      }
    >
      {cover !== null && look && <Behind url={cover} glass={look.glass} />}
      <div className="stage-main">
        <div className="stage-cover">
          {current ? <BigCover track={current} /> : <CoverFrame url={null} />}
        </div>
        <div className="stage-side">
          {current ? <Titles track={current} /> : state && <NothingPlaying />}
          {said && (
            <p className="stage-notice" role="status">
              {said}
            </p>
          )}
          {state && state.queueLength > 0 && (
            <div className="stage-fades stage-buttons">
              <PlayerButtons state={state} control={control} onGoOn={goOn}>
                <FavoriteButton
                  id={current?.id ?? null}
                  title={current?.title}
                  className="now-btn now-heart"
                />
              </PlayerButtons>
            </div>
          )}
        </div>
      </div>
      {state && current && <Foot state={state} current={current} control={control} />}
      {waves && (
        <div className="stage-waves">
          <Waves colours={wavesOf(appearance)} thickness={2} />
        </div>
      )}
      <button
        type="button"
        className="now-btn stage-fades stage-close"
        aria-label="Quitter la Scène"
        title={`Quitter la Scène (${outOf(keys)})`}
        onClick={onLeave}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/** Whether nothing has moved for a while: neither the pointer nor a key. */
function useStill(stage: RefObject<HTMLElement | null>): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let resting: ReturnType<typeof setTimeout> | undefined;
    let at: { x: number; y: number } | null = null;
    const rest = () => {
      // A button reached with the keyboard stays in sight.
      if (stage.current?.querySelector(":focus-visible")) wake();
      else setStill(true);
    };
    const wake = () => {
      setStill(false);
      clearTimeout(resting);
      resting = setTimeout(rest, STILL_MS);
    };
    const moved = ({ screenX: x, screenY: y }: PointerEvent) => {
      // Told again without a move: something changed under the pointer.
      if (at?.x === x && at.y === y) return;
      at = { x, y };
      wake();
    };
    wake();
    document.addEventListener("pointermove", moved);
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake, true);
    return () => {
      clearTimeout(resting);
      document.removeEventListener("pointermove", moved);
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake, true);
    };
  }, [stage]);
  return still;
}

/**
 * The cover blurred behind it all, under the veil and the glass that keep the
 * text readable (coverLook). A new one fades in over the last.
 */
function Behind({ url, glass }: { url: string; glass: string }) {
  const [shown, setShown] = useState([url]);
  const last = shown[shown.length - 1];
  if (last !== url) setShown([last, url]);
  return (
    <div className="stage-behind" aria-hidden="true">
      {shown.map((image) => (
        <div
          key={image}
          className="backdrop-image is-cover"
          style={{ backgroundImage: `url("${image}")` }}
        />
      ))}
      <div className="backdrop-veil" />
      <div className="backdrop-veil" style={{ background: glass }} />
    </div>
  );
}

/** From these lengths, a title is written smaller: it takes more lines. */
const LONG = 28;
const LONGER = 70;

function Titles({ track }: { track: Playable }) {
  const title = titleOf(track);
  const size = title.length > LONGER ? "longer" : title.length > LONG ? "long" : undefined;
  return (
    <>
      <h1 className="stage-title" data-size={size} title={title}>
        {title}
      </h1>
      {track.artist && (
        <p className="stage-artist">
          <GoToLink track={track} kind="artist" text={track.artist} />
        </p>
      )}
      {track.album && (
        <p className="stage-album">
          <GoToLink track={track} kind="album" text={track.album} />
        </p>
      )}
    </>
  );
}

/**
 * Where the track is, then the volume and what comes next, all out of sight
 * once nothing moves. In their place, the next track is announced: nothing
 * else moves as they come and go.
 */
function Foot({
  state,
  current,
  control,
}: {
  state: PlayerState;
  current: Playable;
  control: (c: Control) => void;
}) {
  const coming = useComing(state, AHEAD);
  return (
    <div className="stage-foot">
      <div className="stage-fades">
        <Progress state={state} control={control} />
      </div>
      <div className="stage-low">
        <div className="stage-fades stage-more">
          <div className="stage-volume">
            <Volume state={state} control={control} />
          </div>
          {coming.length > 0 && <Next coming={coming.slice(0, SHOWN)} />}
        </div>
        <Announced state={state} current={current} coming={coming} />
      </div>
    </div>
  );
}

/** « Ensuite »: a click plays one, the Scène still there. */
function Next({ coming }: { coming: ComingTrack[] }) {
  return (
    <section className="stage-coming" aria-label="Ensuite">
      <h2>Ensuite</h2>
      <ol>
        {coming.map((track, i) => (
          <li key={i} className={track.skip ? "dim" : undefined}>
            <button
              type="button"
              className="now-next-play"
              title="Lire ce morceau"
              onClick={() => {
                jumpTo({ position: track.position, id: track.id });
              }}
            >
              <span className="now-next-title">{titleOf(track)}</span>
              {track.artist && <span className="now-next-artist">{track.artist}</span>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

const titleOf = (track: Playable) => track.title || "Morceau introuvable";

/** What leaves the Scène: « F11 ou Échap ». */
const outOf = ({ map }: Keys) => [...map.stage.slice(0, 1).map(comboText), "Échap"].join(" ou ");

function NothingPlaying() {
  const keys = useKeys();
  return (
    <>
      <h1 className="stage-title">Rien en cours</h1>
      <p className="stage-album">
        Dépose des fichiers ici, ou quitte la Scène ({outOf(keys)}) pour choisir un morceau.
      </p>
    </>
  );
}

/**
 * The next track, said as this one ends. Only this part and the bar hear the
 * position: the rest is not drawn again for it. Its line is kept empty until
 * then: nothing moves as it comes.
 */
function Announced({
  state,
  current,
  coming,
}: {
  state: PlayerState;
  current: Playable;
  coming: ComingTrack[];
}) {
  const at = usePosition(state);
  const next = coming.find((track) => !track.skip);
  const { durationMs } = current;
  const soon = durationMs !== null && durationMs - at <= SOON_MS;
  return (
    <p className="stage-next">
      {soon && next && goesOnTo(state, current, next) && (
        <span className="stage-announced">
          Ensuite : <strong>{titleOf(next)}</strong>
          {next.artist && ` · ${next.artist}`}
        </span>
      )}
    </p>
  );
}

/** Whether the player goes on to `next` by itself once `current` ends. */
function goesOnTo(state: PlayerState, current: Playable, next: Playable): boolean {
  if (state.repeat === "one" || state.stopAfter || state.sleep?.kind === "track") return false;
  return state.sleep?.kind !== "album" || next.album === current.album;
}
