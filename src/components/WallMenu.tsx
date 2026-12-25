import type { ReactNode } from "react";
import { useNavigation } from "../lib/navigation";
import { useLibraries } from "../lib/useLibraries";
import { useAlbumView } from "../lib/useTracks";
import { AlbumViewControls } from "./AlbumGrid";
import { Icon } from "./Icon";
import { Mediatheque } from "./Mediatheque";
import { PopoverButton } from "./PopoverButton";

interface Props {
  /** The page open over the wall, by its name; null on the wall. */
  page: string | null;
  /** The pages' buttons; `close` once one is chosen. */
  pages: (close: () => void) => ReactNode;
}

/**
 * The one button of the wall of covers (KAN-159): the pages, the libraries,
 * the playlists, the order and the size of the covers. It says what is shown
 * only when that is not all the music.
 */
export function WallMenu({ page, pages }: Props) {
  const { place } = useNavigation();
  const { libraries } = useLibraries();
  const { view, update } = useAlbumView();
  const shown = page ?? libraries?.find((l) => l.id === place.library)?.name;
  return (
    <PopoverButton
      className="mediatheque-btn"
      content={
        <>
          <Icon name="menu" />
          {shown !== undefined && <span className="mediatheque-btn-text">{shown}</span>}
        </>
      }
      name={shown === undefined ? "Ouvrir le menu" : `${shown} : ouvrir le menu`}
      label="Menu"
    >
      {(close) => (
        <div className="wall-menu">
          <div className="wall-menu-pages">
            <nav className="pages-nav" aria-label="Pages">
              {pages(close)}
            </nav>
            <div className="wall-view" role="group" aria-label="Affichage du mur">
              <AlbumViewControls view={view} onView={update} />
            </div>
          </div>
          <Mediatheque onChosen={close} />
        </div>
      )}
    </PopoverButton>
  );
}
