import { statusLine } from "../lib/updater";
import { useUpdater } from "../lib/useUpdater";
import { Dialog, DialogActions } from "./Dialog";
import { UpdateStatusLine } from "./UpdateStatusLine";

interface Props {
  /** Installed version; empty until the Rust side answers. */
  version: string;
  onClose: () => void;
}

/**
 * Before an update installs: the version found, what it brings (the titles
 * of its pull requests), and the user's go. Then the copy of the data, the
 * download and the install show their progress here.
 */
export function UpdateDialog({ version, onClose }: Props) {
  const { available, notes, status, install } = useUpdater();
  const busy = status.kind === "backingUp" || status.kind === "installing";
  const line = statusLine(status);

  return (
    <Dialog
      title={`Kanade ${available} est disponible`}
      step={busy ? "busy" : "asking"}
      busy={busy}
      onClose={onClose}
    >
      <p className="hint">Version installée : {version ? `v${version}` : "…"}</p>
      <h3>Nouveautés</h3>
      {notes.length > 0 ? (
        <ul className="update-notes">
          {notes.map((note, i) => (
            <li key={`${String(i)}:${note}`}>{note}</li>
          ))}
        </ul>
      ) : (
        <p>Pas de détail pour cette version.</p>
      )}
      <p>
        Kanade sauvegarde d'abord tes données, puis télécharge la mise à jour, l'installe et
        redémarre.
      </p>
      {line && (
        <p>
          <UpdateStatusLine line={line} />
        </p>
      )}
      <DialogActions
        cancel={{ text: "Plus tard", onClick: onClose, disabled: busy }}
        action={{
          text: "Installer et redémarrer",
          onClick: () => void install(),
          disabled: busy,
        }}
      />
    </Dialog>
  );
}
