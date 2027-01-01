import { useState } from "react";
import { messageOf } from "../lib/libraries";
import { say } from "../lib/notices";
import { DEFAULT_EXPORT, type ExportOptions, type Playlist } from "../lib/playlists";
import { exportPlaylist } from "../lib/usePlaylists";
import { Dialog, DialogActions } from "./Dialog";

/** What was chosen last, until Kanade closes. */
let last = DEFAULT_EXPORT;

/** What the M3U8 file says of each track's place, asked before it is made. */
export function ExportPlaylist({
  playlist: { id, name },
  onClose,
}: {
  playlist: Playlist;
  onClose: () => void;
}) {
  const [options, setOptions] = useState<ExportOptions>(last);
  const choose = (next: ExportOptions) => {
    last = next;
    setOptions(next);
  };

  async function write() {
    try {
      const text = await exportPlaylist(id, options);
      // Windows' dialog closed: this one stays.
      if (!text) return;
      say({ text });
      onClose();
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  return (
    <Dialog title={`Exporter « ${name} » en liste M3U8`} onClose={onClose}>
      <fieldset className="export-options">
        <legend className="sr-only">Chemins des morceaux</legend>
        <label>
          <input
            type="radio"
            name="export-paths"
            checked={options.relative}
            onChange={() => {
              choose({ ...options, relative: true });
            }}
          />
          Chemins relatifs au fichier de la liste (à garder près de la musique)
        </label>
        <label>
          <input
            type="radio"
            name="export-paths"
            checked={!options.relative}
            onChange={() => {
              choose({ ...options, relative: false });
            }}
          />
          Chemins complets
        </label>
        <label>
          <input
            type="checkbox"
            checked={options.slash}
            onChange={(event) => {
              choose({ ...options, slash: event.target.checked });
            }}
          />
          Séparer les dossiers par « / » (pour un téléphone ou un autre système)
        </label>
      </fieldset>
      <DialogActions
        cancel={{ text: "Annuler", onClick: onClose }}
        action={{ text: "Choisir le fichier…", onClick: () => void write() }}
      />
    </Dialog>
  );
}
