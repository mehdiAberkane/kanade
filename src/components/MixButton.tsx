import { usePlayback } from "../lib/player";
import { Icon } from "./Icon";

/** What a mix is made of, said over « Lancer un mix ». */
export const MIX_HINT =
  "Des morceaux proches de ta bibliothèque : même artiste, même genre, même époque, " +
  "ou souvent écoutés à la suite";

/**
 * « Lancer un mix » of an album, an artist, a genre, a folder or a playlist
 * (KAN-95): one of its tracks, then those close to it. `name`, what it is the mix of.
 */
export function MixButton({ ids, name }: { ids: number[]; name: string }) {
  const playback = usePlayback();
  if (!playback) return null;
  return (
    <button
      type="button"
      className="btn action-btn"
      // Its word may be hidden (GroupHeader.tsx).
      title={`Lancer un mix. ${MIX_HINT}`}
      disabled={ids.length === 0}
      onClick={() => {
        playback.mix(ids, name);
      }}
    >
      <Icon name="mix" size={18} />
      <span className="action-word">Lancer un mix</span>
    </button>
  );
}
