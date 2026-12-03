import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { count, errorText, formatNumber, scanDate } from "../lib/libraries";
import {
  changeKind,
  editLines,
  FILES_PAGE,
  keysText,
  type PastChange,
  type PastFiles,
} from "../lib/tagHistory";

interface Props {
  /** Undoes the change of this id; its report shows in the editor's window. */
  onUndo: (change: number) => void;
  onClose: () => void;
}

const FOCUSABLE = ".tag-history button:not(:disabled)";

/**
 * « Historique des tags » (KAN-54): the last changes of tags Kanade made,
 * the last one first, each with the files it wrote and their values before
 * and after. One not undone yet can be, older than the last: a file whose
 * tags were written again since is left as it is.
 */
export function TagHistory({ onUndo, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const [changes, setChanges] = useState<PastChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The change whose files are shown. */
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    invoke<PastChange[]>("tags_history").then(setChanges, (e: unknown) => {
      setError(errorText(e));
    });
  }, []);

  // Focus inside, then back where it was once closed.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      before?.focus();
    };
  }, []);

  // Escape closes it, Tab stays inside. Captured: before the page's own
  // Escape (an album's « back »), which then sees it handled.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      // Always one button at least: « Fermer ».
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + step + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  let body;
  if (error !== null) {
    body = (
      <p className="status status-error" role="alert">
        {error}
      </p>
    );
  } else if (changes === null) {
    body = <p className="hint">Lecture de l'historique…</p>;
  } else if (changes.length === 0) {
    body = <p className="empty">Aucune modification des tags pour l'instant.</p>;
  } else {
    body = (
      <ol className="tag-history-list" aria-label="Modifications">
        {changes.map((change) => {
          const shown = open === change.id;
          return (
            <li key={change.id}>
              <p className="tag-history-head">
                <strong>{changeKind(change.keys)}</strong>
                <span className="hint">{scanDate(change.doneMs)}</span>
              </p>
              <p>
                {count(change.files, "fichier", "fichiers")} · {keysText(change.keys)}
              </p>
              <div className="tag-history-actions">
                <button
                  type="button"
                  className="btn btn-small"
                  aria-expanded={shown}
                  onClick={() => {
                    setOpen(shown ? null : change.id);
                  }}
                >
                  {shown ? "Masquer les fichiers" : "Voir les fichiers"}
                </button>
                {change.undoneMs === null ? (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => {
                      onUndo(change.id);
                    }}
                  >
                    Annuler cette modification
                  </button>
                ) : (
                  <span className="hint">Annulée le {scanDate(change.undoneMs)}</span>
                )}
              </div>
              {shown && <ChangeFiles change={change.id} />}
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog tag-history"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-history-title"
      >
        <h2 id="tag-history-title">Historique des tags</h2>
        <p className="hint">
          Les 100 dernières modifications des tags faites par Kanade, la plus récente en haut.
          Annuler l'une d'elles remet les valeurs d'avant dans ses fichiers, sauf dans ceux dont ces
          tags ont été écrits de nouveau depuis.
        </p>
        {body}
        <div className="dialog-actions">
          <button type="button" className="btn btn-primary" data-first onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}

/** « vide », or the value between quotes. */
const quoted = (value: string) => (value === "" ? "vide" : `« ${value} »`);

/** The files a change wrote, a page at a time, with their values before and after. */
function ChangeFiles({ change }: { change: number }) {
  const [files, setFiles] = useState<PastFiles | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(
    (from: number) => {
      invoke<PastFiles>("tags_change_files", { change, from }).then(
        (page) => {
          setFiles((shown) =>
            shown && from > 0
              ? { files: [...shown.files, ...page.files], total: page.total }
              : page,
          );
        },
        (e: unknown) => {
          setError(errorText(e));
        },
      );
    },
    [change],
  );
  useEffect(() => {
    read(0);
  }, [read]);

  if (error !== null) {
    return (
      <p className="status status-error" role="alert">
        {error}
      </p>
    );
  }
  if (files === null) return <p className="hint">Lecture des fichiers…</p>;
  const left = files.total - files.files.length;
  return (
    <div className="tag-history-files">
      <ul aria-label="Fichiers de la modification">
        {files.files.map((file) => (
          <li key={file.id}>
            <strong title={file.path}>{file.name}</strong>
            <ul>
              {editLines(file).map((line) => (
                <li key={line.key}>
                  {line.label} : <span className="tag-history-before">{quoted(line.before)}</span> →{" "}
                  {quoted(line.after)}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {left > 0 && (
        <button
          type="button"
          className="btn btn-small"
          onClick={() => {
            read(files.files.length);
          }}
        >
          Afficher {formatNumber(Math.min(FILES_PAGE, left))} de plus (
          {count(left, "restant", "restants")})
        </button>
      )}
    </div>
  );
}
