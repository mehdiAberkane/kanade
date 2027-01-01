import { useCallback, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cardState, messageOf, type LibraryView } from "../lib/libraries";
import { useNavigation, type ChosenList } from "../lib/navigation";
import { say } from "../lib/notices";
import { playAllDoes, usePlaying } from "../lib/playing";
import { createdId, type Playlist, type PlaylistEdit, type Playlists } from "../lib/playlists";
import {
  isEmpty,
  SideMenuContext,
  sideOrigin,
  sideTracks,
  type SideMenuAsked,
  type SideThing,
} from "../lib/sideMenu";
import { useGiveBack } from "../lib/useGiveBack";
import { useKeys } from "../lib/useKeys";
import { usePlayer } from "../lib/usePlayer";
import { editsSaid, sayOf, type PlaylistsApi } from "../lib/usePlaylists";
import { useHeldTracks } from "../lib/useTracks";
import { ExportPlaylist } from "./ExportPlaylist";
import { Menu, MenuGroups, type MenuEntry, type MenuGroup } from "./Menu";
import { copyEntry, groupEntry } from "./playlistEntries";
import { PlayerQuestion } from "./TrackActions";

/** No page is there to show it. */
const sayError = (error: unknown) => {
  say({ text: messageOf(error), error: true });
};

/**
 * What the lines of the left column do besides opening their page (KAN-185):
 * a double click plays, a right click opens their menu. One for the window:
 * the column may be in a popover, closed before the question or the window
 * that its menu opens.
 */
export function SideMenus({
  playlists,
  children,
}: {
  playlists: PlaylistsApi;
  children: ReactNode;
}) {
  const { read } = useHeldTracks();
  const player = usePlayer();
  const playing = usePlaying();
  const [asked, setAsked] = useState<SideMenuAsked | null>(null);
  const [exporting, setExporting] = useState<Playlist | null>(null);
  const { playback } = player;

  /** Its tracks, then what is done with them: read for it when no page did yet. */
  const withTracks = useCallback(
    async (thing: SideThing, then: (ids: number[]) => void) => {
      try {
        const ids = await sideTracks(thing, await read());
        if (ids.length > 0) then(ids);
        else say({ text: `« ${sideOrigin(thing).name} » n'a aucun morceau à lire.` });
      } catch (e) {
        sayError(e);
      }
    },
    [read],
  );

  const play = useCallback(
    (thing: SideThing, pauses: boolean) => {
      const { origin } = sideOrigin(thing);
      void withTracks(thing, (ids) => {
        // What another player plays is not known.
        const does = playback.builtin ? playAllDoes(playing, origin, ids) : "play";
        if (does === "play") playback.play(ids, false, origin);
        else if (does === "resume" || pauses) playback.toggle();
      });
    },
    [withTracks, playback, playing],
  );
  const api = useMemo(() => ({ ask: setAsked, play }), [play]);

  return (
    <SideMenuContext.Provider value={api}>
      {children}
      {asked && (
        <ThingMenu
          asked={asked}
          playback={playback}
          withTracks={withTracks}
          playlists={playlists}
          onExport={setExporting}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
      {exporting && (
        <ExportPlaylist
          playlist={exporting}
          onClose={() => {
            setExporting(null);
          }}
        />
      )}
      <PlayerQuestion actions={{ player }} />
    </SideMenuContext.Provider>
  );
}

interface MenuProps {
  asked: SideMenuAsked;
  playback: ReturnType<typeof usePlayer>["playback"];
  withTracks: (thing: SideThing, then: (ids: number[]) => void) => Promise<void>;
  playlists: PlaylistsApi;
  onExport: (playlist: Playlist) => void;
  onClose: () => void;
}

function ThingMenu({ asked, playback, withTracks, playlists, onExport, onClose }: MenuProps) {
  const { x, y, thing, onRename } = asked;
  const { name, origin } = sideOrigin(thing);
  // The keyboard goes back to the line it was opened from.
  const close = useGiveBack(onClose);
  const keys = useKeys();
  const { place, go } = useNavigation();
  const { builtin } = playback;
  const why = isEmpty(thing) ? "Aucun morceau." : null;
  /** All the music, or a library, is played, not added to a queue. */
  const queues = thing.kind !== "library";

  const listens: MenuGroup = [
    {
      label: builtin ? "Lire" : `Lire avec ${playback.name}`,
      icon: "play",
      keys: "ctrl+enter",
      why,
      run: () =>
        void withTracks(thing, (ids) => {
          playback.play(ids, false, origin);
        }),
    },
    queues &&
      builtin && {
        label: "Lire ensuite",
        icon: "playNext",
        why,
        run: () => void withTracks(thing, playback.playNext),
      },
    queues &&
      playback.enqueue && {
        label: builtin ? "Ajouter à la file d'attente" : `Ajouter à la file de ${playback.name}`,
        icon: "queue",
        why,
        run: () =>
          void withTracks(thing, (ids) => {
            playback.play(ids, true, origin);
          }),
      },
  ];
  const rename: MenuGroup = [
    onRename && {
      label: "Renommer…",
      icon: "pencil",
      keys: keys.one("rename"),
      run: onRename,
    },
  ];
  const { run, take } = editsSaid(playlists.edit);
  /** Makes another playlist, and offers to open it: the page stays. */
  const make = async (edit: PlaylistEdit) => {
    const done = await run(edit);
    if (!done) return;
    const id = createdId(done);
    const made = done.playlists.playlists.find((p) => p.id === id);
    sayOf(`Liste « ${String(made?.name)} » créée.`, id, done.gesture);
  };
  /** Once gone, the page that showed it shows another. */
  const remove = async (edit: PlaylistEdit, { kind, id }: ChosenList) => {
    const showed = place.page === "playlists" && place.list?.kind === kind && place.list.id === id;
    if ((await take(edit)) && showed) go({ page: "playlists", list: null });
  };
  const changes = (): MenuGroup[] => {
    switch (thing.kind) {
      case "library":
        return [[...(thing.library ? libraryEntries(thing.library) : []), ...rename]];
      case "auto": {
        const { tracks } = thing.list;
        return [[copyEntry(tracks.length, () => void make({ kind: "import", name, tracks }))]];
      }
      case "folder": {
        const { id } = thing.folder;
        return [
          rename,
          [
            {
              label: "Supprimer le groupe",
              icon: "trash",
              danger: true,
              run: () => void remove({ kind: "deleteFolder", id }, { kind: "folder", id }),
            },
          ],
        ];
      }
      case "playlist": {
        const { playlist } = thing;
        const { id } = playlist;
        return [
          [
            ...rename,
            {
              label: "Dupliquer",
              icon: "duplicates",
              run: () => void make({ kind: "duplicate", id }),
            },
            groupEntry(playlist, (playlists.playlists as Playlists).folders, (folder) => {
              void run({ kind: "moveTo", id, folder });
            }),
          ],
          [
            {
              label: "Exporter en liste M3U8…",
              icon: "export",
              run: () => {
                onExport(playlist);
              },
            },
          ],
          [
            {
              label: "Supprimer la liste",
              icon: "trash",
              danger: true,
              run: () => void remove({ kind: "delete", id }, { kind: "playlist", id }),
            },
          ],
        ];
      }
    }
  };
  return (
    <Menu x={x} y={y} label={`Actions sur « ${name} »`} onClose={close}>
      <MenuGroups groups={[listens, ...changes()]} />
    </Menu>
  );
}

/** What its card does too (LibraryCard): read again, or no more. */
function libraryEntries(library: LibraryView): MenuEntry[] {
  const command = (name: string, args: Record<string, unknown> = {}) => {
    invoke(name, { id: library.id, ...args }).catch(sayError);
  };
  const state = cardState(library);
  return [
    state === "scanning" || state === "queued"
      ? {
          label: "Arrêter le scan",
          icon: "close",
          run: () => {
            command("library_cancel_scan");
          },
        }
      : {
          label: "Rescanner",
          icon: "refresh",
          run: () => {
            command("library_scan", { readOnlineOnly: false });
          },
        },
    {
      label: "Afficher dans l'Explorateur",
      icon: "folder",
      // The Rust side finds the folder by its id and opens the Explorer.
      run: () => {
        command("library_reveal");
      },
    },
  ];
}
