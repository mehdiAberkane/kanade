import { useAudio } from "../lib/audio";

/**
 * Settings › Lecture › Bouton « Précédent » (KAN-145): the built-in player
 * goes to the track before at once, as Ongaku does with the same setting
 * (ONG-99), instead of first starting the current one again.
 */
export function PreviousSettings() {
  const { state, control, error } = useAudio();
  return (
    <div className="card settings-section">
      <h2>Bouton « Précédent »</h2>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={state?.alwaysPrevious ?? false}
          // Until the player answers.
          disabled={!state}
          onChange={(event) => {
            control({ action: "alwaysPrevious", on: event.target.checked });
          }}
        />
        « Précédent » change toujours de morceau
      </label>
      <p className="hint">
        Sinon, après 3 secondes d'écoute, il revient d'abord au début du morceau. Vaut aussi pour le
        mini-lecteur, le clavier, les touches multimédia et la barre des tâches. Pendant la lecture,
        la touche X reprend le morceau au début.
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
