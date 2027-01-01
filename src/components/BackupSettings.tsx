import { useState } from "react";
import { exportBackup, openBackup, type BackupPreview } from "../lib/backup";
import { say } from "../lib/notices";
import { useAction } from "../lib/useAction";
import { BackupDialog } from "./BackupDialog";

/**
 * Settings › Sauvegarde des données (KAN-42): everything the user made in
 * one file, to keep it or to bring it to another PC; read back with a
 * preview first. The files are chosen in Windows' dialogs, on the Rust side.
 */
export function BackupSettings() {
  const { busy, run } = useAction();
  /** The backup read, until it is imported or let go. */
  const [preview, setPreview] = useState<BackupPreview | null>(null);

  const open = async () => {
    setPreview(await openBackup());
    return null;
  };

  return (
    <div className="card settings-section">
      <h2>Sauvegarde des données</h2>
      <div className="settings-row">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void run(exportBackup)}
        >
          Exporter…
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void run(open)}>
          Importer…
        </button>
      </div>
      <p className="hint">
        Un fichier JSON lisible : tes bibliothèques, tes réglages, tes listes de lecture, tes
        favoris et tes notes, et l'historique des modifications. Chaque morceau y est décrit par son
        chemin, ses tags et sa durée : sur un autre PC ou après une réinstallation, Kanade le
        retrouve même rangé ailleurs. Avant d'importer, Kanade montre ce qui sera ajouté ou
        remplacé.
      </p>
      {preview && (
        <BackupDialog
          preview={preview}
          onDone={(text) => {
            setPreview(null);
            say({ text });
          }}
          onClose={() => {
            setPreview(null);
          }}
        />
      )}
    </div>
  );
}
