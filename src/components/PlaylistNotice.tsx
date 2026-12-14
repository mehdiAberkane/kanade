import { useNavigation } from "../lib/navigation";
import type { PlaylistsApi } from "../lib/usePlaylists";

/** What was just done to a playlist, said for a moment; it may offer to open it. */
export function PlaylistNotice({ api }: { api: PlaylistsApi }) {
  const { go } = useNavigation();
  const { notice } = api;
  if (!notice) return null;
  const { text, list } = notice;
  return (
    <p className="playlist-notice" role="status">
      {text}
      {list !== null && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            api.hush();
            go({ page: "playlists", list: { kind: "playlist", id: list } });
          }}
        >
          Ouvrir la liste
        </button>
      )}
    </p>
  );
}
