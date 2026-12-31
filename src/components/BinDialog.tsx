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
 * leave, then what Windows' recycle bin did not take, if anything: a
 * sending that went whole is said by a notice (KAN-176).
 */
export function BinDialog({ bin, tracks }: { bin: ReturnType<typeof useBin>; tracks: Track[] }) {
  const { stage, close } = bin;
  const playlists = usePlaylists()?.playlists ?? null;

  if (stage.kind === "asking") {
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
          void bin.send(tracks);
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

  if (stage.kind === "sending") {
    return (
      <Dialog title="Mettre à la corbeille" step="sending" busy onClose={close}>
        <p className="hint" role="status">
          Envoi de {count(tracks.length, "fichier", "fichiers")}…
        </p>
      </Dialog>
    );
  }
  const { lines, error } = stage.sent;
  const named = lines.slice(0, NAMED);
  const more = lines.length - named.length;
  return (
    <Dialog title="Mettre à la corbeille" step="left" onClose={close}>
      <div className={`status${error ? " status-error" : ""}`} role={error ? "alert" : "status"}>
        {/* Two tracks may have the same title: their place tells them apart. */}
        {named.map((line, at) => (
          <p key={at}>{line}</p>
        ))}
        {more > 0 && <p>Et {count(more, "autre fichier laissé", "autres fichiers laissés")}.</p>}
      </div>
      <DialogActions action={{ text: "Fermer", onClick: close }}>
        {!error && (
          <button type="button" className="btn" onClick={bin.undo}>
            Annuler la mise à la corbeille
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
