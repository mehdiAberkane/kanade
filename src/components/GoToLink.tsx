// A track's title, artist or album that opens its album's or its artist's
// page (KAN-93): in the player's bar and the « En cours » column. A track
// played in passing (KAN-74) is in no library: its text stays text. On the
// Scène too, which it leaves first (KAN-218).
import type { Playable } from "../lib/audio";
import { listed, useGoTo } from "../lib/reveal";
import { useStage } from "../lib/stage";

const SAID = { album: "Aller à l'album", artist: "Aller à l'artiste" };

export function GoToLink({
  track,
  kind,
  text,
  className,
}: {
  track: Playable;
  kind: "album" | "artist";
  text: string;
  className?: string;
}) {
  const { open } = useGoTo();
  const { leave } = useStage();
  if (!listed(track.id)) return <span className={className}>{text}</span>;
  return (
    <button
      type="button"
      className={className ? `link-btn link-quiet ${className}` : "link-btn link-quiet"}
      // The title is the track's, not its album's (KAN-191).
      aria-label={`${SAID[kind]}${kind === "album" && text !== track.album ? " de" : ""} « ${text} »`}
      title={SAID[kind]}
      onClick={() => {
        leave(() => {
          open(kind, track.id);
        });
      }}
    >
      {text}
    </button>
  );
}
