// « Exporter en CSV… » (KAN-94): the list as it is shown, saved by Windows'
// dialog, opened on the Rust side.
import { invoke } from "@tauri-apps/api/core";
import { csvOf } from "../lib/csv";
import { count } from "../lib/libraries";
import type { Context, Track, TrackView } from "../lib/tracks";
import { useAction } from "../lib/useAction";
import { Icon } from "./Icon";

export function ListExport({
  tracks,
  view,
  context,
}: {
  tracks: Track[];
  view: TrackView;
  context: Context;
}) {
  const { busy, run } = useAction();

  const save = async () =>
    (await invoke<boolean>("tracks_save_csv", { text: csvOf(tracks, view, context) }))
      ? `${count(tracks.length, "morceau exporté", "morceaux exportés")}.`
      : null;

  return (
    <button
      type="button"
      className="btn action-btn"
      aria-label="Exporter en CSV…"
      disabled={busy || tracks.length === 0}
      title="La liste telle qu'elle est : ses colonnes, son tri et ses filtres, pour un tableur"
      onClick={() => void run(save)}
    >
      <Icon name="export" size={16} />
      <span className="action-word">Exporter en CSV…</span>
    </button>
  );
}
