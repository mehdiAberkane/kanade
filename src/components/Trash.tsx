// What the pages that send files to Windows' recycle bin show alike: the
// last sending and its undo, what a gesture did, and the confirmation.
import { trashQuestion } from "../lib/duplicates";
import { formatNumber, scanDate } from "../lib/libraries";
import type { Track } from "../lib/tracks";
import type { Trash } from "../lib/useTrash";

/** The last sending, while it can be undone, and what the last gesture did. */
export function TrashStatus({ trash }: { trash: Trash }) {
  const { last, notice } = trash;
  return (
    <>
      {last && (
        <p className="dup-undo">
          Dernière mise à la corbeille, le {scanDate(last.doneMs)} :{" "}
          {last.files > 1 ? `${formatNumber(last.files)} fichiers` : "1 fichier"}.{" "}
          <button className="btn" onClick={() => void trash.undo()}>
            Annuler la dernière mise à la corbeille
          </button>
        </p>
      )}
      {notice && (
        <div className={`status${notice.error ? " status-error" : ""}`} role="status">
          {notice.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </>
  );
}

/** Asks before `tracks` go to the bin. */
export function TrashConfirm(props: {
  tracks: Track[];
  hint: string;
  onSend: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="dup-confirm" role="group" aria-label="Confirmer la mise à la corbeille">
      <p>{trashQuestion(props.tracks)}</p>
      <p className="hint">{props.hint}</p>
      <button className="btn btn-danger" onClick={props.onSend}>
        Envoyer à la corbeille
      </button>
      <button className="btn" onClick={props.onCancel}>
        Annuler
      </button>
    </div>
  );
}
