import { useAudio } from "../lib/audio";

/**
 * Settings › Lecture › File sans fin (KAN-95): as the queue of the built-in
 * player runs out, it adds tracks close to the last one by itself.
 */
export function EndlessSettings() {
  const { state, control, error } = useAudio();
  return (
    <div className="card settings-section">
      <h2>File sans fin</h2>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={state?.endless ?? false}
          // Until the player answers.
          disabled={!state}
          onChange={(event) => {
            control({ action: "endless", on: event.target.checked });
          }}
        />
        Continuer avec des morceaux proches quand la file se termine
      </label>
      <p className="hint">
        Dix morceaux s'ajoutent avant la fin de la file : même artiste, même genre, même époque que
        le dernier, ou souvent écoutés à la suite. Tout se calcule sur ce PC, rien n'est envoyé.
        Rien ne s'ajoute quand la file se répète, ni quand la minuterie doit s'arrêter à sa fin.
      </p>
      {error && (
        <p className="status status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
