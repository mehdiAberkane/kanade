import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { count, errorText, type LibraryView, type ScanErrors } from "../lib/libraries";
import { useAction } from "../lib/useAction";
import { told } from "../lib/windowsError";

/** The files the last scan could not read, and their export as text. */
export function ScanErrorsPanel({ library }: { library: LibraryView }) {
  const [errors, setErrors] = useState<ScanErrors | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const { busy, run } = useAction();
  const endedMs = library.lastScan?.endedMs;

  // Read again after each scan of the library (endedMs).
  useEffect(() => {
    invoke<ScanErrors>("library_errors", { id: library.id }).then(setErrors, (e: unknown) => {
      setFailure(errorText(e));
    });
  }, [library.id, endedMs]);

  // The save dialog opens on the Rust side; false when it was closed.
  const exportErrors = async () =>
    (await invoke<boolean>("library_export_errors", { id: library.id }))
      ? "Liste enregistrée."
      : null;

  return (
    <section className="scan-errors" aria-label={`Erreurs du dernier scan de ${library.name}`}>
      {errors && (
        <>
          <ul>
            {errors.errors.map((error, i) => (
              <li key={i}>
                <span className="error-path">{error.path}</span>
                <span className="hint">{told(error.message)}</span>
              </li>
            ))}
          </ul>
          {errors.omitted > 0 && (
            <p className="hint">
              … et {count(errors.omitted, "autre erreur", "autres erreurs")}, comptées mais non
              gardées.
            </p>
          )}
        </>
      )}
      <div className="settings-row">
        <button className="btn" disabled={busy} onClick={() => void run(exportErrors)}>
          Exporter en texte…
        </button>
        {failure && (
          <span className="status status-error" role="alert">
            {failure}
          </span>
        )}
      </div>
    </section>
  );
}
