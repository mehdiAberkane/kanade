import type { ReactNode } from "react";
import { useFold } from "../lib/useFold";
import { Icon } from "./Icon";

interface Props {
  /** One of the pages of « Entretien » is shown. */
  here: boolean;
  /** Their buttons: the health, the duplicates, the statistics. */
  upkeep: ReactNode;
  /** The button of the settings. */
  settings: ReactNode;
}

/**
 * The foot of the left column (KAN-171): the pages one goes to now and then,
 * folded under « Entretien », and the settings. They open over their button,
 * which stays under the mouse; the keyboard meets them after it.
 */
export function SideFoot({ here, upkeep, settings }: Props) {
  const [folded, turn] = useFold("upkeep", true);
  return (
    <nav className="pages-nav side-foot" aria-label="Entretien et réglages">
      <button
        type="button"
        // Folded, it says where the page shown is.
        className={`nav-btn${folded && here ? " active" : ""}`}
        aria-expanded={!folded}
        aria-controls={folded ? undefined : "upkeep-pages"}
        onClick={turn}
      >
        <Icon name="upkeep" />
        <span>Entretien</span>
        <Icon name={folded ? "up" : "down"} size={16} />
      </button>
      {!folded && (
        <div id="upkeep-pages" className="side-foot-pages" role="group" aria-label="Entretien">
          {upkeep}
        </div>
      )}
      {settings}
    </nav>
  );
}
