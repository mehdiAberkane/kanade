// « Lire » of a playlist, an album or an artist: their tracks from the
// first, with the player chosen. In the médiathèque (KAN-66), a large
// round button; in the classic layout, a button with its word.
import { usePlayback } from "../lib/player";
import { useLibraryLayout } from "../lib/useAppearance";
import { Icon } from "./Icon";

export function PlayAll({ ids }: { ids: number[] }) {
  const playback = usePlayback();
  const libraryLayout = useLibraryLayout();
  // Outside a list (no player for it), nothing to offer.
  if (!playback) return null;
  const play = () => {
    if (playback.builtin) playback.playFrom(ids, 0);
    else playback.play(ids, false);
  };
  return libraryLayout ? (
    <button
      type="button"
      className="play-big"
      aria-label="Lire"
      title="Lire"
      disabled={ids.length === 0}
      onClick={play}
    >
      <Icon name="play" size={26} />
    </button>
  ) : (
    <button type="button" className="btn btn-primary" disabled={ids.length === 0} onClick={play}>
      Lire
    </button>
  );
}
