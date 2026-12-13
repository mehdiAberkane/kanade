import { usePlayback } from "../lib/player";

/** What a mix is made of, said over « Lancer un mix ». */
export const MIX_HINT =
  "Des morceaux proches de ta bibliothèque : même artiste, même genre, même époque, " +
  "ou souvent écoutés à la suite";

/**
 * « Lancer un mix » of an album, an artist, a genre or a folder (KAN-95):
 * one of its tracks, then those close to it. `name`, what it is the mix of.
 */
export function MixButton({ ids, name }: { ids: number[]; name: string }) {
  const playback = usePlayback();
  if (!playback) return null;
  return (
    <button
      type="button"
      className="btn"
      title={MIX_HINT}
      disabled={ids.length === 0}
      onClick={() => {
        playback.mix(ids, name);
      }}
    >
      Lancer un mix
    </button>
  );
}
