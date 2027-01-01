import { useNavigation, type Destination } from "../lib/navigation";

/** The settings kept where they act: what each does, and the way there. */
const PLACES: { what: string; where: string; to: Destination }[] = [
  {
    what: "Ouvrir Kanade sur l'accueil, ou sur la musique",
    where: "au pied de la page Accueil",
    to: { page: "home" },
  },
  {
    what: "Trier sans les articles (« The Beatles » à B)",
    where: "dans « Colonnes », au-dessus des morceaux",
    to: { page: "tracks", tab: "tracks", listed: true },
  },
  {
    what: "Ranger « A feat. B » sous A",
    where: "sur l'onglet Artistes",
    to: { page: "tracks", tab: "artists", listed: true },
  },
  {
    what: "Combien de morceaux gardent les listes automatiques",
    where: "sur la page de chacune",
    to: { page: "playlists", list: { kind: "auto", id: "recent" } },
  },
];

/**
 * Réglages › Réglés sur place (KAN-178): the settings that moved beside what
 * they change are still found from here.
 */
export function InPlaceSettings() {
  const { go } = useNavigation();
  return (
    <div className="card settings-section">
      <h2>Réglés sur place</h2>
      <p className="hint">Ces réglages sont à l'endroit où ils agissent.</p>
      <ul className="in-place">
        {PLACES.map(({ what, where, to }) => (
          <li key={what}>
            {what} :{" "}
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                go(to);
              }}
            >
              {where}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
