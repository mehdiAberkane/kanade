import { useContext } from "react";
import type { GroupMenuAsked } from "../lib/groups";
import { PlayerContext } from "../lib/player";
import { useGoTo } from "../lib/reveal";
import { useGiveBack } from "../lib/useGiveBack";
import { usePlaylists } from "../lib/usePlaylists";
import { Menu, MenuGroups, type MenuGroup } from "./Menu";
import { PlaylistChooser } from "./PlaylistChooser";

/**
 * The right-click menu of an album, an artist, a genre or a folder, from
 * where they are listed (KAN-174): played and filed without being opened.
 */
export function GroupMenu({ x, y, group, onClose }: GroupMenuAsked & { onClose: () => void }) {
  const playback = useContext(PlayerContext);
  const playlists = usePlaylists();
  const goTo = useGoTo();
  const close = useGiveBack(onClose);
  const { origin, artists = [] } = group;

  const groups: MenuGroup[] = [
    [
      playback && {
        label: playback.builtin ? "Lire" : `Lire avec ${playback.name}`,
        icon: "play",
        keys: "Ctrl+Entrée",
        run: () => {
          playback.play(group.tracks(), false, origin);
        },
      },
      playback?.builtin && {
        label: "Lire ensuite",
        icon: "playNext",
        run: () => {
          playback.playNext(group.tracks());
        },
      },
    ],
    [
      playback?.enqueue && {
        label: playback.builtin
          ? "Ajouter à la file d'attente"
          : `Ajouter à la file de ${playback.name}`,
        icon: "queue",
        run: () => {
          playback.play(group.tracks(), true, origin);
        },
      },
      playlists && {
        label: "Ajouter à une liste…",
        icon: "playlists",
        panel: (done) => (
          <PlaylistChooser
            api={playlists}
            tracks={group.tracks()}
            itemRole="menuitem"
            onDone={done}
          />
        ),
      },
    ],
    artists.map(({ label, name, track }) => ({
      label,
      icon: "artist",
      run: () => {
        goTo.open("artist", track, name);
      },
    })),
  ];

  return (
    <Menu x={x} y={y} label={`Actions sur « ${group.name} »`} onClose={close}>
      <MenuGroups groups={groups} />
    </Menu>
  );
}
