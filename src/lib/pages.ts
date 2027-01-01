// The pages of Kanade, in the order of the classic bar and of the tabs of
// Platine and Modules: their buttons (App) and the palette of commands.
import type { IconName } from "../components/Icon";
import type { Page } from "./navigation";

export const PAGES: { page: Page; label: string; icon: IconName }[] = [
  { page: "home", label: "Accueil", icon: "home" },
  { page: "tracks", label: "Musique", icon: "music" },
  { page: "favorites", label: "Favoris", icon: "heart" },
  { page: "playlists", label: "Listes", icon: "playlists" },
  { page: "libraries", label: "Bibliothèques", icon: "libraries" },
  { page: "health", label: "Santé", icon: "health" },
  { page: "duplicates", label: "Doublons", icon: "duplicates" },
  { page: "stats", label: "Statistiques", icon: "stats" },
  { page: "settings", label: "Réglages", icon: "settings" },
];
