import { useEffect, useRef } from "react";
import { trashQuestion } from "../lib/duplicates";
import { count } from "../lib/libraries";
import { leavingText } from "../lib/playlists";
import type { Track } from "../lib/tracks";
import type { useBin } from "../lib/useBinning";
import { usePlaylists } from "../lib/usePlaylists";

const FOCUSABLE = ".bin-dialog button";
/** Files left where they are that the report names; past them, their count. */
const NAMED = 50;

/**
 * « Mettre à la corbeille » (KAN-94): how many files, the playlists they
 * leave, then what Windows' recycle bin took, with a way to put it back.
 */
export function BinDialog({ bin, tracks }: { bin: ReturnType<typeof useBin>; tracks: Track[] }) {
  const { stage, notice } = bin;
  const dialog = useRef<HTMLDivElement>(null);
  const playlists = usePlaylists()?.playlists ?? null;
  const running = stage === "sending" || stage === "undoing";
  const { close } = bin;

  // Focus inside, then back where it was once closed.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      before?.focus();
    };
  }, []);
  // On the safe answer first; on the window itself while the files move.
  useEffect(() => {
    const first = dialog.current?.querySelector<HTMLElement>("[data-first]");
    (first ?? dialog.current)?.focus();
  }, [stage]);

  // Escape closes it, except while files move. Tab stays inside. Captured:
  // before the page's own Escape, which then sees it handled.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!running) close();
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      items[(at + step + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [running, close]);

  const several = tracks.length > 1;
  let title = "Mettre à la corbeille";
  let body;
  if (stage === "asking") {
    const leaving =
      playlists &&
      leavingText(
        playlists,
        tracks.map((t) => t.id),
      );
    body = (
      <>
        <p className="hint tag-subject">
          {several ? count(tracks.length, "morceau", "morceaux") : `« ${tracks[0].title} »`}
        </p>
        <p>{trashQuestion(tracks)}</p>
        {leaving && <p>{leaving}</p>}
        <p className="hint">
          {several
            ? "Tu peux annuler ensuite : les fichiers reviennent à leur place, et les morceaux dans leurs listes, avec leurs favoris et leurs notes."
            : "Tu peux annuler ensuite : le fichier revient à sa place, et le morceau dans ses listes, avec son favori et sa note."}
        </p>
        <div className="dialog-actions">
          <button type="button" className="btn" data-first onClick={close}>
            Annuler
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              bin.send(tracks);
            }}
          >
            Envoyer à la corbeille
          </button>
        </div>
      </>
    );
  } else if (running || !notice) {
    title = stage === "undoing" ? "Annulation de la mise à la corbeille" : title;
    body = (
      <p className="hint" role="status">
        {stage === "undoing"
          ? "Les fichiers reviennent à leur place…"
          : `Envoi de ${count(tracks.length, "fichier", "fichiers")}…`}
      </p>
    );
  } else {
    const named = notice.lines.slice(0, NAMED);
    const more = notice.lines.length - named.length;
    body = (
      <>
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
        <div className="dialog-actions">
          {tracks.length > 0 && !notice.error && bin.last && (
            <button type="button" className="btn" onClick={bin.undo}>
              Annuler la mise à la corbeille
            </button>
          )}
          <button type="button" className="btn btn-primary" data-first onClick={close}>
            Fermer
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog bin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bin-title"
        tabIndex={-1}
      >
        <h2 id="bin-title">{title}</h2>
        {body}
      </div>
    </div>
  );
}
