import { useFavorite } from "../lib/favorite";
import { Icon } from "./Icon";

interface Props {
  id: number | null;
  title?: string;
  className: string;
}

/**
 * The heart of the track playing (KAN-162): full once it is a favourite. Off
 * without a track, or with one read in passing (KAN-74), which is in no
 * library.
 */
export function FavoriteButton({ id, title, className }: Props) {
  const { favorite, toggle } = useFavorite(id, title);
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
      <Icon name="heart" filled={on} />
    </button>
  );
}
