import type { Settings } from "../lib/libraries";

interface Props {
  /** null until the Rust side answers: the boxes wait, disabled. */
  settings: Settings | null;
  save: (change: Partial<Settings>) => Promise<void>;
}

/** Réglages › Bibliothèques. */
export function LibrarySettings({ settings, save }: Props) {
  return (
    <div className="card settings-section">
      <h2>Bibliothèques</h2>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={settings?.scanOnStartup ?? false}
          disabled={!settings}
          onChange={(event) => void save({ scanOnStartup: event.target.checked })}
        />
        Scanner les bibliothèques au lancement
      </label>
      <p className="hint">
        Kanade relit alors les dossiers suivis à chaque démarrage, sans bloquer l'affichage : seuls
        les fichiers nouveaux ou modifiés sont lus.
      </p>
    </div>
  );
}
