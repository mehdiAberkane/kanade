import { useState } from "react";
import { errorText } from "../lib/libraries";
import { exportMarks, importMarks } from "../lib/marks";
import { useTagEditor } from "../lib/useTagEditor";
import { TagEditor } from "./TagEditor";

/** Nothing to read again here: the lists read their ratings when shown. */
const nothing = () => undefined;

/**
 * The favourites and ratings in a file (KAN-32), with the listens (KAN-48):
 * saved to keep them or to bring them elsewhere, read back here or from
 * Ongaku's backup. The files
 * are chosen in Windows' dialogs, on the Rust side. Every rating can also be
 * written into its file, for the other players (KAN-49).
 */
export function MarksSettings() {
  const [busy, setBusy] = useState(false);
  const tagEditor = useTagEditor(nothing);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const text = await action();
      if (text) setStatus({ text, error: false });
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-section">
      <h2>Favoris, notes et écoutes</h2>
      <div className="settings-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void run(exportMarks)}>
          Exporter…
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void run(importMarks)}>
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
        Le fichier décrit chaque morceau par son titre, son artiste et son album : à l'import, les
        morceaux sont retrouvés même rangés ailleurs ou sur un autre PC. Une sauvegarde d'Ongaku
        s'importe aussi, pour ses favoris et ses écoutes. L'import ajoute favoris et notes, sans en
        retirer ; d'un nombre d'écoutes ou de passages, il garde le plus grand.
      </p>
      <div className="settings-row">
        <button type="button" className="btn" onClick={tagEditor.rateAll}>
          Écrire toutes les notes dans les fichiers…
        </button>
      </div>
      <p className="hint">
        Les notes d'un fichier, écrites par Windows, MusicBee, foobar2000 ou un autre lecteur, sont
        reprises au scan par un morceau qui n'en a pas dans Kanade. Pour qu'ils voient aussi celles
        de Kanade, elles s'écrivent dans les fichiers, ici ou depuis le menu d'un morceau.
      </p>
      {tagEditor.open && (
        <TagEditor
          tracks={tagEditor.tracks}
          ratings={tagEditor.ratings}
          online={tagEditor.online}
          run={tagEditor.run}
          onWrite={tagEditor.write}
          onWriteEach={tagEditor.writeEach}
          onRate={tagEditor.writeRatings}
          onWriteOnline={tagEditor.writeOnline}
          onUndo={tagEditor.undo}
          onCancel={tagEditor.cancel}
          onClose={tagEditor.close}
        />
      )}
    </div>
  );
}
