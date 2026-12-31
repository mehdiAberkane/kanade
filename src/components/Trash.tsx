// What the pages that send files to Windows' recycle bin show alike: the
// last sending and its undo, and the confirmation.
import type { ReactNode } from "react";
import { trashQuestion } from "../lib/duplicates";
import { count, formatNumber, scanDate } from "../lib/libraries";
import type { Track } from "../lib/tracks";
import type { Trash } from "../lib/useTrash";
import { Confirm } from "./Dialog";

/** The last sending, while it can be undone. */
export function TrashStatus({ trash }: { trash: Trash }) {
  const { last } = trash;
  if (!last) return null;
  return (
    <p className="dup-undo">
      Dernière mise à la corbeille, le {scanDate(last.doneMs)} :{" "}
      {last.files > 1 ? `${formatNumber(last.files)} fichiers` : "1 fichier"}.{" "}
      <button className="btn" onClick={() => void trash.undo()}>
        Annuler la dernière mise à la corbeille
      </button>
    </p>
  );
}

/** Asks before `tracks` go to the bin, the same from every page. */
export function TrashConfirm(props: {
  tracks: Track[];
  /** What follows them, and how to have them back. */
  children: ReactNode;
  onSend: () => void;
  onCancel: () => void;
}) {
  const { tracks } = props;
  return (
    <Confirm
      title="Mettre à la corbeille"
      action="Envoyer à la corbeille"
      destroys
      onConfirm={props.onSend}
      onCancel={props.onCancel}
    >
      <p className="hint tag-subject">
        {tracks.length > 1 ? count(tracks.length, "morceau", "morceaux") : `« ${tracks[0].title} »`}
      </p>
      <p>{trashQuestion(tracks)}</p>
      {props.children}
    </Confirm>
  );
}
