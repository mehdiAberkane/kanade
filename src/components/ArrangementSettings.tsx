// Apparence › Disposition, in the médiathèque (KAN-155): where the player and
// the menu are, with a small picture of the window. The widths change by
// dragging the columns' edges (ColumnEdge).
import {
  arrangementText,
  columnsOf,
  FIRST_ARRANGEMENT,
  FIRST_WIDTHS,
  isFirstArrangement,
  MENU_PLACES,
  placesOf,
  PLAYER_PLACES,
  type Arrangement,
  type Column,
} from "../lib/arrangement";

/** The width of the window drawn, in pixels: Kanade's own at first. */
const WINDOW = 1200;

export function ArrangementSettings({
  arrangement,
  onChange,
}: {
  arrangement: Arrangement;
  onChange: (arrangement: Arrangement) => void;
}) {
  const beside = arrangement.player === "left" || arrangement.player === "right";
  return (
    <div className="arrangement">
      <div className="arrangement-choices">
        <h3 id="player-place-title">Place du lecteur</h3>
        <div className="choice-row" role="radiogroup" aria-labelledby="player-place-title">
          {PLAYER_PLACES.map((p) => (
            <label key={p.id} className="choice">
              <input
                type="radio"
                name="player-place"
                checked={arrangement.player === p.id}
                onChange={() => {
                  onChange({ ...arrangement, player: p.id });
                }}
              />
              {p.label}
            </label>
          ))}
        </div>
        <h3 id="menu-place-title">Place du menu</h3>
        <div className="choice-row" role="radiogroup" aria-labelledby="menu-place-title">
          {MENU_PLACES.map((m) => (
            <label key={m.id} className="choice">
              <input
                type="radio"
                name="menu-place"
                checked={arrangement.menu === m.id}
                onChange={() => {
                  onChange({ ...arrangement, menu: m.id });
                }}
              />
              {m.label}
            </label>
          ))}
        </div>
      </div>
      <Picture arrangement={arrangement} />
      <p className="hint">
        {beside
          ? "Le lecteur en colonne montre aussi la pochette et la suite : la colonne « En cours » n'est plus utile. Dans une fenêtre étroite, il redevient une barre en bas."
          : "La colonne « En cours » se met en face du menu, de l'autre côté de la page."}
      </p>
      <p className="hint">
        Pour changer la largeur d'une colonne, tire son bord, ou choisis-le avec Tab et utilise ← et
        →. Un double clic dessus lui rend sa largeur d'origine.
      </p>
      <button
        type="button"
        className="btn"
        disabled={isFirstArrangement(arrangement)}
        onClick={() => {
          onChange(FIRST_ARRANGEMENT);
        }}
      >
        Remettre la disposition d'origine
      </button>
    </div>
  );
}

/** The window in small, its blocks where they are and as wide as they are. */
function Picture({ arrangement }: { arrangement: Arrangement }) {
  const places = placesOf(arrangement, false);
  const bar = <span className="picture-player">Lecteur</span>;
  const names: Record<Column, string> = {
    menu: "Menu",
    now: places.player === "column" ? "Lecteur" : "En cours",
  };
  const widths: Record<Column, number> = {
    menu: arrangement.menuWidth ?? FIRST_WIDTHS.menu,
    now: arrangement.nowWidth ?? FIRST_WIDTHS.now,
  };
  return (
    <div className="arrangement-picture" role="img" aria-label={arrangementText(places)}>
      <span className="picture-top" />
      {places.player === "top" && bar}
      <span className="picture-columns">
        {columnsOf(places).map((column) =>
          column === "page" ? (
            <span key={column} className="picture-page">
              Page
            </span>
          ) : (
            <span
              key={column}
              className={
                column === "now" && places.player === "column" ? "picture-player" : undefined
              }
              style={{ flexBasis: `${String((widths[column] / WINDOW) * 100)}%` }}
            >
              {names[column]}
            </span>
          ),
        )}
      </span>
      {places.player === "bottom" && bar}
    </div>
  );
}
