import type { Settings } from "../lib/libraries";
import { ONLINE_EXPLANATION } from "../lib/online";

interface Props {
  /** null until the Rust side answers: the box waits, disabled. */
  settings: Settings | null;
  save: (change: Partial<Settings>) => Promise<void>;
}

/** Réglages › Recherche en ligne (KAN-30): off until the user turns it on. */
export function OnlineSettings({ settings, save }: Props) {
  return (
    <div className="card settings-section">
      <h2>Recherche en ligne</h2>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={settings?.onlineLookup ?? false}
          disabled={!settings}
          onChange={(event) => void save({ onlineLookup: event.target.checked })}
        />
        Chercher les tags et les pochettes d'un album en ligne quand je le demande
      </label>
      <p className="hint">
        « Chercher les tags en ligne… », sur un album ou dans le menu d'un morceau, propose les
        éditions que MusicBrainz connaît, puis écrit celle que tu choisis, avec ses identifiants
        MusicBrainz. « Chercher en ligne… », dans la fenêtre « Pochette… », montre les images que
        Cover Art Archive a de ces éditions, puis met dans les pistes celle que tu choisis.{" "}
        {ONLINE_EXPLANATION}
      </p>
      <p className="hint">
        Kanade ne se connecte à rien d'autre, ni au lancement ni en arrière-plan, sauf pour chercher
        une nouvelle version, et pour envoyer tes écoutes si tu connectes un compte ListenBrainz
        (plus bas).
      </p>
    </div>
  );
}
