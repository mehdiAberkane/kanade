import { folderLine, usePlaylistFolder } from "../lib/playlistFolder";

/**
 * Réglages › Listes de lecture (KAN-57): a folder where Kanade keeps every
 * playlist as a M3U8 file, for other players.
 */
export function PlaylistSettings() {
  const { state, failure, pick, clear } = usePlaylistFolder();
  const line = state && folderLine(state);
  return (
    <div className="card settings-section">
      <h2>Listes de lecture</h2>
      <h3>Copie des listes dans un dossier</h3>
      <p className="hint">
        Kanade écrit chaque liste, faite à la main ou par règle, dans un fichier M3U8 de ce dossier,
        et le récrit quand la liste change : un autre lecteur (foobar2000, VLC, un téléphone
        synchronisé) les retrouve. Un fichier que Kanade n'a pas écrit, ou que tu as modifié, n'est
        jamais remplacé.
      </p>
      {failure && (
        <p className="status status-error" role="alert">
          {failure}
        </p>
      )}
      {state?.folder ? (
        <>
          <p>
            Dossier : <strong>{state.folder}</strong>
          </p>
          <p className={`status ${state.error ? "status-error" : "status-info"}`} role="status">
            {line}
          </p>
          {state.conflicts.length > 0 && (
            <div className="notice">
              <p>
                Un fichier du même nom, que Kanade n'a pas écrit ou que tu as modifié, est déjà là :
                ces listes n'y sont pas écrites. Renomme la liste, ou déplace le fichier.
              </p>
              <ul>
                {state.conflicts.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="settings-row">
            <button type="button" className="btn" onClick={() => void pick()}>
              Changer de dossier…
            </button>
            <button type="button" className="btn" onClick={() => void clear()}>
              Ne plus copier les listes
            </button>
          </div>
          <p className="hint">
            Que tu changes de dossier ou que tu arrêtes, les fichiers déjà écrits restent là où ils
            sont.
          </p>
        </>
      ) : (
        <div className="settings-row">
          <button type="button" className="btn" disabled={!state} onClick={() => void pick()}>
            Choisir un dossier…
          </button>
        </div>
      )}
    </div>
  );
}
