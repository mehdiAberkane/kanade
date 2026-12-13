// « Lire » of a playlist, an album, an artist or the music's page: their
// tracks with the player chosen, from the first, or shuffled from one drawn
// at random (KAN-123). While Kanade's own player plays from there, it pauses
// it, then resumes it (KAN-124). In the médiathèque (KAN-66), a large round
// button; in the classic layout, a button with its word.
import { useContext } from "react";
import { OriginContext, usePlayback } from "../lib/player";
import { playAllDoes, usePlaying } from "../lib/playing";
import { useLibraryLayout } from "../lib/useAppearance";
import { Icon } from "./Icon";

export function PlayAll({
  ids,
  label,
}: {
  ids: number[];
  /** What it plays, when « Lire » alone does not say it. */
  label?: string;
}) {
  const playback = usePlayback();
  const playing = usePlaying();
  const origin = useContext(OriginContext);
  const libraryLayout = useLibraryLayout();
  // Outside a list (no player for it), nothing to offer.
  if (!playback) return null;
  // What another player plays is not known.
  const does = playback.builtin ? playAllDoes(playing, origin, ids) : "play";
  const word = { play: "Lire", pause: "Pause", resume: "Reprendre" }[does];
  const name = does === "play" ? label : undefined;
  const onClick = () => {
    if (does === "play") playback.play(ids, false);
    else playback.toggle();
  };
  return libraryLayout ? (
    <button
      type="button"
      className={does === "pause" ? "play-big pauses" : "play-big"}
      aria-label={name ?? word}
      title={name ?? word}
      disabled={ids.length === 0}
      onClick={onClick}
    >
      <Icon name={does === "pause" ? "pause" : "play"} size={26} />
    </button>
  ) : (
    <button
      type="button"
      className="btn btn-primary"
      aria-label={name}
      title={name}
      disabled={ids.length === 0}
      onClick={onClick}
    >
      {word}
    </button>
  );
}
