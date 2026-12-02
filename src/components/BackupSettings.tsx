import { useState } from "react";
import { exportBackup, openBackup, type BackupPreview } from "../lib/backup";
import { errorText } from "../lib/libraries";
import { BackupDialog } from "./BackupDialog";

/**
 * Settings › Sauvegarde des données (KAN-42): everything the user made in
 * one file, to keep it or to bring it to another PC; read back with a
 * preview first. The files are chosen in Windows' dialogs, on the Rust side.
 */
export function BackupSettings() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  /** The backup read, until it is imported or let go. */
  const [preview, setPreview] = useState<BackupPreview | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus(null);
    try {
      await action();
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const text = await exportBackup();
      if (text) setStatus({ text, error: false });
    });

  const open = () =>
    run(async () => {
      setPreview(await openBackup());
    });

  return (
    <div className="settings-section">
      <h2>Sauvegarde des données</h2>
      <div className="settings-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
          Exporter…
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void open()}>
          Importer…
        </button>
        {status && (
          <span
            className={`status ${status.error ? "status-error" : "status-ok"}`}
            role={status.error ? "alert" : "status"}
          >
            {status.text}
          </span>
        )}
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
            setStatus({ text, error: false });
          }}
          onClose={() => {
            setPreview(null);
          }}
        />
      )}
    </div>
  );
}
