import type { ReactNode } from "react";
import { useFavorite } from "../lib/favorite";
import { Icon } from "./Icon";

/**
 * The heart of the track playing (KAN-162): full once it is a favourite. Off
 * without a track, or with one read in passing (KAN-74), which is in no
 * library. `glyph`: what it shows, the icon by default.
 */
export function FavoriteButton({
  id,
  className,
  glyph = (on) => <Icon name="heart" size={18} filled={on} />,
}: {
  id: number | null;
  className: string;
  glyph?: (on: boolean) => ReactNode;
}) {
  const { favorite, toggle } = useFavorite(id);
  const on = favorite ?? false;
  return (
    <button
      type="button"
      className={className}
      aria-label="Favori"
      aria-pressed={on}
      title={
        id !== null && id < 0
          ? "Pas de favori pour un fichier hors des bibliothèques"
          : on
            ? "Retirer des favoris"
            : "Ajouter aux favoris"
      }
      disabled={favorite === null}
      onClick={toggle}
    >
      {glyph(on)}
    </button>
  );
}
