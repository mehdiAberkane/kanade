import { useContext, useState, type ReactNode } from "react";
import { messageOf } from "../lib/libraries";
import { useNavigation } from "../lib/navigation";
import { say } from "../lib/notices";
import { createdId, folderShown, listShown, nameTaken, playlistTree } from "../lib/playlists";
import { importPlaylists, usePlaylists } from "../lib/usePlaylists";
import type { Track } from "../lib/tracks";
import { TracksContext } from "../lib/useTracks";
import type { MenuEntry } from "./Menu";
import { NameForm } from "./NameForm";
import { useKeys } from "../lib/useKeys";

/** What the menu is called, on « + » as on a button of its own. */
export const MAKE_LISTS = "Créer ou importer";

type Making = MenuEntry & Required<Pick<MenuEntry, "icon" | "run">>;

/**
 * All that makes playlists (KAN-186), the same wherever it is opened from:
 * « + » of the médiathèque's column, the classic layout's own column, the
 * page while there is none, or the palette of commands. `form` is the name asked, where the caller puts
 * it. What is made goes in the folder the page shows, if one is, and opens;
 * `onMade` once the page has it. `asked`: the name asked at once (Ctrl+N),
 * given up as it is given.
 */
export function useMakeLists(
  onMade?: () => void,
  asked: "playlist" | null = null,
): { groups: Making[][]; form: ReactNode } {
  const api = usePlaylists();
  const store = useContext(TracksContext);
  const { place, go } = useNavigation();
  const [naming, setNaming] = useState<"playlist" | "folder" | null>(asked);
  const keys = useKeys();
  const all = api?.playlists;
  if (!api || !all || !store) return { groups: [], form: null };
  const { edit, editor, tell } = api;
  const shown = listShown(place, playlistTree(all));

  const done = () => {
    setNaming(null);
    onMade?.();
  };

  async function create(name: string) {
    const made = await edit({
      kind: "create",
      name,
      folder: folderShown(place, all as NonNullable<typeof all>),
      tracks: [],
    });
    go({ page: "playlists", list: { kind: "playlist", id: createdId(made) } });
    done();
  }

  async function createFolder(name: string) {
    const made = await edit({ kind: "createFolder", name });
    go({ page: "playlists", list: { kind: "folder", id: createdId(made) } });
    done();
  }

  /** Its report shows on the page, with the first playlist made. */
  async function importFile(read: () => Promise<Track[]>) {
    done();
    try {
      const report = await importPlaylists(await read(), editor);
      if (!report) return;
      tell(report);
      const first = report.lists.length > 0 ? report.lists[0].id : null;
      go({ page: "playlists", list: first === null ? shown : { kind: "playlist", id: first } });
    } catch (e) {
      say({ text: messageOf(e), error: true });
    }
  }

  const groups: Making[][] = [
    [
      {
        label: "Nouvelle liste…",
        icon: "plus",
        keys: keys.one("newPlaylist"),
        run: () => {
          setNaming("playlist");
        },
      },
      {
        label: "Nouvelle liste par règle…",
        icon: "rule",
        hint: "Elle prend d'elle-même les morceaux d'un genre, d'une décennie, d'un dossier…",
        run: () => {
          done();
          go({ page: "playlists", list: shown, doing: "rule" });
        },
      },
      {
        label: "Nouveau groupe de listes…",
        icon: "folder",
        run: () => {
          setNaming("folder");
        },
      },
    ],
    [
      {
        label: "Importer…",
        icon: "import",
        hint: "Une liste M3U ou M3U8, ou la sauvegarde d'Ongaku",
        run: () => void importFile(store.read),
      },
    ],
  ];

  const form = naming && (
    <NameForm
      key={naming}
      label={naming === "playlist" ? "Nom de la nouvelle liste" : "Nom du nouveau groupe"}
      submitLabel="Créer"
      taken={(name) => nameTaken(naming === "playlist" ? all.playlists : all.folders, name)}
      onSubmit={naming === "playlist" ? create : createFolder}
      onCancel={() => {
        setNaming(null);
        if (asked) onMade?.();
      }}
    />
  );
  return { groups, form };
}
