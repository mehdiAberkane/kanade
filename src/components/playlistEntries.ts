// The entries of a playlist's menu that its page (« Plus ») and its line in
// the left column (KAN-185) both have.
import type { Playlist, PlaylistFolder } from "../lib/playlists";
import type { MenuEntry, SubMenu } from "./Menu";

/** The folders of playlists (« groupes ») it can go to, the one it is in marked. */
export function groupEntry(
  playlist: Playlist,
  folders: PlaylistFolder[],
  onMove: (folder: number | null) => void,
): MenuEntry | SubMenu {
  const label = "Ranger dans un groupe";
  if (folders.length === 0) {
    return { label, icon: "folder", why: "Aucun groupe de listes pour l'instant." };
  }
  const to = (id: number | null, name: string): MenuEntry => ({
    label: name,
    checked: playlist.folder === id,
    run: () => {
      onMove(id);
    },
  });
  return {
    label,
    icon: "folder",
    groups: [[to(null, "Aucun")], folders.map((f) => to(f.id, f.name))],
  };
}

/** Of an automatic playlist, which holds `tracks` now. */
export function copyEntry(tracks: number, onCopy: () => void): MenuEntry {
  return {
    label: "Copier en liste",
    icon: "duplicates",
    hint: "Une liste ordinaire, qui garde ses morceaux d'aujourd'hui",
    why: tracks === 0 ? "Aucun morceau." : null,
    run: onCopy,
  };
}
