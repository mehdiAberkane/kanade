// In place of the music while Kanade has no track at all (KAN-193): the first
// launch, then its first scan. What to do, what follows, and what Kanade
// leaves alone; neither tabs nor search until there is something to show.
import icon from "../../src-tauri/icons/128x128@2x.png";
import { count, formatNumber, type LibraryView, type ScanProgress } from "../lib/libraries";
import { useNavigation } from "../lib/navigation";
import { Icon } from "./Icon";

interface Props {
  libraries: LibraryView[];
  /** « Ajouter un dossier… », while one is not being added already. */
  onAdd: () => void;
  adding: boolean;
}

/** Where a first scan stands: nothing is updated nor removed by one. */
const readSoFar = ({ seen, added, errors }: ScanProgress) =>
  [
    count(seen, "fichier vu", "fichiers vus"),
    count(added, "morceau ajouté", "morceaux ajoutés"),
    errors > 0 && `${formatNumber(errors)} en erreur`,
  ]
    .filter(Boolean)
    .join(", ");

/** What a newcomer wants to know, before and during the first scan. */
const Promises = () => (
  <ul className="welcome-lines">
    <li>
      <Icon name="folder" />
      <span>
        Kanade parcourt le dossier et ses sous-dossiers, et les morceaux arrivent ici au fil du
        scan.
      </span>
    </li>
    <li>
      <Icon name="lock" />
      <span>
        Tes fichiers restent où ils sont, tels qu'ils sont. Kanade n'en change, n'en déplace ni n'en
        supprime aucun sans que tu le demandes.
      </span>
    </li>
    <li>
      <Icon name="keyboard" />
      <span>
        La touche <kbd>F1</kbd> montre celles qui pilotent la musique.
      </span>
    </li>
  </ul>
);

export function Welcome({ libraries, onAdd, adding }: Props) {
  const { go } = useNavigation();
  const working = libraries.filter((l) => l.scan.state !== "idle");
  const add = (
    <button type="button" className="btn btn-primary" onClick={onAdd} disabled={adding}>
      Ajouter un dossier…
    </button>
  );

  let content;
  if (libraries.length === 0) {
    content = (
      <>
        <h1>Bienvenue dans Kanade</h1>
        <p>
          Choisis le dossier où se trouve ta musique : il devient ta première bibliothèque. Tu peux
          aussi le glisser dans cette fenêtre.
        </p>
        {add}
        <Promises />
      </>
    );
  } else if (working.length > 0) {
    content = (
      <>
        <h1>Kanade lit ta musique</h1>
        {working.map((library) => (
          <div key={library.id} className="scan-progress">
            <progress aria-label={`Scan de ${library.name}`} />
            <p>
              {library.scan.state === "scanning"
                ? `« ${library.name} » : ${readSoFar(library.scan.progress)}`
                : `« ${library.name} » attend son tour.`}
            </p>
          </div>
        ))}
        <Promises />
      </>
    );
  } else {
    content = (
      <>
        <h1>Aucun morceau pour l'instant</h1>
        <p>
          Kanade n'a pas trouvé de musique dans{" "}
          {libraries.length === 1 ? `« ${libraries[0].name} »` : "tes bibliothèques"}.
        </p>
        <div className="welcome-actions">
          {add}
          <button
            type="button"
            className="btn"
            onClick={() => {
              go({ page: "libraries" });
            }}
          >
            Voir les bibliothèques
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="welcome-room">
      <div className="card empty welcome">
        <img src={icon} alt="" width={96} height={96} />
        {content}
      </div>
    </div>
  );
}
