// « Depuis la liste « Rock » » (KAN-96): where the built-in player's queue
// was played from, in the « En cours » column and the queue's panel. A
// click opens the list; an album, an artist, a genre or a folder is only said.
import type { PlayOrigin } from "../lib/audio";
import { useNavigation } from "../lib/navigation";
import { originPlace, originText } from "../lib/playing";
import { useLibraries } from "../lib/useLibraries";
import { usePlaylists } from "../lib/usePlaylists";

export function PlayingFrom({
  origin,
  onGo,
}: {
  origin: PlayOrigin | null;
  /** Once the list is opened: the queue's panel closes. */
  onGo?: () => void;
}) {
  const { libraries } = useLibraries();
  const playlists = usePlaylists();
  const { go } = useNavigation();
  if (!origin) return null;
  // A list removed since, or not read yet: nothing said.
  const text = originText(origin, { libraries, playlists: playlists?.playlists ?? null });
  if (!text) return null;
  const place = originPlace(origin);
  return (
    <p className="playing-from">
      Depuis{" "}
      {place ? (
        <button
          type="button"
          className="link-btn"
          title="Afficher cette liste"
          onClick={() => {
            go(place);
            onGo?.();
          }}
        >
          {text}
        </button>
      ) : (
        text
      )}
    </p>
  );
}
