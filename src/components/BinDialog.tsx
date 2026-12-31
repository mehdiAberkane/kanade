import { count } from "../lib/libraries";
import { leavingText } from "../lib/playlists";
import type { Track } from "../lib/tracks";
import type { useBin } from "../lib/useBinning";
import { usePlaylists } from "../lib/usePlaylists";
import { Dialog, DialogActions } from "./Dialog";
import { TrashConfirm } from "./Trash";

/** Files left where they are that the report names; past them, their count. */
const NAMED = 50;

/**
 * « Mettre à la corbeille » (KAN-94): how many files, the playlists they
 * leave, then what Windows' recycle bin took, with a way to put it back.
 */
export function BinDialog({ bin, tracks }: { bin: ReturnType<typeof useBin>; tracks: Track[] }) {
  const { stage, notice, close } = bin;
  const playlists = usePlaylists()?.playlists ?? null;

  if (stage === "asking") {
    const leaving =
      playlists &&
      leavingText(
        playlists,
        tracks.map((t) => t.id),
      );
    return (
      <TrashConfirm
        tracks={tracks}
        onSend={() => {
          bin.send(tracks);
        }}
        onCancel={close}
      >
        {leaving && <p>{leaving}</p>}
        <p className="hint">
          {tracks.length > 1
            ? "Tu peux annuler ensuite : les fichiers reviennent à leur place, et les morceaux dans leurs listes, avec leurs favoris et leurs notes."
            : "Tu peux annuler ensuite : le fichier revient à sa place, et le morceau dans ses listes, avec son favori et sa note."}
        </p>
      </TrashConfirm>
    );
  }

  const running = stage === "sending" || stage === "undoing" || !notice;
  if (running) {
    return (
      <Dialog
        title={
          stage === "undoing" ? "Annulation de la mise à la corbeille" : "Mettre à la corbeille"
        }
        step={stage}
        busy
        onClose={close}
      >
        <p className="hint" role="status">
          {stage === "undoing"
            ? "Les fichiers reviennent à leur place…"
            : `Envoi de ${count(tracks.length, "fichier", "fichiers")}…`}
        </p>
      </Dialog>
    );
  }
  const named = notice.lines.slice(0, NAMED);
  const more = notice.lines.length - named.length;
  return (
    <Dialog title="Mettre à la corbeille" step={stage} onClose={close}>
      <div
        className={`status${notice.error ? " status-error" : ""}`}
        role={notice.error ? "alert" : "status"}
      >
        {/* Two tracks may have the same title: their place tells them apart. */}
        {named.map((line, at) => (
          <p key={at}>{line}</p>
        ))}
        {more > 0 && <p>Et {count(more, "autre fichier laissé", "autres fichiers laissés")}.</p>}
      </div>
      <DialogActions action={{ text: "Fermer", onClick: close }}>
        {tracks.length > 0 && !notice.error && bin.last && (
          <button type="button" className="btn" onClick={bin.undo}>
            Annuler la mise à la corbeille
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
