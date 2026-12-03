// The preview of an import (KAN-42): the backup's parts, ticked, each with
// what it would add or replace here; the tracks found or not; « Importer »
// writes the parts ticked, all or nothing. Ticking a part asks the Rust
// side again: what a part does depends on the others (the tracks of a
// library added are found at its scan).
import { useCallback, useEffect, useRef, useState } from "react";
import {
  anyTicked,
  closeBackup,
  historyText,
  importBackup,
  importedText,
  missingLines,
  originText,
  previewBackup,
  sectionLines,
  SECTIONS,
  tracksText,
  type BackupPreview,
  type Section,
  type Sections,
} from "../lib/backup";
import { errorText } from "../lib/libraries";

const FOCUSABLE = ".backup-dialog input:not(:disabled), .backup-dialog button:not(:disabled)";

interface Props {
  /** What bringing in all of the backup read would do. */
  preview: BackupPreview;
  /** Imported: what to say. */
  onDone: (text: string) => void;
  onClose: () => void;
}

export function BackupDialog({ preview: first, onDone, onClose }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const [sections, setSections] = useState<Sections>(first.holds);
  const [preview, setPreview] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last preview asked: an answer to an older one is dropped. */
  const asked = useRef(0);

  function tick(section: Section, on: boolean) {
    const next = { ...sections, [section]: on };
    setSections(next);
    const ask = ++asked.current;
    previewBackup(next).then(
      (answer) => {
        if (ask !== asked.current) return;
        setPreview(answer);
        setError(null);
      },
      (e: unknown) => {
        if (ask === asked.current) setError(errorText(e));
      },
    );
  }

  async function bringIn() {
    setBusy(true);
    setError(null);
    try {
      onDone(importedText(await importBackup(sections)));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  // Closed without importing: the Rust side lets the backup go.
  const close = useCallback(() => {
    closeBackup().catch(() => {
      // Kept until the next one is read: nothing else to do.
    });
    onClose();
  }, [onClose]);

  // Escape closes it, unless it imports; Tab stays inside.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("input:not(:disabled), button")?.focus();
    return () => {
      before?.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? -1 : 1;
      items[at === -1 ? 0 : (at + next + items.length) % items.length].focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [busy, close]);

  const tracks = tracksText(preview);
  const missing = missingLines(preview);
  const history = historyText(first);
  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog backup-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-title"
      >
        <h2 id="backup-title">Importer une sauvegarde</h2>
        <p className="hint">{originText(first)}</p>
        <p>Coche ce qui doit venir de la sauvegarde. Rien ne change avant « Importer ».</p>
        {error && (
          <p className="status status-error" role="alert">
            {error}
          </p>
        )}
        {SECTIONS.map(({ id, title }) => {
          const held = first.holds[id];
          const lines = sections[id] ? sectionLines(preview, id) : [];
          return (
            <div key={id} className="backup-section">
              <label className="backup-section-title">
                <input
                  type="checkbox"
                  checked={sections[id]}
                  disabled={!held || busy}
                  onChange={(event) => {
                    tick(id, event.target.checked);
                  }}
                />
                {title}
              </label>
              {!held ? (
                <p className="hint">Rien dans cette sauvegarde.</p>
              ) : !sections[id] ? (
                <p className="hint">Laissé tel quel ici.</p>
              ) : lines.length === 0 ? (
                <p className="hint">Rien ne change : tout est déjà là.</p>
              ) : (
                <ul aria-label={title}>
                  {lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {tracks && <p>{tracks}</p>}
        {missing.length > 0 && (
          <>
            <p className="hint">
              Introuvables dans tes bibliothèques : leurs favoris, leurs notes, leurs compteurs
              d'écoute et leur place dans les listes ne sont pas importés. Leurs écoutes datées
              rejoignent l'historique, sous leurs tags.
            </p>
            <ul className="backup-missing" aria-label="Morceaux introuvables">
              {missing.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </>
        )}
        {history && <p className="hint">{history}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !anyTicked(sections)}
            onClick={() => void bringIn()}
          >
            {busy ? "Importation…" : "Importer"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            Annuler
          </button>
        </div>
      </div>
    </div>
  );
}
