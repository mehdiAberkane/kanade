import { statusLine } from "../lib/updater";
import type { Settings } from "../lib/libraries";
import { useUpdater } from "../lib/useUpdater";

interface Props {
  /** null until the Rust side answers: the box waits, disabled. */
  settings: Settings | null;
  save: (change: Partial<Settings>) => Promise<void>;
  /** Installed version, from the Rust side; empty until it answers. */
  version: string;
  /** Opens the window that shows the new version's notes and asks first. */
  onInstall: () => void;
}

/** Réglages › Mises à jour. */
export function UpdateSettings({ settings, save, version, onInstall }: Props) {
  const { available, status, checkNow } = useUpdater();
  const busy = status.kind === "backingUp" || status.kind === "installing";
  const line = statusLine(status);
  return (
    <div className="card settings-section">
      <h2>Mises à jour</h2>
      <p>
        Version installée : <strong>{version ? `v${version}` : "…"}</strong>
      </p>
      <div className="settings-row">
        {available ? (
          <button className="btn btn-primary" onClick={onInstall} disabled={busy}>
            Installer la version {available}…
          </button>
        ) : (
          <button
            className="btn"
            onClick={() => void checkNow()}
            disabled={status.kind === "checking"}
          >
            {status.kind === "checking" ? "Vérification…" : "Vérifier les mises à jour"}
          </button>
        )}
        {line && (
          <span className={`status status-${line.tone}`} title={line.detail} role="status">
            {line.text}
          </span>
        )}
      </div>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={settings?.checkUpdates ?? false}
          disabled={!settings}
          onChange={(event) => void save({ checkUpdates: event.target.checked })}
        />
        Vérifier tout seul, au lancement puis toutes les heures
      </label>
      <p className="hint">
        Avant d'installer, Kanade montre ce que la nouvelle version apporte et sauvegarde tes
        données. L'installation ferme Kanade, met la nouvelle version en place et la relance.
      </p>
    </div>
  );
}
