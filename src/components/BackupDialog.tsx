// The preview of an import (KAN-42): the backup's parts, ticked, each with
// what it would add or replace here; the tracks found or not; « Importer »
// writes the parts ticked, all or nothing. Ticking a part asks the Rust
// side again: what a part does depends on the others (the tracks of a
// library added are found at its scan).
import { useCallback, useRef, useState } from "react";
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
import { Dialog, DialogActions } from "./Dialog";

interface Props {
  /** What bringing in all of the backup read would do. */
  preview: BackupPreview;
  /** Imported: what to say. */
  onDone: (text: string) => void;
  onClose: () => void;
}

export function BackupDialog({ preview: first, onDone, onClose }: Props) {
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

  const tracks = tracksText(preview);
  const missing = missingLines(preview);
  const history = historyText(first);
  return (
    <Dialog title="Importer une sauvegarde" className="backup-dialog" busy={busy} onClose={close}>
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
                data-first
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
      <DialogActions
        cancel={{ text: "Annuler", onClick: close, disabled: busy }}
        action={{
          text: busy ? "Importation…" : "Importer",
          onClick: () => void bringIn(),
          disabled: busy || !anyTicked(sections),
        }}
      />
    </Dialog>
  );
}
