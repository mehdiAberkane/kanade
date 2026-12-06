import type { Settings } from "../lib/libraries";
import { folderLine, usePlaylistFolder } from "../lib/playlistFolder";
import { AUTO_SIZES } from "../lib/rules";
import { usePlaylists } from "../lib/usePlaylists";

interface Props {
  /** null until the Rust side answers: the choice waits, disabled. */
  settings: Settings | null;
  save: (change: Partial<Settings>) => Promise<void>;
}

/**
 * Réglages › Listes de lecture (KAN-57): the size of the automatic
 * playlists, and a folder where Kanade keeps every playlist as a M3U8 file,
 * for other players.
 */
export function PlaylistSettings({ settings, save }: Props) {
  const playlists = usePlaylists();
  const { state, failure, pick, clear } = usePlaylistFolder();
  const line = state && folderLine(state);
  return (
    <div className="settings-section">
      <h2>Listes de lecture</h2>
      <label className="settings-row">
        Les listes automatiques (« Ajouts récents », « Top »…) gardent
        <select
          value={settings?.autoListSize ?? AUTO_SIZES[1]}
          disabled={!settings}
          onChange={(event) => {
            void save({ autoListSize: Number(event.target.value) }).then(() =>
              playlists?.refresh(),
            );
          }}
        >
          {AUTO_SIZES.map((size) => (
            <option key={size} value={size}>
              {size} morceaux
            </option>
          ))}
        </select>
      </label>

      <h3>Dossier de listes tenu à jour</h3>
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
              Ne plus tenir de dossier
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
