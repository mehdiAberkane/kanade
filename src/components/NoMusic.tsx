import type { Music } from "../lib/useMusic";

interface Props {
  music: Music;
  /** The tracks are not read yet; `failed`: they could not be, as said elsewhere. */
  reading: boolean;
  failed: boolean;
  /** « Ajouter un dossier… », while one is not being added already. */
  onAdd: () => void;
  adding: boolean;
}

/** In place of the music when there is none to show: why, and what to do. */
export function NoMusic({ music, reading, failed, onAdd, adding }: Props) {
  if (music.libraries?.length === 0) {
    return (
      <div className="empty">
        <p>
          Aucune bibliothèque pour l'instant. Ajoute le dossier où se trouve ta musique : ses
          morceaux s'afficheront ici au fil du scan.
        </p>
        <button className="btn btn-primary" onClick={onAdd} disabled={adding}>
          Ajouter un dossier…
        </button>
      </div>
    );
  }
  if (reading) return failed ? null : <p className="hint">Chargement…</p>;
  if (music.searching && music.inLibrary.length > 0) {
    return (
      <div className="empty">
        <p>Rien ne correspond à cette recherche ni à ces filtres.</p>
        <button type="button" className="btn" onClick={music.clear}>
          Tout effacer
        </button>
      </div>
    );
  }
  return (
    <p className="hint">
      {music.state === "scanning" || music.state === "queued"
        ? "Scan en cours : les morceaux arrivent."
        : "Aucun morceau pour l'instant."}
    </p>
  );
}
