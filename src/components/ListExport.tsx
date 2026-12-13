// « Exporter en CSV… » (KAN-94): the list as it is shown, saved by Windows'
// dialog, opened on the Rust side.
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { csvOf } from "../lib/csv";
import { count, errorText } from "../lib/libraries";
import type { Context, Track, TrackView } from "../lib/tracks";

export function ListExport({
  tracks,
  view,
  context,
}: {
  tracks: Track[];
  view: TrackView;
  context: Context;
}) {
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setStatus(null);
    try {
      if (await invoke<boolean>("tracks_save_csv", { text: csvOf(tracks, view, context) })) {
        setStatus({
          text: `${count(tracks.length, "morceau exporté", "morceaux exportés")}.`,
          error: false,
        });
      }
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {status && (
        <span
          className={`status ${status.error ? "status-error" : "status-ok"}`}
          role={status.error ? "alert" : "status"}
        >
          {status.text}
        </span>
      )}
      <button
        type="button"
        className="btn"
        disabled={busy || tracks.length === 0}
        title="La liste telle qu'elle est : ses colonnes, son tri et ses filtres, pour un tableur"
        onClick={() => void save()}
      >
        Exporter en CSV…
      </button>
    </>
  );
}
